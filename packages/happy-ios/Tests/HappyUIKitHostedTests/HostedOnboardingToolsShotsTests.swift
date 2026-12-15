#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// A Happy Cloud server offering the plugins its onboarding's tools step
/// shows, under happy-cluster's own ids, GitHub connected or not. It
/// serves no logo: the step's are the app's own.
private actor ToolsServer: AgentTransport {
    static let catalog = [
        ("github", "GitHub"), ("vercel", "Vercel"), ("cloudflare", "Cloudflare"), ("kubernetes", "Kubernetes"),
        ("app_store", "App Store Connect"), ("google_play", "Google Play"), ("browser_use", "Browser Use"), ("browserbase", "Browserbase"),
        ("revenuecat", "RevenueCat"), ("firecrawl", "Firecrawl"), ("grafana", "Grafana"), ("stripe", "Stripe"), ("mcp", "Remote MCP"),
        ("search_console", "Google Search Console"), ("gitlab", "GitLab"), ("telegram", "Telegram"),
        ("linear", "Linear"), ("sentry", "Sentry"), ("notion", "Notion"), ("slack", "Slack"), ("figma", "Figma"), ("posthog", "PostHog"),
    ]
    let githubActive: Bool
    /// The catalog never answers while the test looks: the step before it does.
    let stalls: Bool

    init(githubActive: Bool, stalls: Bool = false) {
        self.githubActive = githubActive
        self.stalls = stalls
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        let health = #"{"ready":true,"capabilities":{}}"#
        if stalls, path.hasPrefix("/v0/plugins") {
            try await Task.sleep(for: .seconds(20))
            throw URLError(.timedOut)
        }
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

/// The tools step over a stand-in server, and its pictures for review.
@MainActor
final class HostedOnboardingToolsShotsTests: XCTestCase {
    /// Renders the step only where `HAPPY_SHOTS_DIR` is set, light and
    /// dark: as it opens, with GitHub connected, scrolled to the tool
    /// cards, and scrolled to its end. `HAPPY_SHOTS_NAME` names the device
    /// in each file.
    func testShots() async throws {
        let environment = ProcessInfo.processInfo.environment
        guard let dir = environment["HAPPY_SHOTS_DIR"] else { throw XCTSkip("renders only for review") }
        let device = environment["HAPPY_SHOTS_NAME"] ?? "ios"
        for style in [UIUserInterfaceStyle.light, .dark] {
            let theme = style == .dark ? "dark" : "light"
            for connected in [false, true] {
                let (screen, window) = try await host(ToolsServer(githubActive: connected))
                window.overrideUserInterfaceStyle = style
                try await Task.sleep(for: .seconds(2))
                window.layoutIfNeeded()
                try await shot(window, "\(dir)/\(device)-\(theme)-\(connected ? "2-github-connected" : "1-nothing-connected").png")
                if !connected {
                    let scroll = screen.scroll
                    let end = max(0, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)
                    // The first tool card's top, a little under the bar.
                    let card = try XCTUnwrap(Self.first(OnboardingToolCard.self, in: screen.view))
                    let top = card.convert(card.bounds, to: scroll).minY - window.safeAreaInsets.top - 72
                    scroll.setContentOffset(CGPoint(x: 0, y: min(end, max(0, top))), animated: false)
                    try await Task.sleep(for: .milliseconds(500))
                    try await shot(window, "\(dir)/\(device)-\(theme)-3-scrolled-to-tools.png")
                    scroll.setContentOffset(CGPoint(x: 0, y: end), animated: false)
                    try await Task.sleep(for: .milliseconds(500))
                    try await shot(window, "\(dir)/\(device)-\(theme)-4-scrolled-to-end.png")
                }
                window.isHidden = true
            }
        }
    }

    /// The step is the title alone over GitHub's card and the tool cards;
    /// only Connect is the card's button, and connected it stays where it
    /// is, off, saying so, while Set up later, the surface's opaque pill at the bottom,
    /// turns into Continue, Skip stays in the bar and nothing in the card
    /// moves.
    func testTheStepIsGitHubsCardOverTheToolCards() async throws {
        let (open, openWindow) = try await host(ToolsServer(githubActive: false))
        openWindow.layoutIfNeeded()
        XCTAssertEqual(open.bodyLabel.string, "", "the title alone")
        let card = try XCTUnwrap(Self.first(OnboardingGitHubCard.self, in: open.view))
        XCTAssertEqual(card.name.string, "GitHub")
        XCTAssertEqual(card.pitch.string, "Let your agents ship")
        XCTAssertEqual(card.pitch.frame.minX, card.name.frame.minX, "under the name, beside the picture")
        XCTAssertEqual(card.pitch.frame.minY, card.name.frame.maxY, accuracy: 0.5)
        XCTAssertEqual(card.name.frame.minY - card.picture.frame.minY, card.picture.frame.maxY - card.pitch.frame.maxY, accuracy: 0.5, "the two centred on the picture")
        XCTAssertEqual(card.connect.title, "Connect")
        XCTAssertEqual(card.connect.accessibilityLabel, "Connect GitHub")
        XCTAssertEqual(card.connect.accessibilityIdentifier, "onboarding-plugin-github")
        XCTAssertTrue(card.connect.isEnabled)
        XCTAssertFalse(open.primary.isHidden)
        XCTAssertEqual(open.primary.title, "Set up later", "no Continue until a tool is connected")
        XCTAssertEqual(open.primary.colors, OnboardingPluginsViewController.later, "not the main action's colour")
        XCTAssertEqual(open.secondary?.isHidden, false, "Skip, in the bar")
        XCTAssertEqual(open.navigationItem.rightBarButtonItem?.title, "Skip")
        let fade = try XCTUnwrap(open.scroll.layer.mask as? CAGradientLayer, "a fade at the foot")
        XCTAssertEqual(fade.locations?.first, 0)
        XCTAssertEqual(try XCTUnwrap(fade.locations?.dropFirst().first?.doubleValue), Double(1 - (1 - open.primary.frame.midY / open.scroll.bounds.height) * 1.3), accuracy: 0.000_001,
                       "whole down to a little over the action")
        XCTAssertEqual((fade.colors as? [CGColor])?.first?.alpha, 1, "nothing fades under the bar")
        XCTAssertEqual(try XCTUnwrap((fade.colors as? [CGColor])?.last?.alpha), 0.25, accuracy: 0.0001)
        XCTAssertEqual(open.primary.colors?.fill.light.alpha, 1, "opaque")
        let cards = Self.all(OnboardingToolCard.self, in: open.view)
        XCTAssertEqual(cards.map(\.group), [.ship, .apps, .more])
        XCTAssertEqual(cards.map(\.logos.count), [5, 5, 5])
        XCTAssertEqual(cards.map(\.pitch.string), ["Manage your\ndeployments", "Send apps for review\nand view analytics", "And more with our\nlibrary of 20+ plugins"])
        for tool in cards {
            XCTAssertLessThanOrEqual(tool.pitch.sizeThatFits(CGSize(width: tool.pitch.bounds.width, height: .greatestFiniteMagnitude)).height, 2 * tool.pitch.lineHeight + 0.5,
                                     "\(tool.group): two lines, never a third")
            XCTAssertEqual(tool.frame.width, card.frame.width)
        }
        XCTAssertEqual(cards[0].frame.minY - card.frame.maxY, 16)
        XCTAssertEqual(cards[1].frame.minY - cards[0].frame.maxY, 16)
        let before = [card.frame, card.connect.frame, card.picture.frame, card.name.frame, card.pitch.frame] + cards.map(\.frame)
        openWindow.isHidden = true

        let (connected, window) = try await host(ToolsServer(githubActive: true))
        _ = try await until { connected.primary.title == "Continue" ? true : nil }
        window.layoutIfNeeded()
        let done = try XCTUnwrap(Self.first(OnboardingGitHubCard.self, in: connected.view))
        XCTAssertEqual(done.connect.title, "Connected")
        XCTAssertEqual(done.connect.accessibilityLabel, "GitHub, Connected")
        XCTAssertFalse(done.connect.isEnabled, "connected, the pill is no longer a target")
        XCTAssertNotNil(done.connect.icon)
        XCTAssertEqual(connected.primary.title, "Continue")
        XCTAssertNil(connected.primary.colors, "the main action's colour")
        XCTAssertEqual(connected.secondary?.isHidden, false, "Skip stays in the bar, connected or not")
        XCTAssertEqual(connected.navigationItem.rightBarButtonItem?.title, "Skip", "never ⋯ in its place")
        XCTAssertEqual([done.frame, done.connect.frame, done.picture.frame, done.name.frame, done.pitch.frame] + Self.all(OnboardingToolCard.self, in: connected.view).map(\.frame), before,
                       "connected, nothing moves")
    }

    /// The step's list is the app's own: before the catalog answers, and
    /// on a gate that names no plugin, GitHub's card and the three tool
    /// cards are there, every logo the app's own, none a target yet. The
    /// catalog arriving moves nothing and fetches no logo the app ships.
    func testTheToolsAndTheirLogosAreThereBeforeTheCatalogAnswers() async throws {
        for (id, _) in OnboardingGate.Plugins.shipped {
            XCTAssertEqual(OnboardingToolLogos.image(id)?.size, CGSize(width: 224, height: 224), "\(id) ships its logo")
        }
        XCTAssertNil(OnboardingToolLogos.image("linear"), "any other plugin's comes from the server")
        func targets(_ card: OnboardingToolCard) -> [UIControl] {
            Self.all(UIControl.self, in: card).filter { $0.accessibilityIdentifier?.hasPrefix("onboarding-tool-") == true }
        }
        let ids = [["vercel", "cloudflare", "kubernetes", "grafana", "gitlab"], ["app_store", "google_play", "revenuecat", "stripe", "search_console"],
                   ["browser_use", "firecrawl", "telegram", "browserbase", "mcp"]]

        // A gate that names nothing, and a catalog that has said nothing: the list is the app's own.
        let (first, firstWindow) = try await host(ToolsServer(githubActive: false, stalls: true), loaded: false, gate: OnboardingGate.Plugins())
        firstWindow.layoutIfNeeded()
        let card = try XCTUnwrap(Self.first(OnboardingGitHubCard.self, in: first.view), "GitHub's card is there whatever the server has said")
        XCTAssertEqual(card.name.string, "GitHub")
        XCTAssertTrue(card.connect.isEnabled)
        XCTAssertEqual(Self.all(UIActivityIndicatorView.self, in: first.view).filter(\.isAnimating).count, 0, "nothing to wait for")
        XCTAssertTrue(card.picture.image === OnboardingToolLogos.image("github"))
        let cards = Self.all(OnboardingToolCard.self, in: first.view)
        XCTAssertEqual(cards.map(\.group), [.ship, .apps, .more])
        for (tool, ids) in zip(cards, ids) {
            XCTAssertEqual(tool.logos.map { $0.image.map(ObjectIdentifier.init) }, ids.map { OnboardingToolLogos.image($0).map(ObjectIdentifier.init) }, "\(tool.group)")
            XCTAssertEqual(targets(tool).map(\.isEnabled), [false, false, false, false, false], "nothing to open until the catalog knows it")
        }
        XCTAssertEqual(targets(cards[1]).map(\.accessibilityLabel), ["App Store Connect", "Google Play", "RevenueCat", "Stripe", "Google Search Console"])
        XCTAssertEqual(cards[2].pitch.string, "And more with our\nlibrary of plugins", "no count before the catalog")
        let before = [card.frame, card.connect.frame] + cards.map(\.frame) + cards.flatMap { $0.logos.map(\.frame) }
        firstWindow.isHidden = true

        let (read, window) = try await host(ToolsServer(githubActive: false), gate: OnboardingGate.Plugins())
        window.layoutIfNeeded()
        let readCard = try XCTUnwrap(Self.first(OnboardingGitHubCard.self, in: read.view))
        let readCards = Self.all(OnboardingToolCard.self, in: read.view)
        XCTAssertEqual([readCard.frame, readCard.connect.frame] + readCards.map(\.frame) + readCards.flatMap { $0.logos.map(\.frame) }, before, "the catalog arriving moves nothing")
        XCTAssertTrue(readCard.picture.image === OnboardingToolLogos.image("github"))
        for (tool, ids) in zip(readCards, ids) {
            XCTAssertEqual(tool.logos.map { $0.image.map(ObjectIdentifier.init) }, ids.map { OnboardingToolLogos.image($0).map(ObjectIdentifier.init) }, "\(tool.group): still the app's own")
            XCTAssertEqual(targets(tool).map(\.isEnabled), [true, true, true, true, true])
        }
    }

    /// The window as the app draws it. With `HAPPY_SHOTS_SCREEN` set, the
    /// simulator's own picture instead, which draws glass truly: the test
    /// leaves `<path>.ready` and waits for whoever watches for it to take
    /// the picture (`xcrun simctl io <udid> screenshot <path>`) and remove it.
    private func shot(_ window: UIWindow, _ path: String) async throws {
        if ProcessInfo.processInfo.environment["HAPPY_SHOTS_SCREEN"] != nil {
            let ready = path + ".ready"
            XCTAssertTrue(FileManager.default.createFile(atPath: ready, contents: nil))
            _ = try await until(seconds: 30) { FileManager.default.fileExists(atPath: ready) ? nil : true }
            return
        }
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: path))
    }

    /// The step in a window over `server`, its catalog read (the last
    /// card counts it) unless `loaded` is false.
    private func host(_ server: ToolsServer, loaded: Bool = true, gate: OnboardingGate.Plugins? = nil) async throws -> (OnboardingPluginsViewController, UIWindow) {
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
        let gate = gate ?? OnboardingGate.Plugins(plugins: ToolsServer.catalog.map { .init(id: $0.0, name: $0.1, required: false, active: false) })
        let screen = OnboardingPluginsViewController(context: context, session: session, plugins: gate, optional: true)
        let navigation = OnboardingNavigationController(rootViewController: screen, context: context)
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in
            window.isHidden = true
            hostWindow?.makeKey()
        }
        window.layoutIfNeeded()
        _ = try await until { Self.count(OnboardingToolCard.self, in: screen.view) == 3 ? true : nil }
        if loaded { _ = try await until { Self.all(OnboardingToolCard.self, in: screen.view).last?.pitch.string.contains("20+") == true ? true : nil } }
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

    private static func all<T: UIView>(_ type: T.Type, in view: UIView) -> [T] {
        (view as? T).map { [$0] } ?? view.subviews.flatMap { all(type, in: $0) }
    }

    private static func first<T: UIView>(_ type: T.Type, in view: UIView) -> T? {
        if let found = view as? T { return found }
        for child in view.subviews { if let found = first(type, in: child) { return found } }
        return nil
    }
}
#endif
