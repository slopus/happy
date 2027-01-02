import Foundation
import HappyWire
import XCTest
@testable import HappyCore
#if canImport(Network)
import Network
#endif

/// ChatGPT's browser sign-in without a device code: the server says where
/// the callback comes back (`signIn.loopback`), the phone binds 127.0.0.1
/// before it starts and sends the port it got, and the callback OpenAI
/// redirects to is handed to the server once.
final class CloudSignInLoopbackTests: XCTestCase {
    // MARK: Discovery

    func testTheBrowserIsOfferedOnlyWithItsLoopback() async throws {
        let server = ProvidersServer()
        await server.answer("GET /v0/provider-clis/codex", 200, #"""
        {"providerCli":{"id":"codex","signIn":{"methods":["device","browser"],
          "loopback":{"host":"127.0.0.1","ports":[1455,1457],"path":"/auth/callback"}},"operation":null}}
        """#)
        let client = AgentClient(transport: server, token: "t")
        let loopback = await client.cloudSignInLoopback(.codex)
        XCTAssertEqual(loopback, CloudSignInLoopback(ports: [1455, 1457], path: "/auth/callback"))

        // An older server: the device code only.
        await server.answer("GET /v0/provider-clis/codex", 200, #"{"providerCli":{"id":"codex","signIn":{"methods":["device"]}}}"#)
        let older = await client.cloudSignInLoopback(.codex)
        XCTAssertNil(older)
        // `browser` without where it comes back, or anywhere but 127.0.0.1, or no server at all.
        XCTAssertNil(CloudSignInLoopback(signIn: try JSONValue.decode(Data(#"{"methods":["device","browser"]}"#.utf8))))
        XCTAssertNil(CloudSignInLoopback(signIn: try JSONValue.decode(Data(#"{"methods":["browser"],"loopback":{"host":"0.0.0.0","ports":[1455],"path":"/auth/callback"}}"#.utf8))))
        XCTAssertNil(CloudSignInLoopback(signIn: try JSONValue.decode(Data(#"{"methods":["device"],"loopback":{"host":"127.0.0.1","ports":[1455],"path":"/auth/callback"}}"#.utf8))))
        XCTAssertNil(CloudSignInLoopback(signIn: try JSONValue.decode(Data(#"{"methods":["browser"],"loopback":{"host":"127.0.0.1","ports":[0,70000],"path":"/auth/callback"}}"#.utf8))))
        let missing = await AgentClient(transport: ProvidersServer(), token: "t").cloudSignInLoopback(.codex)
        XCTAssertNil(missing)
    }

    // MARK: Requests

    func testTheBrowserStartSendsThePortItBound() async throws {
        let server = ProvidersServer()
        await server.answer("POST /v0/provider-clis/codex/sign-in", 200, Self.browser("waiting"))
        let started = try await AgentClient(transport: server, token: "t").startCloudSignIn(.codex, container: "private", loopbackPort: 1457)
        let bodies = await server.rawBodies
        let raw = try XCTUnwrap(bodies.first)
        XCTAssertEqual(raw["method"], .string("browser"))
        XCTAssertEqual(raw["loopbackPort"], .number(1457))
        XCTAssertEqual(raw["target"], .object(["scope": .string("private")]))
        XCTAssertNotNil(raw["mutationId"]?.stringValue)
        XCTAssertTrue(started.browser)
        XCTAssertNil(started.userCode)
        XCTAssertEqual(started.state, "s-42")
        XCTAssertEqual(started.url?.host, "auth.openai.com")

        // Without a port, the device code as before.
        await server.answer("POST /v0/provider-clis/codex/sign-in", 200, CloudProvidersTests.cli("waiting", code: "ABCD-1234"))
        _ = try await AgentClient(transport: server, token: "t").startCloudSignIn(.codex, container: "private")
        let all = await server.rawBodies
        let device = try XCTUnwrap(all.last)
        XCTAssertEqual(device["method"], .string("device"))
        XCTAssertNil(device["loopbackPort"])
    }

    func testTheCallbackIsForwardedWhole() async throws {
        let server = ProvidersServer()
        await server.answer("POST /v0/provider-clis/codex/sign-in/callback", 200, Self.browser("succeeded"))
        let url = "http://127.0.0.1:1455/auth/callback?code=c-1&state=s-42"
        let signIn = try await AgentClient(transport: server, token: "t").forwardCloudSignInCallback(.codex, url: url, mutationId: "ios-m1")
        XCTAssertEqual(signIn.status, .succeeded)
        let routes = await server.routes, bodies = await server.bodies
        XCTAssertEqual(routes, ["POST /v0/provider-clis/codex/sign-in/callback"])
        XCTAssertEqual(bodies, [["url": url, "mutationId": "ios-m1"]])
    }

    func testTheForwarderSendsAnAddressOnceWithOneMutationAcrossRetries() async throws {
        let server = FlakyServer(failures: 2)
        let forwarder = CloudSignInCallbackForwarder(client: AgentClient(transport: server, token: "t"), cli: .codex, sleep: { _ in })
        let url = "http://127.0.0.1:1455/auth/callback?code=c-1&state=s-42"
        let first = try await forwarder.forward(url)
        XCTAssertEqual(first.status, .succeeded)
        let again = try await forwarder.forward(url)
        XCTAssertEqual(again, first)
        let bodies = await server.bodies
        XCTAssertEqual(bodies.count, 3, "two lost on the network, then taken; the second forward sent nothing")
        XCTAssertEqual(Set(bodies.compactMap { $0["mutationId"] }).count, 1, "one mutationId across retries")
        XCTAssertEqual(Set(bodies.compactMap { $0["url"] }), [url])
    }

    func testARefusedCallbackIsSaidAndNotRetried() async throws {
        for (status, code) in [(400, "invalid_request"), (409, "conflict")] {
            let server = ProvidersServer()
            await server.answer("POST /v0/provider-clis/codex/sign-in/callback", status, #"{"error":{"code":"\#(code)","message":"No."}}"#)
            let forwarder = CloudSignInCallbackForwarder(client: AgentClient(transport: server, token: "t"), cli: .codex, sleep: { _ in })
            do {
                _ = try await forwarder.forward("http://127.0.0.1:1455/auth/callback?code=c&state=x")
                XCTFail("a \(status) was taken")
            } catch AgentClientError.status(let got, let gotCode, _) {
                XCTAssertEqual(got, status)
                XCTAssertEqual(gotCode, code)
            }
            let routes = await server.routes
            XCTAssertEqual(routes.count, 1)
        }
    }

    // MARK: What the listener answers

    func testOnlyTheCallbackPathWithItsStateIsTaken() {
        func outcome(_ line: String, state: String? = "s-42") -> LoopbackCallback.Outcome {
            LoopbackCallback.outcome(head: "\(line)\r\nHost: 127.0.0.1:1455\r\n\r\n", port: 1455, path: "/auth/callback", state: state)
        }
        XCTAssertEqual(outcome("GET /auth/callback?code=c-1&state=s-42 HTTP/1.1"),
                       .callback(url: "http://127.0.0.1:1455/auth/callback?code=c-1&state=s-42", failed: false))
        XCTAssertEqual(outcome("GET /auth/callback?error=access_denied&error_description=No%20thanks&state=s-42 HTTP/1.1"),
                       .callback(url: "http://127.0.0.1:1455/auth/callback?error=access_denied&error_description=No%20thanks&state=s-42", failed: true))
        XCTAssertEqual(outcome("GET / HTTP/1.1"), .notFound)
        XCTAssertEqual(outcome("GET /favicon.ico HTTP/1.1"), .notFound)
        XCTAssertEqual(outcome("GET /auth/callbackx?state=s-42 HTTP/1.1"), .notFound)
        XCTAssertEqual(outcome("POST /auth/callback?code=c&state=s-42 HTTP/1.1"), .notFound)
        XCTAssertEqual(outcome("GET http://evil.example/auth/callback?state=s-42 HTTP/1.1"), .notFound)
        XCTAssertEqual(outcome("garbage"), .notFound)
        XCTAssertEqual(outcome("GET /auth/callback?code=c&state=other HTTP/1.1"), .mismatched)
        XCTAssertEqual(outcome("GET /auth/callback?code=c HTTP/1.1"), .mismatched)
        XCTAssertEqual(outcome("GET /auth/callback?code=c&state=s-42 HTTP/1.1", state: nil), .mismatched, "before the state is known nothing is taken")

        let page = String(decoding: LoopbackCallback.reply(.callback(url: "u", failed: false)), as: UTF8.self)
        XCTAssertTrue(page.hasPrefix("HTTP/1.1 200 OK\r\n"))
        XCTAssertTrue(page.contains("Signed in — return to Happy."))
        XCTAssertTrue(page.contains("Connection: close"))
        XCTAssertFalse(page.contains("<script"), "self-contained, nothing loaded")
        XCTAssertTrue(String(decoding: LoopbackCallback.reply(.notFound), as: UTF8.self).hasPrefix("HTTP/1.1 404 Not Found\r\n"))
    }

    #if canImport(Network)
    // MARK: The listener itself, on real sockets

    func testTheListenerAnswers404AndTheWrongStateAndHearsTheCallbackOnce() async throws {
        let heard = Heard()
        let bound = await LoopbackCallbackListener.bind(CloudSignInLoopback(ports: [0], path: "/auth/callback")) { url in heard.add(url) }
        let listener = try XCTUnwrap(bound)
        defer { listener.close() }
        let port = listener.port
        XCTAssertGreaterThan(port, 0)
        XCTAssertTrue(listener.listening)

        let (status, _) = try await Self.get("http://127.0.0.1:\(port)/favicon.ico")
        XCTAssertEqual(status, 404)
        // Before the state is known, and with another one: refused, still listening.
        let (early, _) = try await Self.get("http://127.0.0.1:\(port)/auth/callback?code=c&state=s-42")
        XCTAssertEqual(early, 400)
        listener.expect(state: "s-42")
        let (wrong, _) = try await Self.get("http://127.0.0.1:\(port)/auth/callback?code=c&state=nope")
        XCTAssertEqual(wrong, 400)
        XCTAssertTrue(listener.listening)
        XCTAssertEqual(heard.urls, [])

        let (ok, page) = try await Self.get("http://127.0.0.1:\(port)/auth/callback?code=c-1&state=s-42")
        XCTAssertEqual(ok, 200)
        XCTAssertTrue(page.contains("Signed in"))
        try await eventually { heard.urls.count == 1 }
        XCTAssertEqual(heard.urls, ["http://127.0.0.1:\(port)/auth/callback?code=c-1&state=s-42"])
        // Closed after it: a reload reaches nothing, and nothing more is heard.
        try await eventually { !listener.listening }
        _ = try? await Self.get("http://127.0.0.1:\(port)/auth/callback?code=c-1&state=s-42")
        XCTAssertEqual(heard.urls.count, 1)
        let resumed = await listener.resume()
        XCTAssertFalse(resumed, "a finished listener isn't bound again")
    }

    func testABusyPortFallsToTheNextAndOnlyLoopbackIsBound() async throws {
        let first = await LoopbackCallbackListener.bind(CloudSignInLoopback(ports: [0], path: "/auth/callback")) { _ in }
        let holder = try XCTUnwrap(first)
        defer { holder.close() }
        let busy = holder.port
        let second = await LoopbackCallbackListener.bind(CloudSignInLoopback(ports: [busy, 0], path: "/auth/callback")) { _ in }
        let listener = try XCTUnwrap(second)
        defer { listener.close() }
        XCTAssertGreaterThan(listener.port, 0)
        XCTAssertNotEqual(listener.port, busy)
        let none = await LoopbackCallbackListener.bind(CloudSignInLoopback(ports: [busy], path: "/auth/callback")) { _ in }
        XCTAssertNil(none, "no port free: the device code")
    }

    func testATakenListenerIsBoundAgainOnResumeOnlyWhileItWaits() async throws {
        let heard = Heard()
        let bound = await LoopbackCallbackListener.bind(CloudSignInLoopback(ports: [0], path: "/auth/callback")) { heard.add($0) }
        let listener = try XCTUnwrap(bound)
        defer { listener.close() }
        let port = listener.port
        XCTAssertGreaterThan(port, 0)
        listener.expect(state: "s-42")
        let ready = await listener.resume()
        XCTAssertTrue(ready, "still listening: nothing to do")
        // Suspended in the background, the system took it: back in front,
        // the same port is bound again and the callback still arrives.
        listener.dropped()
        XCTAssertFalse(listener.listening)
        let rebound = await listener.resume()
        XCTAssertTrue(rebound)
        XCTAssertTrue(listener.listening)
        XCTAssertEqual(listener.port, port)
        let (ok, _) = try await Self.get("http://127.0.0.1:\(port)/auth/callback?code=c-1&state=s-42")
        XCTAssertEqual(ok, 200)
        try await eventually { heard.urls.count == 1 }
        listener.close()
        let after = await listener.resume()
        XCTAssertFalse(after)
    }

    func testAnOldListenerThatNeverSaysItStoppedIsNotWaitedForForever() async throws {
        let heard = Heard()
        let bound = await LoopbackCallbackListener.bind(CloudSignInLoopback(ports: [0], path: "/auth/callback")) { heard.add($0) }
        let listener = try XCTUnwrap(bound)
        defer { listener.close() }
        listener.expect(state: "s-42")
        listener.leavingLimit = 0.2
        listener.dropped(silently: true)
        let rebound = await listener.resume()
        XCTAssertTrue(rebound)
        XCTAssertFalse(listener.lost)
        let (ok, _) = try await Self.get("http://127.0.0.1:\(listener.port)/auth/callback?code=c-1&state=s-42")
        XCTAssertEqual(ok, 200)
        try await eventually { heard.urls.count == 1 }
        XCTAssertFalse(listener.lost, "it came: done, not lost")
    }

    func testAPortTakenMeanwhileIsToldAsLost() async throws {
        let bound = await LoopbackCallbackListener.bind(CloudSignInLoopback(ports: [0], path: "/auth/callback")) { _ in }
        let listener = try XCTUnwrap(bound)
        defer { listener.close() }
        let port = listener.port
        listener.dropped()
        let holder = try await Self.take(port)
        defer { holder.close() }
        let rebound = await listener.resume()
        XCTAssertFalse(rebound)
        XCTAssertTrue(listener.lost)
        listener.close()
        try await eventually { !listener.lost }
    }

    func testClosedWhileItWaitsForThePortItOpensNothing() async throws {
        let bound = await LoopbackCallbackListener.bind(CloudSignInLoopback(ports: [0], path: "/auth/callback")) { _ in }
        let listener = try XCTUnwrap(bound)
        let port = listener.port
        // Long enough that only `close` can end the wait.
        listener.leavingLimit = 600
        listener.dropped(silently: true)
        let resumed = Task { await listener.resume() }
        try await eventually { listener.waitingForPort }
        listener.close()
        let rebound = await resumed.value
        XCTAssertFalse(rebound)
        XCTAssertFalse(listener.listening)
        // Nothing of it is left on the port: another has it.
        try await Self.take(port).close()
    }

    func testComingBackAgainWhileItWaitsBindsOnce() async throws {
        let heard = Heard()
        let bound = await LoopbackCallbackListener.bind(CloudSignInLoopback(ports: [0], path: "/auth/callback")) { heard.add($0) }
        let listener = try XCTUnwrap(bound)
        defer { listener.close() }
        listener.expect(state: "s-42")
        listener.leavingLimit = 0.3
        listener.dropped(silently: true)
        let first = Task { await listener.resume() }
        try await eventually { listener.waitingForPort }
        async let second = listener.resume()
        async let third = listener.resume()
        let all = await [first.value, second, third]
        XCTAssertEqual(all, [true, true, true])
        XCTAssertEqual(listener.binds, 2, "the first, and once more")
        let (ok, _) = try await Self.get("http://127.0.0.1:\(listener.port)/auth/callback?code=c-1&state=s-42")
        XCTAssertEqual(ok, 200)
        try await eventually { heard.urls.count == 1 }
    }

    /// Another listener on `port`, once whoever had it has let go.
    private static func take(_ port: Int) async throws -> LoopbackCallbackListener {
        for _ in 0..<200 {
            if let taken = await LoopbackCallbackListener.bind(CloudSignInLoopback(ports: [port], path: "/"), heard: { _ in }) { return taken }
            try await Task.sleep(for: .milliseconds(10))
        }
        throw URLError(.cannotConnectToHost)
    }

    /// One GET over a fresh connection: its status and body.
    private static func get(_ address: String) async throws -> (Int, String) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 5
        let (data, response) = try await URLSession(configuration: configuration).data(from: URL(string: address)!)
        return ((response as? HTTPURLResponse)?.statusCode ?? 0, String(decoding: data, as: UTF8.self))
    }

    #endif

    static func browser(_ status: String) -> String {
        """
        {"providerCli":{"id":"codex","operation":{"id":"q8","kind":"sign_in","status":"\(status)",
          "authorization":{"method":"browser","url":"https://auth.openai.com/oauth/authorize?client_id=app_x&redirect_uri=http%3A%2F%2F127.0.0.1%3A1457%2Fauth%2Fcallback&state=s-42",
            "userCode":null,"openedByProgram":false,"acceptsCode":false,"callback":{"url":"http://127.0.0.1:1457/auth/callback"},"expiresAt":1755400600000},
          "target":{"providerId":"private"},"credentialId":null,"error":null}}}
        """
    }
}

/// What a listener heard, read from the test.
private final class Heard: @unchecked Sendable {
    private let lock = NSLock()
    private var heard: [String] = []
    var urls: [String] { lock.withLock { heard } }
    func add(_ url: String) { lock.withLock { heard.append(url) } }
}

/// A server whose first `failures` callbacks are lost on the network.
private actor FlakyServer: AgentTransport {
    private var failures: Int
    private(set) var bodies: [[String: String]] = []

    init(failures: Int) { self.failures = failures }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) throws -> HTTP1Response {
        if let body { bodies.append((try JSONValue.decode(body).objectValue ?? [:]).compactMapValues(\.stringValue)) }
        if failures > 0 {
            failures -= 1
            throw URLError(.networkConnectionLost)
        }
        return .init(status: 200, body: Data(CloudSignInLoopbackTests.browser("succeeded").utf8))
    }

    func close() {}
}
