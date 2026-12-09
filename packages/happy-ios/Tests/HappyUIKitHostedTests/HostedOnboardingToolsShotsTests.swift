#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// A Happy Cloud server offering the plugins its onboarding's tools step
/// shows, their logos read from `HAPPY_LOGOS_DIR` (happy-cluster's
/// `crates/hc-plugins-*/assets/*.png`), GitHub connected or not.
private actor ToolsServer: AgentTransport {
    static let catalog = [
        ("github", "GitHub"), ("vercel", "Vercel"), ("cloudflare", "Cloudflare"), ("kubernetes", "Kubernetes"),
        ("app_store", "App Store Connect"), ("google_play", "Google Play"), ("browser_use", "Browser Use"), ("browserbase", "Browserbase"),
        ("revenuecat", "RevenueCat"), ("firecrawl", "Firecrawl"), ("grafana", "Grafana"), ("stripe", "Stripe"), ("mcp", "MCP"),
        ("google_search_console", "Google Search Console"),
    ]
    let githubActive: Bool

    init(githubActive: Bool) { self.githubActive = githubActive }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        let health = #"{"ready":true,"capabilities":{}}"#
        switch (method, path) {
        case ("GET", "/v0/health"): return ok(health)
        case ("GET", "/v0/bootstrap/desktop"):
            return ok(#"{"cursor":"c1","health":\#(health),"profile":{"userId":null},"userSettings":[],"projects":[],"workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],"surfaces":[]}"#)
        case ("GET", "/v0/plugins"):
            let plugins = Self.catalog.map { id, name in
                let description = id == "github" ? "Repositories, issues and pull requests." : ""
                let auth = id == "github" ? #"{"required":true,"methods":[{"id":"install","label":"Install the GitHub App","type":"oauth","scopes":["repo"]}]}"# : #"{"required":true,"methods":[]}"#
                return #"{"id":"\#(id)","name":"\#(name)","description":"\#(description)","version":"1","image":{"digest":"\#(id)","mime":"image/png","thumbhash":null},"tools":[],"auth":\#(auth)}"#
            }
            return ok(#"{"plugins":[\#(plugins.joined(separator: ","))]}"#)
        case ("GET", "/v0/plugins/installations"):
            let github = #"{"id":"i1","plugin":"github","pluginName":"GitHub","ordinal":1,"label":null,"status":"active","reason":null,"authMethod":"install","toolPrefix":"plugin_github_","image":null,"available":true}"#
            return ok(#"{"installations":[\#(githubActive ? github : "")]}"#)
        default: break
        }
        if method == "GET", path.hasPrefix("/v0/plugins/images/"), let dir = ProcessInfo.processInfo.environment["HAPPY_LOGOS_DIR"] {
            let id = String(path.dropFirst("/v0/plugins/images/".count))
            if let data = FileManager.default.contents(atPath: "\(dir)/\(id.replacingOccurrences(of: "_", with: "-")).png") {
                return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: data)
            }
        }
        return HTTP1Response(status: 404, body: Data(#"{"error":"Not here.","code":"not_found"}"#.utf8))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

private struct ToolsOffline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct ToolsNoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

private struct ToolsTimedOut: Error {}

/// Renders the tools step for review, only where `HAPPY_SHOTS_DIR` is set:
/// as it opens, scrolled to its end, and with GitHub connected.
@MainActor
final class HostedOnboardingToolsShotsTests: XCTestCase {
    func testShots() async throws {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { throw XCTSkip("renders only for review") }
        for connected in [false, true] {
            let (screen, window) = try await host(ToolsServer(githubActive: connected))
            try await Task.sleep(for: .seconds(2))
            window.layoutIfNeeded()
            try shot(window, "\(dir)/ios-plugins\(connected ? "-connected" : "").png")
            if !connected {
                let scroll = screen.scroll
                scroll.setContentOffset(CGPoint(x: 0, y: max(0, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)), animated: false)
                try await Task.sleep(for: .milliseconds(500))
                try shot(window, "\(dir)/ios-plugins-scrolled.png")
            }
            window.isHidden = true
        }
    }

    private func shot(_ window: UIWindow, _ path: String) throws {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: path))
    }

    private func host(_ server: ToolsServer) async throws -> (OnboardingPluginsViewController, UIWindow) {
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: ToolsOffline(), connector: ToolsNoSocket()
        )
        let added = try await controller.agentConnections.add(
            AgentConnectionCredentials(address: "acme.local", port: 7777, deviceID: "tools-shots-\(UUID().uuidString)", deviceToken: "t"), name: "Acme")
        addTeardownBlock { @MainActor in
            Session.forget(added.id)
            try? await controller.agentConnections.remove(added.id)
        }
        let context = AppContext(account: controller, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: added.id, context: context))
        let gate = OnboardingGate.Plugins(plugins: ToolsServer.catalog.map { .init(id: $0.0, name: $0.1, required: false, active: false) })
        let screen = OnboardingPluginsViewController(context: context, session: session, plugins: gate, optional: true)
        let navigation = OnboardingNavigationController(rootViewController: screen)
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in
            window.isHidden = true
            hostWindow?.makeKey()
        }
        navigation.progress.set(0.5, animated: false)
        window.layoutIfNeeded()
        _ = try await until { Self.count(OnboardingToolPill.self, in: screen.view) == 3 ? true : nil }
        return (screen, window)
    }

    private func until<T>(seconds: Double = 10, _ value: () async -> T?) async throws -> T {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline {
            if let found = await value() { return found }
            try await Task.sleep(for: .milliseconds(25))
        }
        throw ToolsTimedOut()
    }

    private static func count<T: UIView>(_ type: T.Type, in view: UIView) -> Int {
        (view is T ? 1 : 0) + view.subviews.reduce(0) { $0 + count(type, in: $1) }
    }
}
#endif
