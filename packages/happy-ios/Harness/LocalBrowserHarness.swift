#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import Network
import UIKit

/// The personal browser over a real daemon on this Mac, reached through
/// its Unix socket instead of Tailcat (`-screen localBrowser -socket
/// /tmp/hab/agent/server.sock`, the token read from `-tokenFile`, by
/// default `token` beside the socket). A simulator app is a process on
/// the Mac, so it can open the socket. Everything above the stream is the
/// app's own: `AgentClient`'s routes and uploads framed by
/// `AgentHTTPTransport`'s HTTP/1.1 exchange, and the viewer stream by
/// `PersonalBrowserSocket`. Only the Tailcat flow is swapped for the
/// socket. What the daemon says of the browser, read from
/// `GET /v0/browser` twice a second, and whether the hidden key input is
/// secure, are listed in `local-browser-harness-log` for the UI tests.
@MainActor
final class LocalBrowserHarness {
    private let log = UILabel()
    private var watch: Task<Void, Never>?

    init(window: UIWindow, arguments: [String]) {
        let socket = Self.value("-socket", arguments) ?? "/tmp/hab/agent/server.sock"
        let tokenFile = Self.value("-tokenFile", arguments) ?? (socket as NSString).deletingLastPathComponent + "/token"
        let token = (try? String(contentsOfFile: tokenFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let client = AgentClient(transport: LocalSocketTransport(path: socket), token: token)
        let service = CountedBrowserService(client)
        let settings = UIViewController()
        settings.title = "Settings"
        settings.view.backgroundColor = .systemGroupedBackground
        let navigation = UINavigationController(rootViewController: settings)
        // Back from the browser, as from the app's Settings: a way in again.
        let reopen = UIButton(configuration: .filled(), primaryAction: UIAction(title: "Open Personal Browser") { [weak navigation] _ in
            navigation?.pushViewController(PersonalBrowserViewController(service: service, name: "iPhone"), animated: true)
        })
        reopen.accessibilityIdentifier = "local-browser-reopen"
        reopen.translatesAutoresizingMaskIntoConstraints = false
        settings.view.addSubview(reopen)
        NSLayoutConstraint.activate([
            reopen.centerXAnchor.constraint(equalTo: settings.view.centerXAnchor),
            reopen.centerYAnchor.constraint(equalTo: settings.view.centerYAnchor),
        ])
        HeaderBar.apply(to: navigation.navigationBar)
        navigation.pushViewController(PersonalBrowserViewController(service: service, name: "iPhone"), animated: false)
        window.rootViewController = navigation
        log.accessibilityIdentifier = "local-browser-harness-log"
        log.numberOfLines = 0
        log.font = .monospacedSystemFont(ofSize: 6, weight: .regular)
        log.alpha = 0.02
        log.isUserInteractionEnabled = false
        log.frame = CGRect(x: 4, y: 60, width: 220, height: 60)
        window.addSubview(log)
        watch = Task { [weak self, weak window] in
            while !Task.isCancelled {
                let said = await Self.said(client)
                guard let self, let window else { return }
                self.log.text = said + " secure=\(Self.secure(in: window)) " + service.counts.line
                window.bringSubviewToFront(self.log)
                try? await Task.sleep(for: .milliseconds(500))
            }
        }
    }

    private static func value(_ name: String, _ arguments: [String]) -> String? {
        arguments.firstIndex(of: name).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
    }

    /// The browser in a line: its active tab's title and address, and who is attached.
    private static func said(_ client: AgentClient) async -> String {
        guard let response = try? await client.send("GET", "/v0/browser"),
              let json = try? JSONValue.decode(response.body), let state = json["browser"].flatMap(PersonalBrowserState.init(json:)) else { return "browser=?" }
        let tab = state.activeTab
        let viewers = state.viewers.map { "\($0.name ?? "?")\($0.controlling ? "*" : "")" }.joined(separator: ",")
        return "status=\(state.status?.rawValue ?? "?") title=\(tab?.title ?? "") url=\(tab.map { $0.url.removingPercentEncoding ?? $0.url } ?? "") viewers=\(viewers) prompts=\(state.prompts.count)"
    }

    private static func secure(in view: UIView) -> Bool {
        if let input = view as? PersonalBrowserKeyInput { return input.isFirstResponder && input.isSecureTextEntry }
        return view.subviews.contains { secure(in: $0) }
    }
}

/// The app's client as the screen's service, with the viewer stream's
/// frames and acks counted on their way for the log.
final class CountedBrowserService: PersonalBrowserService {
    let client: AgentClient
    let counts = Counts()

    init(_ client: AgentClient) { self.client = client }

    func attachPersonalBrowser(name: String) async throws -> any PersonalBrowserChannel {
        Counted(base: try await client.attachPersonalBrowser(name: name), counts: counts)
    }

    func personalBrowser(_ route: PersonalBrowserRoute) async throws -> PersonalBrowserState? { try await client.personalBrowser(route) }

    func uploadToPersonalBrowser(name: String, data: Data) async throws -> String { try await client.uploadToPersonalBrowser(name: name, data: data) }

    final class Counts: @unchecked Sendable {
        private let lock = NSLock()
        private var frames = 0
        private var acks = 0
        private var last = ""

        func frame(_ packet: Data) {
            let header = try? PersonalBrowserFrame.decode(packet).header
            lock.withLock {
                frames += 1
                if let header { last = "#\(header.frameId) \(header.viewportWidth)x\(header.viewportHeight)" }
            }
        }

        func sent(_ text: Data) {
            guard String(decoding: text, as: UTF8.self).contains("\"ack\"") else { return }
            lock.withLock { acks += 1 }
        }

        var line: String { lock.withLock { "frames=\(frames) acks=\(acks) last=\(last)" } }
    }

    private struct Counted: PersonalBrowserChannel {
        let base: any PersonalBrowserChannel
        let counts: Counts

        func receive() async throws -> PersonalBrowserSocketMessage? {
            let message = try await base.receive()
            if case .binary(let packet) = message { counts.frame(packet) }
            return message
        }

        func send(text: Data) async throws {
            counts.sent(text)
            try await base.send(text: text)
        }

        func close() async { await base.close() }
    }
}

/// `AgentTransport` over a Unix socket: each request on a new connection,
/// through `AgentHTTPTransport`'s own exchange.
final class LocalSocketTransport: AgentTransport {
    let path: String
    /// Only its HTTP/1.1 exchange is used; it never opens a flow of its own.
    private let http = AgentHTTPTransport(port: 0, publicUrl: "https://localhost") { _, _ in throw PairingError.unavailable }

    init(path: String) { self.path = path }

    func browserConnection() async throws -> any BrowserStream { try await LocalSocketStream.open(path) }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        try await http.exchange(method: method, path: path, credential: credential, body: body, headers: headers, idle: nil, sent: nil) {
            try await LocalSocketStream.open(self.path)
        }
    }

    func close() async {}
}

/// A Unix socket connection as a `BrowserStream`.
final class LocalSocketStream: BrowserStream, @unchecked Sendable {
    private let connection: NWConnection
    private static let queue = DispatchQueue(label: "local-browser-socket")

