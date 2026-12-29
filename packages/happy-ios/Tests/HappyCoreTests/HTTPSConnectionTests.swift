#if canImport(Network)
import HappyTestSupport
import dnssd
import Foundation
import Network
import Security
import XCTest
import HappyWire
@testable import HappyCore

final class HTTPSConnectionTests: XCTestCase {
    private func loopbackListener() throws -> NWListener {
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
        return try NWListener(using: parameters)
    }

    /// A local fake peer observes TLS, never an HTTP bearer. An intentionally
    /// invalid Tailcat address proves that selecting HTTPS never opens Tailcat.
    func testPublicEndpointStartsTLSAndDoesNotFallBackAfterFailure() async throws {
        let listener = try loopbackListener()
        let ready = expectation(description: "fake peer listening")
        let hello = expectation(description: "TLS ClientHello received")
        listener.stateUpdateHandler = { state in
            if case .ready = state { ready.fulfill() }
        }
        listener.newConnectionHandler = { connection in
            connection.start(queue: DispatchQueue(label: "happy.test.https.peer"))
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { bytes, _, _, _ in
                XCTAssertEqual(bytes?.first, 0x16) // TLS handshake record, not GET.
                XCTAssertFalse(String(decoding: bytes ?? Data(), as: UTF8.self).contains("secret-device-token"))
                hello.fulfill()
                connection.cancel() // Fail TLS; the client must not try Tailcat.
            }
        }
        listener.start(queue: DispatchQueue(label: "happy.test.https.listener"))
        defer { listener.cancel() }
        await fulfillment(of: [ready], timeout: 3)
        let port = try XCTUnwrap(listener.port).rawValue
        let transport = AgentHTTPTransport(address: "not-a-valid-tailcat-address", port: 24781, publicUrl: "https://127.0.0.1:\(port)")
        let request = Task { try? await transport.request("/v0/health", credential: "secret-device-token") }
        let started = ContinuousClock.now
        await fulfillment(of: [hello], timeout: 3)
        let result = await request.value
        XCTAssertNil(result)
        XCTAssertLessThan(started.duration(to: .now), .seconds(5))
        await transport.close()
    }

    func testRefusedConnectionFailsRawBrowserWritePromptly() async throws {
        let listener = try loopbackListener()
        let ready = expectation(description: "port allocated")
        listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        listener.newConnectionHandler = { $0.cancel() }
        listener.start(queue: DispatchQueue(label: "happy.test.refused"))
        await fulfillment(of: [ready], timeout: 3)
        let port = try XCTUnwrap(listener.port).rawValue
        listener.cancel()
        let stream = try HTTPSBrowserStream.open(AgentOrigin("https://127.0.0.1:\(port)"), onClose: {})
        let started = ContinuousClock.now
        do { try await stream.write(Data("CONNECT /v0/proxy HTTP/1.1\r\n\r\n".utf8)); XCTFail("refused connection accepted") }
        catch { }
        XCTAssertLessThan(started.duration(to: .now), .seconds(5))
        await stream.close()
    }

    func testOnlyAMissingWayThereIsGivenTimeToRecover() {
        for code in [POSIXErrorCode.ENETDOWN, .ENETUNREACH, .EHOSTUNREACH, .ECONNABORTED, .ETIMEDOUT] {
            XCTAssertTrue(HTTPSBrowserStream.mayRecover(.posix(code)), "\(code)")
        }
        XCTAssertTrue(HTTPSBrowserStream.mayRecover(.dns(DNSServiceErrorType(kDNSServiceErr_NoSuchRecord))))
        // Answers, said at once.
        XCTAssertFalse(HTTPSBrowserStream.mayRecover(.posix(.ECONNREFUSED)))
        XCTAssertFalse(HTTPSBrowserStream.mayRecover(.tls(errSSLXCertChainInvalid)))
    }

    /// A name that doesn't resolve leaves the connection waiting: it fails
    /// once the grace is over, long before the handshake's own deadline.
    func testAConnectionThatNeverFindsItsWayFailsAfterItsGrace() async throws {
        let connection = NWConnection(host: "nowhere.invalid", port: 443, using: .tls)
        let closed = expectation(description: "closed")
        let stream = HTTPSBrowserStream(connection: connection, authority: "nowhere.invalid", waitingGrace: 1, onClose: { closed.fulfill() })
        let started = ContinuousClock.now
        connection.start(queue: DispatchQueue(label: "happy.test.waiting"))
        do { try await stream.write(Data("GET / HTTP/1.1\r\n\r\n".utf8)); XCTFail("nowhere answered") }
        catch { XCTAssertTrue(error is NWError, "\(error)") }
        XCTAssertGreaterThanOrEqual(started.duration(to: .now), .seconds(1))
        XCTAssertLessThan(started.duration(to: .now), .seconds(10))
        await fulfillment(of: [closed], timeout: 1)
    }

