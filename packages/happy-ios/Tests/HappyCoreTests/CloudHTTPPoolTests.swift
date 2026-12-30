import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import HappyWire
import XCTest
@testable import HappyCore

/// Intercept every URL, including an accidental redirect. There is no socket.
private class CloudProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        guard let url = request.url, let client else { return }
        let cursor = request.value(forHTTPHeaderField: "Last-Event-ID")
        let stream = url.path == "/v0/events/stream"
        if cursor == "silent" || url.path == "/v0/silent" { return }
        if url.path == "/v0/agents/offline/send" {
            client.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
            return
        }
        let status = cursor == "refused" ? 503 : Int(cursor ?? url.lastPathComponent) ?? 200
        var headers = ["Content-Type": stream && status == 200 ? "text/event-stream" : "application/json", "Retry-After": "2"]
        headers["X-Session"] = self is ReplacementCloudProtocol ? "replacement" : "original"
        if cursor == "unknown" { headers["Content-Encoding"] = "unrecognized" }
        if cursor == "huge" { headers["X-Huge"] = String(repeating: "a", count: 32769) }
        headers["Set-Cookie"] = "ignored=1"
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        client.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        if cursor == "refused" { return }
        if stream, status == 200 {
            client.urlProtocol(self, didLoad: Data("event: hello\ndata: ".utf8))
            client.urlProtocol(self, didLoad: Data("{}\n\n".utf8))
            if cursor == "open" { return }
            if cursor == "dropped" {
                client.urlProtocol(self, didFailWithError: URLError(.networkConnectionLost))
                return
            }
        } else {
            if url.path == "/v0/bootstrap/desktop" || url.path.hasSuffix("/send") {
                XCTAssertEqual(request.value(forHTTPHeaderField: "X-Happy-Image-Refs"), "1")
                XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer fake")
                XCTAssertNil(request.value(forHTTPHeaderField: "Cookie"))
                XCTAssertEqual(request.httpMethod, url.path.hasSuffix("/send") ? "POST" : "GET")
            }
            client.urlProtocol(self, didLoad: Data(#"{"code":"test"}"#.utf8))
        }
        client.urlProtocolDidFinishLoading(self)
    }
}

private final class ReplacementCloudProtocol: CloudProtocol {}

private final class Timings: @unchecked Sendable {
    private let lock = NSLock()
    private var values: [HTTPTransportTiming] = []
    func append(_ timing: HTTPTransportTiming) { lock.withLock { values.append(timing) } }
    var all: [HTTPTransportTiming] { lock.withLock { values } }
}

final class CloudHTTPPoolTests: XCTestCase {
    private func makeTransport(config: URLSessionConfiguration = CloudHTTPPool.configuration()) throws -> AgentHTTPTransport {
        config.protocolClasses = [CloudProtocol.self]
        let origin = try AgentOrigin("https://fixture.test")
        let pool = CloudHTTPPool(origin: origin, configuration: config)
        return AgentHTTPTransport(port: origin.port, publicUrl: origin.value, pool: pool) { _, _ in throw PairingError.unavailable }
    }

    func testCloudAccountsHaveSeparatePoolsAndRawPathsStayRaw() throws {
        let server = HappyCloud.server(named: "team")
        let first = AgentHTTPTransport(address: "", port: 443, publicUrl: server)
        let second = AgentHTTPTransport(address: "", port: 443, publicUrl: server)
        XCTAssertNotNil(first.cloudPool)
        XCTAssertFalse(first.cloudPool === second.cloudPool)
        for other in [nil, "https://example.test", "https://team.\(HappyCloud.base).example.test", HappyCloud.api] {
            XCTAssertNil(AgentHTTPTransport(address: "", port: 443, publicUrl: other).cloudPool)
        }
        for path in ["/v0/workspaces/one/proxy", "/v0/workspaces/one/proxy/child", "/v0/events/stream", "//other.test/v0/health"] {
            XCTAssertFalse(CloudHTTPPool.eligible(method: "GET", path: path, category: .query, body: nil, progress: false))
        }
        for path in ["/v0/agents/one/send", "/v0/client-tools/calls/one/status", "/v0/client-tools/calls/one/result"] {
            XCTAssertTrue(CloudHTTPPool.eligible(method: "POST", path: path, category: .query, body: Data(), progress: false), path)
        }
        XCTAssertFalse(CloudHTTPPool.eligible(method: "PUT", path: "/v0/client-tools/streams/one", category: .query, body: Data(), progress: false))
        for path in ["/v0/agents//send", "/v0/agents/one/x/send", "/v0/tasks"] {
            XCTAssertFalse(CloudHTTPPool.eligible(method: "POST", path: path, category: .query, body: Data(), progress: false))
        }
        for (category, progress) in [(RequestCategory.query, true), (.file, false), (.file, true)] {
            XCTAssertFalse(CloudHTTPPool.eligible(method: "POST", path: "/v0/agents/one/send", category: category, body: Data(), progress: progress))
        }
    }

