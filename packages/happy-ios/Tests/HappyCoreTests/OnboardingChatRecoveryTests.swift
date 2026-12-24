import XCTest
@testable import HappyCore

final class OnboardingChatRecoveryTests: XCTestCase {
    func testCompletedOnDesktopStopsReadingAndStillOpens() async throws {
        let api = RecoveryAPI()
        let opened = expectation(description: "opens the named server")
        let chat = OnboardingChat(server: "s", api: api, store: .memory()) { _ in }
        await chat.onCompleted { _ in opened.fulfill() }
        await chat.resume()
        try await wait { await api.reads > 0 }
        await chat.pause()
        await chat.resume()
        try await Task.sleep(for: .milliseconds(50))
        let reads = await api.reads
        XCTAssertEqual(reads, 1)
        await chat.complete()
        await fulfillment(of: [opened], timeout: 2)
        await chat.pause()
    }

    func testHiddenAnswerCannotAcknowledgeTypedWords() {
        var hidden = OnboardingChatItem(id: "h", role: .user, text: "Installed", replyTo: "offer")
        hidden.hidden = true
        let read = OnboardingChatRead(status: .waiting, items: [hidden], input: .none, awaiting: "offer",
                                      server: RecoveryAPI.server, cursor: "2", textOpen: true)
        XCTAssertFalse(OnboardingChatState().settles(.init(replyTo: "offer", reply: .text("My answer")), by: read))
    }

    func testInstalledIsHiddenAndRetriesOnlyForItsOwnCard() async throws {
        let api = RecoveryAPI(offer: true)
        let store = OnboardingChatPendingStore.memory()
        let chat = OnboardingChat(server: "s", api: api, store: store) { _ in }
        await chat.resume()
        try await wait { await api.reads >= 2 }
        await chat.send(.installed("inference"), replyingTo: "old")
        await chat.send(.installed("profile"), replyingTo: "offer")
        let reply = OnboardingChatReply.installed("inference")
        XCTAssertTrue(reply.hidden)
        let body = try JSONEncoder().encode(OnboardingChatAnswerBody(replyTo: "offer", reply: reply))
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? NSDictionary)
        XCTAssertEqual(json, ["reply_to": "offer", "step": ["id": "inference", "outcome": "installed"]])
        await chat.send(reply, replyingTo: "offer")
        await chat.send(reply, replyingTo: "offer")
        try await wait { await api.sent.count == 1 }
        XCTAssertEqual(store.load("s"), .init(replyTo: "offer", reply: reply))
        try await wait { await api.sent.count == 2 && store.load("s") == nil }
        let sent = await api.sent
        XCTAssertEqual(sent, Array(repeating: .init(replyTo: "offer", reply: reply), count: 2))
        await chat.pause()
    }

    func testLiveGateAndNoInputRecovery() {
        var state = OnboardingChatState()
        state.status = .waiting
        state.awaiting = "offer"
        XCTAssertTrue(state.waitingWithoutAction)
        for id in ["computer", "mobileApp", "notifications", "inference", "profile", "plugins"] {
            state.items = [.init(id: "offer", role: .agent, text: "", offersStep: id)]
            state.input = .step(id: id, focus: nil)
            XCTAssertFalse(state.waitingWithoutAction)
            let card = state.installedCard(live: [id: .init(phase: .done(""))])
            XCTAssertEqual(card?.step, ["inference", "profile", "plugins"].contains(id) ? id : nil)
        }
        state.awaiting = nil
        XCTAssertTrue(state.waitingWithoutAction)
        state.problem = .read(.unreadable)
        XCTAssertFalse(state.waitingWithoutAction)
    }

    /// Offline, or a server that keeps failing: tried for a while, then said, and Try again completes.
    func testCompleteThatNeverGetsThroughFailsAndTryAgainCompletes() async throws {
        try await completeStopsAndTriesAgain(.unreachable)
    }

    /// A request that never answers, not even to being cancelled.
    func testCompleteThatNeverAnswersFailsAndTryAgainCompletes() async throws {
        try await completeStopsAndTriesAgain(.silent)
    }

    private func completeStopsAndTriesAgain(_ trouble: CompletableAPI.Trouble) async throws {
        let api = CompletableAPI(trouble)
        let states = States()
        let opened = expectation(description: "opens the named server")
        let chat = OnboardingChat(server: "s", api: api, store: .memory(), completeLimit: .milliseconds(200)) { states.set($0) }
        await chat.onCompleted { _ in opened.fulfill() }
        await chat.resume()
        try await wait { states.last.completable }
        await chat.complete()
        try await wait { states.last.problem == .complete(.refused(nil)) }
        XCTAssertFalse(states.last.completing)
        XCTAssertFalse(states.last.hint)
        let tries = await api.completes
        try await Task.sleep(for: .milliseconds(1_500))
        let later = await api.completes
        XCTAssertEqual(later, tries, "no longer trying")
        await api.recover()
        await chat.retry()
        await fulfillment(of: [opened], timeout: 2)
        XCTAssertNil(states.last.problem)
        // Its time passing after it went through says nothing.
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertNil(states.last.problem)
        await chat.pause()
    }

    private func wait(_ satisfied: () async -> Bool) async throws {
        for _ in 0..<300 {
            if await satisfied() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("Expected chat transition")
    }
}

