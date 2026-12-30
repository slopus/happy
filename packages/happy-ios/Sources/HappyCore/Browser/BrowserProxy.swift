#if canImport(Network)
import Foundation
import Network
import OSLog

/// One authenticated loopback listener per page capability. WKWebView's native
/// CONNECT support preserves the page's real origin, TLS and WebSocket protocol.
public actor BrowserProxy {
    public enum Scope: Sendable {
        case artifact(ArtifactSource, version: Int, authority: BrowserPolicy.Authority, workspaceID: String?)
        case space(id: String, version: Int, preview: Bool, authority: BrowserPolicy.Authority, workspaceID: String?)
        case workspace(id: String)
        /// A page opened from an agent's chat: the network its commands
        /// run in, read again when the computer stops serving it.
        case agent(BrowserAgentNetwork)
        /// A live artifact's page at its URL: every tunnel goes through the
        /// artifact's own proxy, whose daemon decides what it may reach.
        /// No data bridge: its `/api/*` is the site's own.
        case liveArtifact(id: String)
        /// A vault's artifact entry: its own files and nothing else, no
        /// data bridge and no network beyond them.
        case vaultArtifact(surfaceId: String, entryId: String, version: Int, authority: BrowserPolicy.Authority)

        /// A widget's web page: `document` at the origin's root, the page API
        /// under `/api/v1/`, and nothing else anywhere.
        case widget(id: String, document: Data, authority: BrowserPolicy.Authority)

        /// Only the page's private origin reaches the authenticated file/API
        /// bridge. Other destinations use its separately resolved network.
        fileprivate func files(for authority: BrowserPolicy.Authority, vaults: BrowserFiles.VaultBase) -> BrowserFiles? {
            switch self {
            case .artifact(let source, let version, let allowed, _) where allowed == authority:
                .artifact(source, version: version)
            case .space(let id, let version, let preview, let allowed, _) where allowed == authority:
                .space(id: id, version: version, preview: preview)
            case .vaultArtifact(let surfaceId, let entryId, let version, let allowed) where allowed == authority:
                .vault(vaults, surfaceId: surfaceId, entryId: entryId, version: version)
            case .widget(let id, _, let allowed) where allowed == authority: .widget(id: id)
            default: nil
            }
        }
    }
    public nonisolated let username = UUID().uuidString
    public nonisolated let password = UUID().uuidString
    /// Why tunnels to each host were refused, for the screen to say.
    public nonisolated let refusals = BrowserRefusals()
    private let client: AgentClient
    private let scope: Scope
    private let upstream: BrowserConnectionPool
    private static let logger = Logger(subsystem: "app.happy", category: "BrowserProxy")
    private let queue = DispatchQueue(label: "app.happy.browser", qos: .userInitiated)
    private var listener: NWListener?
    private var ready: CheckedContinuation<UInt16, Error>?
    /// The listener's port, once it had one.
    private var port: UInt16?
    private var stopped = false
    private var reviving: Task<UInt16, Error>?
    private var jobs: [UUID: (Task<Void, Never>, NetworkBrowserStream)] = [:]

    public init(client: AgentClient, scope: Scope) {
        self.client = client; self.scope = scope
        self.upstream = BrowserConnectionPool(transport: client.transport)
    }

    public func start() async throws -> UInt16 {
        guard listener == nil else { throw BrowserError.unavailable }
        return try await withTaskCancellationHandler { try await listen() } onCancel: { Task { await self.stop() } }
    }

    /// The port it listens on, listening again first where it no longer
    /// does: iOS takes a suspended app's listener away, and a page behind
    /// one fails for good. Always a new port then, as another app may have
    /// taken the old one meanwhile: the page must be told (`BrowserPage.revive`).
    /// Connections already open are left alone.
    /// `anew`: whatever the old one says.
    public func revive(anew: Bool = false) async throws -> UInt16 {
        if let reviving { return try await reviving.value }
        let task = Task { () throws -> UInt16 in
            if !anew, let port, listener?.state == .ready, await Self.answers(port) { return port }
            guard !stopped else { throw CancellationError() }
            listener?.cancel(); listener = nil
            return try await listen()
        }
        reviving = task
        defer { reviving = nil }
        return try await task.value
    }

    /// Whether a connection to the phone's own `port` opens. The system
    /// may have taken the socket with the listener none the wiser.
    private nonisolated static func answers(_ port: UInt16) async -> Bool {
        guard let port = NWEndpoint.Port(rawValue: port) else { return false }
        do {
            let connection = try await BrowserDirect.connect(.ipv4(.loopback), port, timeout: .seconds(1))
            connection.cancel()
            return true
        } catch { return false }
    }

    /// What the system does to a suspended app's listener. For tests.
    func dropped() { listener?.cancel() }

    private func listen() async throws -> UInt16 {
        guard !stopped else { throw CancellationError() }
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
        let listener = try NWListener(using: parameters)
        self.listener = listener
        listener.newConnectionHandler = { [weak self] connection in
            Task { await self?.accept(connection) }
        }
        listener.stateUpdateHandler = { [weak self, weak listener] state in
            Task { if let listener { await self?.state(state, of: listener) } }
        }
        return try await withCheckedThrowingContinuation { continuation in
            ready = continuation
            listener.start(queue: queue)
        }
    }

    private func state(_ state: NWListener.State, of changed: NWListener) {
        // One replaced since has nothing to say.
        guard changed === listener else { return }
        switch state {
        case .ready:
            if let port = changed.port?.rawValue { self.port = port; ready?.resume(returning: port); ready = nil }
        case .failed(let error), .waiting(let error): ready?.resume(throwing: error); ready = nil
        case .cancelled: ready?.resume(throwing: CancellationError()); ready = nil
        default: break
        }
    }

    public func stop() async {
        stopped = true
        listener?.cancel(); listener = nil
        ready?.resume(throwing: CancellationError()); ready = nil
        for (task, stream) in jobs.values { task.cancel(); stream.connection.cancel() }
        jobs.removeAll()
        await upstream.stop()
    }

    private func accept(_ connection: NWConnection) {
        guard listener != nil, jobs.count < 64 else { connection.cancel(); return }
        let stream = NetworkBrowserStream(connection)
        connection.start(queue: queue)
        let id = UUID()
        let authorization = "Basic " + Data("\(username):\(password)".utf8).base64EncodedString()
        let client = client, scope = scope, upstream = upstream, refusals = refusals
        let task = Task { [weak self] in
            do { try await Self.serve(stream, client: client, scope: scope, authorization: authorization, upstream: upstream, refusals: refusals) }
            catch { /* A cancelled tab or connection ends only its own stream. */ }
            await stream.close()
            await self?.finished(id)
        }
        jobs[id] = (task, stream)
    }

    private func finished(_ id: UUID) { jobs[id] = nil }

    private nonisolated static func serve(_ local: NetworkBrowserStream, client: AgentClient, scope: Scope, authorization: String, upstream: BrowserConnectionPool, refusals: BrowserRefusals) async throws {
        var opaqueTunnel = false
        var target: BrowserPolicy.Authority?
        do {
            let (head, rest) = try await BrowserRelay.head(local)
            guard head.value("proxy-authorization") == authorization else {
                try await local.write(Data("HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"Happy\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8))
                return
            }
            let parts = head.line.split(separator: " ")
            guard parts.count == 3, parts[0] == "CONNECT", parts[2] == "HTTP/1.1",
                  let url = URL(string: "http://\(parts[1])"), url.path.isEmpty, url.query == nil,
                  let authority = BrowserPolicy.Authority(url: url) else { throw BrowserError.forbidden }
            target = authority
            if let files = scope.files(for: authority, vaults: client.cluster ? .cluster : .daemon) {
                try await local.write(Data("HTTP/1.1 200 Connection Established\r\n\r\n".utf8))
                // CONNECT cannot already contain an HTTP request from WebKit.
                guard rest.isEmpty else { throw BrowserError.malformed }
                let request = try await BrowserRelay.head(local)
                try BrowserPolicy.checkArtifactOrigin(request.0, authority: authority)
                if case .widget(_, let document, _) = scope {
                    // One GET of the page, and no socket.
                    if request.0.line == "GET / HTTP/1.1" { return try await writeResponse(widgetPage(document), to: local) }
                    guard request.0.value("upgrade") == nil else { throw BrowserError.forbidden }
                }
                try await artifact(local, client: client, upstream: upstream, files: files, initial: request)
            } else {
                var network: BrowserNetwork
                switch scope {
                case .artifact(_, _, _, let workspace), .space(_, _, _, _, let workspace):
                    guard let workspace else { throw BrowserError.unavailable }
                    network = .workspace(workspace)
                case .liveArtifact(let id): network = .artifact(id)
                case .workspace(let workspace): network = .workspace(workspace)
                case .agent(let agent): network = try await agent.current()
                case .vaultArtifact, .widget: throw BrowserError.unavailable
                }
                // Even public CDNs, redirects and WebSockets are resolved and
                // connected by the computer, unless the network carries only
                // its loopback (`BrowserDestinations`): then the phone dials
                // the rest. A loopback alias is the computer's own loopback.
                let loopback = BrowserPolicy.Loopback.target(authority)
                let agent: BrowserAgentNetwork? = if case .agent(let agent) = scope, case .network = network { agent } else { nil }
                let remote: any BrowserStream
                if let agent, try await !agent.tunnels(authority) { remote = try await BrowserDirect.open(authority) }
                else {
                    do { remote = try await client.browserTunnel(network, target: loopback ?? authority) }
                    catch let error as BrowserError where agent?.isStale(error) == true {
                        // The computer no longer serves that network: the agent's is read again, once.
                        guard let agent else { throw error }
                        await agent.forget(network)
                        network = try await agent.current()
                        remote = try await client.browserTunnel(network, target: loopback ?? authority)
                    } catch BrowserError.outsideNetwork where agent != nil {
                        // A network that carries only its loopback though its lookup didn't say.
                        guard let agent, await agent.refused(authority) else { throw BrowserError.outsideNetwork }
                        remote = try await BrowserDirect.open(authority)
                    }
                }
                do {
                    try await local.write(Data("HTTP/1.1 200 Connection Established\r\n\r\n".utf8))
                    opaqueTunnel = true
                    if let loopback {
                        try await BrowserRelay.loopback(local, remote, initial: rest, alias: authority.host, host: loopback.literal)
                    } else {
                        if !rest.isEmpty { try await remote.write(rest) }
                        try await BrowserRelay.duplex(local, remote)
                    }
                } catch { await remote.close(); throw error }
            }
        } catch {
            if !Task.isCancelled, !(error is CancellationError) {
                let failure = BrowserFailure(error)
                logger.error("Browser proxy failure: \(failure.code, privacy: .public), status \(failure.status)")
                // Never append another HTTP response to a partial body, SSE
                // stream, or an established opaque TLS/WebSocket tunnel.
                if case BrowserProxyFailure.responseStarted = error {} else if !opaqueTunnel {
                    if let target { refusals.record(BrowserProxyRefusal(status: failure.status, code: failure.code), for: target) }
                    try? await local.write(failure.data)
                } else if error as? BrowserError == .computeGone, let target {
                    // An open tunnel (a dev server's socket) closed for the compute: told, never answered.
                    refusals.record(BrowserProxyRefusal(status: failure.status, code: failure.code), for: target)
                }
            }
            throw error
        }
    }

    private nonisolated static func artifact(_ local: any BrowserStream, client: AgentClient, upstream: BrowserConnectionPool, files: BrowserFiles, initial: (BrowserHTTPHead, Data)) async throws {
        let (head, initialBody) = initial
        // Exactly one framed request per exclusive lease. No pipelining and no
        // automatic retries: a failed write may already have reached the daemon.
        let (request, body) = try await BrowserRelay.requestBody(head, initial: initialBody, stream: local)
        let parts = request.line.split(separator: " ")
        let api = files.bridges && parts.count == 3 && parts[1].hasPrefix("/api/") && request.value("upgrade") == nil
        let credential = try await client.transport.bearer(client.token)
        _ = try request.filesRequest(files, credential: credential, keepAlive: api)
        let start = ConnectionMetrics.uptime()
        let metrics = client.metrics
        let lease: BrowserConnectionPool.Lease
        do { lease = try await upstream.take(reusing: api) }
        catch is CancellationError { throw CancellationError() }
        catch {
            metrics?.request(.browser, status: nil, duration: ConnectionMetrics.uptime() - start)
            throw BrowserProxyFailure.upstream(error)
        }
        let remote = lease.stream
        var responseStarted = false
        var answered = false
        do {
            let translated = try request.filesRequest(files, credential: credential, keepAlive: api, authority: remote.authority)
            try await remote.write(translated.data)
            if !body.isEmpty { try await remote.write(body) }
            // Responses are never buffered: status, duplicates, chunk framing,
            // binary bodies and SSE are relayed exactly, with no body timeout.
            var (response, bytes) = try await BrowserRelay.head(remote)
            var interimCount = 0
            while let status = Int(response.line.split(separator: " ").dropFirst().first ?? ""),
                  (100..<200).contains(status), status != 101 {
                interimCount += 1
                guard interimCount <= 8 else { throw BrowserError.malformed }
                responseStarted = true
                try await writeResponse(response.data, to: local)
                (response, bytes) = try await BrowserRelay.head(remote, initial: bytes)
            }
            metrics?.request(.browser, status: Int(response.line.split(separator: " ").dropFirst().first ?? ""), duration: ConnectionMetrics.uptime() - start)
            answered = true
            let outgoing = response.artifactResponse()
            if response.line.split(separator: " ").dropFirst().first == "101" {
                responseStarted = true
                try await writeResponse(outgoing.data, to: local)
                if !bytes.isEmpty { try await writeResponse(bytes, to: local) }
                try await BrowserRelay.duplex(local, remote)
                await upstream.release(lease, reusable: false)
            } else {
                let framing = try BrowserResponseBody(head: response, method: String(parts[0]))
                let initialBytes = bytes
                responseStarted = true
                try await writeResponse(outgoing.data, to: local)
                // Watch disconnect concurrently so an EventSource stops upstream
                // when the page closes, even while it has no events to send.
                let reusable = try await withThrowingTaskGroup(of: Bool.self) { group in
                    group.addTask {
                        var frame = framing
                        try frame.append(initialBytes)
                        if !initialBytes.isEmpty { try await writeResponse(initialBytes, to: local) }
                        while !frame.finished {
                            let data = try await remote.read(maximumBytes: 65536)
                            if data.isEmpty { try frame.end(); return false }
                            try frame.append(data)
                            try await writeResponse(data, to: local)
                        }
                        return frame.reusable
                    }
                    group.addTask { _ = try? await local.read(maximumBytes: 1); return false }
                    defer { group.cancelAll() }
                    let reuse: Bool
                    do { reuse = try await group.next() ?? false }
                    catch { await local.close(); await remote.close(); throw error }
                    await local.close()
                    if !reuse { await remote.close() }
                    return reuse
                }
                await upstream.release(lease, reusable: api && reusable)
            }
        } catch {
            await upstream.release(lease, reusable: false)
            if !answered, !(error is CancellationError) { metrics?.request(.browser, status: nil, duration: ConnectionMetrics.uptime() - start) }
            if error is CancellationError { throw error }
            if case BrowserProxyFailure.responseStarted = error { throw error }
            let failure = BrowserProxyFailure.upstream(error)
            throw responseStarted ? BrowserProxyFailure.responseStarted(failure) : failure
        }
    }

    /// The page's own policy says the same; this holds one that has none.
    static let widgetPolicy = "default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' data: blob:; style-src 'self' 'unsafe-inline' data: blob:; img-src 'self' data: blob:; font-src data: blob:; media-src data: blob:; connect-src 'self' data: blob:; worker-src blob:; form-action 'none'; base-uri 'self'; frame-src 'none'; object-src 'none'"

    private nonisolated static func widgetPage(_ document: Data) -> Data {
        BrowserHTTPHead(line: "HTTP/1.1 200 OK", fields: [
            ("Content-Type", "text/html; charset=utf-8"), ("Content-Length", "\(document.count)"), ("Cache-Control", "no-store"),
            ("Content-Security-Policy", widgetPolicy), ("X-DNS-Prefetch-Control", "off"), ("Referrer-Policy", "no-referrer"), ("Connection", "close"),
        ]).data + document
    }

    private nonisolated static func writeResponse(_ bytes: Data, to local: any BrowserStream) async throws {
        do { try await local.write(bytes) }
        catch { throw BrowserProxyFailure.responseStarted(error) }
    }
}

