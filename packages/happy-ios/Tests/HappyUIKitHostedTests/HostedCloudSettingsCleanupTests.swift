#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

private struct CleanupTransport: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if path == "/v0/surfaces" {
            return HTTP1Response(status: 200, body: Data(#"{"surfaces":[{"id":"policy","type":"vault","name":"Instructions","access":"write","policyVault":true}]}"#.utf8))
        }
        return HTTP1Response(status: 404)
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.notConnectedToInternet) }
    func reset() async {}
    func close() async {}
}

@MainActor
final class HostedCloudSettingsCleanupTests: XCTestCase {
    private func rig(server: String?) async throws -> (AppContext, String) {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "cleanup-test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in CleanupTransport() })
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

    /// A Happy Cloud server signs in through the Cloud account: its page has
    /// no Server row and no Sign In Again; a self-hosted server keeps both.
    func testOnlySelfHostedServersShowTheServerAndSignInAgain() async throws {
        for (server, shown) in [(HappyCloud.server(named: "settings-test"), false), ("https://self-hosted.example", true)] {
            let (context, id) = try await rig(server: server)
            let settings = SettingsViewController(context: context, computer: id)
            _ = try await host(settings)
            XCTAssertEqual(settings.shownRow("server") != nil, shown, "\(server): \(settings.shownRowIDs)")
            XCTAssertEqual(settings.shownRow("server-sign-in") != nil, shown, "\(server): \(settings.shownRowIDs)")
            XCTAssertNotNil(settings.shownRow("disconnect"), "\(server) can't be signed out of")
        }
    }

    /// Privacy is a card of its own, and its page holds this phone's
    /// Analytics switch with the words on what it shares.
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
        XCTAssertEqual(page.shownRowIDs, [[SettingsIndex.analytics.id]])
        XCTAssertEqual(page.shownFooters, [Strings.SettingsAccount.privacyDescription])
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
            XCTAssertEqual(cards[first], [SettingsIndex.appearance.id, SettingsIndex.profile.id, SettingsIndex.agentVoice.id, SettingsIndex.dataStorage.id])
            XCTAssertEqual(cards[first + 1], [SettingsIndex.supportBoba.id])
            XCTAssertEqual(cards[first + 2].first, SettingsIndex.agents.id)
            XCTAssertEqual(cards[first + 2].contains(SettingsIndex.providers.id), agentsGroup, "\(cards)")
            XCTAssertEqual(settings.shownHeaders, ["AGENTS"])
            XCTAssertEqual(cards[first + 3], [SettingsIndex.privacySettings.id])
            XCTAssertEqual(cards.last, ["disconnect"])
        }
    }

    /// Settings' Happy Cloud switch, a card above Privacy: the build's
    /// default (off in the App Store app, on in the preview app) with
    /// nothing kept until it is turned; turned, it is what every build
    /// offers from then on.
    func testHappyCloudSwitchIsThePhonesOwn() async throws {
        let defaults = UserDefaults.standard
        let kept = defaults.object(forKey: "happy-cloud")
        defer { defaults.set(kept, forKey: "happy-cloud") }
        for variant in [AppVariant.production, .preview] {
            defaults.removeObject(forKey: "happy-cloud")
            let (rigged, id) = try await rig(server: nil)
            let context = AppContext(account: rigged.account, variant: variant, version: "test")
            let plain = SettingsViewController(context: context, computer: id)
            _ = try await host(plain)
            XCTAssertNil(plain.shownRow(SettingsIndex.happyCloud.id), "the switch shows outside developer mode")
            XCTAssertFalse(plain.shownRowTitles.joined().contains(HappyCloud.name), "\(plain.shownRowTitles)")
            let search = try XCTUnwrap(plain.navigationItem.searchController)
            plain.willPresentSearchController(search)
            search.searchBar.text = "Happy Cloud"
            plain.updateSearchResults(for: search)
            XCTAssertFalse(plain.shownRowIDs.joined().contains(SettingsIndex.happyCloud.id), "Settings' search finds the switch outside developer mode")
            plain.willDismissSearchController(search)
            let offered = HappyCloud.isOffered(in: variant)
            context.account.localSettings.devModeEnabled = true
            XCTAssertEqual(HappyCloud.isOffered(in: variant), offered, "developer mode changed Happy Cloud")
            let settings = SettingsViewController(context: context, computer: id)
            let navigation = try await host(settings)
            XCTAssertEqual(settings.shownRow(SettingsIndex.happyCloud.id)?.isOn, variant == .preview, "\(variant)")
            XCTAssertNil(defaults.object(forKey: "happy-cloud"), "kept before the switch was turned")
            let at = capture(settings, navigation, "settings-happy-cloud-\(variant)-default")
            let found = try XCTUnwrap(settings.navigationItem.searchController)
            settings.willPresentSearchController(found)
            found.searchBar.text = "Happy Cloud"
            settings.updateSearchResults(for: found)
            XCTAssertTrue(settings.shownRowIDs.joined().contains(SettingsIndex.happyCloud.id), "Settings' search doesn't find the switch in developer mode")
            settings.willDismissSearchController(found)
            settings.shownRow(SettingsIndex.happyCloud.id)?.toggled?(variant != .preview)
            XCTAssertEqual(defaults.object(forKey: "happy-cloud") as? Bool, variant != .preview)
            XCTAssertEqual(HappyCloud.isOffered(in: variant), variant != .preview)
            XCTAssertEqual(settings.shownRow(SettingsIndex.happyCloud.id)?.isOn, variant != .preview)
            capture(settings, navigation, "settings-happy-cloud-\(variant)-turned")
            context.account.localSettings.devModeEnabled = false
            XCTAssertEqual(HappyCloud.isOffered(in: variant), variant != .preview, "leaving developer mode changed Happy Cloud")
            let after = SettingsViewController(context: context, computer: id)
            let afterNavigation = try await host(after)
            XCTAssertNil(after.shownRow(SettingsIndex.happyCloud.id), "the switch stays after developer mode is left")
            // The same place on the page, developer mode off: no card.
            capture(after, afterNavigation, "settings-happy-cloud-\(variant)-devmode-off", at: at)
        }
        // Home's search reads these; the switch is in neither.
        XCTAssertFalse(SettingsIndex.computer.contains { $0.id == SettingsIndex.happyCloud.id })
        XCTAssertFalse(SettingsIndex.happyAccount.contains { $0.id == SettingsIndex.happyCloud.id })
    }

    /// Developer mode's line under About, first, while it is on: Version's
    /// ten taps turn it off as they turned it on, which hides the Happy
    /// Cloud switch again and leaves its value as it was.
    func testDeveloperModesLineIsUnderVersionWhileItIsOn() async throws {
        let defaults = UserDefaults.standard
        let kept = defaults.object(forKey: "happy-cloud")
        defer { defaults.set(kept, forKey: "happy-cloud") }
        defaults.removeObject(forKey: "happy-cloud")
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
        XCTAssertNotNil(settings.shownRow(SettingsIndex.happyCloud.id))
        let offered = HappyCloud.isOffered(in: .preview)
        captureBottom(settings, navigation, "settings-version-devmode-on")
        for _ in 0..<9 { settings.shownRow(SettingsIndex.version.id)?.action?() }
        XCTAssertTrue(context.account.localSettings.devModeEnabled, "fewer than ten taps turned developer mode off")
        settings.shownRow(SettingsIndex.version.id)?.action?()
        XCTAssertFalse(context.account.localSettings.devModeEnabled, "ten taps on Version didn't turn developer mode off")
        XCTAssertEqual(aboutFooter(), Strings.Settings.aboutFooter)
        XCTAssertNil(settings.shownRow(SettingsIndex.happyCloud.id), "the switch stays after developer mode is turned off")
        XCTAssertEqual(HappyCloud.isOffered(in: .preview), offered, "turning developer mode off changed Happy Cloud")
        XCTAssertNil(defaults.object(forKey: "happy-cloud"), "turning developer mode off kept a Happy Cloud value")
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

    /// The page scrolled to the Happy Cloud card, for a person to look at.
    @discardableResult
    private func capture(_ settings: SettingsViewController, _ navigation: UINavigationController, _ name: String) -> CGFloat {
        // The cards fill in at layout; after a search they were none.
        settings.view.layoutIfNeeded()
        guard let scroll = settings.view.subviews.compactMap({ $0 as? UIScrollView }).first,
              let toggle = Self.subview(UISwitch.self, in: scroll, where: { $0.accessibilityIdentifier == "settings-toggle:\(SettingsIndex.happyCloud.id)" })
        else { XCTFail("no Happy Cloud switch on the page"); return 0 }
        let at = toggle.convert(toggle.bounds, to: scroll)
        let offset = max(-scroll.adjustedContentInset.top, at.midY - scroll.bounds.height / 2)
        capture(settings, navigation, name, at: offset)
        return offset
    }

    private static func subview<View: UIView>(_ type: View.Type, in view: UIView, where match: (View) -> Bool) -> View? {
        for child in view.subviews {
            if let found = child as? View, match(found) { return found }
            if let found = subview(type, in: child, where: match) { return found }
        }
        return nil
    }

    func testLocalSearchKeepsThePolicyVaultLock() async throws {
        try XCTSkipUnless(SurfaceKinds.chatsAndVaultsEnabled, "vaults are hidden")
        let (context, id) = try await rig(server: HappyCloud.server(named: "settings-test"))
        let home = HomeViewController(context: context, computer: id)
        _ = try await host(home)
        home.beginSearch()
        home.search("Instructions")
        let results = try XCTUnwrap(home.view.subviews.compactMap { $0 as? HomeSearchResultsView }.first)
        try await until { results.list.shownRows.contains { $0.label == "Instructions" } }
        XCTAssertEqual(results.list.shownRows.first { $0.label == "Instructions" }?.mark, .glyph(Rows.lockGlyph))
    }
}
#endif