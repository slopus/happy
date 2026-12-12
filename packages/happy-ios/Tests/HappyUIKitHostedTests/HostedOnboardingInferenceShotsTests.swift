#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// A Happy Cloud server offering every AI provider the onboarding's AI
/// step lists: ChatGPT with two accounts, Claude with one, the rest none.
private actor InferenceServer: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        let health = #"{"ready":true,"capabilities":{}}"#
        switch (method, path) {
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

    private func shot(_ window: UIWindow, _ path: String) throws {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        try XCTUnwrap(image.pngData()).write(to: URL(fileURLWithPath: path))
    }

    private func host(_ style: UIUserInterfaceStyle) async throws -> (OnboardingInferenceViewController, UIWindow) {
        let server = InferenceServer()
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
        let screen = OnboardingInferenceViewController(context: context, session: session, handle: "acme", optional: true, refresh: {})
        let navigation = OnboardingNavigationController(rootViewController: screen)
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        window.overrideUserInterfaceStyle = style
        addTeardownBlock { @MainActor in
            window.isHidden = true
            hostWindow?.makeKey()
        }
        navigation.progress.set(0.5, animated: false)
        window.layoutIfNeeded()
        _ = try await until { screen.providerRows.count == ProviderRow.Provider.allCases.count ? true : nil }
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