    func testCancellationResolvesConcurrentReadAndWriteDuringHandshake() async throws {
        let listener = try loopbackListener()
        let ready = expectation(description: "listening")
        listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        listener.newConnectionHandler = { connection in
            connection.start(queue: DispatchQueue(label: "happy.test.stalled.peer"))
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in
                // Keep the peer alive without completing its TLS handshake.
                connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in connection.cancel() }
            }
        }
        listener.start(queue: DispatchQueue(label: "happy.test.stalled"))
        defer { listener.cancel() }
        await fulfillment(of: [ready], timeout: 3)
        let stream = try HTTPSBrowserStream.open(AgentOrigin("https://127.0.0.1:\(try XCTUnwrap(listener.port).rawValue)"), onClose: {})
        let read = Task { try? await stream.read(maximumBytes: 1024) }
        let write = Task { try? await stream.write(Data("secret".utf8)) }
        read.cancel()
        let data = await read.value
        let written: Void? = await write.value
        XCTAssertNil(data); XCTAssertNil(written)
        await stream.close()
    }

    func testStalledTLSHandshakeHasItsOwnDeadlineWithoutCallerCancellation() async throws {
        let listener = try loopbackListener()
        let ready = expectation(description: "stalled peer listening")
        let hello = expectation(description: "stalled peer got TLS handshake")
        listener.stateUpdateHandler = { if case .ready = $0 { ready.fulfill() } }
        listener.newConnectionHandler = { connection in
            connection.start(queue: DispatchQueue(label: "happy.test.deadline.peer"))
            connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in
                hello.fulfill()
                connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in connection.cancel() }
            }
        }
        listener.start(queue: DispatchQueue(label: "happy.test.deadline"))
        defer { listener.cancel() }
        await fulfillment(of: [ready], timeout: 3)
        let stream = try HTTPSBrowserStream.open(AgentOrigin("https://127.0.0.1:\(try XCTUnwrap(listener.port).rawValue)"), handshakeTimeout: 0.25, onClose: {})
        let started = ContinuousClock.now
        // SSE's initial header write and browser CONNECT use this same raw
        // stream without the ordinary HTTP request's outer timeout.
        async let read: Data? = try? stream.read(maximumBytes: 1024)
        do { try await stream.write(Data("GET /v0/events/stream HTTP/1.1\r\n\r\n".utf8)); XCTFail("stalled TLS accepted") }
        catch { XCTAssertEqual(error as? PairingError, .unavailable) }
        let received = await read
        XCTAssertNil(received)
        XCTAssertLessThan(started.duration(to: .now), .seconds(2))
        await fulfillment(of: [hello], timeout: 1)
        await stream.close()
    }

    #if os(macOS)
    func testUntrustedAndWrongHostnameCertificatesFailBeforeWritingBearer() async throws {
        // An ephemeral TLS fixture, with no keychain or system trust changes.
        let directory = TestScratch.directory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let configuration = directory.appendingPathComponent("openssl.cnf")
        try """
        [req]
        distinguished_name=dn
        x509_extensions=extensions
        prompt=no
        [dn]
        CN=localhost
        [extensions]
        subjectAltName=DNS:localhost,IP:127.0.0.1
        basicConstraints=critical,CA:TRUE
        keyUsage=digitalSignature,keyEncipherment,keyCertSign
        extendedKeyUsage=serverAuth
        """.write(to: configuration, atomically: true, encoding: .utf8)
        let certificate = directory.appendingPathComponent("cert.pem")
        let key = directory.appendingPathComponent("key.pem")
        func openssl(_ arguments: [String]) throws {
            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/openssl")
            process.arguments = arguments
            process.standardOutput = FileHandle.nullDevice; process.standardError = FileHandle.nullDevice
            try process.run(); process.waitUntilExit()
            XCTAssertEqual(process.terminationStatus, 0)
        }
        try openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-config", configuration.path, "-keyout", key.path, "-out", certificate.path])
        let der = directory.appendingPathComponent("cert.der")
        try openssl(["x509", "-in", certificate.path, "-outform", "der", "-out", der.path])
        let anchor = try XCTUnwrap(SecCertificateCreateWithData(nil, Data(contentsOf: der) as CFData))
        // Not `openssl s_server`: it looks up each client's address by name
        // before its handshake, seconds on a busy resolver, inside the
        // timed legs. This peer answers one request per connection.
        let server = directory.appendingPathComponent("server.py")
        try """
        import socket, ssl, sys
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(sys.argv[1], sys.argv[2])
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        listener.listen(8)
        print(listener.getsockname()[1], flush=True)
        while True:
            client, _ = listener.accept()
            client.settimeout(10)
            try:
                tls = context.wrap_socket(client, server_side=True)
                tls.recv(65536)
                tls.sendall(b"HTTP/1.0 200 ok\\r\\nContent-Length: 0\\r\\n\\r\\n")
                tls.close()
            except Exception:
                client.close()
        """.write(to: server, atomically: true, encoding: .utf8)
        let peer = Process(), output = Pipe()
        let exited = expectation(description: "TLS fixture exited")
        peer.terminationHandler = { _ in exited.fulfill() }
        peer.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        peer.arguments = ["-I", server.path, certificate.path, key.path]
        peer.standardOutput = output; peer.standardError = output
        try peer.run()
        // Async tests can resume on a different thread/run loop; a blocking
        // waitUntilExit after an await can miss Process's exit notification.
        defer { if peer.isRunning { peer.terminate() } }
        var text = ""
        while !text.contains("\n") {
            let bytes = output.fileHandleForReading.availableData
            guard !bytes.isEmpty else { return XCTFail("TLS fixture failed to start: \(text)") }
            text += String(decoding: bytes, as: UTF8.self)
        }

        let port = try XCTUnwrap(UInt16(text.trimmingCharacters(in: .whitespacesAndNewlines)), text)

        // Every leg dials the numeric loopback address: the timed legs never
        // wait on a name lookup. The certificate names 127.0.0.1 too, so
        // this one fails on trust alone.
        let untrusted = try HTTPSBrowserStream.open(AgentOrigin("https://127.0.0.1:\(port)"), onClose: {})
        let started = ContinuousClock.now
        do { try await untrusted.write(Data("secret-device-token".utf8)); XCTFail("untrusted certificate accepted") }
        catch { }
        XCTAssertLessThan(started.duration(to: .now), .seconds(5))
        await untrusted.close()

        // The wrapper's internal initializer lets this fixture trust only its
        // ephemeral root. Keep Network.framework's original hostname policy,
        // checked against `name` (the TLS server name) on 127.0.0.1.
        let verified = Verified()
        func anchored(_ name: String) -> HTTPSBrowserStream {
            let tls = NWProtocolTLS.Options()
            sec_protocol_options_set_tls_server_name(tls.securityProtocolOptions, name)
            sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { _, trust, complete in
                let trust = sec_trust_copy_ref(trust).takeRetainedValue()
                SecTrustSetAnchorCertificates(trust, [anchor] as CFArray)
                SecTrustSetAnchorCertificatesOnly(trust, true)
                let passed = SecTrustEvaluateWithError(trust, nil)
                verified.add(name, passed)
                complete(passed)
            }, DispatchQueue(label: "happy.test.tls.trust"))
            let connection = NWConnection(host: NWEndpoint.Host("127.0.0.1"), port: NWEndpoint.Port(rawValue: port)!, using: NWParameters(tls: tls, tcp: NWProtocolTCP.Options()))
            let stream = HTTPSBrowserStream(connection: connection, authority: "\(name):\(port)", onClose: {})
            connection.start(queue: DispatchQueue(label: "happy.test.tls.connection"))
            return stream
        }
        let wrongHost = anchored("wrong.invalid")
        let wrongStarted = ContinuousClock.now
        do { try await wrongHost.write(Data("secret-device-token".utf8)); XCTFail("wrong certificate hostname accepted") }
        catch { }
        XCTAssertLessThan(wrongStarted.duration(to: .now), .seconds(5))
        await wrongHost.close()
        // It reached the peer's certificate, trusted root and all, and failed there.
        XCTAssertEqual(verified.results, [Verified.Result(name: "wrong.invalid", passed: false)])

        let matchingHost = anchored("localhost")
        try await matchingHost.write(Data("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n".utf8))
        let response = try await matchingHost.read(maximumBytes: 8192)
        XCTAssertTrue(String(decoding: response, as: UTF8.self).hasPrefix("HTTP/1.0 200"))
        XCTAssertEqual(verified.results.last, Verified.Result(name: "localhost", passed: true))
        await matchingHost.close()
        peer.terminate()
        await fulfillment(of: [exited], timeout: 3)
    }
    #endif
}

/// What the fixture's verify block decided, for each TLS server name.
private final class Verified: @unchecked Sendable {
    struct Result: Equatable { var name: String; var passed: Bool }
    private let lock = NSLock()
    private var list: [Result] = []
    func add(_ name: String, _ passed: Bool) { lock.withLock { list.append(Result(name: name, passed: passed)) } }
    var results: [Result] { lock.withLock { list } }
}
#endif