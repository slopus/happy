#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyLayout
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

private struct LinkOffline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct LinkNoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// An App Store account that holds the monthly subscription. Nothing is bought.
private struct HeldStore: SubscriptionStore {
    func product(_ id: String) async -> StoreLookup { .found(StoreProduct(id: id, displayPrice: "$19.99")) }
    func purchase(_ id: String, token: UUID) async -> StorePurchase { .failed }
    func unfinished() async -> [StoreTransaction] { [] }
    func entitlements() async -> [StoreTransaction] { [StoreTransaction(id: "t1", originalID: "t1", productID: "monthly", jws: "signed", token: nil)] }
    func sync() async -> Bool { false }
    func appTransaction() async -> String? { nil }
    func finish(_ transaction: StoreTransaction) async {}
    func updates() -> AsyncStream<StoreTransaction> { AsyncStream { $0.finish() } }
}

/// A Happy Cloud server that takes App Store subscriptions and has nothing else.
private actor CreditsCloud: AgentTransport {
    private var servers: [String]
    private var target: Int?
    private let elsewhere: Bool
    private var refusing = false

    init(_ servers: [String], target: Int? = nil, elsewhere: Bool = false) {
        self.servers = servers
        self.target = target
        self.elsewhere = elsewhere
    }

    func refuse(_ value: Bool) { refusing = value }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func answer(_ status: Int, _ json: String) -> HTTP1Response { HTTP1Response(status: status, body: Data(json.utf8)) }
        if path == "/v0/health" { return answer(200, #"{"ready":true,"capabilities":{"storeSubscriptions":{"apple":true,"google":true}}}"#) }
        guard path.hasPrefix("/v0/store-subscriptions") else { return answer(404, #"{"error":"Not here.","code":"not_found"}"#) }
        if refusing { return answer(503, #"{"error":"Later.","code":"store_unavailable"}"#) }
        if elsewhere { return method == "POST" ? answer(409, #"{"error":"No.","code":"linked_elsewhere"}"#) : answer(200, #"{"subscriptions":[],"servers":[]}"#) }
        if method == "PUT", let body, let id = try? JSONValue.decode(body)["serverId"]?.stringValue { target = Int(id.dropFirst()) }
        let chosen = servers.count == 1 ? 0 : target
        let subscription = #"{"id":"sub","provider":"apple","status":"active","serverId":\#(chosen.map { "\"s\($0)\"" } ?? "null"),"needsServer":\#(chosen == nil),"paidThrough":1800000000000,"credits":{"minor":2000,"currency":"usd"}}"#
        let list = servers.enumerated().map { #"{"id":"s\#($0.offset)","name":"\#($0.element)","current":\#($0.offset == 0)}"# }.joined(separator: ",")
        return answer(200, method == "GET" ? #"{"subscriptions":[\#(subscription)],"servers":[\#(list)]}"# : #"{"subscription":\#(subscription),"servers":[\#(list)]}"#)
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

@MainActor
private final class OneServer: SubscriptionLinkServers {
    let cloud: CreditsCloud
    let linkServers: [SubscriptionLinkServer]? = [SubscriptionLinkServer(id: "a", account: "one")]
    let linkAccount: String? = "one"
    init(_ cloud: CreditsCloud) { self.cloud = cloud }
    func withLinkClient<T: Sendable>(for id: String, _ body: @Sendable (AgentClient) async throws -> T) async throws -> T {
        try await body(AgentClient(transport: cloud, token: "t", signsIn: true, cluster: true))
    }
}

/// Where the subscription's monthly credits go: Support Happy's line, the
/// picker, and the once it opens by itself. The store and the server are
/// faked. Pictures go to the repository's `.context/evidence/subscription-link`.
@MainActor
final class HostedSubscriptionLinkTests: XCTestCase {
    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
    }

    private static let evidence: URL? = {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { root.deleteLastPathComponent() }
        let context = root.appendingPathComponent(".context")
        guard FileManager.default.fileExists(atPath: context.path) else { return nil }
        let folder = context.appendingPathComponent("evidence/subscription-link")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }()

    private func capture(_ window: UIWindow, _ name: String) {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let file = "\(name)-\(window.traitCollection.userInterfaceStyle == .dark ? "dark" : "light")"
        let attachment = XCTAttachment(image: image)
        attachment.name = file
        attachment.lifetime = .keepAlways
        add(attachment)
        if let folder = Self.evidence, let data = image.pngData() {
            try? data.write(to: folder.appendingPathComponent("\(file).png"))
        }
    }

    private func until(_ what: String, line: UInt = #line, _ condition: () -> Bool) async throws {
        for _ in 0..<160 where !condition() { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(condition(), "never: \(what)", line: line)
    }

    /// The app's offers for this test: subscribed, linking through `store`.
    private func offers() async throws -> Offers {
        let app = Offers.shared
        let subscription = try XCTUnwrap(SubscriptionFixture("subscribed")).subscription
        subscription.refresh()
        await subscription.idle()
        let offers = Offers(subscription: subscription, link: SubscriptionLink(store: HeldStore(), defaults: InMemoryKeyValueStore()))
        Offers.shared = offers
        addTeardownBlock { @MainActor in Offers.shared = app }
        return offers
    }

    /// Support Happy on screen, the subscription linked through `servers`.
    private func page(_ servers: OneServer, style: UIUserInterfaceStyle = .light) async throws -> (SupportViewController, SubscriptionLink, UIWindow) {
        let offers = try await offers()
        offers.link.servers = servers
        offers.link.launch()
        await offers.link.idle()
        let page = SupportViewController(offers: offers)
        let navigation = UINavigationController(rootViewController: UIViewController())
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        window.overrideUserInterfaceStyle = style
        addTeardownBlock { @MainActor in
            window.isHidden = true
            hostWindow?.makeKey()
        }
        navigation.pushViewController(page, animated: false)
        try await until("the page") { navigation.topViewController === page && navigation.transitionCoordinator == nil }
        await offers.link.idle()
        page.view.layoutIfNeeded()
        return (page, offers.link, window)
    }

    /// Everything in the footer is inside the screen and unclipped.
    private func fits(_ page: SupportViewController, line: UInt = #line) {
        for view in [page.creditsLine, page.creditsServer, page.manage].compactMap({ $0 as UIView? }) {
            let frame = view.convert(view.bounds, to: page.view)
            XCTAssertGreaterThan(frame.height, 0, line: line)
            XCTAssertLessThanOrEqual(frame.maxY, page.view.bounds.height - page.view.safeAreaInsets.bottom + 0.5, line: line)
            XCTAssertGreaterThanOrEqual(frame.minX, 0, line: line)
            XCTAssertLessThanOrEqual(frame.maxX, page.view.bounds.width, line: line)
        }
    }

    func testOneServerIsNamedAndOffersNoChoice() async throws {
        let (page, _, window) = try await page(OneServer(CreditsCloud(["Studio"])))
        XCTAssertEqual(page.creditsLine?.string, "$20.00 in credits is added to Studio each month.")
        XCTAssertNil(page.creditsServer)
        fits(page)
        try await Task.sleep(for: .seconds(3))
        capture(window, "linked-one")
    }

    func testAnotherAccountsSubscriptionIsSaidInOneLine() async throws {
        let (page, _, window) = try await page(OneServer(CreditsCloud(["Studio"], elsewhere: true)))
        XCTAssertEqual(page.creditsLine?.string, "This subscription is linked to another Happy account.")
        XCTAssertNil(page.creditsServer)
        XCTAssertNil(page.presentedViewController)
        fits(page)
        try await Task.sleep(for: .seconds(3))
        capture(window, "elsewhere")
    }

    func testAServerThatCannotTakeItYetShowsNothing() async throws {
        let cloud = CreditsCloud(["Studio"])
        await cloud.refuse(true)
        let (page, _, _) = try await page(OneServer(cloud))
        XCTAssertNil(page.creditsLine)
        XCTAssertNil(page.creditsServer)
    }

    /// Choose Server, a row, Save: the line names it, and Change Server
    /// opens the same sheet with it picked. A server that doesn't take it
    /// leaves the sheet up.
    func testTheServerIsChosenInASheetAndChangedLater() async throws {
        for style in [UIUserInterfaceStyle.light, .dark] {
            let cloud = CreditsCloud(["Studio", "Design Lab", "Northwind Robotics"])
            let servers = OneServer(cloud)
            let (page, link, window) = try await page(servers, style: style)
            XCTAssertEqual(page.creditsLine?.string, "Choose which server gets your subscription’s credits.")
            fits(page)
            capture(window, "needs-server")

            func open() async throws -> SubscriptionServerViewController {
                try XCTUnwrap(page.creditsServer).sendActions(for: .touchUpInside)
                try await until("the picker") { page.presentedViewController != nil && page.transitionCoordinator == nil }
                return try XCTUnwrap((page.presentedViewController as? UINavigationController)?.topViewController as? SubscriptionServerViewController)
            }
            var picker = try await open()
            XCTAssertNil(picker.picked)
            XCTAssertEqual(picker.rows.first?.first?.header, "Which server gets your credits?")
            XCTAssertEqual(picker.shownFooters, ["The credits your subscription pays for go to this server. You can change it later in Support Happy."])
            XCTAssertEqual(picker.navigationItem.rightBarButtonItem?.isEnabled, false)
            XCTAssertEqual(picker.rows.first?.map(\.title), ["Studio", "Design Lab", "Northwind Robotics"])
            try await Task.sleep(for: .milliseconds(400))
            capture(window, "picker")
            picker.tapRow("subscription-server-1")
            XCTAssertEqual(picker.picked, "s1")
            XCTAssertEqual(picker.navigationItem.rightBarButtonItem?.isEnabled, true)
            XCTAssertNotNil(picker.shownRow("subscription-server-1")?.valueView)
            capture(window, "picker-picked")
            // Out of reach: the sheet says so and stays.
            await cloud.refuse(true)
            picker.save()
            try await until("the failure") { picker.presentedViewController is UIAlertController }
            XCTAssertFalse(picker.saving)
            picker.dismiss(animated: false)
            try await until("the alert gone") { picker.presentedViewController == nil }
            await cloud.refuse(false)
            picker.save()
            try await until("the sheet gone") { page.presentedViewController == nil && page.transitionCoordinator == nil }
            XCTAssertEqual(page.creditsLine?.string, "$20.00 in credits is added to Design Lab each month.")
            fits(page)
            capture(window, "linked")

            picker = try await open()
            XCTAssertEqual(picker.picked, "s1")
            XCTAssertEqual(picker.shownFooters, ["The change applies from the next payment."])
            XCTAssertEqual(picker.navigationItem.rightBarButtonItem?.isEnabled, false, "saves what it already is")
            try await Task.sleep(for: .milliseconds(400))
            capture(window, "picker-change")
            page.dismiss(animated: false)
            try await until("the sheet closed") { page.presentedViewController == nil }
            withExtendedLifetime((link, servers)) {}
            window.isHidden = true
        }
    }

    /// The app, signed in to a Happy Cloud server whose account has two:
    /// the picker waits for what is on screen, opens by itself on the way
    /// back home, and never does again.
    func testItAsksByItselfOnceAndOnlyOverHome() async throws {
        let cloud = CreditsCloud(["Studio", "Design Lab"])
        await cloud.refuse(true)
        let offers = try await offers()
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in cloud },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: LinkOffline(), connector: LinkNoSocket()
        )
        await account.agentConnections.setForeground(false)
        await account.restore()
        let origin = HappyCloud.server(named: "credits"), method = HappyCloud.method(server: origin)
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin + "/")
        let id = try await account.agentConnections.addServer(AgentOrigin(origin), signIn: .init(method: method, grant: grant, userId: "u1"),
                                                              access: .init(token: "t", expiresAt: .distantFuture), name: "Studio").id
        try await account.agentConnections.select(id)
        addTeardownBlock { @MainActor in
            Session.forget(id)
            try? await account.agentConnections.remove(id)
        }
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let window = UIWindow(windowScene: scene)
        window.overrideUserInterfaceStyle = .light
        let coordinator = AppCoordinator(window: window, context: AppContext(account: account, variant: .preview, version: "test"))
        coordinator.start()
        addTeardownBlock { @MainActor in
            window.rootViewController?.presentedViewController?.dismiss(animated: false)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        let shell = try XCTUnwrap(window.rootViewController as? ShellViewController)
        try await until("home") { shell.agentHome != nil && shell.topViewController === shell.agentHome }
        try await Task.sleep(for: .milliseconds(500))
        // A page is open and a sheet is over it when the answer comes: neither is covered.
        let page = UIViewController(), cover = UIViewController()
        for screen in [page, cover] { screen.view.backgroundColor = .systemBackground }
        let stack = try XCTUnwrap(shell.agentHome?.navigationController)
        stack.pushViewController(page, animated: false)
        shell.present(cover, animated: false)
        await cloud.refuse(false)
        offers.foreground()
        try await until("the answer") { offers.link.choice != nil }
        coordinator.appStateChanged(active: true)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertTrue(shell.presentedViewController === cover, "asked over something else")
        shell.dismiss(animated: false)
        try await until("the page alone") { shell.presentedViewController == nil }
        coordinator.appStateChanged(active: true)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertNil(shell.presentedViewController, "asked over a page")
        XCTAssertNotNil(offers.link.prompt, "counted as asked while it wasn't")

        func picker() -> SubscriptionServerViewController? {
            (shell.presentedViewController as? UINavigationController)?.topViewController as? SubscriptionServerViewController
        }
        stack.popViewController(animated: true)
        try await until("the picker") { picker() != nil && shell.transitionCoordinator == nil }
        try await Task.sleep(for: .milliseconds(400))
        capture(window, "asked-over-home")
        XCTAssertNil(offers.link.prompt)
        // Put away unanswered: Support Happy still has it, home is left alone.
        shell.dismiss(animated: false)
        try await until("put away") { shell.presentedViewController == nil }
        coordinator.appStateChanged(active: true)
        offers.foreground()
        await offers.link.idle()
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertNil(shell.presentedViewController, "asked twice")
        XCTAssertNotNil(offers.link.choice)
        withExtendedLifetime(coordinator) {}
    }
}
#endif