    var authority: String { "localhost" }

    private init(_ connection: NWConnection) { self.connection = connection }

    static func open(_ path: String) async throws -> LocalSocketStream {
        let connection = NWConnection(to: .unix(path: path), using: .tcp)
        let once = Once()
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready: if once.take() { done.resume() }
                case .failed(let error), .waiting(let error):
                    connection.cancel()
                    if once.take() { done.resume(throwing: error) }
                case .cancelled: if once.take() { done.resume(throwing: CancellationError()) }
                default: break
                }
            }
            connection.start(queue: queue)
        }
        return LocalSocketStream(connection)
    }

    func read(maximumBytes: Int) async throws -> Data {
        try await withCheckedThrowingContinuation { done in
            connection.receive(minimumIncompleteLength: 1, maximumLength: maximumBytes) { data, _, complete, error in
                if let data, !data.isEmpty { done.resume(returning: data) }
                else if let error, !complete { done.resume(throwing: error) }
                else { done.resume(returning: Data()) }
            }
        }
    }

    func write(_ data: Data) async throws {
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
            connection.send(content: data, completion: .contentProcessed { error in
                if let error { done.resume(throwing: error) } else { done.resume() }
            })
        }
    }

    func close() async { connection.cancel() }

    private final class Once: @unchecked Sendable {
        private let lock = NSLock()
        private var taken = false
        func take() -> Bool { lock.withLock { defer { taken = true }; return !taken } }
    }
}
#endif
