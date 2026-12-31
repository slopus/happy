#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

/// The renames `CleanupTransport` was sent, as "<path> <name>".
private actor SentRenames {
    private(set) var all: [String] = []
    func add(_ rename: String) { all.append(rename) }
}

private struct CleanupTransport: AgentTransport {
    var renames = SentRenames()
    var settings: ServerSettingsFixture?

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if let settings, path == "/v0/config" || path == "/v0/permissions" {
            return try await settings.answer(method, path, body)
        }
        if method == "PATCH" {
            let name = body.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) }?["name"]?.stringValue ?? ""
            await renames.add("\(path) \(name)")
            return HTTP1Response(status: 200, body: Data("{}".utf8))
        }
        if path == "/v0/permissions" {
            return HTTP1Response(status: 200, body: Data(#"{"granted":["content.write"],"permissions":[{"id":"policy.edit"}]}"#.utf8))
        }
        if path == "/v0/health" {
            return HTTP1Response(status: 200, body: Data(#"{"ready":true,"capabilities":{"vaultsApi":true}}"#.utf8))
        }
        if path == "/v0/vaults" {
            return HTTP1Response(status: 200, body: Data(#"{"vaults":[{"id":"policy","name":"Instructions","access":"write","policyVault":true},{"id":"designs","name":"Designs","access":"write"},{"id":"shared","name":"Shared","access":"read"}]}"#.utf8))
        }
        if path == "/v0/surfaces" {
            return HTTP1Response(status: 200, body: Data(#"{"surfaces":[{"id":"designs","type":"vault","name":"Designs"}]}"#.utf8))
        }
        return HTTP1Response(status: 404)
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.notConnectedToInternet) }
    func reset() async {}
    func close() async {}
}

private actor ServerSettingsFixture {
    let owner: Bool
    var happyMcp: Bool?
    private(set) var patches: [JSONValue] = []

    init(owner: Bool, happyMcp: Bool?) {
        self.owner = owner
        self.happyMcp = happyMcp
    }

    func answer(_ method: String, _ path: String, _ body: Data?) throws -> HTTP1Response {
        if path == "/v0/permissions" {
            return HTTP1Response(status: 200, body: Data(#"{"owner":\#(owner),"granted":["config.manage","mcp.manage"]}"#.utf8))
        }
        if method == "PATCH", let body {
            let patch = try JSONValue.decode(body)
            patches.append(patch)
            if let enabled = patch["happyMcp"]?["enabled"]?.boolValue { happyMcp = enabled }
        }
        var config: [String: JSONValue] = ["settings": .object(["receipts.enabled": .bool(false)])]
        if let happyMcp { config["happyMcp"] = .object(["enabled": .bool(happyMcp)]) }
        return HTTP1Response(status: 200, body: try JSONEncoder().encode(JSONValue.object(["config": .object(config)])))
    }
}

@MainActor
final class HostedCloudSettingsCleanupTests: XCTestCase {
    private func rig(server: String?, renames: SentRenames = SentRenames(), settings: ServerSettingsFixture? = nil) async throws -> (AppContext, String) {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "cleanup-test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in CleanupTransport(renames: renames, settings: settings) })
        await account.agentConnections.setForeground(false)
        let connection: AgentConnection
        if let server {
            connection = try await account.agentConnections.addServer(AgentOrigin(server),
                signIn: ServerSignInRecord(method: HappyCloud.method(server: server), grant: OAuthGrant(clientId: "test"), userId: "me"),
                access: OAuthAccess(token: "test", expiresAt: nil), name: "Settings test")
        } else {
            let credentials = try JSONDecoder().decode(AgentConnectionCredentials.self, from: Data(#"{"address":"cleanup-test","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"test"}"#.utf8))
            connection = try await account.agentConnections.add(credentials, name: "Paired test")
        }
        addTeardownBlock { @MainActor in
            Session.forget(connection.id)
            try? await account.agentConnections.remove(connection.id)
        }
        return (AppContext(account: account, variant: .preview, version: "test"), connection.id)
    }

    private func host(_ controller: UIViewController) async throws -> UINavigationController {
        let navigation = UINavigationController(rootViewController: controller)
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in window.isHidden = true; previous?.makeKey() }
        window.layoutIfNeeded()
        return navigation
    }

    private func until(_ condition: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(5)
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition())
    }

    private func serverPage(_ fixture: ServerSettingsFixture) async throws -> ServerSettingsViewController? {
        let (context, id) = try await rig(server: HappyCloud.server(named: "settings-test"), settings: fixture)
        let session = try XCTUnwrap(Session.session(for: id, context: context))
        let settings = SettingsViewController(context: context, computer: id)
        let navigation = try await host(settings)
        try await until { session.permissions != nil }
        var home = HomeSnapshot()
        home.loaded = true
        home.capabilities = ["readReceipts"]
        session.receive(home: home)
        guard fixture.owner else {
            XCTAssertFalse(ServerSettingsViewController.offered(session, receiptsServed: true))
            XCTAssertNil(settings.shownRow("server-settings"))
            return nil
        }
        try await until { settings.shownRow("server-settings") != nil }
        settings.tapRow("server-settings")
        try await until { navigation.topViewController is ServerSettingsViewController && navigation.transitionCoordinator == nil }
        let page = try XCTUnwrap(navigation.topViewController as? ServerSettingsViewController)
        try await until { page.shownRow("server-receipts-enabled") != nil }
        return page
    }

    func testHappyMcpIsAnOwnerSwitchIndependentOfReceipts() async throws {
        let fixture = ServerSettingsFixture(owner: true, happyMcp: false)
        let opened = try await serverPage(fixture)
        let page = try XCTUnwrap(opened)
        let id = "server-happy-mcp"
        XCTAssertEqual(page.shownRowIDs.first, [id])
        XCTAssertEqual(page.shownRow(id)?.title, "Happy MCP")
        XCTAssertEqual(page.shownHeaders.first, Strings.ServerSettings.general.uppercased())
        XCTAssertTrue(page.shownFooters.contains(Strings.ServerSettings.happyMcpFooter))
        XCTAssertEqual(page.shownRow("server-receipts-enabled")?.isOn, false)
        func findSwitch(_ view: UIView) -> UISwitch? {
            if view.accessibilityIdentifier == "settings-toggle:\(id)" { return view as? UISwitch }
            for subview in view.subviews { if let toggle = findSwitch(subview) { return toggle } }
            return nil
        }
        let toggle = try XCTUnwrap(findSwitch(page.view))
        XCTAssertFalse(toggle.isOn)
        toggle.setOn(true, animated: false)
        toggle.sendActions(for: .valueChanged)
        XCTAssertEqual(page.shownRow(id)?.isOn, true)
        let deadline = ContinuousClock.now + .seconds(5)
        while await fixture.patches.isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        let patches = await fixture.patches
        XCTAssertEqual(patches.count, 1)
        let patch = try XCTUnwrap(patches.first?.objectValue)
        XCTAssertEqual(Set(patch.keys), ["happyMcp", "mutationId"])
        XCTAssertEqual(patch["happyMcp"], .object(["enabled": .bool(true)]))
        XCTAssertNotNil(UUID(uuidString: patch["mutationId"]?.stringValue ?? ""))
        XCTAssertEqual(page.shownRow("server-receipts-enabled")?.isOn, false)
    }

    func testHappyMcpIsHiddenOnOlderServersAndFromNonOwners() async throws {
        let oldServer = try await serverPage(ServerSettingsFixture(owner: true, happyMcp: nil))
        XCTAssertNil(oldServer?.shownRow("server-happy-mcp"))
        XCTAssertNotNil(oldServer?.shownRow("server-receipts-enabled"))
        let member = try await serverPage(ServerSettingsFixture(owner: false, happyMcp: true))
        XCTAssertNil(member)
    }

    private func checkProjects(server: String?, offered: Bool) async throws {
        let (context, id) = try await rig(server: server)
        let settings = SettingsViewController(context: context, computer: id)
        let navigation = try await host(settings)
        settings.tapRow("appearance")
        try await until { navigation.topViewController is SettingsPageViewController && navigation.transitionCoordinator == nil }
        let appearance = try XCTUnwrap(navigation.topViewController as? SettingsPageViewController)
        XCTAssertEqual(appearance.shownRowIDs.joined().contains("hide-projects"), offered)

        navigation.popToRootViewController(animated: false)
        let search = try XCTUnwrap(settings.navigationItem.searchController)
        settings.willPresentSearchController(search)
        search.searchBar.text = "Hide projects"
        settings.updateSearchResults(for: search)
        XCTAssertEqual(settings.shownRowIDs.joined().contains("hide-projects"), offered)
        settings.willDismissSearchController(search)

        let home = HomeViewController(context: context, computer: id)
        navigation.setViewControllers([home], animated: false)
        home.loadViewIfNeeded()
        home.beginSearch()
        home.search("Hide projects")
        let results = try XCTUnwrap(home.view.subviews.compactMap { $0 as? HomeSearchResultsView }.first)
        XCTAssertEqual(results.list.shownRows.contains { $0.id == "search:settings:hide-projects" }, offered)
    }

    func testCloudHasNoProjectVisibilitySettingOrSearchResult() async throws {
        try await checkProjects(server: HappyCloud.server(named: "settings-test"), offered: false)
    }

    func testSelfHostedKeepsProjectVisibility() async throws {
        try await checkProjects(server: "https://self-hosted.example", offered: true)
    }

    func testPairedAgentKeepsProjectVisibility() async throws {
        try await checkProjects(server: nil, offered: true)
    }

    func testCloudHidesMonitorAndPolicyDocumentsEvenWhenAdvertised() async throws {
        let (context, id) = try await rig(server: HappyCloud.server(named: "settings-test"))
        let session = try XCTUnwrap(Session.session(for: id, context: context))
        let settings = SettingsViewController(context: context, computer: id)
        let navigation = try await host(settings)
        try await until { session.permissions?.knows(.policyEdit) == true }
        let hidden = [SettingsIndex.systemMonitor, SettingsIndex.instructions, SettingsIndex.securityPolicy]
        XCTAssertEqual(settings.shownRowIDs.joined().filter { id in hidden.contains { $0.id == id } }, [])
        XCTAssertNotNil(settings.shownRow("policies"))
        XCTAssertNotNil(settings.shownRow("usage"))
        capture(settings, navigation, "cloud-settings-agents", at: 330)

        let search = try XCTUnwrap(settings.navigationItem.searchController)
        settings.willPresentSearchController(search)
        for entry in hidden {
            search.searchBar.text = entry.title
            settings.updateSearchResults(for: search)
            XCTAssertNil(settings.shownRow(entry.id), entry.title)
        }
        settings.willDismissSearchController(search)

        let home = HomeViewController(context: context, computer: id)
        navigation.setViewControllers([home], animated: false)
        home.beginSearch()
        let results = try XCTUnwrap(home.view.subviews.compactMap { $0 as? HomeSearchResultsView }.first)
        for entry in hidden {
            home.search(entry.title)
            XCTAssertFalse(results.list.shownRows.contains { $0.id == "search:settings:\(entry.id)" }, entry.title)
        }
    }

    func testMonitorFollowsAdvertisedSourcesInSettingsAndSearch() async throws {
        let (context, id) = try await rig(server: nil)
        let session = try XCTUnwrap(Session.session(for: id, context: context))
        let settings = SettingsViewController(context: context, computer: id)
        let navigation = try await host(settings)
        let monitor = SettingsIndex.systemMonitor
        let search = try XCTUnwrap(settings.navigationItem.searchController)
        let home = HomeViewController(context: context, computer: id)
        navigation.setViewControllers([home, settings], animated: false)
        home.loadViewIfNeeded()
        home.beginSearch()
        home.search(monitor.title)
        let results = try XCTUnwrap(home.view.subviews.compactMap { $0 as? HomeSearchResultsView }.first)
        let cases: [(Set<String>, Bool)] = [([], false), (["hostSystemMonitor"], true), (["unrelated"], false), (["systemMonitorSurfaces"], true)]
        for (flags, offered) in cases {
            var snapshot = HomeSnapshot()
            snapshot.capabilities = flags
            session.receive(home: snapshot)
            home.applyConnection(snapshot)
            XCTAssertEqual(settings.shownRow(monitor.id) != nil, offered, "\(flags)")
            XCTAssertEqual(results.list.shownRows.contains { $0.id == "search:settings:\(monitor.id)" }, offered, "\(flags)")
            settings.willPresentSearchController(search)
            search.searchBar.text = monitor.title
            settings.updateSearchResults(for: search)
            XCTAssertEqual(settings.shownRow(monitor.id) != nil, offered, "\(flags)")
            settings.willDismissSearchController(search)
        }
    }

    /// A Happy Cloud server signs in through the Cloud account: its page has
    /// no Server row and no Sign In Again; a self-hosted server keeps both.
    func testOnlySelfHostedServersShowTheServerAndSignInAgain() async throws {
        for (server, shown) in [(HappyCloud.server(named: "settings-test"), false), ("https://self-hosted.example", true)] {
            let (context, id) = try await rig(server: server)
            let settings = SettingsViewController(context: context, computer: id)
            _ = try await host(settings)
            XCTAssertEqual(settings.shownRow("server") != nil, shown, "\(server): \(settings.shownRowIDs)")
            XCTAssertEqual(settings.shownRow("server-sign-in") != nil, shown, "\(server): \(settings.shownRowIDs)")
            XCTAssertEqual(settings.shownRow("sign-out")?.title, Strings.ServerSignIn.signOut, "\(server) can't be signed out of")
            XCTAssertNil(settings.shownRow("disconnect"), "only a paired computer disconnects")
        }
    }

    /// Privacy is a card of its own, and its page holds this phone's
    /// Analytics switch with the words on what it shares, and the privacy
    /// policy under it.
    func testPrivacyIsACardOfItsOwnWithAnalyticsOnItsPage() async throws {
        let (context, id) = try await rig(server: HappyCloud.server(named: "settings-test"))
        let settings = SettingsViewController(context: context, computer: id)
        let navigation = try await host(settings)
        XCTAssertTrue(settings.shownRowIDs.contains([SettingsIndex.privacySettings.id]), "\(settings.shownRowIDs)")
        XCTAssertNil(settings.shownRow(SettingsIndex.analytics.id))
        XCTAssertEqual(settings.shownRow(SettingsIndex.privacySettings.id)?.title, Strings.SettingsAccount.privacy)
        settings.tapRow(SettingsIndex.privacySettings.id)
        try await until { navigation.topViewController is SettingsPageViewController && navigation.transitionCoordinator == nil }
        let page = try XCTUnwrap(navigation.topViewController as? SettingsPageViewController)
        XCTAssertEqual(page.title, Strings.SettingsAccount.privacy)
        XCTAssertEqual(page.shownRowIDs, [[SettingsIndex.analytics.id], [SettingsIndex.privacy.id]])
        XCTAssertEqual(page.shownFooters, [Strings.SettingsAccount.analyticsFooter])
    }

    /// The AI providers row and its page read Inference, desktop's word;
    /// its id stays `providers`, which links and search keep.
    func testTheProvidersRowReadsInference() async throws {
        let (context, id) = try await rig(server: HappyCloud.server(named: "settings-test"))
        let settings = SettingsViewController(context: context, computer: id)
        let navigation = try await host(settings)
        XCTAssertEqual(settings.shownRow(SettingsIndex.providers.id)?.title, "Inference", "\(settings.shownRowIDs)")
        settings.tapRow(SettingsIndex.providers.id)
        try await until { navigation.topViewController is ProvidersViewController && navigation.transitionCoordinator == nil }
        XCTAssertEqual(navigation.topViewController?.title, "Inference")
    }

    /// Desktop's sidebar, group for group: the unheaded first group
    /// (Appearance, Profile, Voice, Data and Storage), then Agents (the
    /// Agents row, then Inference and Compute on Cloud only); the phone's
    /// own cards where they were.
    func testSettingsAreGroupedAsDesktopsSidebar() async throws {
        for (server, agentsGroup) in [(HappyCloud.server(named: "settings-test"), true), ("https://self-hosted.example", false), (nil, false)] {
            let (context, id) = try await rig(server: server)
            let settings = SettingsViewController(context: context, computer: id)
            let navigation = try await host(settings)
            let cards = settings.shownRowIDs
            if let window = navigation.view.window, let scroll = settings.view.subviews.compactMap({ $0 as? UIScrollView }).first {
                // The groups, for a person to look at: the page scrolled to its first group.
                scroll.setContentOffset(CGPoint(x: 0, y: 330 - scroll.adjustedContentInset.top), animated: false)
                window.layoutIfNeeded()
                let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
                let shot = XCTAttachment(image: image)
                shot.name = "settings-groups-\(agentsGroup ? "cloud" : server == nil ? "paired" : "self-hosted")"
                shot.lifetime = .keepAlways
                add(shot)
            }
            let first = try XCTUnwrap(cards.firstIndex { $0.contains(SettingsIndex.appearance.id) }, "\(server ?? "paired"): \(cards)")
            XCTAssertEqual(cards[first], [SettingsIndex.appearance.id, SettingsIndex.profile.id, SettingsIndex.agentVoice.id, SettingsIndex.dataStorage.id] + (agentsGroup ? [SettingsIndex.notifications.id] : []))
            XCTAssertEqual(cards[first + 1], [SettingsIndex.supportBoba.id])
            XCTAssertEqual(cards[first + 2].first, SettingsIndex.agents.id)
            XCTAssertEqual(cards[first + 2].contains(SettingsIndex.providers.id), agentsGroup, "\(cards)")
            XCTAssertFalse(cards[first + 2].contains(SettingsIndex.systemMonitor.id), "No monitor source was advertised")
            XCTAssertEqual(settings.shownHeaders, agentsGroup ? ["AGENTS", "SERVER"] : ["AGENTS"])
            if agentsGroup {
                XCTAssertEqual(cards[first + 3], [SettingsIndex.members.id, SettingsIndex.teams.id])
            }
            XCTAssertEqual(cards[first + (agentsGroup ? 4 : 3)], [SettingsIndex.privacySettings.id])
            if server == nil {
                XCTAssertEqual(cards.last, ["disconnect"])
                XCTAssertNil(settings.shownRow("sign-out"))
            } else {
                XCTAssertEqual(cards.last, ["sign-out"])
            }
        }
    }

    /// Developer mode's line under About, first, while it is on: Version's
    /// ten taps turn it off as they turned it on.
    func testDeveloperModesLineIsUnderVersionWhileItIsOn() async throws {
        let (rigged, id) = try await rig(server: nil)
        let context = AppContext(account: rigged.account, variant: .preview, version: "test")
        context.account.localSettings.devModeEnabled = true
        let settings = SettingsViewController(context: context, computer: id)
        let navigation = try await host(settings)
        /// The line under the card Version is in.
        func aboutFooter() -> String? {
            settings.shownRowIDs.first { $0.contains(SettingsIndex.version.id) }?.last.flatMap { settings.shownRow($0)?.footer }
        }
        XCTAssertEqual(aboutFooter(), Strings.developerModeFooter + "\n\n" + Strings.Settings.aboutFooter)
        captureBottom(settings, navigation, "settings-version-devmode-on")
        for _ in 0..<9 { settings.shownRow(SettingsIndex.version.id)?.action?() }
        XCTAssertTrue(context.account.localSettings.devModeEnabled, "fewer than ten taps turned developer mode off")
        settings.shownRow(SettingsIndex.version.id)?.action?()
        XCTAssertFalse(context.account.localSettings.devModeEnabled, "ten taps on Version didn't turn developer mode off")
        XCTAssertEqual(aboutFooter(), Strings.Settings.aboutFooter)
        // Its alert, once it has come up, out of the picture.
        try await Task.sleep(for: .milliseconds(800))
        XCTAssertTrue(settings.presentedViewController is UIAlertController, "no Developer Mode alert")
        await withCheckedContinuation { done in settings.dismiss(animated: false) { done.resume() } }
        captureBottom(settings, navigation, "settings-version-devmode-off")
    }

    /// The page scrolled to its end, Version and the lines under it, for a person to look at.
    private func captureBottom(_ settings: SettingsViewController, _ navigation: UINavigationController, _ name: String) {
        settings.view.layoutIfNeeded()
        guard let scroll = settings.view.subviews.compactMap({ $0 as? UIScrollView }).first else { return XCTFail("no Settings page") }
        capture(settings, navigation, name, at: max(-scroll.adjustedContentInset.top, scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom))
    }

    /// The page at `offset`, for a person to look at.
    private func capture(_ settings: SettingsViewController, _ navigation: UINavigationController, _ name: String, at offset: CGFloat) {
        guard let window = navigation.view.window, let scroll = settings.view.subviews.compactMap({ $0 as? UIScrollView }).first
        else { return XCTFail("no Settings page") }
        scroll.setContentOffset(CGPoint(x: 0, y: offset), animated: false)
        window.layoutIfNeeded()
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        let shot = XCTAttachment(image: image)
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    /// A vault is renamed from its row's menu, its own screen's and the
    /// Files page's, through a cluster's `/v0/vaults/:id` or a Happy
    /// Agent's Surface. Whoever may only read it can't: greyed in
    /// the first and last, absent from its screen's. The one an older server
    /// calls its Policy vault is like any other.
    func testAVaultIsRenamedFromEachOfItsMenus() async throws {
        try XCTSkipUnless(SurfaceKinds.vaultsEnabled, "vaults are hidden")
        for server in [HappyCloud.server(named: "settings-test"), nil] {
            let cloud = server != nil
            let renames = SentRenames()
            let (context, id) = try await rig(server: server, renames: renames)
            let home = HomeViewController(context: context, computer: id)
            _ = try await host(home)
            let session = try XCTUnwrap(Session.session(for: id, context: context))
            if cloud { try await until { session.vaultAccess("designs").canWrite(session.gate) } }

            func held(_ vaultId: String) throws -> MenuItem {
                var row = Row(id: "row", nodeId: "row", kind: .space, label: "Designs", mark: .glyph("vault"), targetKind: cloud ? "vault" : "surface")
                row.targetId = vaultId
                row.surfaceType = "vault"
                return try XCTUnwrap((home.menu(row) ?? []).flatMap { $0 }.first { $0.title == Strings.Vaults.rename })
            }
            func sent(_ count: Int) async throws -> [String] {
                for _ in 0..<250 where await renames.all.count < count { try await Task.sleep(for: .milliseconds(20)) }
                return await renames.all
            }
            let route = cloud ? "/v0/vaults/designs" : "/v0/surfaces/designs"

            let row = try held("designs")
            XCTAssertFalse(row.disabled)
            row.run()
            try await name("One", over: home)
            var all = try await sent(1)
            XCTAssertEqual(all, ["\(route) One"])

            let vault = VaultViewController(session: session, surfaceId: "designs", vaultName: "One")
            _ = try await host(vault)
            try XCTUnwrap(Self.rename(in: vault.moreItems())).performWithSender(nil, target: nil)
            try await name("Two", over: vault)
            all = try await sent(2)
            XCTAssertEqual(all.last, "\(route) Two")
            try await until { vault.title == "Two" }

            let files = FilesViewController(session: session)
            _ = try await host(files)
            try await until { files.lists("vault:designs") }
            let page = try XCTUnwrap(Self.rename(in: files.menu("vault:designs")?.children ?? []))
            XCTAssertFalse(page.attributes.contains(.disabled))
            page.performWithSender(nil, target: nil)
            try await name("Three", over: files)
            all = try await sent(3)
            XCTAssertEqual(all.last, "\(route) Three")
            guard cloud else { continue }
            // Its screen, open all along, follows a rename made elsewhere.
            try await until { vault.title == "Three" }

            for (other, closed) in [("shared", true), ("policy", false)] {
                XCTAssertEqual(try held(other).disabled, closed, other)
                XCTAssertEqual(Self.rename(in: VaultViewController(session: session, surfaceId: other, vaultName: other).moreItems()) == nil, closed, other)
                XCTAssertEqual(Self.rename(in: files.menu("vault:\(other)")?.children ?? [])?.attributes.contains(.disabled), closed, other)
            }
        }
    }

    private static func rename(in items: [UIMenuElement]) -> UIAction? {
        items.lazy.compactMap { ($0 as? UIMenu).map { rename(in: $0.children) } ?? ($0 as? UIAction).flatMap { $0.title == Strings.Vaults.rename ? $0 : nil } }.first
    }

    /// Answers the name asked over `screen`, as typed and saved.
    private func name(_ name: String, over screen: UIViewController) async throws {
        try await until { screen.presentedViewController is UIAlertController && screen.presentedViewController?.transitionCoordinator == nil }
        let alert = try XCTUnwrap(screen.presentedViewController as? UIAlertController)
        XCTAssertEqual(alert.title, Strings.Vaults.renameTitle)
        alert.textFields?.first?.text = name
        let save = try XCTUnwrap(alert.actions.first { $0.title == Strings.Vaults.save })
        // UIAlertAction exposes no public invocation API to hosted tests.
        typealias Handler = @convention(block) (UIAlertAction) -> Void
        let handler = try XCTUnwrap(save.value(forKey: "handler"))
        await withCheckedContinuation { done in alert.dismiss(animated: false) { done.resume() } }
        unsafeBitCast(handler as AnyObject, to: Handler.self)(save)
    }

    func testLocalSearchShowsThePolicyVaultAsAnyOther() async throws {
        try XCTSkipUnless(SurfaceKinds.vaultsEnabled, "vaults are hidden")
        let (context, id) = try await rig(server: HappyCloud.server(named: "settings-test"))
        let home = HomeViewController(context: context, computer: id)
        _ = try await host(home)
        home.beginSearch()
        home.search("Instructions")
        let results = try XCTUnwrap(home.view.subviews.compactMap { $0 as? HomeSearchResultsView }.first)
        try await until { results.list.shownRows.contains { $0.label == "Instructions" } }
        XCTAssertEqual(results.list.shownRows.first { $0.label == "Instructions" }?.mark, .glyph("vault"))
    }
}
#endif