    /// Avatars, icons and chat pictures share the account's connection;
    /// uploads and other files keep their own.
    func testPicturesArePooledAndFilesAreNot() async throws {
        let path = "/v0/bots/one/avatar?size=128"
        XCTAssertTrue(CloudHTTPPool.eligible(method: "GET", path: path, category: .picture, body: nil, progress: false))
        XCTAssertFalse(CloudHTTPPool.eligible(method: "GET", path: path, category: .file, body: nil, progress: false))
        XCTAssertFalse(CloudHTTPPool.eligible(method: "POST", path: "/v0/agents/one/send", category: .picture, body: Data(), progress: false))
        let transport = try makeTransport()
        let timings = Timings()
        let client = AgentClient(transport: transport, token: "fake")
        try await HTTPTransportTiming.$observe.withValue({ timings.append($0) }) {
            let data = try await client.image(path)
            XCTAssertFalse(data.isEmpty)
            let ranged = try await transport.request("/v0/agents/a/attachments/b", credential: "fake", headers: ["Range": "bytes=0-9"], category: .picture)
            XCTAssertEqual(ranged.status, 200)
        }
        // Only the pool reports timings.
        XCTAssertEqual(timings.all.map(\.status), [200, 200])
        await transport.close()
    }

    #if !canImport(FoundationNetworking)
    func testHTTP3HintIsScopedToCloudOrigins() throws {
        func hinted(_ text: String) throws -> Bool {
            let url = try XCTUnwrap(URL(string: text))
            return NetworkSession.request(for: url).assumesHTTP3Capable
        }
        let base = HappyCloud.base
        XCTAssertTrue(try hinted(HappyCloud.api + "/token"))
        XCTAssertTrue(try hinted("https://TEAM.\(base):443/v0/health"))
        for other in ["http://team.\(base)", "https://team.\(base):8443", "https://\(base)",
                      "https://team.\(base).example.test", "https://one.team.\(base)", "https://www.\(base)",
                      "https://example.test/?server=team.\(base)", "https://team.\(base)@example.test",
                      "https://name@team.\(base)", "https://127.0.0.1:443", "https://example.test"] {
            XCTAssertFalse(try hinted(other), other)
        }
    }

    func testHTTP3HintCoversCloudBootstrapMessagesAndEventReaders() throws {
        let pool = try CloudHTTPPool(origin: AgentOrigin(HappyCloud.server(named: "team")))
        for (method, path, stream) in [("GET", "/v0/bootstrap/desktop", false), ("POST", "/v0/agents/a/send", false),
                                       ("GET", "/v0/events/stream", true)] {
            let request = try pool.makeRequest(method: method, path: path, credential: "fake", body: method == "POST" ? Data() : nil,
                                               headers: [:], stream: stream)
            XCTAssertTrue(request.assumesHTTP3Capable)
            XCTAssertEqual(request.cachePolicy, .reloadIgnoringLocalCacheData)
            XCTAssertEqual(request.timeoutInterval, CloudHTTPPool.configuration().timeoutIntervalForRequest)
        }
        if #available(iOS 26, macOS 26, *) { XCTAssertFalse(CloudHTTPPool.configuration().enablesEarlyData) }
    }
    #endif