/// A destination the phone dials itself, for a network that carries only
/// its computer's loopback (`BrowserDestinations.loopback`): plain TCP,
/// whatever the page speaks over it (TLS stays the page's own).
enum BrowserDirect {
    static func open(_ authority: BrowserPolicy.Authority, timeout: Duration = .seconds(20)) async throws -> any BrowserStream {
        guard let port = NWEndpoint.Port(rawValue: authority.port) else { throw BrowserError.forbidden }
        let host = NWEndpoint.Host(authority.host)
        if isPhone(host) { throw BrowserError.forbidden }
        let connection: NWConnection
        do { connection = try await connect(host, port, timeout: timeout) } catch {
            // The phone's own network couldn't reach it: as a server that isn't answering.
            if error is CancellationError || error as? BrowserError == .timeout { throw error }
            throw BrowserError.upstream(502)
        }
        // A name that resolved to the phone itself.
        if case .hostPort(let remote, _)? = connection.currentPath?.remoteEndpoint, isPhone(remote) {
            connection.cancel()
            throw BrowserError.forbidden
        }
        return NetworkBrowserStream(connection)
    }

    /// A TCP connection, open.
    static func connect(_ host: NWEndpoint.Host, _ port: NWEndpoint.Port, timeout: Duration) async throws -> NWConnection {
        let connection = NWConnection(host: host, port: port, using: .tcp)
        let opened = Opening()
        connection.stateUpdateHandler = { state in
            switch state {
            case .ready: opened.finish(nil)
            case .failed(let error), .waiting(let error): opened.finish(error)
            case .cancelled: opened.finish(CancellationError())
            default: break
            }
        }
        connection.start(queue: DispatchQueue(label: "happy.browser.direct"))
        do {
            try await withThrowingTaskGroup(of: Void.self) { group in
                group.addTask { try await opened.wait() }
                group.addTask { try await Task.sleep(for: timeout); throw BrowserError.timeout }
                defer { group.cancelAll() }
                try await group.next()
            }
        } catch {
            connection.cancel()
            throw error
        }
        connection.stateUpdateHandler = nil
        return connection
    }

