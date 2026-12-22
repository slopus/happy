#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// A Happy Cloud server offering every AI provider the onboarding's AI
/// step lists: ChatGPT with two accounts, Claude with one, the rest none.
/// `failing`: its provider list answers 500, as a server that can't be
/// reached for it.
private actor InferenceServer: AgentTransport {
    let failing: Bool
    private(set) var asked: [String] = []
    init(failing: Bool = false) { self.failing = failing }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        let health = #"{"ready":true,"capabilities":{}}"#
        asked.append("\(method) \(path)")
        switch (method, path) {
        case ("GET", "/v0/cloud/providers") where failing:
            return HTTP1Response(status: 500, body: Data(#"{"error":"Down.","code":"internal"}"#.utf8))
        case ("GET", "/v0/health"): return ok(health)
        case ("GET", "/v0/bootstrap/desktop"):
            return ok(#"{"cursor":"c1","health":\#(health),"profile":{"userId":null},"userSettings":[],"projects":[],"workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],"surfaces":[]}"#)
        case ("GET", "/v0/cloud/providers"):
            return ok(#"""
            {"providers":[
              {"id":"private","name":"Personal","scope":"private","source":"tenant","vendors":["codex","anthropic"],"models":[],"credentialCount":3,
               "credentials":[{"id":"k1","vendor":"codex","kind":"oauth","label":null,"enabled":true,"state":"ready"},
                              {"id":"k2","vendor":"openai","kind":"api_key","label":null,"enabled":true,"state":"ready"},
                              {"id":"k3","vendor":"anthropic","kind":"api_key","label":null,"enabled":true,"state":"ready"}]}
            ],"capabilities":{"apiKeys":true,"claudeSetupToken":true,"codexSignIn":true,"claudeSignIn":false}}
            """#)
        case ("GET", "/v0/config"): return ok(#"{"providers":{}}"#)
        case ("GET", "/v0/provider-clis/codex"):
            return ok(#"{"providerCli":{"signIn":{"methods":["device","browser"],"loopback":{"host":"127.0.0.1","ports":[1455],"path":"/auth/callback"}},"operation":null}}"#)
        default: return HTTP1Response(status: 404, body: Data(#"{"error":"Not here.","code":"not_found"}"#.utf8))
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

private struct InferenceOffline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct InferenceNoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

private struct InferenceTimedOut: Error {}

/// Renders the AI step for review, only where `HAPPY_SHOTS_DIR` is set:
/// light and dark, its rows and xAI's sheet.
@MainActor
final class HostedOnboardingInferenceShotsTests: XCTestCase {
    func testShots() async throws {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { throw XCTSkip("renders only for review") }
        for style in [UIUserInterfaceStyle.light, .dark] {
            let name = style == .dark ? "dark" : "light"
            let (screen, window) = try await host(style)
            try shot(window, "\(dir)/ios-ai-\(name).png")
            let scroll = screen.scroll
            scroll.setContentOffset(CGPoint(x: 0, y: max(0, scroll.contentSize.height + scroll.adjustedContentInset.bottom - scroll.bounds.height)), animated: false)
            try await Task.sleep(for: .milliseconds(500))
            try shot(window, "\(dir)/ios-ai-scrolled-\(name).png")
            screen.open(.xai)
            try await Task.sleep(for: .seconds(1.5))
            try shot(window, "\(dir)/ios-ai-xai-sheet-\(name).png")
            screen.dismiss(animated: false)
            window.isHidden = true
        }
    }

    /// Each provider's sheet in each of its ways (Bedrock's two kinds of
    /// key too), for review where `HAPPY_SHOTS_DIR` is set.
    func testProviderSheetShots() async throws {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] else { throw XCTSkip("renders only for review") }
        let (screen, window) = try await host(.light)
        for (provider, way, aws, name) in Self.sheetStates {
            let sheet = try await sheet(provider, over: screen)
            try await pick(sheet, way: way, aws: aws)
            try shot(window, "\(dir)/ios-sheet-\(name).png")
            await withCheckedContinuation { done in screen.dismiss(animated: false) { done.resume() } }
        }
    }

    /// No save line, and Connect with (and Bedrock's Sign in with) only as
    /// wide as its options: every segment the widest one's, at its label's
    /// leading edge.
    func testProviderSheetsWaysAreTight() async throws {
        let (screen, _) = try await host(.light)
        for (provider, way, aws, name) in Self.sheetStates {
            let sheet = try await sheet(provider, over: screen)
            try await pick(sheet, way: way, aws: aws)
            XCTAssertNil(Self.find(in: sheet.view, "provider-sheet-save"), name)
            XCTAssertNil(Self.find(in: sheet.view, "provider-sheet-save-switch"), name)
            for id in ["provider-sheet-ways", "provider-sheet-sign-with"] {
                guard let control = Self.find(in: sheet.view, id) as? UISegmentedControl, !(control.superview?.isHidden ?? true) else { continue }
                let frame = control.convert(control.bounds, to: sheet.view)
                XCTAssertLessThan(frame.width, sheet.view.bounds.width - 40, "\(name) \(id)")
                XCTAssertEqual(frame.minX, 20, "\(name) \(id)")
                let widths = (0..<control.numberOfSegments).map { control.widthForSegment(at: $0) }
                XCTAssertTrue(widths.allSatisfy { $0 == 0 }, "\(name) \(id): equal widths, \(widths)")
                XCTAssertFalse(control.apportionsSegmentWidthsByContent, "\(name) \(id)")
                let widest = (0..<control.numberOfSegments).compactMap { control.titleForSegment(at: $0) }
                    .map { ($0 as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: 13, weight: .medium)]).width }.max() ?? 0
                XCTAssertGreaterThanOrEqual(frame.width / CGFloat(control.numberOfSegments), widest, "\(name) \(id)")
            }
            await withCheckedContinuation { done in screen.dismiss(animated: false) { done.resume() } }
        }
    }

    /// The rows come before the server's list, every provider the app
    /// knows, and stay so while that list can't be read; it is asked
    /// again, and `/v0/provider-clis` never is for the rows.
    func testRowsShowWithoutTheServersList() async throws {
        let server = InferenceServer(failing: true)
        let (screen, _) = try await host(.light, server: server, settled: false)
        XCTAssertEqual(screen.providerRows.map(\.provider), ProviderRow.Provider.allCases)
        XCTAssertEqual(screen.providerRows.first { $0.provider == .chatGPT }?.ways, [.plan, .key])
        XCTAssertEqual(screen.providerRows.first { $0.provider == .claude }?.ways, [.token, .key])
        _ = try await until { await server.asked.filter { $0 == "GET /v0/cloud/providers" }.count >= 2 ? true : nil }
        XCTAssertEqual(screen.providerRows.map(\.provider), ProviderRow.Provider.allCases)
        let asked = await server.asked
        XCTAssertFalse(asked.contains { $0.hasPrefix("GET /v0/provider-clis") }, "\(asked)")
    }

    private static let sheetStates: [(ProviderRow.Provider, ProviderRow.Way, Bool, String)] = [
        (.chatGPT, .plan, false, "chatgpt-plan"), (.chatGPT, .key, false, "chatgpt-key"),
        (.claude, .token, false, "claude-token"), (.claude, .key, false, "claude-key"),
        (.xai, .key, false, "xai"),
        (.bedrock, .key, false, "bedrock-key"), (.bedrock, .key, true, "bedrock-aws"),
        (.custom, .endpoint, false, "custom"),
    ]

    private func sheet(_ provider: ProviderRow.Provider, over screen: OnboardingInferenceViewController) async throws -> OnboardingProviderSheetViewController {
        screen.open(provider)
        let sheet = try await until { screen.presentedViewController as? OnboardingProviderSheetViewController }
        _ = try await until { sheet.transitionCoordinator == nil && sheet.view.window != nil ? true : nil }
        return sheet
    }

    /// The way picked as a tap picks it, then the sheet left to settle.
    private func pick(_ sheet: OnboardingProviderSheetViewController, way: ProviderRow.Way, aws: Bool) async throws {
        if let ways = Self.find(in: sheet.view, "provider-sheet-ways") as? UISegmentedControl, ways.numberOfSegments > 1 {
            let index = way == .plan || way == .token ? 0 : 1
            if ways.selectedSegmentIndex != index { ways.selectedSegmentIndex = index; ways.sendActions(for: .valueChanged) }
        }
        if aws, let sign = Self.find(in: sheet.view, "provider-sheet-sign-with") as? UISegmentedControl {
            sign.selectedSegmentIndex = 1
            sign.sendActions(for: .valueChanged)
        }
        try await Task.sleep(for: .milliseconds(600))
        sheet.view.window?.layoutIfNeeded()
    }

    private static func find(in view: UIView, _ identifier: String) -> UIView? {
        if view.accessibilityIdentifier == identifier { return view }
        for child in view.subviews { if let found = find(in: child, identifier) { return found } }
        return nil
    }

    private func shot(_ window: UIWindow, _ path: String) throws {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: path))
    }

    private func host(_ style: UIUserInterfaceStyle, server: InferenceServer = InferenceServer(),
                      settled: Bool = true) async throws -> (OnboardingInferenceViewController, UIWindow) {
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: InferenceOffline(), connector: InferenceNoSocket()
        )
        let added = try await controller.agentConnections.add(
            AgentConnectionCredentials(address: "acme.local", port: 7777, deviceID: "inference-shots-\(UUID().uuidString)", deviceToken: "t"), name: "Acme")
        addTeardownBlock { @MainActor in
            Session.forget(added.id)
            try? await controller.agentConnections.remove(added.id)
        }
        let context = AppContext(account: controller, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: added.id, context: context))
        let screen = OnboardingInferenceViewController(context: context, session: session, handle: "acme", optional: true)
        let navigation = OnboardingNavigationController(rootViewController: screen, context: context)
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        window.overrideUserInterfaceStyle = style
        addTeardownBlock { @MainActor in
            window.isHidden = true
            hostWindow?.makeKey()
        }
        window.layoutIfNeeded()
        guard settled else { return (screen, window) }
        // The server's list read: its accounts on the rows.
        _ = try await until { screen.providerRows.contains { $0.accounts > 0 } ? true : nil }
        try await Task.sleep(for: .seconds(1))
        window.layoutIfNeeded()
        return (screen, window)
    }

    private func until<T>(seconds: Double = 10, _ value: () async -> T?) async throws -> T {
        let deadline = Date().addingTimeInterval(seconds)
        while Date() < deadline {
            if let found = await value() { return found }
            try await Task.sleep(for: .milliseconds(25))
        }
        throw InferenceTimedOut()
    }
}
#endif
