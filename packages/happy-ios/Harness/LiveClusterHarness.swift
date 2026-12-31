#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import Network
import UIKit

/// A happy-cluster on this Mac's loopback, reached over plain HTTP: the
/// onboarding gym's stack, for checking a feature end to end against a real
/// server before any deployment has it. Requests go to `base` whatever
/// origin the connection names; the bearer is the signed-in transport's.
/// The gym's API on loopback, dialled once ready.
private enum LoopbackStream {
    private final class Once: @unchecked Sendable {
        private let lock = NSLock()
        private var continuation: CheckedContinuation<Void, Error>?
        init(_ continuation: CheckedContinuation<Void, Error>) { self.continuation = continuation }
        func finish(_ error: Error?) {
            lock.lock(); let waiting = continuation; continuation = nil; lock.unlock()
            if let error { waiting?.resume(throwing: error) } else { waiting?.resume() }
        }
    }

    static func open(host: String, port: NWEndpoint.Port) async throws -> any BrowserStream {
        let connection = NWConnection(host: NWEndpoint.Host(host), port: port, using: .tcp)
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            let once = Once(continuation)
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready: once.finish(nil)
                case .failed(let error), .waiting(let error): connection.cancel(); once.finish(error)
                default: break
                }
            }
            connection.start(queue: DispatchQueue(label: "live.loopback"))
        }
        connection.stateUpdateHandler = nil
        return NetworkBrowserStream(connection)
    }
}

private final class LoopbackTransport: AgentTransport, @unchecked Sendable {
    let base: URL
    private let session: URLSession

    init(base: URL) {
        self.base = base
        let configuration = URLSessionConfiguration.ephemeral
        configuration.connectionProxyDictionary = [:]
        configuration.timeoutIntervalForRequest = 600
        session = URLSession(configuration: configuration)
    }

    private func request(_ method: String, _ path: String, credential: String, body: Data?, headers: [String: String]) -> URLRequest {
        var request = URLRequest(url: URL(string: base.absoluteString + path)!)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if body != nil, headers["Content-Type"] == nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        return request
    }

    private static func headers(_ response: URLResponse) -> (Int, [String: String]) {
        let http = response as? HTTPURLResponse
        var headers: [String: String] = [:]
        for (name, value) in http?.allHeaderFields ?? [:] { headers[String(describing: name).lowercased()] = String(describing: value) }
        return (http?.statusCode ?? 0, headers)
    }

    /// The gym's API over plain loopback TCP, as a cloud server's edge is
    /// over TLS: what a Space's or an artifact's page reads its files on.
    func browserConnection() async throws -> any BrowserStream {
        guard let host = base.host, let port = base.port.flatMap({ NWEndpoint.Port(rawValue: UInt16($0)) }) else { throw PairingError.unavailable }
        return try await LoopbackStream.open(host: host, port: port)
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        let (data, response) = try await session.data(for: request(method, path, credential: credential, body: body, headers: headers))
        let (status, headers) = Self.headers(response)
        return HTTP1Response(status: status, headers: headers, body: data)
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        var request = request("GET", path, credential: credential, body: nil, headers: headers)
        request.timeoutInterval = 24 * 3600
        let (bytes, response) = try await session.bytes(for: request)
        let (status, heads) = Self.headers(response)
        let body = AsyncThrowingStream<Data, Error> { continuation in
            let reader = Task {
                do {
                    var chunk = Data()
                    for try await byte in bytes {
                        chunk.append(byte)
                        if byte == 10 { continuation.yield(chunk); chunk.removeAll(keepingCapacity: true) }
                    }
                    if !chunk.isEmpty { continuation.yield(chunk) }
                    continuation.finish()
                } catch { continuation.finish(throwing: error) }
            }
            continuation.onTermination = { _ in reader.cancel() }
        }
        return HTTP1Stream(status: status, headers: heads, body: body)
    }

    func close() async {}
}

/// `-keep`'s sign-in record, which has no token in it, in a file.
private final class KeptCredentials: AgentConnectionCredentialStore, @unchecked Sendable {
    private let lock = NSLock()
    private let file: URL
    init(_ directory: URL) { file = directory.appendingPathComponent("credentials.json") }

    private func read() -> [String: AgentConnectionCredentials] {
        (try? JSONDecoder().decode([String: AgentConnectionCredentials].self, from: Data(contentsOf: file))) ?? [:]
    }
    private func change(_ change: (inout [String: AgentConnectionCredentials]) -> Void) throws {
        try lock.withLock {
            var values = read()
            change(&values)
            try JSONEncoder().encode(values).write(to: file, options: .atomic)
        }
    }
    func all() throws -> [String: AgentConnectionCredentials] { lock.withLock { read() } }
    func save(_ credentials: AgentConnectionCredentials, id: String) throws { try change { $0[id] = credentials } }
    func remove(id: String) throws { try change { $0[id] = nil } }
}

