import Foundation
import XCTest
@testable import HappyCore

/// A server that says where its gates stand and announces their changes on
/// its event stream; every read of `/v0/onboarding` and every stream asked
/// for is counted.
private actor GateServer: AgentTransport {
    private(set) var onboardingReads = 0
    private(set) var streamsAsked = 0
    private var computer = "open"
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []
    /// The stream is refused with this status, or can't be reached at all.
    private var refusal: Int?
    private var unreachable = false

    func refuse(_ status: Int?) { refusal = status }
    func reach(_ reachable: Bool) { unreachable = !reachable }
    func settle(_ status: String) { computer = status }
    var open: Int { streams.count }

    func browserConnection() async throws -> any BrowserStream { throw URLError(.unsupportedURL) }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        guard method == "GET", path == "/v0/onboarding" else { return .init(status: 404, body: Data("{}".utf8)) }
        onboardingReads += 1
        return .init(status: 200, body: Data(#"{"finished":false,"gates":[{"id":"computer","scope":"server","requirement":"optional","status":"\#(computer)","blocking":false,"canComplete":true,"data":{}}]}"#.utf8))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        streamsAsked += 1
        if unreachable { throw URLError(.notConnectedToInternet) }
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        if let refusal { continuation.finish(); return .init(status: refusal, body: body) }
        streams.append(continuation)
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"resumed\":false,\"gap\":false}\n\n".utf8))
        return .init(status: 200, body: body)
    }

    /// One event of `type` on every open stream, named as the server names its frames or only in its envelope.
    func announce(_ type: String, named: Bool = true) {
        let frame = "event: \(named ? type : "message")\ndata: {\"cursor\":\"c2\",\"type\":\"\(type)\",\"payload\":{}}\n\n"
        streams.forEach { $0.yield(Data(frame.utf8)) }
    }

    func heartbeat() { streams.forEach { $0.yield(Data(": keep-alive\n\n".utf8)) } }
    func drop() { streams.forEach { $0.finish(throwing: URLError(.networkConnectionLost)) }; streams = [] }
    func close() {}
}

/// What the watch's reads came to, as the step host keeps it: the gates,
/// and a chat read asked for at each change of one.
private actor Host {
    private let client: AgentClient
    private let chat: OnboardingChat?
    private var gates = SettledGates()
    private(set) var changes = 0

    init(client: AgentClient, chat: OnboardingChat? = nil) {
        self.client = client
        self.chat = chat
    }

    func read() async {
        guard let answer = try? await client.onboarding(), gates.take(answer.setupLive()) else { return }
        changes += 1
        await chat?.readAgain()
    }
}

/// The setup steps' gates are read when the server says they changed, and
/// never on a timer (`OnboardingWatch`).
final class OnboardingWatchTests: XCTestCase {
    private func eventually(_ what: String, file: StaticString = #filePath, line: UInt = #line, _ condition: @escaping @Sendable () async -> Bool) async throws {
        for _ in 0..<400 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("never: " + what, file: file, line: line)
    }

    /// Long enough for a read that was going to start to have started.
    private func quiet() async throws { try await Task.sleep(for: .milliseconds(150)) }

    private func watch(_ server: GateServer, chat: OnboardingChat? = nil, first: Duration = .milliseconds(20), most: Duration = .milliseconds(80)) -> (OnboardingWatch, Host) {
        let client = AgentClient(transport: server, token: "t")
        let host = Host(client: client, chat: chat)
        return (OnboardingWatch(events: { try await client.events(after: nil) }, first: first, most: most) { await host.read() }, host)
    }

    func testNothingIsReadUntilTheWatchStartsAndNothingWithNoEvents() async throws {
        let server = GateServer()
        let (watch, _) = watch(server)
        try await quiet()
        let (asked, reads) = await (server.streamsAsked, server.onboardingReads)
        XCTAssertEqual(asked, 0)
        XCTAssertEqual(reads, 0)

        // The stream opens: its hello is one read, and then nothing with nothing said.
        watch.start()
        try await eventually("the hello's read") { await server.onboardingReads == 1 }
        await server.heartbeat()
        try await quiet()
        let after = await (server.streamsAsked, server.onboardingReads)
        XCTAssertEqual(after.0, 1, "one stream")
        XCTAssertEqual(after.1, 1, "no read with no events")
        watch.stop()
    }

