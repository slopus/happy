#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// A Happy Cloud server with Remote MCP installed for the team, by the
/// reader ("me") and, told to people who manage plugins alone, by others.
private actor InstallationsCloud: AgentTransport {
    let manages: Bool
    init(manages: Bool) { self.manages = manages }

    static let catalog = #"""
    {"plugins":[
      {"id":"github","name":"GitHub","kind":"integration","sharing":"team_only","description":"Repositories, issues and pull requests.","version":"1.0.0","tools":[],"auth":{"required":true,"methods":[]}},
      {"id":"mcp","name":"Remote MCP","kind":"integration","sharing":"private","description":"Tools from any MCP server.","version":"1.4.0","tools":[],
       "auth":{"required":true,"methods":[{"id":"server","label":"Remote MCP server","type":"fields","fields":[{"key":"url","label":"Server URL","help":"The address its docs give.","required":true,"secret":false,"multiline":false}]}]}}]}
    """#
    private static func installation(_ id: String, _ ordinal: Int, label: String?, status: String, connected: String?, to: String? = nil, owner: String?) -> String {
        func text(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }
        return #"{"id":"\#(id)","plugin":"mcp","pluginName":"Remote MCP","ordinal":\#(ordinal),"label":\#(text(label)),"status":"\#(status)","reason":null,"authMethod":\#(status == "active" ? "\"server\"" : "null"),"toolPrefix":"plugin_mcp_\#(ordinal)_","image":null,"available":true,"enabled":true,"ownerUserId":\#(text(owner)),"presentation":\#(connected.map { "{\"name\":\"\($0)\"}" } ?? "null"),"connectedTo":[\#(to.map { "\"\($0)\"" } ?? "")],"connectedBy":\#(owner == nil && ordinal == 2 ? "{\"userId\":\"ada\",\"name\":\"Ada Lindqvist\"}" : "{\"userId\":\"me\",\"name\":\"Kai Moreno\"}")}"#
    }
    static let installations = [
        installation("t1", 1, label: "Analytics", status: "active", connected: "Grafana", to: "mcp.grafana.com", owner: nil),
        installation("t2", 2, label: nil, status: "active", connected: "Peec AI MCP", to: "mcp.peec.ai", owner: nil),
        installation("m1", 3, label: "Issues", status: "active", connected: "Linear", to: "mcp.linear.app", owner: "me"),
        installation("m2", 4, label: nil, status: "not_configured", connected: nil, owner: "me"),
    ].joined(separator: ",")
    static let members = #"[{"plugin":"mcp","userId":"zoe","name":"Zoe Haddad","status":"not_configured"},{"plugin":"mcp","userId":"ada","name":"Ada Lindqvist","status":"active","enabled":true,"label":null,"presentation":{"name":"Sentry"},"connectedTo":["mcp.sentry.dev"]},{"plugin":"mcp","userId":"ada","name":"Ada Lindqvist","status":"active","enabled":false,"label":"Work","presentation":{"name":"Figma"},"connectedTo":["mcp.figma.com"]}]"#

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        let health = #"{"ready":true,"capabilities":{"plugins":true}}"#
        switch (method, path) {
        case ("GET", "/v0/health"): return ok(health)
        case ("GET", "/v0/bootstrap/desktop"):
            return ok(#"{"cursor":"c1","health":\#(health),"profile":{"userId":"me","name":"Kai Moreno"},"teammates":[{"id":"me","name":"Kai Moreno"},{"id":"ada","name":"Ada Lindqvist"}],"userSettings":[],"projects":[],"workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],"surfaces":[]}"#)
        case ("GET", "/v0/plugins"): return ok(Self.catalog)
        case ("GET", "/v0/plugins/installations"):
            return ok(#"{"installations":[\#(Self.installations)],"canManage":\#(manages),"memberInstallations":\#(manages ? Self.members : "null")}"#)
        default: return HTTP1Response(status: 404, headers: ["content-type": "application/json"], body: Data("{}".utf8))
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

/// A plugin installed several times: the store keeps it and counts it; its
/// page lists each one, the team's then a group for each person, the reader first.
@MainActor
final class HostedPluginInstallationsTests: XCTestCase {
    func testSomeoneWhoManagesPluginsSeesEveryInstallation() async throws {
        let (session, navigation, window) = try await host(manages: true)
        let store = PluginsViewController(session: session)
        navigation.pushViewController(store, animated: false)
        try await until("listed though installed") { store.shownAction("mcp") != nil }
        shoot(window, "1-store")

        let page = PluginViewController(session: session, pluginId: "mcp")
        navigation.pushViewController(page, animated: false)
        try await until("named") { page.shownInstallations.contains { $0.heading == "Kai Moreno (you)" } }
        XCTAssertEqual(page.shownInstallations.map(\.heading), ["Whole team", "Kai Moreno (you)", "Ada Lindqvist", "Zoe Haddad"])
        XCTAssertEqual(page.shownInstallations.map(\.names), [["Grafana", "Peec AI MCP"], ["Linear", "Remote MCP"], ["Sentry", "Figma"], ["Remote MCP"]])
        XCTAssertEqual(page.shownInstallations.first?.details, ["Connected by Kai Moreno (you)\nAnalytics · mcp.grafana.com", "Connected by Ada Lindqvist\nmcp.peec.ai"])
        XCTAssertEqual(page.shownInstallations.dropFirst().map(\.details), [["Issues · mcp.linear.app", "Not connected yet"], ["mcp.sentry.dev", "Work · mcp.figma.com"], ["Not connected yet"]])
        XCTAssertEqual(page.shownAction, .install, "several: the button installs another")
        shoot(window, "2-page-light")
        window.overrideUserInterfaceStyle = .dark
        shoot(window, "3-page-dark")

        PluginScreens.askWhose(try XCTUnwrap(session.plugins.state.catalog?.plugin("mcp")), catalog: try XCTUnwrap(session.plugins.state.catalog), from: page) { _ in }
        try await until("asked") { page.presentedViewController is UIAlertController }
        let alert = try XCTUnwrap(page.presentedViewController as? UIAlertController)
        XCTAssertEqual(alert.actions.map(\.title), ["Just for me", "For the team", "Cancel"])
        try await Task.sleep(for: .milliseconds(600))
        shoot(window, "4-whose")
        await withCheckedContinuation { done in page.dismiss(animated: false) { done.resume() } }
    }

    func testAMemberSeesTheTeamsAndTheirOwnAlone() async throws {
        let (session, navigation, window) = try await host(manages: false)
        let page = PluginViewController(session: session, pluginId: "mcp")
        navigation.pushViewController(page, animated: false)
        try await until("named") { page.shownInstallations.contains { $0.heading == "Kai Moreno (you)" } }
        XCTAssertEqual(page.shownInstallations.map(\.names), [["Grafana", "Peec AI MCP"], ["Linear", "Remote MCP"]])
        XCTAssertEqual(page.shownAction, .install, "they may add one of their own")
        shoot(window, "5-page-member")
    }

    /// A card that names one installation opens that one's setup, saying whose account agents will act as.
    func testOpeningForOneInstallationOpensItsSetup() async throws {
        let (session, navigation, window) = try await host(manages: true)
        let page = PluginScreens.open(pluginId: "mcp", session: session, from: navigation, installationId: "m2")
        try await until("its setup") { (page.presentedViewController as? UINavigationController)?.topViewController is PluginConfigureViewController }
        let sheet = try XCTUnwrap((page.presentedViewController as? UINavigationController)?.topViewController as? PluginConfigureViewController)
        XCTAssertEqual(sheet.installationId, "m2")
        try await Task.sleep(for: .milliseconds(900))
        shoot(window, "6-setup-mine")
        await withCheckedContinuation { done in page.dismiss(animated: false) { done.resume() } }
    }

    private func host(manages: Bool) async throws -> (Session, UINavigationController, UIWindow) {
        let cloud = InstallationsCloud(manages: manages)
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "plugin-installations",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in cloud })
        await account.agentConnections.setForeground(false)
        let server = HappyCloud.server(named: "plugins-\(UUID().uuidString.prefix(8).lowercased())")
        let connection = try await account.agentConnections.addServer(AgentOrigin(server),
            signIn: ServerSignInRecord(method: HappyCloud.method(server: server), grant: OAuthGrant(clientId: "test"), userId: "me"),
            access: OAuthAccess(token: "test", expiresAt: nil), name: "Acme")
        NetworkPath.shared.force(true)
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        let navigation = UINavigationController(rootViewController: UIViewController())
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        window.overrideUserInterfaceStyle = .light
        addTeardownBlock { @MainActor [context] in
            _ = context
            window.isHidden = true
            previous?.makeKey()
            await session.engine.stop()
            Session.forget(connection.id)
            try? await account.agentConnections.remove(connection.id)
        }
        await session.engine.start()
        return (session, navigation, window)
    }

    private func until(_ what: String, seconds: Int = 10, _ condition: () -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(seconds)
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(30)) }
        XCTAssertTrue(condition(), what, file: file, line: line)
    }

    /// The window as the app draws it: attached, and written to `HAPPY_SHOTS_DIR` where it is set.
    private func shoot(_ window: UIWindow, _ name: String) {
        window.layoutIfNeeded()
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] { try? image.pngData()?.write(to: URL(fileURLWithPath: "\(dir)/\(name).png")) }
    }
}
#endif