/// The app as it is, signed in to a local happy-cluster
/// (`-screen live -api http://127.0.0.1:<port> -token <access token> -user <userId>`):
/// `AppCoordinator` in the harness's window over that server, so every
/// screen talks to the real routes and events. The token comes from the
/// gym's dev sign-in; it is never stored. An `https://localhost:<port>`
/// address is reached as Happy Cloud is, through `CloudHTTPPool`.
///
/// With `-keep` the connection keeps its ID between launches, so the app
/// opens from what it kept: launched again with the server stopped, it is
/// the app offline. The same `-user` finds it.
@MainActor
final class LiveClusterHarness {
    private var account: AccountController?
    private var coordinator: AppCoordinator?

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private static func value(_ name: String, _ arguments: [String]) -> String? {
        arguments.firstIndex(of: name).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        guard let api = Self.value("-api", arguments).flatMap(URL.init(string:)), let token = Self.value("-token", arguments) else { return }
        // Over TLS, the transport Happy Cloud's servers have, its pool included; the simulator must trust the certificate.
        // A new one for each connection, as the app makes them: a closed pool stays closed.
        let loopback = LoopbackTransport(base: api)
        if api.scheme == "https", (try? AgentOrigin(api.absoluteString)) == nil { return NSLog("live harness: not an origin: %@", api.absoluteString) }
        let transport: @Sendable () -> any AgentTransport = {
            guard api.scheme == "https", let cloud = try? AgentHTTPTransport(cloudOrigin: api.absoluteString) else { return loopback }
            return cloud
        }
        var kept: URL?
        if arguments.contains("-keep") {
            let directory = URL.applicationSupportDirectory.appendingPathComponent("live-harness", isDirectory: true)
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            kept = directory
        }
        let credentials: any AgentConnectionCredentialStore = if let kept { KeptCredentials(kept) } else { InMemoryAgentConnectionCredentialStore() }
        let dark = arguments.contains("-dark")
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/live",
            credentialStore: InMemoryCredentialStore(), storeDirectory: kept,
            agentConnectionCredentialStore: credentials, agentTransport: { _ in transport() },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            // Each account's own setting, as picked in Appearance: the coordinator applies it over the window's style.
            localSettingsFactory: { _ in InMemoryKeyValueStore(dark ? ["themePreference": "dark"] : [:]) }
        )
        self.account = account
        // As the app names this phone, so what it sends and the tools it registers are one device's.
        account.agentConnections.environment = UserEnvironmentSource(deviceId: { "live-harness" }, current: { .current(kind: .phone) })
        // As the app holds its stream a while in the background.
        account.agentConnections.streamHold = { expired in
            await MainActor.run { () -> (@Sendable () async -> Void)? in
                let task = UIApplication.shared.beginBackgroundTask(withName: "live.events") { expired() }
                guard task != .invalid else { return nil }
                return { await UIApplication.shared.endBackgroundTask(task) }
            }
        }
        do {
            // Happy Cloud's own backend is happy-cluster: the server is named as a
            // cloud server is, so the app offers what it offers there (messaging).
            let server = HappyCloud.server(named: "gym")
            _ = try await account.agentConnections.addServer(AgentOrigin(server),
                signIn: ServerSignInRecord(method: HappyCloud.method(server: server), grant: OAuthGrant(clientId: "happy"), userId: Self.value("-user", arguments)),
                access: OAuthAccess(token: token, expiresAt: nil), name: Self.value("-name", arguments) ?? "Gym")
            let coordinator = AppCoordinator(window: window, context: AppContext(account: account, variant: .development, version: "live"))
            self.coordinator = coordinator
            coordinator.start()
            // As the app's scene delegate says it.
            for (name, active) in [(UIApplication.didBecomeActiveNotification, true), (UIApplication.didEnterBackgroundNotification, false)] {
                NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak coordinator] _ in
                    MainActor.assumeIsolated { coordinator?.appStateChanged(active: active) }
                }
            }
            if let link = Self.value("-link", arguments).flatMap(URL.init(string:)) {
                try? await Task.sleep(for: .seconds(3))
                _ = coordinator.open(link)
            }
        } catch {
            NSLog("live harness: %@", String(describing: error))
        }
    }
}
#endif