    func testEachAnnouncedChangeIsOneReadAndOtherEventsAreNone() async throws {
        let server = GateServer()
        let (watch, host) = watch(server)
        watch.start()
        try await eventually("the hello's read") { await server.onboardingReads == 1 }

        await server.announce("onboarding.updated")
        try await eventually("the event's read") { await server.onboardingReads == 2 }
        try await quiet()
        var reads = await server.onboardingReads
        XCTAssertEqual(reads, 2, "exactly one read for one event")

        // What else the server says is nobody's gate.
        for other in ["message.created", "profile.updated", "plugins.changed", "onboarding.updated.later"] { await server.announce(other) }
        try await quiet()
        reads = await server.onboardingReads
        XCTAssertEqual(reads, 2)

        // Named only in its envelope, it is the same announcement.
        await server.announce("onboarding.updated", named: false)
        try await eventually("the envelope's read") { await server.onboardingReads == 3 }

        // No gate changed in any of them.
        let changes = await host.changes
        XCTAssertEqual(changes, 0)
        watch.stop()
    }

    func testAGateChangeAnnouncedIsOneOnboardingReadAndOneChatRead() async throws {
        let offer = try JSONDecoder().decode(OnboardingChatRead.self, from: Data(#"""
        {"server":{"id":"s1","name":"sam","url":"","role":"owner","onboarding_chat_open":true},"cursor":"1.1","status":"waiting",
         "items":[{"id":"0","role":"agent","text":"Words","option_id":null,"reply_to":null,"created_at":"2026-12-18T10:00:00Z","offers_step":"computer"}],
         "input":{"kind":"step","step":"computer"},"awaiting":"0","text_open":false}
        """#.utf8))
        let api = ChatReads(first: offer)
        let chat = OnboardingChat(server: "s1", api: api, store: .memory()) { _ in }
        await chat.resume()
        // The chat's first read answered; its second waits.
        try await eventually("the chat's waiting read") { api.asked.count == 2 }
        let cursor = api.asked[1].after

        let server = GateServer()
        let (watch, host) = watch(server, chat: chat)
        watch.start()
        try await eventually("the hello's read") { await server.onboardingReads == 1 }

        // Announced with nothing of a gate changed: read once, and the chat's read goes on waiting.
        await server.announce("onboarding.updated")
        try await eventually("the event's read") { await server.onboardingReads == 2 }
        try await quiet()
        XCTAssertEqual(api.asked.count, 2)

        // The computer paired on another device: one onboarding read, and one chat read from where it was.
        await server.settle("done")
        await server.announce("onboarding.updated")
        try await eventually("the chat's new read") { api.asked.count == 3 }
        try await quiet()
        let reads = await server.onboardingReads
        let changes = await host.changes
        XCTAssertEqual(reads, 3, "one onboarding read for the event")
        XCTAssertEqual(changes, 1)
        XCTAssertEqual(api.asked.count, 3, "one chat read for the change")
        XCTAssertEqual(api.asked[2].after, cursor)
        XCTAssertEqual(api.asked[2].wait, 25)
        watch.stop()
        await chat.pause()
    }

    func testALostStreamIsOpenedAgainAndItsHelloIsTheOneRead() async throws {
        let server = GateServer()
        let (watch, host) = watch(server)
        watch.start()
        try await eventually("the hello's read") { await server.onboardingReads == 1 }

        // Lost with a gate settled meanwhile: the next hello's read finds it.
        await server.settle("skipped")
        await server.drop()
        try await eventually("the stream opened again") { await server.streamsAsked == 2 }
        try await eventually("its hello's read") { await server.onboardingReads == 2 }
        try await quiet()
        let (asked, reads, changes) = await (server.streamsAsked, server.onboardingReads, host.changes)
        XCTAssertEqual(asked, 2)
        XCTAssertEqual(reads, 2, "one read for the reconnect")
        XCTAssertEqual(changes, 1)
        watch.stop()
    }

    func testAStreamThatCannotOpenIsReadForOnceAndAskedForLessAndLess() async throws {
        let server = GateServer()
        await server.reach(false)
        let (watch, _) = watch(server, first: .milliseconds(40), most: .milliseconds(160))
        watch.start()
        // 40, 80, 160, 160… ms apart: a handful of tries in half a second, and one read in all.
        try await Task.sleep(for: .milliseconds(500))
        let (asked, reads) = await (server.streamsAsked, server.onboardingReads)
        XCTAssertGreaterThanOrEqual(asked, 3)
        XCTAssertLessThanOrEqual(asked, 6)
        XCTAssertEqual(reads, 1, "one read for the outage, none on a timer")

        // Reachable again: the hello's read, and the wait starts over the next time.
        await server.reach(true)
        try await eventually("the hello's read") { await server.onboardingReads == 2 }
        watch.stop()
    }

    func testStoppingClosesTheStreamAndEndsTheWaitToOpenIt() async throws {
        let server = GateServer()
        let (watch, _) = watch(server)
        watch.start()
        try await eventually("the hello's read") { await server.onboardingReads == 1 }
        XCTAssertTrue(watch.watching)
        watch.stop()
        XCTAssertFalse(watch.watching)
        await server.announce("onboarding.updated")
        try await quiet()
        var (asked, reads) = await (server.streamsAsked, server.onboardingReads)
        XCTAssertEqual(asked, 1)
        XCTAssertEqual(reads, 1, "nothing is read once stopped")

        // Stopped while it waits to try again: no further try.
        await server.reach(false)
        watch.start()
        try await eventually("a failed try") { await server.streamsAsked >= 2 }
        watch.stop()
        // A try already on its way as it stopped is counted first.
        try await quiet()
        let tries = await server.streamsAsked
        try await quiet()
        (asked, reads) = await (server.streamsAsked, server.onboardingReads)
        XCTAssertEqual(asked, tries, "no try after the stop")

        // Started again, it is one stream again.
        await server.reach(true)
        watch.start()
        watch.start()
        let before = reads
        try await eventually("the new hello's read") { await server.onboardingReads == before + 1 }
        try await quiet()
        asked = await server.streamsAsked
        XCTAssertEqual(asked, tries + 1, "starting twice opens one stream")
        watch.stop()
    }

    func testAServerThatRefusesTheSignInIsLeftAlone() async throws {
        for status in [401, 403] {
            let server = GateServer()
            await server.refuse(status)
            let (watch, _) = watch(server)
            watch.start()
            try await eventually("the refusal") { await server.streamsAsked == 1 }
            try await quiet()
            let (asked, reads) = await (server.streamsAsked, server.onboardingReads)
            XCTAssertEqual(asked, 1, "\(status): not asked again")
            XCTAssertEqual(reads, 0, "\(status): nothing read")
            watch.stop()
        }
    }
}

/// The chat's reads: the first answers, the rest wait; each is written down.
private final class ChatReads: OnboardingChatAPI, @unchecked Sendable {
    private let lock = NSLock()
    private var first: OnboardingChatRead?
    private var reads: [(after: String?, wait: Int)] = []
    var asked: [(after: String?, wait: Int)] { lock.withLock { reads } }
    init(first: OnboardingChatRead) { self.first = first }

    func createOnboardingChat(idempotencyKey: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        let answer: OnboardingChatRead? = lock.withLock {
            reads.append((cursor, wait))
            defer { first = nil }
            return first
        }
        if let answer { return answer }
        try await Task.sleep(for: .seconds(30))
        throw CancellationError()
    }
    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead { throw CloudAccountError.invalidResponse }
    func completeOnboardingChat(_ server: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func onboardingChatMedia(_ server: String, digest: String) async throws -> Data { throw CloudAccountError.invalidResponse }
}