    /// What names this app to a server with client tools goes on every pooled request: reads, messages and events.
    func testARequestNamingTheClientGoesThroughThePool() async throws {
        let transport = try makeTransport()
        let health = ServedHealth()
        health.take(.object(["capabilities": .object(["clientTools": .bool(true)])]))
        let named = ClientIdTransport(base: transport, clientId: "client-1", health: health)
        let read = try await named.request(method: "GET", path: "/v0/agents/a/messages", credential: "fake", body: nil, headers: [:])
        XCTAssertEqual(read.status, 200)
        let sent = try await named.request(method: "POST", path: "/v0/agents/a/send", credential: "fake", body: Data("{}".utf8), headers: ["X-Happy-Image-Refs": "1"])
        XCTAssertEqual(sent.status, 200)
        let stream = try await named.stream(path: "/v0/events/stream", credential: "fake", headers: [:])
        XCTAssertEqual(stream.status, 200)
        let pool = try XCTUnwrap(transport.cloudPool)
        let request = try pool.makeRequest(method: "GET", path: "/v0/health", credential: "fake", body: nil, headers: [ClientIdTransport.header: "client-1"], stream: false)
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Happy-Client-Id"), "client-1")
    }

    func testCredentialIsolationAndExactTargets() throws {
        let config = CloudHTTPPool.configuration()
        XCTAssertNil(config.urlCache)
        XCTAssertNil(config.urlCredentialStorage)
        XCTAssertNil(config.httpCookieStorage)
        XCTAssertFalse(config.httpShouldSetCookies)
        XCTAssertEqual(config.httpCookieAcceptPolicy, .never)
        XCTAssertGreaterThan(config.timeoutIntervalForResource, 86400)
        let pool = try XCTUnwrap(makeTransport().cloudPool)
        func request(_ path: String, _ headers: [String: String] = [:]) throws -> URLRequest {
            try pool.makeRequest(method: "GET", path: path, credential: "token", body: nil, headers: headers, stream: false)
        }
        let path = "/v0/agents/a%2Fb/messages?after=x%3F%2B&count=100"
        let raw = try request(path, ["If-None-Match": "v1"])
        XCTAssertEqual(raw.url?.absoluteString, "https://fixture.test" + path)
        XCTAssertEqual(raw.value(forHTTPHeaderField: "Authorization"), "Bearer token")
        XCTAssertEqual(raw.value(forHTTPHeaderField: "If-None-Match"), "v1")
        XCTAssertEqual(raw.value(forHTTPHeaderField: "Accept-Encoding"), "br, gzip")
        XCTAssertFalse(raw.httpShouldHandleCookies)
        for name in ["Host", "Content-Length", "Connection", "Proxy-Authorization", "cookie", "AUTHORIZATION", "Upgrade"] {
            XCTAssertThrowsError(try request(path, [name: "drop"]))
        }
        XCTAssertThrowsError(try request(path, ["If-Match": "x\r\nCookie: test"]))
        for bad in ["/v0/a#b", "/v0/a/../b", "/v0/%2e%2E/b", "/v0/x\\y", "//other.test/"] { XCTAssertThrowsError(try request(bad)) }
    }

    func testRealBootstrapAndSendRoutesReportOnceAndDoNotReplay() async throws {
        let transport = try makeTransport()
        let client = AgentClient(transport: transport, token: "fake")
        let timings = Timings()
        try await HTTPTransportTiming.$observe.withValue({ timings.append($0) }) {
            let body = try await client.decode(JSONValue.self, "GET", "/v0/bootstrap/desktop")
            XCTAssertEqual(body["code"]?.stringValue, "test")
            try await client.sendMessage("agent", id: "id", text: "text", images: [], mode: nil)
            do {
                try await client.sendMessage("offline", id: "id", text: "text", images: [], mode: nil)
                XCTFail("A lost write should fail")
            } catch { XCTAssertEqual(error as? PairingError, .unavailable) }
        }
        XCTAssertEqual(timings.all.map(\.route), [.bootstrap, .send, .send])
        XCTAssertEqual(timings.all.map(\.status), [200, 200, nil])
        XCTAssertTrue(timings.all.allSatisfy(\.isFinal))
        XCTAssertNotNil(timings.all.first?.ttfbMs)
        await transport.close()
    }

    func testStatusHeadersAndRefusalBodyReachTheCaller() async throws {
        let transport = try makeTransport()
        for code in [302, 401, 403, 429, 503] {
            let response = try await transport.request("/v0/\(code)", credential: "fake")
            XCTAssertEqual(response.status, code)
            XCTAssertEqual(response.headers["retry-after"], "2")
            let stream = try await transport.stream(path: "/v0/events/stream", credential: "fake", headers: ["Last-Event-ID": String(code)])
            XCTAssertEqual(stream.status, code)
            XCTAssertEqual(stream.headers["content-type"], "application/json")
            var bytes = Data()
            for try await piece in stream.body { bytes.append(piece) }
            XCTAssertEqual(bytes, response.body)
        }
        await transport.close()
    }

