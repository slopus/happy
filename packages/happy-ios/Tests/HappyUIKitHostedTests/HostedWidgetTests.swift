#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// The Widgets page over a whole connection, on a server that translates:
/// drawn in the app's language, again once a translation is finished, and
/// in the next language with the old one's cards held meanwhile.
@MainActor
final class HostedWidgetTests: XCTestCase {
    func testTheWidgetsPageSpeaksTheAppsLanguage() async throws {
        defer { AppLocalization.use(nil) }
        AppLocalization.use(await TranslationCatalog.load("de"))
        let server = WidgetTestServer()
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "widget-ui",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server })
        await account.agentConnections.setForeground(false)
        let connection = try await account.agentConnections.add(AgentConnectionCredentials(address: "widget-test", port: 1, deviceID: UUID().uuidString, deviceToken: "test-session"), name: "Test")
        let context = AppContext(account: account, variant: .development, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        addTeardownBlock { @MainActor [context] in
            await session.engine.stop()
            Session.forget(connection.id)
            try? await context.account.agentConnections.remove(connection.id)
        }
        await session.engine.start()
        let page = WidgetsViewController(session: session)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: page))
        defer { window.isHidden = true }
        func labels(_ view: UIView) -> [String] { ((view as? UILabel)?.text.map { [$0] } ?? []) + view.subviews.flatMap(labels) }
        func shows(_ text: String) async throws {
            for _ in 0..<160 {
                if labels(page.view).contains(text) { return }
                try await Task.sleep(for: .milliseconds(50))
            }
            XCTFail("never showed \(text): \(labels(page.view))")
        }
        try await shows("Deploys")
        try await shot(window, "widgets-de-pending")
        // The same version, finished.
        await server.finish("de")
        try await shows("Bereitstellungen")
        try await shot(window, "widgets-de")
        // Another language: the German card stays until the Japanese one comes.
        await server.finish("ja", saying: false)
        await server.hold()
        AppLocalization.use(await TranslationCatalog.load("ja"))
        for _ in 0..<100 where await !server.isHolding { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(labels(page.view).contains("Bereitstellungen"))
        await server.release()
        try await shows("デプロイ")
        try await shot(window, "widgets-ja")
    }

    private func shot(_ window: UIWindow, _ name: String) async throws {
        // The card is built off the main thread.
        try await Task.sleep(for: .milliseconds(400))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try image.pngData()?.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }
}

/// One widget at one version, in English until a language is finished.
private actor WidgetTestServer: AgentTransport {
    private static let words = ["de": ["Bereitstellungen", "Heute in Produktion", "3 Bereitstellungen heute"], "ja": ["デプロイ", "本日の本番環境", "今日のデプロイは3件"]]
    private var finished: Set<String> = []
    private var stream: AsyncThrowingStream<Data, Error>.Continuation?
    private var events = 1
    private var holds = false
    private var held: [CheckedContinuation<Void, Never>] = []

    func hold() { holds = true }
    var isHolding: Bool { !held.isEmpty }
    func release() {
        holds = false
        held.forEach { $0.resume() }
        held = []
    }

    func finish(_ language: String, saying: Bool = true) {
        finished.insert(language)
        guard saying else { return }
        events += 1
        stream?.yield(Data("id: cursor-\(events)\nevent: event\ndata: {\"type\":\"widget.translated\",\"payload\":{\"widgetId\":\"w1\",\"version\":\"v1\",\"language\":\"\(language)\"}}\n\n".utf8))
    }

    private func widget(_ language: String?) -> String {
        let ready = language.map(finished.contains) ?? false
        let words = (ready ? language.flatMap { Self.words[$0] } : nil) ?? ["Deploys", "In production today", "3 deploys today"]
        let translation = language.map { #","translation":{"language":"\#($0)","status":"\#(ready ? "ready" : "pending")"}"# } ?? ""
        return #"""
        {"id":"w1","name":"\#(words[0])","description":"\#(words[1])","version":"v1","images":[],"ownerAgentId":"a","createdAt":1,"updatedAt":1,
         "render":{"genuiRender":1,"compiler":"1.0.0","root":"card","elements":{"card":{"type":"box","props":{"gap":"blocks","role":"card"},"children":["text"]},
          "text":{"type":"text","props":{"spans":[{"text":"\#(words[2])"}]}}}}\#(translation)}
        """#
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        let health = #"{"ready":true,"capabilities":{"widgets":true,"widgetTranslations":true}}"#
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        if path == "/v0/health" { return ok(health) }
        if path == "/v0/bootstrap/desktop" {
            return ok(#"{"cursor":"cursor-1","health":\#(health),"projects":[],"workspaces":[],"surfaces":[],"bots":[],"tasks":[],"taskMemberships":[]}"#)
        }
        guard path.hasPrefix("/v0/widgets") else { return HTTP1Response(status: 404, body: Data("{}".utf8)) }
        let language = path.components(separatedBy: "?language=").dropFirst().first
        if holds { await withCheckedContinuation { held.append($0) } }
        return ok(path.hasPrefix("/v0/widgets/") ? widget(language) : #"{"widgets":[\#(widget(language))]}"#)
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        stream = continuation
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"cursor-1\",\"resumed\":false,\"gap\":false}\n\n".utf8))
        return HTTP1Stream(status: 200, body: body)
    }
    func reset() async {}
    func close() async { stream?.finish(); stream = nil }
}
#endif
