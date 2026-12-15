#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyLayout
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

private struct Offline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct NoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A Happy Cloud server with every kind of group the picker sections by:
/// two ChatGPT subscription connections, an OpenAI key, a Grok key, a
/// custom endpoint, and two plugins' providers, Happy (seven models) and
/// Acme, each with its own logo. `acmeAdded` puts Acme's models in the
/// configuration, as the server does once some are picked.
private struct NeverCame: Error {}

private actor PluginProvidersServer: AgentTransport {
    let acmeAdded: Bool
    let logos: [String: Data]
    private(set) var picks: [JSONValue] = []

    init(acmeAdded: Bool, logos: [String: Data]) {
        self.acmeAdded = acmeAdded
        self.logos = logos
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        try answer(method: method, path: path, body: body)
    }

    func send(method: String, path: String, credential: String, body: Data, upload: Bool, sent: @escaping @Sendable (Int) -> Void) async throws -> HTTP1Response {
        sent(body.count)
        return try answer(method: method, path: path, body: body)
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}

    private func answer(method: String, path: String, body: Data?) throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { .init(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        if path.hasPrefix("/v0/plugins/images/"), let logo = logos[String(path.dropFirst("/v0/plugins/images/".count))] {
            return .init(status: 200, headers: ["content-type": "image/png"], body: logo)
        }
        switch (method, path) {
        case ("GET", "/v0/permissions"):
            return .init(status: 200, body: try JSONEncoder().encode(["granted": ["providers.own", "providers.manage", "content.write", "config.manage"]]))
        case ("GET", "/v0/config"):
            return ok(PluginProvidersFixture.config(acmeAdded: acmeAdded))
        case ("GET", "/v0/cloud/providers"):
            return ok(PluginProvidersFixture.listing(acmeAdded: acmeAdded))
        case ("PUT", "/v0/cloud/providers/plugins/acme-inference"):
            let picked = try JSONValue.decode(body ?? Data())
            picks.append(picked)
            return ok(#"{"provider":\#(PluginProvidersFixture.acme(modelIds: picked["modelIds"]?.arrayValue?.compactMap(\.stringValue) ?? []))}"#)
        case ("GET", "/v0/bootstrap/desktop"):
            return ok(#"{"cursor":"c","projects":[],"workspaces":[]}"#)
        default:
            break
        }
        if path.hasSuffix("/bootstrap") {
            return ok(#"""
            {"agent":{"id":"plugins","workspaceId":"w","status":"idle"},"pending":[],
             "mode":{"providerId":"happy-inference","modelId":"happy-inference/openai/gpt-6.3-astra","effort":"high","serviceTier":null,"permissionMode":"auto"}}
            """#)
        }
        if path.contains("/messages?") { return ok(#"{"hasMore":false,"runs":[]}"#) }
        return .init(status: 404, headers: ["content-type": "application/json"], body: Data(#"{"error":"Not found.","code":"not_found"}"#.utf8))
    }
}

/// What the server sends for the fixture, Android's word for word.
enum PluginProvidersFixture {
    static let happyModels: [(id: String, name: String)] = [
        ("happy-inference/openai/gpt-6.3-astra", "GPT-6.3 Astra"),
        ("happy-inference/openai/gpt-6.2-sol", "GPT-6.2 Sol"),
        ("happy-inference/openai/gpt-6.1-terra", "GPT-6.1 Terra"),
        ("happy-inference/google/gemini-4-neon", "Gemini 4 Neon"),
        ("happy-inference/xai/grok-4.7", "Grok 4.7"),
        ("happy-inference/moonshotai/kimi-k3.1-pro", "Kimi K3.1 Pro"),
        ("happy-inference/deepseek/deepseek-v5", "DeepSeek V5"),
    ]
    static let acmeModels: [(id: String, name: String)] = [
        ("acme-inference/acme/rocket-2", "Acme Rocket 2"),
        ("acme-inference/acme/anvil-mini", "Acme Anvil Mini"),
        ("acme-inference/acme/turbo", "Acme Turbo"),
    ]
    static let acmePicked = ["acme-inference/acme/rocket-2", "acme-inference/acme/anvil-mini"]
    /// Any ThumbHash: the placeholder until the logo is read.
    static let thumbhash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"
    static func image(_ digest: String) -> String { #"{"digest":"\#(digest)","mime":"image/png","thumbhash":"\#(thumbhash)"}"# }
    static let happyGroup = #"{"id":"plugin:happy","name":"Happy","kind":"plugin","image":\#(image("fixture-happy-logo"))}"#
    static let acmeGroup = #"{"id":"plugin:acme","name":"Acme","kind":"plugin","image":\#(image("fixture-acme-logo"))}"#
    static let chatGPT = #"{"id":"subscription:chatgpt","name":"ChatGPT","kind":"subscription"}"#

    static func definitions(_ models: [(id: String, name: String)], efforts: String = #"["low","medium","high"]"#) -> [String] {
        models.map { #""\#($0.id)":{"name":"\#($0.name)","efforts":\#($0.id.hasSuffix("gemini-4-neon") ? #"["auto"]"# : efforts),"defaultEffort":"\#($0.id.hasSuffix("gemini-4-neon") ? "auto" : "high")","contextWindow":\#($0.id.hasSuffix("gemini-4-neon") ? 1_048_576 : 400_000)}"# }
    }

    static func references(_ ids: [String]) -> String { "[" + ids.map { #"{"id":"\#($0)","enabled":true}"# }.joined(separator: ",") + "]" }

    static func config(acmeAdded: Bool) -> String {
        let models = definitions([("openai/gpt-6.3-astra", "GPT-6.3 Astra"), ("openai/gpt-6.2-sol", "GPT-6.2 Sol"), ("openai/gpt-6.1-terra", "GPT-6.1 Terra"), ("xai/grok-4.7", "Grok 4.7")])
            + [#""river-ai/moonshotai/Kimi-K3.1-Pro":{"name":"Kimi K3.1 Pro","efforts":["medium"],"defaultEffort":"medium","wire":"moonshotai/Kimi-K3.1-Pro"}"#]
            + definitions(happyModels) + definitions(acmeModels)
        var providers = [
            #""river-ai":{"type":"openai_compatible","name":"River AI","enabled":true,"group":{"id":"custom:river-ai","name":"River AI","kind":"api"},"models":[{"id":"river-ai/moonshotai/Kimi-K3.1-Pro","enabled":true,"wire":"moonshotai/Kimi-K3.1-Pro"}]}"#,
            #""happy-inference":{"type":"openai_compatible","name":"Happy","enabled":true,"group":\#(happyGroup),"models":\#(references(happyModels.map(\.id)))}"#,
        ]
        if acmeAdded {
            providers.append(#""acme-inference":{"type":"openai_compatible","name":"Acme","enabled":true,"group":\#(acmeGroup),"models":\#(references(acmePicked))}"#)
        }
        return #"""
        {"config":{"defaults":{"providerId":"happy-inference","modelId":"happy-inference/openai/gpt-6.3-astra","permissionMode":"auto"},
          "models":{\#(models.joined(separator: ","))},
          "providers":{\#(providers.joined(separator: ","))}}}
        """#
    }

    static func pluginModels(_ models: [(id: String, name: String)]) -> String {
        "[" + models.map { #"{"id":"\#($0.id)","name":"\#($0.name)","contextWindow":\#($0.id.hasSuffix("gemini-4-neon") ? 1_048_576 : 400_000)}"# }.joined(separator: ",") + "]"
    }

    static func acme(modelIds: [String]) -> String {
        let ids = "[" + modelIds.map { #""\#($0)""# }.joined(separator: ",") + "]"
        return #"{"id":"acme-inference","name":"Acme","pluginId":"acme","pluginName":"Acme AI","models":\#(pluginModels(acmeModels)),"modelIds":\#(ids),"canManage":true,"image":\#(image("fixture-acme-logo")),"group":\#(acmeGroup)}"#
    }

    static func listing(acmeAdded: Bool) -> String {
        let happyIds = "[" + happyModels.map { #""\#($0.id)""# }.joined(separator: ",") + "]"
        return #"""
        {"providers":[
          {"id":"codex","name":"Team","scope":"team","source":"tenant","vendors":["codex"],"models":["openai/gpt-6.3-astra","openai/gpt-6.2-sol"],"credentialCount":1,"group":\#(chatGPT),
           "credentials":[{"id":"c1","vendor":"codex","kind":"oauth","label":"Steve","enabled":true,"state":"ready"}]},
          {"id":"private","name":"Personal","scope":"private","source":"tenant","vendors":["codex"],"models":["openai/gpt-6.3-astra"],"credentialCount":1,"group":\#(chatGPT),
           "credentials":[{"id":"c2","vendor":"codex","kind":"oauth","label":"Kirill","enabled":true,"state":"ready"}]},
          {"id":"openai","name":"OpenAI","scope":"team","source":"tenant","vendors":["openai"],"models":["openai/gpt-6.1-terra"],"credentialCount":1,
           "group":{"id":"api:openai","name":"OpenAI","kind":"api"},
           "credentials":[{"id":"k1","vendor":"openai","kind":"api_key","label":"Production key","enabled":true,"state":"ready"}]},
          {"id":"grok","name":"Grok","scope":"team","source":"tenant","vendors":["grok"],"models":["xai/grok-4.7"],"credentialCount":1,
           "group":{"id":"api:xai","name":"xAI","kind":"api"},
           "credentials":[{"id":"k2","vendor":"grok","kind":"api_key","label":"xAI key","enabled":true,"state":"ready"}]}
        ],
        "capabilities":{"apiKeys":true,"claudeSetupToken":false,"codexSignIn":true,"claudeSignIn":false},
        "pluginProviders":[
          {"id":"happy-inference","name":"Happy","pluginId":"happy","pluginName":"Happy Inference","models":\#(pluginModels(happyModels)),"modelIds":\#(happyIds),
           "canManage":true,"image":\#(image("fixture-happy-logo")),"group":\#(happyGroup)},
          \#(acme(modelIds: acmeAdded ? acmePicked : []))
        ]}
        """#
    }

    /// Two logos told apart at a glance: Happy's a yellow squircle with a
    /// smile, Acme's a red square with a white triangle.
    @MainActor static func logos() -> [String: Data] {
        let size = CGSize(width: 96, height: 96)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let happy = UIGraphicsImageRenderer(size: size, format: format).pngData { context in
            UIColor(red: 1, green: 0.84, blue: 0.16, alpha: 1).setFill()
            UIBezierPath(roundedRect: CGRect(origin: .zero, size: size), cornerRadius: 22).fill()
            UIColor.black.setFill()
            UIBezierPath(ovalIn: CGRect(x: 30, y: 30, width: 10, height: 12)).fill()
            UIBezierPath(ovalIn: CGRect(x: 56, y: 30, width: 10, height: 12)).fill()
            let smile = UIBezierPath(arcCenter: CGPoint(x: 48, y: 52), radius: 20, startAngle: 0.15 * .pi, endAngle: 0.85 * .pi, clockwise: true)
            smile.lineWidth = 7
            smile.lineCapStyle = .round
            UIColor.black.setStroke()
            smile.stroke()
        }
        let acme = UIGraphicsImageRenderer(size: size, format: format).pngData { context in
            UIColor(red: 0.86, green: 0.16, blue: 0.2, alpha: 1).setFill()
            context.fill(CGRect(origin: .zero, size: size))
            let triangle = UIBezierPath()
            triangle.move(to: CGPoint(x: 48, y: 20))
            triangle.addLine(to: CGPoint(x: 78, y: 74))
            triangle.addLine(to: CGPoint(x: 18, y: 74))
            triangle.close()
            UIColor.white.setFill()
            triangle.fill()
        }
        return ["fixture-happy-logo": happy, "fixture-acme-logo": acme]
    }
}

/// Plugins' providers on Happy Cloud, as desktop has them: offered in Add a
/// provider by name and logo to those who manage the server's providers,
/// added with the models picked; and the model picker's sections are the
/// server's groups, subscriptions, then keys, then plugins with their logos.
///
/// With `HAPPY_PREVIEW_DIR` set, each state is kept there as a PNG, light
/// and dark (`plugin-providers-add`, `plugin-providers-models`,
/// `plugin-providers-picker`).
@MainActor
final class HostedPluginProvidersTests: XCTestCase {
    private var window: UIWindow?

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    private func session(_ server: PluginProvidersServer) async throws -> Session {
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: Offline(), connector: NoSocket()
        )
        await controller.agentConnections.setForeground(false)
        let origin = HappyCloud.server(named: "plugin-providers-test")
        let record = ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(refreshToken: "r1", clientId: "happy"), userId: "u1")
        let added = try await controller.agentConnections.addServer(try AgentOrigin(origin), signIn: record, access: OAuthAccess(token: "a1", expiresAt: nil), name: "plugin-providers-test")
        addTeardownBlock { @MainActor in
            Session.forget(added.id)
            try? await controller.agentConnections.remove(added.id)
        }
        return try XCTUnwrap(Session.session(for: added.id, context: AppContext(account: controller, variant: .preview, version: "test")))
    }

    private func show(_ root: UIViewController) async throws {
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: root)
        self.window = window
        addTeardownBlock { @MainActor in hostWindow?.makeKey() }
        window.layoutIfNeeded()
    }

    /// Add a provider lists Acme, not yet added, by its name and logo; its
    /// models open in the sheet with the plugin's note, and Add provider
    /// waits for a model, then sends the ones picked.
    func testAPluginsProviderIsAddedWithTheModelsPicked() async throws {
        let server = PluginProvidersServer(acmeAdded: false, logos: PluginProvidersFixture.logos())
        let session = try await session(server)
        let list = ProvidersViewController(session: session)
        try await show(UINavigationController(rootViewController: list))
        let placeholder = ThumbHashImages.image(PluginProvidersFixture.thumbhash)
        try await wait { list.shownRow("provider-plugin-happy-inference") != nil }
        // Happy is added: listed with its models, not offered again.
        XCTAssertEqual(list.shownRow("provider-plugin-happy-inference")?.subtitle, "7 models")
        XCTAssertEqual(list.adding.addablePlugins.map(\.id), ["acme-inference"])

        list.choose()
        let sheet = try await until { list.presentedViewController as? UINavigationController }
        let chooser = try XCTUnwrap(sheet.viewControllers.first as? SettingsPageViewController)
        try await wait {
            let logo = chooser.shownRow("provider-plugin-acme-inference")?.image
            return logo != nil && logo !== placeholder && sheet.transitionCoordinator == nil
        }
        XCTAssertEqual(chooser.shownRow("provider-plugin-acme-inference")?.title, "Acme")
        XCTAssertNil(chooser.shownRow("provider-plugin-happy-inference"), "an added provider is managed from the list")
        try await Task.sleep(for: .milliseconds(500))
        try await keep("plugin-providers-add")

        chooser.tapRow("provider-plugin-acme-inference")
        let models = try await until { sheet.topViewController as? PluginProviderModelsViewController }
        try await wait {
            let logo = models.shownRow("plugin-provider-head")?.image
            return logo != nil && logo !== placeholder && sheet.transitionCoordinator == nil
        }
        XCTAssertEqual(models.shownRowIDs[1], PluginProvidersFixture.acmeModels.map { "plugin-model-\($0.id)" })
        XCTAssertEqual(models.shownRow("plugin-provider-head")?.footer,
                       "Choose models for everyone on this server. The Acme AI plugin manages access. Usage is billed to the server’s Happy credits.")
        let add = try XCTUnwrap(models.navigationItem.rightBarButtonItem)
        XCTAssertEqual(add.title, "Add provider")
        XCTAssertFalse(add.isEnabled, "nothing picked yet")
        for id in PluginProvidersFixture.acmePicked { models.shownRow("plugin-model-\(id)")?.toggled?(true) }
        models.reload()
        XCTAssertTrue(add.isEnabled)
        try await keep("plugin-providers-models")

        _ = add.primaryAction.map { $0.performWithSender(nil, target: nil) }
        let picks = try await until { await server.picks.last }
        XCTAssertEqual(picks, .object(["modelIds": .array(PluginProvidersFixture.acmePicked.map(JSONValue.string))]))
        try await wait { list.presentedViewController == nil }
    }

    /// The picker's sections are the server's groups in their kinds' order,
    /// each titled as the server names it; the ChatGPT subscription names
    /// the connection it lists, its choice of two; plugins wear their logos.
    func testThePickersSectionsAreTheServersGroups() async throws {
        let server = PluginProvidersServer(acmeAdded: true, logos: PluginProvidersFixture.logos())
        let session = try await session(server)
        let chat = ChatViewController(session: session, agentId: "plugins", title: "Plugin providers", spaceId: nil, intro: nil)
        try await show(UINavigationController(rootViewController: chat))
        let window = try XCTUnwrap(window)
        let card = try await until { self.views(chat.view).compactMap { $0 as? AgentInputCardView }.first }
        try await wait { session.models.catalog?.providers.contains { $0.id == "acme-inference" } == true && card.configuration.model != nil }
        XCTAssertEqual(card.configuration.model?.content, .label("GPT-6.3 Astra"))
        let chip = try XCTUnwrap(views(card).compactMap { $0 as? ComposerChipButton }.first { $0.chip == .model })
        chip.sendActions(for: .touchUpInside)
        try await wait { !self.lines(window).isEmpty }
        let headings = { self.lines(window).compactMap { line -> String? in
            if case .heading(let service, let account, _, _, _, _) = line.line { [service, account].compactMap { $0 }.joined(separator: " · ") } else { nil }
        } }
        try await wait { headings().first == "ChatGPT · Team" }
        XCTAssertEqual(headings(), ["ChatGPT · Team", "OpenAI", "xAI", "River AI", "Happy", "Acme"])
        let options = lines(window).compactMap { line -> String? in if case .option(_, let label, _, _, _, _, _) = line.line { label } else { nil } }
        XCTAssertEqual(options.suffix(9), PluginProvidersFixture.happyModels.map(\.name) + ["Acme Rocket 2", "Acme Anvil Mini"])
        // Both logos read, the placeholders gone.
        try await wait {
            let logos = self.lines(window).compactMap { line -> UIImage? in if case .heading(_, _, _, _, _, let logo?) = line.line { logo } else { nil } }
            let placeholder = ThumbHashImages.image(PluginProvidersFixture.thumbhash)
            return logos.count == 2 && logos.allSatisfy { $0 !== placeholder }
        }
        try await Task.sleep(for: .milliseconds(500))
        try await keep("plugin-providers-picker")
    }

    // MARK: Helpers

    private func lines(_ window: UIWindow) -> [PickerLineView] {
        views(window).compactMap { $0 as? PickerLineView }.filter { $0.window != nil }
    }

    private func views(_ view: UIView) -> [UIView] { [view] + view.subviews.flatMap(views) }

    private func wait(_ seconds: Double = 10, _ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(seconds)
        while !(await condition()), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        let reached = await condition()
        XCTAssertTrue(reached, "never reached the expected state")
    }

    private func until<T>(seconds: Double = 10, _ value: () async -> T?) async throws -> T {
        let deadline = ContinuousClock.now + .seconds(seconds)
        while ContinuousClock.now < deadline {
            if let found = await value() { return found }
            try await Task.sleep(for: .milliseconds(25))
        }
        throw NeverCame()
    }

    private func keep(_ name: String) async throws {
        guard let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"], let window else { return }
        for style in [UIUserInterfaceStyle.light, .dark] {
            window.overrideUserInterfaceStyle = style
            try await Task.sleep(for: .milliseconds(300))
            window.layoutIfNeeded()
            let file = URL(fileURLWithPath: directory).appendingPathComponent("\(name)-\(style == .dark ? "dark" : "light").png")
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            try image.pngData()?.write(to: file)
        }
        window.overrideUserInterfaceStyle = .unspecified
    }
}
#endif