    func testIncrementalStreamSurvivesResumeAndQueryReset() async throws {
        let transport = try makeTransport()
        let timings = Timings()
        let stream = try await HTTPTransportTiming.$observe.withValue({ timings.append($0) }) {
            try await transport.stream(path: "/v0/events/stream", credential: "fake", headers: ["Last-Event-ID": "open"])
        }
        await transport.resumed()
        await transport.reset(.query)
        var iterator = stream.body.makeAsyncIterator()
        var parser = ServerSentEventParser()
        var frames: [ServerSentEvent] = []
        while frames.isEmpty, let piece = try await iterator.next() { frames += parser.append(piece) }
        XCTAssertEqual(frames.first?.event, "hello")
        XCTAssertEqual(timings.all.map(\.isFinal), [false])
        XCTAssertNotNil(timings.all.first?.ttfbMs)
        await transport.reset(.realtime)
        do { _ = try await iterator.next(); XCTFail("Expected reset") } catch is CancellationError {}
        XCTAssertEqual(timings.all.map(\.isFinal), [false, true])
        XCTAssertEqual(timings.all.map(\.route), [.stream, .stream])
        _ = try await transport.request("/v0/health", credential: "fake")
        await transport.close()
        do { _ = try await transport.request("/v0/health", credential: "fake"); XCTFail("Expected shutdown") } catch is CancellationError {}
    }

    func testFreshProbeReplacesTheSessionWithoutClosingTheOriginalStream() async throws {
        let config = CloudHTTPPool.configuration()
        let transport = try makeTransport(config: config)
        let timings = Timings()
        let original = try await HTTPTransportTiming.$observe.withValue({ timings.append($0) }) {
            try await transport.stream(path: "/v0/events/stream", credential: "fake", headers: ["Last-Event-ID": "open"])
        }
        XCTAssertEqual(original.headers["x-session"], "original")
        // URLSession copies its configuration, so only a new pool will use this protocol.
        config.protocolClasses = [ReplacementCloudProtocol.self]
        let probe = try await CloudHTTPPool.$freshConnection.withValue(true) {
            let query = try await transport.request("/v0/health", credential: "fake")
            XCTAssertEqual(query.headers["x-session"], "original")
            return try await transport.stream(path: "/v0/events/stream", credential: "fake", headers: [:])
        }
        XCTAssertEqual(probe.headers["x-session"], "replacement")
        config.protocolClasses = [CloudProtocol.self]
        let query = try await transport.request("/v0/health", credential: "fake")
        XCTAssertEqual(query.headers["x-session"], "replacement")
        XCTAssertEqual(timings.all.map(\.isFinal), [false])
        await transport.close()
        do { for try await _ in original.body {} ; XCTFail("Expected shutdown") } catch is CancellationError {}
        XCTAssertEqual(timings.all.map(\.isFinal), [false, true])
    }

    func testCleanAndBrokenStreamEndsAndMalformedResponses() async throws {
        let transport = try makeTransport()
        for cursor in ["clean", "dropped", "unknown", "huge"] {
            do {
                let stream = try await transport.stream(path: "/v0/events/stream", credential: "fake", headers: ["Last-Event-ID": cursor])
                var data = Data()
                for try await bytes in stream.body { data.append(bytes) }
                XCTAssertEqual(data, Data("event: hello\ndata: {}\n\n".utf8))
                XCTAssertEqual(cursor, "clean")
            } catch { XCTAssertEqual(error as? PairingError, cursor == "dropped" ? .unavailable : .invalidResponse) }
        }
        await transport.close()
    }

    func testARequestNeverAnsweredLeavesTheNextANewConnection() async throws {
        let config = CloudHTTPPool.configuration()
        config.protocolClasses = [CloudProtocol.self]
        let pool = CloudHTTPPool(origin: try AgentOrigin("https://fixture.test"), configuration: config)
        defer { pool.reset(close: true) }
        let stream = try await pool.stream(path: "/v0/events/stream", credential: "fake", headers: ["Last-Event-ID": "open"], metrics: nil)
        // Sessions made from here on carry the replacement's protocol.
        config.protocolClasses = [ReplacementCloudProtocol.self]
        func session() async throws -> String? {
            try await pool.request(method: "GET", path: "/v0/config", credential: "fake", body: nil, headers: [:], metrics: nil).headers["x-session"]
        }
        var answered = try await session()
        XCTAssertEqual(answered, "original")
        await XCTAssertThrowsAsync(try await pool.request(method: "GET", path: "/v0/silent", credential: "fake", body: nil, headers: [:], metrics: nil, timeout: .milliseconds(50)))
        answered = try await session()
        XCTAssertEqual(answered, "replacement")
        // The events still open on the old one go on.
        var events = stream.body.makeAsyncIterator()
        let first = try await events.next()
        XCTAssertNotNil(first)
    }

