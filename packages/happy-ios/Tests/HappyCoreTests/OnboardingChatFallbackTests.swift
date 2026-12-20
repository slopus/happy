import XCTest
@testable import HappyCore

/// Continue manually (happy-cluster docs/onboarding-chat.md): the chat's
/// `fallback`, the chat that can't be reached, and the way out of both.
final class OnboardingChatFallbackTests: XCTestCase {
    private let server = #"{"id":"s1","name":"new-abc","url":"","role":"owner","onboarding_chat_open":true}"#

    private func read(_ more: String = "") throws -> OnboardingChatRead {
        try JSONDecoder().decode(OnboardingChatRead.self, from: Data(#"{"server":\#(server),"cursor":"1","status":"working","items":[],"input":{"kind":"none"},"awaiting":null\#(more)}"#.utf8))
    }

    func testTheFallbackIsReadLeniently() throws {
        XCTAssertNil(try read().fallback, "an older server says nothing")
        XCTAssertNil(try read(#","fallback":null"#).fallback)
        XCTAssertEqual(try read(#","fallback":{"reason":"agent_failed"}"#).fallback?.reason, .agentFailed)
        XCTAssertEqual(try read(#","fallback":{"reason":"stalled"}"#).fallback?.reason, .stalled)
        XCTAssertEqual(try read(#","fallback":{"reason":"handed_off"}"#).fallback?.reason, .handedOff)
        // A reason this build doesn't know still offers the way out.
        XCTAssertEqual(try read(#","fallback":{"reason":"moon"}"#).fallback?.reason, .other("moon"))
        XCTAssertEqual(try read(#","fallback":{}"#).fallback?.reason, .other(""))
        // A fallback that isn't one is none, and the read is read.
        XCTAssertNil(try read(#","fallback":"agent_failed""#).fallback)
    }

    func testTheRowFollowsTheReads() throws {
        var state = OnboardingChatState()
        XCTAssertFalse(state.fallbackShown)
        state.apply(try read(#","fallback":{"reason":"agent_failed"}"#))
        XCTAssertTrue(state.fallbackShown)
        XCTAssertFalse(state.typing, "no dots once the agent can't carry on")
        state.apply(try read(#","fallback":null"#))
        XCTAssertFalse(state.fallbackShown)
        state.unreachable = true
        XCTAssertTrue(state.fallbackShown)
        // A read that answers clears it.
        state.apply(try read())
        XCTAssertFalse(state.fallbackShown)
        state.unreachable = true
        state.signedOut = true
        XCTAssertFalse(state.fallbackShown)
    }

    func testAnUnavailableChatOffersTheWayOut() async throws {
        let api = Calls(reads: [.failure(OnboardingChatError.unavailable)])
        let seen = Seen()
        let chat = OnboardingChat(server: "s1", api: api, store: .memory()) { seen.set($0) }
        await chat.resume()
        try await seen.wait { $0.fallbackShown && $0.problem != nil }
        await chat.pause()
    }

    func testContinueManuallyConnectsToTheServerItNames() async throws {
        let api = Calls(reads: [.success(try read(#","fallback":{"reason":"stalled"}"#))], continues: [.success(CloudServer(id: "s1", name: "acme", url: "", role: .owner))])
        let seen = Seen()
        let chat = OnboardingChat(server: "s1", api: api, store: .memory()) { seen.set($0) }
        let done = Done()
        await chat.onCompleted { done.set($0) }
        await chat.resume()
        try await seen.wait { $0.fallbackShown }
        await chat.continueManually(CloudServer(id: "s1", name: "new-abc", url: "", role: .owner))
        try await seen.wait { _ in done.server != nil }
        XCTAssertEqual(done.server?.name, "acme")
        XCTAssertEqual(api.continued, 1)
    }

    func testContinueManuallyThatFailsConnectsAnyway() async throws {
        let api = Calls(reads: [], continues: [.failure(CloudAccountError.refused(status: 500, code: nil, message: nil)),
                                               .failure(OnboardingChatError.notCompletable), .failure(URLError(.timedOut))])
        let chat = OnboardingChat(server: "s1", api: api, store: .memory()) { _ in }
        let done = Done()
        await chat.onCompleted { done.set($0) }
        await chat.continueManually(CloudServer(id: "s1", name: "new-abc", url: "", role: .owner))
        try await Seen().wait(timeout: 1000) { _ in done.server != nil }
        XCTAssertEqual(done.server?.name, "new-abc")
        XCTAssertEqual(api.continued, OnboardingChat.continueTries)
    }
}

private final class Calls: OnboardingChatAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var reads: [Result<OnboardingChatRead, any Error>]
    private var continues: [Result<CloudServer, any Error>]
    private var calls = 0
    var continued: Int { lock.withLock { calls } }
    init(reads: [Result<OnboardingChatRead, any Error>], continues: [Result<CloudServer, any Error>] = []) {
        self.reads = reads
        self.continues = continues
    }

    func createOnboardingChat() async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        if let next = lock.withLock({ reads.isEmpty ? nil : reads.removeFirst() }) { return try next.get() }
        try await Task.sleep(for: .seconds(30))
        throw CancellationError()
    }
    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead { throw CloudAccountError.invalidResponse }
    func completeOnboardingChat(_ server: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func continueOnboardingChatManually(_ server: String) async throws -> CloudServer {
        let next = lock.withLock { () -> Result<CloudServer, any Error>? in
            calls += 1
            return continues.isEmpty ? nil : continues.removeFirst()
        }
        guard let next else { throw CloudAccountError.invalidResponse }
        return try next.get()
    }
}

private final class Done: @unchecked Sendable {
    private let lock = NSLock()
    private var named: CloudServer?
    var server: CloudServer? { lock.withLock { named } }
    func set(_ server: CloudServer) { lock.withLock { named = server } }
}

private final class Seen: @unchecked Sendable {
    private let lock = NSLock()
    private var latest = OnboardingChatState()
    func set(_ state: OnboardingChatState) { lock.withLock { latest = state } }
    func wait(timeout: Int = 400, _ done: @escaping (OnboardingChatState) -> Bool) async throws {
        for _ in 0..<timeout {
            if done(lock.withLock { latest }) { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("never happened")
    }
}
