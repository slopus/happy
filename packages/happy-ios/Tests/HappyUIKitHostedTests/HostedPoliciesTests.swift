#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
import UIKit
import XCTest
@testable import HappyUI

/// A Happy Cloud server with access policies and GitHub installed, as
/// happy-cluster answers `/v0/policies`; `old` is one from before a policy's
/// `document` and `/v0/policies/applicable`.
private actor PoliciesCloud: AgentTransport {
    enum Kind { case current, old, refusing, empty, sampled, busy }
    let kind: Kind
    private var asked = 0
    init(_ kind: Kind) { self.kind = kind }

    private static func policy(_ id: String, _ category: String, _ description: String, mode: String = "allow", enabled: Bool = true, agent: Bool = false,
                               document: String, old: Bool) -> String {
        let new = old ? "" : #""category":"\#(category)","document":\#(document),"#
        return #"{"id":"\#(id)",\#(new)"targets":{"kind":"\#(category)","all":true},"description":"\#(description)","mode":"\#(mode)","enabled":\#(enabled),"version":2,"updatedBy":{"userId":"ada","agentId":\#(agent ? "\"a1\"" : "null")},"updatedAt":1766000000000}"#
    }

    private var isOld: Bool { kind == .old }
    private var github: String {
        Self.policy("p1", "plugin", "Everyone’s agents may use GitHub, except to delete a repository.",
                    document: #"{"mode":"allow","limit":12345678901234567890,"ratio":1.0,"targets":{"ids":["i1"]},"rules":[{"actors":["any"],"tools":{"except":["delete_repository"]},"personal":true}]}"#, old: isOld)
    }
    private var merging: String {
        Self.policy("p2", "plugin", "Nobody’s agents merge pull requests on their own.", mode: "deny", agent: true,
                    document: #"{"mode":"deny","targets":{"all":true},"rules":[{"actors":["automata"],"tools":["merge_pull_request"]}]}"#, old: isOld)
    }
    private var code: String { Self.policy("p3", "plugin", "Destructive tools only in working hours.", document: #"{"code":"hour(now) >= 9"}"#, old: isOld) }
    private var policies: String {
        [Self.policy("c1", "computer", "Everyone may join the build Macs.", document: #"{"mode":"allow","targets":{"all":true}}"#, old: isOld),
         Self.policy("m1", "moonbase", "Nobody opens the airlock.", mode: "deny", enabled: false, document: #"{"mode":"deny","airlock":{"doors":[1,2,null]}}"#, old: isOld),
         github, merging, code].joined(separator: ",")
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func answer(_ status: Int, _ text: String) -> HTTP1Response { HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        func ok(_ text: String) -> HTTP1Response { answer(200, text) }
        let health = #"{"ready":true,"capabilities":{"plugins":true}}"#
        if kind == .refusing, path.hasPrefix("/v0/policies") { return answer(403, #"{"error":"You can't see policies.","code":"forbidden"}"#) }
        let applicable = "/v0/policies/applicable?kind=plugin&id=i1"
        if kind == .sampled {
            let samples = ["/v0/policies": "list", "/v0/policies/schema": "schema", applicable: "applicable-installation",
                           applicable + "&tool=merge_pull_request": "applicable-tool-owner", applicable + "&tool=list_issues": "applicable-tool-on-use"]
            if let name = samples[path], let url = Bundle(for: HostedPoliciesTests.self).url(forResource: name, withExtension: "json", subdirectory: "Policies") {
                return ok(try String(contentsOf: url, encoding: .utf8))
            }
        }
        if kind == .busy, path == applicable + "&tool=merge_pull_request" {
            asked += 1
            // Its first answers: the plugin can't list its tools.
            if asked == 1 { return answer(502, #"{"error":"GitHub did not answer.","code":"provider_unavailable"}"#) }
        }
        switch (method, path) {
        case ("GET", "/v0/health"): return ok(health)
        case ("GET", "/v0/bootstrap/desktop"):
            return ok(#"{"cursor":"c1","health":\#(health),"profile":{"userId":"me","name":"Kai Moreno"},"teammates":[{"id":"me","name":"Kai Moreno"},{"id":"ada","name":"Ada Lindqvist"}],"userSettings":[],"projects":[],"workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],"surfaces":[]}"#)
        case ("GET", "/v0/plugins"):
            return ok(#"{"plugins":[{"id":"github","name":"GitHub","kind":"integration","sharing":"team_only","description":"Repositories, issues and pull requests.","version":"1.0.0","tools":[],"auth":{"required":true,"methods":[]},"store":{"tagline":"Pull requests, issues and code","category":{"id":"code","title":"Code","order":0},"publisher":{"name":"Happy","url":"https://happy.engineering","builtIn":true},"pricing":{"kind":"free","note":null},"about":"Repositories, issues and pull requests.","facts":[],"previews":[],"featured":null,"methods":[],"toolGroups":[{"id":"code","title":"Read and change code","icon":"code-slash-outline","description":"Browse files.","tools":[{"name":"get_file_contents","title":"Read files","description":null}]}]}}],"customPlugins":[{"id":"github","installationId":"i1","name":"Office lights","description":"Turns the lights in the office on and off, and says which are on.","owner":"team","image":null},{"id":"coffee","installationId":"c2","name":"Coffee","description":"Makes a cup.","owner":"me","image":null},{"id":"old","name":"Before IDs"}]}"#)
        case ("GET", "/v0/plugins/installations"):
            return ok(#"{"installations":[{"id":"i1","plugin":"github","pluginName":"GitHub","ordinal":1,"label":null,"status":"active","reason":null,"authMethod":"app","toolPrefix":"plugin__github__","image":null,"available":true,"enabled":true,"ownerUserId":null,"presentation":null,"connectedTo":["acme"],"connectedBy":{"userId":"ada","name":"Ada Lindqvist"}}],"canManage":false,"memberInstallations":null}"#)
        case ("GET", "/v0/policies/schema"):
            let example = isOld ? "" : #","example":{"mode":"allow","targets":{"all":true},"rules":[]}"#
            return ok(#"{"kinds":[{"kind":"plugin","label":"Plugins","description":""\#(example)},{"kind":"computer","label":"Computers","description":""\#(example)}],"teams":[]}"#)
        case ("GET", "/v0/policies"):
            if kind == .empty { return ok(#"{"policies":[],"ignored":[],"canChange":false}"#) }
            let ignored = isOld ? "" : #"{"id":"x1","category":"plugin","description":"Linear for the design team","reason":"rules: must be a list.","document":{"rules":"all"}}"#
            return ok(#"{"policies":[\#(policies)],"ignored":[\#(ignored)],"canChange":false}"#)
        case ("GET", "/v0/policies/p1"): return ok(#"{"policy":\#(github),"canChange":false}"#)
        case ("GET", "/v0/policies/p2"): return ok(#"{"policy":\#(merging),"canChange":false}"#)
        case ("GET", "/v0/policies?kind=plugin&id=i1") where isOld: return ok(#"{"policies":[\#(github),\#(merging)],"canChange":false}"#)
        case ("GET", applicable) where kind == .current:
            return ok(#"{"subject":{"kind":"plugin","id":"i1","plugin":"github","label":"GitHub","tool":null,"toolClass":null},"tools":[{"name":"get_file_contents","class":"read"},{"name":"list_pull_requests","class":"read"},{"name":"create_issue","class":"write"},{"name":"merge_pull_request","class":"destructive"},{"name":"delete_repository","class":"destructive"}],"policies":[{"policy":\#(github),"effect":"allow","appliesToYou":true},{"policy":\#(merging),"effect":"deny","appliesToYou":false},{"policy":\#(code),"effect":"on_use","appliesToYou":true}],"outcomes":[]}"#)
        case ("GET", applicable + "&tool=merge_pull_request") where kind == .current || kind == .busy:
            return ok(#"{"subject":{"kind":"plugin","id":"i1","plugin":"github","label":"GitHub","tool":"merge_pull_request","toolClass":"destructive"},"tools":[],"policies":[{"policy":\#(github),"effect":"allow","appliesToYou":true},{"policy":\#(merging),"effect":"deny","appliesToYou":false}],"outcomes":[{"id":"agents","label":"Your agents","status":"allowed","message":null,"policyIds":["p1"]},{"id":"chief_of_staff","label":"Your Chief of Staff","status":"denied","message":"Nobody’s agents merge pull requests on their own.","policyIds":["p2"]}]}"#)
        default: return answer(404, #"{"error":"No such policy."}"#)
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

/// Settings › Policies, a policy's page with its JSON folded, and what
/// applies to a plugin and to one of its tools, over a server that has
/// them, an older one, and one that refuses.
@MainActor
final class HostedPoliciesTests: XCTestCase {
    func testTheListIsByCategoryAndAPolicyKeepsItsJSONFolded() async throws {
        let (session, navigation, window) = try await host(.current)
        let list = PoliciesViewController(session: session)
        navigation.pushViewController(list, animated: false)
        try await until("listed") { list.shown != nil }
        XCTAssertEqual(list.shown?.sections.map(\.title), ["Plugins", "Computers", "moonbase", nil])
        try await shootBoth(window, "1-policies")

        list.open("policy:p2")
        try await until("its page") { (navigation.topViewController as? PolicyViewController)?.shownFacts.contains { $0[1].hasPrefix("An agent for Ada Lindqvist") } == true }
        let page = try XCTUnwrap(navigation.topViewController as? PolicyViewController)
        XCTAssertEqual(page.shownDescription, "Nobody’s agents merge pull requests on their own.")
        XCTAssertEqual(page.shownFacts.map { $0[0] }, ["Category", "State", "Last changed"])
        XCTAssertEqual(page.shownFacts.prefix(2).map { $0[1] }, ["Plugins", "Deny · On"])
        XCTAssertTrue(page.offersJSON)
        XCTAssertNil(page.shownJSON, "folded until asked for")
        try await settle()
        try await shootBoth(window, "2-policy")
        page.setShowsJSON(true)
        try await until("its JSON") { page.shownJSON != nil }
        XCTAssertEqual(try JSONValue.decode(Data(XCTUnwrap(page.shownJSON).utf8)),
                       try JSONValue.decode(Data(#"{"mode":"deny","targets":{"all":true},"rules":[{"actors":["automata"],"tools":["merge_pull_request"]}]}"#.utf8)))
        try await shootBoth(window, "3-policy-json")
        page.setShowsJSON(false)
        XCTAssertNil(page.shownJSON)

        // Settings' link opens the same page.
        XCTAssertEqual(SettingsLinkPlace.place(.policy, server: HappyCloud.server(named: "acme")), .policies)
    }

    func testAPluginsPageLeadsToWhatAppliesToItAndItsTools() async throws {
        let (session, navigation, window) = try await host(.current)
        let plugin = PluginViewController(session: session, pluginId: "github")
        navigation.pushViewController(plugin, animated: false)
        try await until("its policies' row") { !plugin.shownPolicyLinks.isEmpty }
        XCTAssertEqual(plugin.shownPolicyLinks.map(\.title), ["Policies that apply"])
        let sections = plugin.sections
        XCTAssertLessThan(try XCTUnwrap(sections.firstIndex(of: .groups)), try XCTUnwrap(sections.firstIndex(of: .policies)), "after what agents can do")
        try await shootBoth(window, "4-plugin")

        plugin.shownPolicyLinks[0].opened()
        try await until("what applies") { (navigation.topViewController as? PluginPoliciesViewController)?.shown != nil }
        let applying = try XCTUnwrap(navigation.topViewController as? PluginPoliciesViewController)
        XCTAssertEqual(applying.shown?.policies.map(\.policy.id), ["p1", "p2", "p3"])
        XCTAssertNotNil(applying.navigationItem.searchController)
        try await settle()
        XCTAssertGreaterThanOrEqual(applying.list.contentInsets.top, applying.view.safeAreaInsets.top)
        XCTAssertTrue(applying.list.isAtTop, "the first heading is under the search field, not behind it")
        try await shootBoth(window, "5-plugin-policies")

        func rows() -> [String] { applying.list.items.map(\.id).filter { $0.hasPrefix("tool:") || $0.hasPrefix("policy:") } }
        let policies = ["policy:p1", "policy:p2", "policy:p3"]
        let tools = ["get_file_contents", "list_pull_requests", "create_issue", "merge_pull_request", "delete_repository"].map { "tool:\($0)" }
        XCTAssertEqual(rows(), tools + policies, "tools first")
        // Typed as a person types: the tools that match, still over the policies.
        let field = try XCTUnwrap(applying.navigationItem.searchController).searchBar.searchTextField
        XCTAssertTrue(field.becomeFirstResponder())
        for character in "pull" { field.insertText(String(character)) }
        try await until("narrowed") { rows() == ["tool:list_pull_requests", "tool:merge_pull_request"] + policies }
        try await settle()
        try await shootBoth(window, "17-tool-search")
        field.insertText("xyz")
        try await until("none match") { applying.list.items.contains { $0.accessibilityLabel == "No tools match" } }
        try await shootBoth(window, "18-tool-search-none")
        XCTAssertEqual(rows(), policies)
        for _ in "pullxyz" { field.deleteBackward() }
        try await until("all back") { rows() == tools + policies }
        applying.navigationItem.searchController?.isActive = false
        try await settle()

        applying.open("tool:merge_pull_request")
        try await until("the tool") { (navigation.topViewController as? ToolPoliciesViewController)?.shown != nil }
        let tool = try XCTUnwrap(navigation.topViewController as? ToolPoliciesViewController)
        XCTAssertEqual(tool.shown?.outcomes.map(\.label), ["Your agents", "Your Chief of Staff"])
        try await settle()
        try await shootBoth(window, "6-tool")
        tool.open("policy:p1")
        try await until("a policy") { navigation.topViewController is PolicyViewController }
        let policy = try XCTUnwrap(navigation.topViewController as? PolicyViewController)
        try await settle()
        policy.setShowsJSON(true)
        try await until("its JSON") { policy.shownJSON != nil }
        XCTAssertTrue(try XCTUnwrap(policy.shownJSON).hasPrefix("{\n  \"mode\": \"allow\",\n  \"limit\": 12345678901234567890,\n  \"ratio\": 1.0,\n  \"targets\""), "as the server wrote it")
        try await shootBoth(window, "19-exact-json")
    }

    /// Those made on the server: with the team's, no button, and their policies by installation.
    func testACustomPluginsPageLeadsToItsPolicies() async throws {
        let (session, navigation, window) = try await host(.current)
        let store = PluginsViewController(session: session)
        navigation.pushViewController(store, animated: false)
        try await until("read") { session.plugins.state.catalog != nil }
        store.show(.team)
        XCTAssertEqual(store.shownCustom, ["Coffee", "Office lights"])
        try await settle()
        try await shootBoth(window, "20-custom-plugins")

        let catalog = try XCTUnwrap(session.plugins.state.catalog)
        store.open(try XCTUnwrap(catalog.custom("i1")))
        try await until("its page") { navigation.topViewController is CustomPluginViewController }
        let page = try XCTUnwrap(navigation.topViewController as? CustomPluginViewController)
        try await settle()
        XCTAssertEqual(page.shownWords, ["Turns the lights in the office on and off, and says which are on."])
        XCTAssertEqual(page.shownLinks.map(\.title), ["Policies"])
        try await shootBoth(window, "21-custom-plugin")
        page.shownLinks[0].opened()
        try await until("its policies") { (navigation.topViewController as? PluginPoliciesViewController)?.shown?.policies.count == 3 }

        let own = CustomPluginViewController(session: session, plugin: try XCTUnwrap(catalog.custom("c2")))
        navigation.pushViewController(own, animated: false)
        try await settle()
        XCTAssertEqual(own.shownWords, ["Makes a cup.", "Just for you. Only your agents use it."])
        try await shootBoth(window, "22-custom-plugin-own")
    }

    /// Descriptions show; there is no JSON to open and no tool to check.
    func testAnOlderServerShowsDescriptionsAlone() async throws {
        let (session, navigation, window) = try await host(.old)
        let list = PoliciesViewController(session: session)
        navigation.pushViewController(list, animated: false)
        try await until("listed") { list.shown != nil }
        XCTAssertEqual(list.shown?.sections.map(\.title), ["Plugins", "Computers", "moonbase"])
        list.open("policy:p1")
        try await until("its page") { navigation.topViewController is PolicyViewController }
        let page = try XCTUnwrap(navigation.topViewController as? PolicyViewController)
        try await until("read") { page.shownFacts.count == 3 }
        XCTAssertFalse(page.offersJSON)
        try await settle()
        let plainTop = page.view.safeAreaInsets.top
        try await shootBoth(window, "7-old-policy")
        navigation.popToRootViewController(animated: false)

        let applying = PluginPoliciesViewController(session: session, installationId: "i1", name: "GitHub")
        navigation.pushViewController(applying, animated: false)
        try await until("what applies") { applying.shown != nil }
        XCTAssertEqual(applying.shown?.policies.map(\.policy.id), ["p1", "p2"])
        XCTAssertNil(applying.navigationItem.searchController, "no tools to search")
        try await settle()
        XCTAssertTrue(applying.list.isAtTop)
        XCTAssertEqual(applying.view.safeAreaInsets.top, plainTop, accuracy: 1, "no room left for the field")
        try await shootBoth(window, "8-old-plugin-policies")
    }

    func testARefusalAnEmptyServerAndAHiddenPluginSaySo() async throws {
        for (kind, words, name) in [(PoliciesCloud.Kind.refusing, "You don’t have permission to see policies", "9-forbidden"), (.empty, "No policies yet", "10-empty")] {
            let (session, navigation, window) = try await host(kind)
            let list = PoliciesViewController(session: session)
            navigation.pushViewController(list, animated: false)
            try await until(words) { list.list.items.contains { $0.accessibilityLabel == words } }
            try await shootBoth(window, name)
        }
        let (session, navigation, _) = try await host(.current)
        let hidden = PluginPoliciesViewController(session: session, installationId: "someone-elses", name: "Linear")
        navigation.pushViewController(hidden, animated: false)
        try await until("hidden") { hidden.list.items.contains { $0.accessibilityLabel == "This isn’t available to you" } }
    }

    /// A real server's answers: a long reason is short in the list and whole on its page.
    func testARealServersAnswersShow() async throws {
        let (session, navigation, window) = try await host(.sampled)
        let list = PoliciesViewController(session: session)
        navigation.pushViewController(list, animated: false)
        try await until("listed") { list.shown != nil }
        try await shootBoth(window, "11-real-policies")
        let ignored = try XCTUnwrap(list.shown?.ignored.first)
        let row = try XCTUnwrap(list.list.items.first { $0.id == "policy:\(ignored.id)" })
        XCTAssertLessThan(row.size.height, 100, "the reason is cut to two lines")
        list.list.scroll(to: "policies:heading:ignored", animated: false)
        try await shootBoth(window, "12-real-ignored")
        list.open(row.id)
        try await until("its page") { navigation.topViewController is PolicyViewController }
        let page = try XCTUnwrap(navigation.topViewController as? PolicyViewController)
        try await settle()
        XCTAssertEqual(page.shownFacts.first?.last, ignored.ignoredReason)
        XCTAssertTrue(page.offersJSON)
        XCTAssertNil(page.shownNotice)
        try await shootBoth(window, "13-real-ignored-policy")
        navigation.popToRootViewController(animated: false)
        for (tool, name) in [("merge_pull_request", "14-real-tool"), ("list_issues", "15-real-tool-on-use")] {
            let page = ToolPoliciesViewController(session: session, installationId: "i1", tool: tool)
            navigation.pushViewController(page, animated: false)
            try await until(tool) { page.shown?.outcomes.count == 2 }
            try await shootBoth(window, name)
        }
    }

    /// A plugin that can't list its tools for now is said so, and asked again by itself.
    func testAToolThatCantBeCheckedYetRecoversByItself() async throws {
        let (session, navigation, window) = try await host(.busy)
        let page = ToolPoliciesViewController(session: session, installationId: "i1", tool: "merge_pull_request")
        navigation.pushViewController(page, animated: false)
        let words = "This plugin’s tools can’t be listed right now"
        try await until("said") { page.list.items.contains { $0.accessibilityLabel == words } }
        try await shootBoth(window, "16-tools-unavailable")
        try await until("checked", seconds: 15) { page.shown?.outcomes.isEmpty == false }
        XCTAssertFalse(page.list.items.contains { $0.accessibilityLabel == words })
    }

    private func host(_ kind: PoliciesCloud.Kind) async throws -> (Session, UINavigationController, UIWindow) {
        let cloud = PoliciesCloud(kind)
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "policies",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in cloud })
        await account.agentConnections.setForeground(false)
        let server = HappyCloud.server(named: "policies-\(UUID().uuidString.prefix(8).lowercased())")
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

    /// A push's slide, over.
    private func settle() async throws { try await Task.sleep(for: .milliseconds(700)) }

    /// The window as the app draws it, light then dark, attached and
    /// written to `HAPPY_SHOTS_DIR` where it is set.
    private func shootBoth(_ window: UIWindow, _ name: String) async throws {
        for (style, suffix) in [(UIUserInterfaceStyle.light, "light"), (.dark, "dark")] {
            window.overrideUserInterfaceStyle = style
            // The rows are drawn again in their new colors off the main thread.
            try await Task.sleep(for: .milliseconds(400))
            window.layoutIfNeeded()
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            let attachment = XCTAttachment(image: image)
            attachment.name = "\(name)-\(suffix)"
            attachment.lifetime = .keepAlways
            add(attachment)
            if let dir = ProcessInfo.processInfo.environment["HAPPY_SHOTS_DIR"] { try? image.pngData()?.write(to: URL(fileURLWithPath: "\(dir)/\(name)-\(suffix).png")) }
        }
        window.overrideUserInterfaceStyle = .light
    }
}
#endif