    /// What a sleep leaves: a connection that says nothing, not even that
    /// it is gone. One the event stream still speaks on is kept.
    func testAConnectionGoneQuietIsNotUsedAgain() async throws {
        let config = CloudHTTPPool.configuration()
        config.protocolClasses = [CloudProtocol.self]
        let pool = CloudHTTPPool(origin: try AgentOrigin("https://fixture.test"), configuration: config, quiet: .milliseconds(500))
        defer { pool.reset(close: true) }
        func session() async throws -> String? {
            try await pool.request(method: "GET", path: "/v0/config", credential: "fake", body: nil, headers: [:], metrics: nil).headers["x-session"]
        }
        var answered = try await session()
        config.protocolClasses = [ReplacementCloudProtocol.self]
        for _ in 0..<6 {
            try await Task.sleep(for: .milliseconds(100))
            answered = try await session()
            XCTAssertEqual(answered, "original", "Still heard from")
        }
        try await Task.sleep(for: .milliseconds(700))
        answered = try await session()
        XCTAssertEqual(answered, "replacement")
    }

    func testInitialDeadlineAndCallerCancellation() async throws {
        let transport = try makeTransport()
        let pool = try XCTUnwrap(transport.cloudPool)
        do {
            _ = try await pool.stream(path: "/v0/events/stream", credential: "fake", headers: ["Last-Event-ID": "silent"], metrics: nil, timeout: .milliseconds(50))
            XCTFail("Expected stream head timeout")
        } catch { XCTAssertEqual(error as? PairingError, .unavailable) }
        do {
            _ = try await pool.request(method: "GET", path: "/v0/silent", credential: "fake", body: nil, headers: [:], metrics: nil, timeout: .milliseconds(50))
            XCTFail("Expected query timeout")
        } catch { XCTAssertEqual(error as? PairingError, .unavailable) }
        let query = Task { try await transport.request("/v0/silent", credential: "fake") }
        query.cancel()
        do { _ = try await query.value; XCTFail("Expected cancellation") } catch is CancellationError {}
        await transport.close()
    }

    /// The response body never ends. Dropping the head has to cancel the
    /// URLSession task, even through the metering wrapper's forwarding task.
    func testRefusedStreamWithoutABodyReaderCancelsTheTask() async throws {
        let transport = try makeTransport()
        let metered = MeteredAgentTransport(base: transport, metrics: ConnectionMetrics())
        let client = AgentClient(transport: metered, token: "fake")
        let stopped = expectation(description: "Refused task stopped")
        do {
            _ = try await HTTPTransportTiming.$observe.withValue({ if $0.isFinal { stopped.fulfill() } }) {
                try await client.events(after: "refused")
            }
            XCTFail("Expected refusal")
        } catch { XCTAssertEqual(error as? AgentClientError, .status(503, code: nil, message: nil)) }
        await fulfillment(of: [stopped], timeout: 2)
        await transport.close()
    }

    func testCancelledDuringHeadHandoffStopsTheTask() async throws {
        let transport = try makeTransport()
        let stopped = expectation(description: "Cancelled task stopped")
        let started = DispatchSemaphore(value: 0)
        let release = DispatchSemaphore(value: 0)
        let reader = Task {
            try await HTTPTransportTiming.$observe.withValue({ timing in
                if timing.isFinal { stopped.fulfill() }
                else { started.signal(); _ = release.wait(timeout: .now() + 2) }
            }) {
                try await transport.stream(path: "/v0/events/stream", credential: "fake", headers: ["Last-Event-ID": "open"])
            }
        }
        XCTAssertEqual(started.wait(timeout: .now() + 2), .success)
        reader.cancel()
        release.signal()
        do { _ = try await reader.value; XCTFail("Expected cancellation") } catch is CancellationError {}
        await fulfillment(of: [stopped], timeout: 2)
        await transport.close()
    }
}