    /// The phone's own machine (its loopback, `0.0.0.0`): never a page's, whose loopback is the computer's.
    static func isPhone(_ host: NWEndpoint.Host) -> Bool {
        func own(_ address: IPv4Address) -> Bool { address.isLoopback || address == .any }
        switch host {
        case .ipv4(let address): return own(address)
        case .ipv6(let address): return address.isLoopback || address == .any || address.asIPv4.map(own) == true
        default: return false
        }
    }

    private final class Opening: @unchecked Sendable {
        private let lock = NSLock()
        private var result: Result<Void, any Error>?
        private var waiter: CheckedContinuation<Void, any Error>?

        func finish(_ error: (any Error)?) {
            let waiter: CheckedContinuation<Void, any Error>? = lock.withLock {
                guard result == nil else { return nil }
                result = error.map { .failure($0) } ?? .success(())
                defer { self.waiter = nil }
                return self.waiter
            }
            waiter?.resume(with: error.map { .failure($0) } ?? .success(()))
        }

        func wait() async throws {
            try await withTaskCancellationHandler {
                try await withCheckedThrowingContinuation { continuation in
                    let done: Result<Void, any Error>? = lock.withLock {
                        if result == nil { waiter = continuation }
                        return result
                    }
                    if let done { continuation.resume(with: done) }
                }
            } onCancel: { finish(CancellationError()) }
        }
    }
}

/// Network.framework owns the socket; async reads and writes have bounded buffers.
final class NetworkBrowserStream: BrowserStream, @unchecked Sendable {
    let connection: NWConnection
    init(_ connection: NWConnection) { self.connection = connection }
    func read(maximumBytes: Int) async throws -> Data {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                connection.receive(minimumIncompleteLength: 1, maximumLength: maximumBytes) { data, _, _, error in
                    if let error { continuation.resume(throwing: error) }
                    else { continuation.resume(returning: data ?? Data()) }
                }
            }
        } onCancel: { connection.cancel() }
    }
    func write(_ data: Data) async throws {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                connection.send(content: data, completion: .contentProcessed { error in
                    if let error { continuation.resume(throwing: error) }
                    else { continuation.resume() }
                })
            }
        } onCancel: { connection.cancel() }
    }
    func close() async { connection.cancel() }
}
#endif