private final class States: @unchecked Sendable {
    private let lock = NSLock()
    private var state = OnboardingChatState()
    var last: OnboardingChatState { lock.withLock { state } }
    func set(_ next: OnboardingChatState) { lock.withLock { state = next } }
}

/// A chat at its Complete, which has `trouble` until it recovers.
private actor CompletableAPI: OnboardingChatAPI {
    enum Trouble { case unreachable, silent }
    private var trouble: Trouble?
    private var held: [CheckedContinuation<Void, Never>] = []
    var completes = 0
    init(_ trouble: Trouble) { self.trouble = trouble }

    func recover() {
        trouble = nil
        held.forEach { $0.resume() }
        held = []
    }

    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        if wait > 0 { try await Task.sleep(for: .seconds(30)) }
        return .init(status: .completable, items: [.init(id: "a", role: .agent, text: "Done.")], input: .none, awaiting: nil, server: RecoveryAPI.server, cursor: "1")
    }
    func completeOnboardingChat(_ server: String) async throws -> CloudServer {
        completes += 1
        switch trouble {
        case .unreachable: throw URLError(.notConnectedToInternet)
        case .silent: await withCheckedContinuation { held.append($0) }
        case nil: break
        }
        return RecoveryAPI.server
    }
    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead { throw CloudAccountError.invalidResponse }
    func createOnboardingChat(idempotencyKey: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func onboardingChatMedia(_ server: String, digest: String) async throws -> Data { throw CloudAccountError.invalidResponse }
}

private actor RecoveryAPI: OnboardingChatAPI {
    static let server = CloudServer(id: "s", name: "test", url: "", role: .owner)
    var reads = 0
    let offer: Bool
    var sent: [OnboardingChatPendingStore.Pending] = []
    init(offer: Bool = false) { self.offer = offer }

    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        reads += 1
        if offer, sent.count < 2 {
            if wait > 0 { try await Task.sleep(for: .seconds(30)) }
            return .init(status: .waiting, items: [.init(id: "offer", role: .agent, text: "", offersStep: "inference")],
                         input: .step(id: "inference", focus: nil), awaiting: "offer", server: Self.server, cursor: "2")
        }
        if reads > 10 { throw CloudAccountError.invalidResponse }
        return .init(status: .completed, items: [], input: .none, awaiting: nil, server: Self.server, cursor: "3")
    }

    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead {
        sent.append(.init(replyTo: replyTo, reply: reply))
        if sent.count == 1 { throw URLError(.networkConnectionLost) }
        return .init(status: .completed, items: [], input: .none, awaiting: nil, server: Self.server, cursor: "3")
    }
    func completeOnboardingChat(_ server: String) async throws -> CloudServer { Self.server }
    func createOnboardingChat(idempotencyKey: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func onboardingChatMedia(_ server: String, digest: String) async throws -> Data { throw CloudAccountError.invalidResponse }
}
