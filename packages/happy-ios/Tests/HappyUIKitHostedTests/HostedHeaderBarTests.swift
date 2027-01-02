#if canImport(UIKit)
import Foundation
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

private struct HeaderNoNetwork: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        throw URLError(.notConnectedToInternet)
    }
}

private struct HeaderNoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection {
        throw URLError(.notConnectedToInternet)
    }
}

private struct HeaderUnreachable: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        throw URLError(.cannotConnectToHost)
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        throw URLError(.cannotConnectToHost)
    }
    func reset() async {}
    func close() async {}
}

/// Home, chat and settings under a running window: the bar is UIKit's,
/// clear, its items in `HeaderBar.Trailing`'s order with the switcher alone
/// at the left; and search opens over the bar, finds, and closes, with
/// the bar and home's list back as they were. With `HAPPY_PREVIEW_DIR` set, it writes what it saw.
@MainActor
final class HostedHeaderBarTests: XCTestCase {
    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
    }

    private static let rows: [Row] = [
        Row(id: "space:happy", nodeId: "happy", kind: .space, label: "Happy", mark: .happy, isHappy: true, agentId: "agent-happy", spaceId: "happy"),
        Row(id: "section:priority", nodeId: "priority", kind: .section, label: "Priority", collapsed: false),
    ] + (0..<40).map { index in
        Row(id: "space:\(index)", nodeId: "n\(index)", kind: .space, label: "Work item \(index)", mark: .glyph(index.isMultiple(of: 2) ? "tasks" : "agents"), agentId: "agent-\(index)", spaceId: "s\(index)")
    }

    private func agentHome(style: UIUserInterfaceStyle) async throws -> (UIWindow, UINavigationController, AgentHomeViewController, SidebarList) {
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()),
            clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(),
            storeDirectory: nil,
            agentTransport: { _ in HeaderUnreachable() },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: HeaderNoNetwork(),
            connector: HeaderNoSockets()
        )
        await controller.agentConnections.setForeground(false)
        let computer = try await controller.agentConnections.add(
            JSONDecoder().decode(AgentConnectionCredentials.self, from: Data(#"{"address":"header-test","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"token"}"#.utf8)),
            name: "Steve’s Mac"
        )
        addTeardownBlock { @MainActor in
            Session.forget(computer.id)
            try? await controller.agentConnections.remove(computer.id)
        }
        let context = AppContext(account: controller, variant: .preview, version: "test")
        let home = AgentHomeViewController(context: context, id: computer.id)
        let navigation = UINavigationController(rootViewController: home)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let scene = try await hostedActiveScene()
        let window = hostedKeyWindow(in: scene, root: navigation)
        window.overrideUserInterfaceStyle = style
        window.layoutIfNeeded()
        let sidebar = try XCTUnwrap(Self.subview(SidebarList.self, in: home.view))
        sidebar.apply(Self.rows)
        await sidebar.settle()
        home.view.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(200))
        return (window, navigation, home, sidebar)
    }

    private struct ListState: Equatable {
        var ids: [String]
        var offset: CGFloat
        var inset: UIEdgeInsets
        var frame: CGRect
    }

    private func state(_ sidebar: SidebarList, lift: CGFloat = 0) -> ListState {
        // Its own place, less what it is lifted by while search is open.
        ListState(ids: sidebar.rows.map(\.id), offset: sidebar.contentOffsetY, inset: sidebar.contentInsets, frame: sidebar.frame.offsetBy(dx: 0, dy: -lift))
    }

    /// An iPhone's ☰ (its drawer's) at the left and the switcher the
    /// bar's title, centred; the iPad's switcher at the left.
    func testAgentHomeBarIsClearWithTheSwitcherAtTheLeft() async throws {
        let (window, _, home, _) = try await agentHome(style: .light)
        defer { window.isHidden = true }
        let item = home.navigationItem
        XCTAssertNil(item.searchController, "search is in the list")
        let phone = UIDevice.current.userInterfaceIdiom == .phone
        let left = item.leftBarButtonItems?.map { $0.customView?.accessibilityIdentifier ?? $0.accessibilityIdentifier } ?? []
        XCTAssertEqual(left, phone ? ["drawer-menu"] : ["account-switcher"])
        let switcher = try XCTUnwrap(item.accountSwitcher)
        XCTAssertEqual(item.titleView === switcher, phone)
        if phone, let bar = home.navigationController?.navigationBar {
            let frame = switcher.convert(switcher.bounds, to: bar)
            XCTAssertEqual(frame.midX, bar.bounds.midX, accuracy: 1, "the switcher isn't centred")
        }
        // The bar gives a custom item 36: the picture must sit inside it.
        // The title's own glass reaches round it, as the bar's does.
        for child in switcher.subviews where !child.isHidden && !(child is GlassCapsuleView) {
            XCTAssertTrue(switcher.bounds.contains(child.frame), "\(child) is cut by the bar")
        }
        let right = item.rightBarButtonItems?.map(\.accessibilityIdentifier) ?? []
        // Right to left: Settings, then the call; an iPhone's Settings is
        // its drawer's.
        XCTAssertEqual(right, UIDevice.current.userInterfaceIdiom == .phone ? ["voice-call"] : ["settings", "voice-call"])
        try Self.assertCompose(home)
        let bar = try XCTUnwrap(home.navigationController?.navigationBar)
        Self.assertClear(bar)
    }

    /// As the sidebar, the call stays beside the switcher, as on the phone;
    /// only settings leaves, for the sidebar's foot.
    func testAsTheSidebarTheCallStaysInTheHeader() async throws {
        let (window, navigation, home, _) = try await agentHome(style: .light)
        defer { window.isHidden = true }
        navigation.traitOverrides.isSidebarColumn = true
        navigation.updateTraitsIfNeeded()
        home.updateTraitsIfNeeded()
        XCTAssertTrue(home.traitCollection.isSidebarColumn)
        let right = home.navigationItem.rightBarButtonItems?.map(\.accessibilityIdentifier) ?? []
        XCTAssertEqual(right, ["voice-call"])
        XCTAssertEqual(home.navigationItem.accountSwitcher?.accessibilityIdentifier, "account-switcher")
    }

    func testSearchOpensOverTheHeaderFindsAndGivesHomeBack() async throws {
        for (style, name) in [(UIUserInterfaceStyle.light, "light"), (.dark, "dark")] {
            let (window, navigation, home, sidebar) = try await agentHome(style: style)
            defer { window.isHidden = true }
            keep(window, "home-top-\(name)")
            // Mid-scroll: the case that moved before.
            sidebar.setContentOffsetY(400)
            home.view.layoutIfNeeded()
            try await Task.sleep(for: .milliseconds(200))
            keep(window, "home-scrolled-\(name)")
            let before = state(sidebar)

            // The header's row, by what stands in it: an open iPhone Duo's
            // starts a little under its taller bar's top.
            let switcher = try XCTUnwrap(home.navigationItem.accountSwitcher)
            let header = switcher.convert(switcher.bounds, to: window)
            home.search.begin()
            try await Task.sleep(for: .milliseconds(600))
            XCTAssertTrue(home.search.isActive)
            // The field has the header's row: the bar is up and out of sight
            // with nothing in it, never hidden, and the toolbar is away.
            let outermost = UIDevice.current.userInterfaceIdiom == .phone ? "voice-call" : "settings"
            let bar = navigation.navigationBar
            XCTAssertEqual(bar.alpha, 0)
            XCTAssertLessThan(bar.transform.ty, 0)
            XCTAssertFalse(navigation.isNavigationBarHidden)
            XCTAssertTrue(navigation.isToolbarHidden)
            // Up the side, the bar is beside the field and keeps its buttons.
            XCTAssertEqual(home.navigationItem.rightBarButtonItems?.compactMap(\.accessibilityIdentifier) ?? [], home.keepsBarInSearch ? ["voice-call"] : [])
            let field = home.search.field.convert(home.search.field.bounds, to: window)
            let lift = sidebar.frame.minY
            XCTAssertLessThan(lift, 0, "the list goes up as it fades")
            XCTAssertEqual(sidebar.alpha, 0)
            XCTAssertEqual(field.midY, header.midY, accuracy: 0.5, "the field isn't on the header's row")
            XCTAssertEqual(state(sidebar, lift: lift), before, "opening search moved home")
            let results = try XCTUnwrap(Self.subview(HomeSearchResultsView.self, in: home.view))
            XCTAssertTrue(results.showsResults, "empty search also covers home")
            keep(window, "search-open-\(name)")

            type("settings", into: home.search)
            try await Task.sleep(for: .milliseconds(300))
            XCTAssertTrue(results.showsResults)
            XCTAssertTrue(results.list.rows.contains { $0.kind == .result }, "the settings quick action answers")
            XCTAssertEqual(state(sidebar, lift: lift), before, "results replaced or moved home")
            keep(window, "search-results-\(name)")

            type("zzzz-nothing", into: home.search)
            try await Task.sleep(for: .milliseconds(300))
            XCTAssertTrue(results.showsResults)
            XCTAssertEqual(state(sidebar, lift: lift), before)
            keep(window, "search-nothing-\(name)")

            type("", into: home.search)
            try await Task.sleep(for: .milliseconds(200))
            XCTAssertTrue(results.showsResults)
            XCTAssertEqual(state(sidebar, lift: lift), before)

            // A result opens its screen; back, the search is still there.
            type("settings", into: home.search)
            try await Task.sleep(for: .milliseconds(200))
            let open = try XCTUnwrap(results.list.rows.first { $0.id == "search:actions:settings" })
            await results.list.settle()
            let row = try XCTUnwrap(results.list.view(for: open.id))
            results.list.tap(row, at: CGPoint(x: row.box.midX, y: row.box.midY))
            try await settle(navigation)
            XCTAssertTrue(navigation.topViewController is SettingsViewController)
            XCTAssertEqual(bar.alpha, 1, "the pushed screen has no header")
            XCTAssertEqual(bar.transform, .identity)
            navigation.popViewController(animated: true)
            try await settle(navigation)
            XCTAssertTrue(navigation.topViewController === home)
            XCTAssertTrue(home.search.isActive)
            XCTAssertEqual(home.search.query, "settings")
            XCTAssertEqual(bar.alpha, 0)
            XCTAssertEqual(state(sidebar, lift: lift), before)

            home.search.end()
            try await Task.sleep(for: .milliseconds(600))
            XCTAssertFalse(home.search.isActive)
            XCTAssertFalse(results.showsResults)
            XCTAssertEqual(bar.alpha, 1)
            XCTAssertEqual(bar.transform, .identity)
            try Self.assertCompose(home)
            XCTAssertEqual(home.navigationItem.accountSwitcher?.accessibilityIdentifier, "account-switcher")
            XCTAssertEqual(home.navigationItem.rightBarButtonItems?.first?.accessibilityIdentifier, outermost)
            XCTAssertEqual(state(sidebar), before, "closing search moved home")
            keep(window, "search-closed-\(name)")
        }
    }

    /// The pill is in what the list scrolls, as the rows are: while the
    /// list glides, played by the render server, it is as far from them on
    /// screen as at rest in every frame. Open, it is out over home; closed,
    /// it is in the list again, where that was left.
    func testSearchGlidesWithTheRows() async throws {
        let (window, _, home, sidebar) = try await agentHome(style: .light)
        defer { window.isHidden = true }
        let scrolled = sidebar.list.scrollGestureHostView, search = home.search
        XCTAssertTrue(search.isDescendant(of: scrolled))
        func top(_ view: UIView) -> CGFloat? {
            guard view.window != nil, let layer = view.layer.presentation(), let screen = window.layer.presentation() else { return nil }
            return layer.convert(layer.bounds, to: screen).minY
        }
        let row = try XCTUnwrap(sidebar.view(for: "space:happy"))
        let rest = try XCTUnwrap(top(search.field)), gap = try XCTUnwrap(top(row)) - rest
        var seen: [(pill: CGFloat, gap: CGFloat)] = []
        let watch = TickRecorder { _ in
            guard let row = sidebar.view(for: "space:happy"), let pill = top(search.field), let first = top(row) else { return }
            seen.append((pill, first - pill))
        }
        let start = -sidebar.contentInsets.top
        for offset in [start + 90, start] {
            sidebar.setContentOffsetY(offset, animated: true)
            try await Task.sleep(for: .milliseconds(700))
        }
        watch.stop()
        XCTAssertGreaterThan(seen.filter { $0.pill < rest - 2 && $0.pill > rest - 88 }.count, 4, "no glide was seen")
        for one in seen { XCTAssertEqual(one.gap, gap, accuracy: 0.5, "at \(one.pill) the pill left the rows") }
        XCTAssertEqual(try XCTUnwrap(top(search.field)), rest, accuracy: 0.5)

        // Far down and back, the rows at the top having been let go of.
        sidebar.setContentOffsetY(start + 1200)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertLessThan(try XCTUnwrap(top(search.field)), 0)
        sidebar.setContentOffsetY(start + 20)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(try XCTUnwrap(top(search.field)), rest - 20, accuracy: 0.5)

        search.begin()
        XCTAssertFalse(search.isDescendant(of: scrolled), "open, the list has it no more")
        XCTAssertTrue(search.field.isFirstResponder)
        try await Task.sleep(for: .seconds(1))
        search.end()
        try await until { search.isDescendant(of: scrolled) }
        XCTAssertEqual(try XCTUnwrap(top(search.field)), rest - 20, accuracy: 0.5)
    }

    /// Closed on its way open, and opened on its way closed: the pill and
    /// the header turn round from where they are, with no jump.
    func testSearchTurnsRoundHalfWay() async throws {
        let (window, navigation, home, sidebar) = try await agentHome(style: .light)
        defer { window.isHidden = true }
        let before = state(sidebar)
        // The first keyboard is slow to come: not part of this.
        home.search.begin()
        try await Task.sleep(for: .seconds(1))
        home.search.end()
        try await Task.sleep(for: .seconds(1))
        let field = home.search.field, bar = navigation.navigationBar
        func place() -> CGFloat { field.layer.presentation().map { $0.frame.minY } ?? field.frame.minY }
        let rest = place()
        home.search.begin()
        try await Task.sleep(for: .seconds(1))
        let open = place()
        home.search.end()
        try await Task.sleep(for: .seconds(1))
        XCTAssertLessThan(open, rest - 40)

        var seen: [(time: CFTimeInterval, field: CGFloat, bar: CGFloat)] = []
        let watch = TickRecorder { _ in seen.append((CACurrentMediaTime(), place(), CGFloat(bar.layer.presentation()?.opacity ?? bar.layer.opacity))) }
        var turns: [CGFloat] = []
        for _ in 0..<3 {
            home.search.begin()
            try await until { place() < rest - (rest - open) * 0.4 }
            turns.append(place())
            home.search.end()
            try await until { place() > open + (rest - open) * 0.8 }
        }
        try await Task.sleep(for: .milliseconds(600))
        watch.stop()
        // A busy machine may miss the middle once.
        XCTAssertTrue(turns.contains { $0 > open + 2 }, "it was always open before it was turned round: \(turns)")
        // The spring's own fastest, 2 / its response, over a late frame.
        for (one, two) in zip(seen, seen.dropFirst()) {
            let most = (rest - open) * CGFloat(max(two.time - one.time, 1 / 60.0)) * 14 + 1
            SpeedLimit.less(abs(two.field - one.field), than: most, "the pill jumped from \(one.field) to \(two.field)")
        }
        XCTAssertEqual(place(), rest, accuracy: 0.5)
        XCTAssertEqual(bar.alpha, 1)
        XCTAssertEqual(bar.transform, .identity)
        XCTAssertEqual(home.navigationItem.accountSwitcher?.accessibilityIdentifier, "account-switcher")
        try Self.assertCompose(home)
        XCTAssertEqual(state(sidebar), before)
    }

    /// Compose where home has it: in the toolbar at the foot, or, with the
    /// bar up an iPhone Duo's side, home's own button at that bar's foot and
    /// no toolbar.
    static func assertCompose(_ home: AgentHomeViewController, file: StaticString = #filePath, line: UInt = #line) throws {
        let navigation = try XCTUnwrap(home.navigationController, file: file, line: line)
        let inToolbar = home.toolbarItems?.contains { $0.accessibilityIdentifier == "compose" } == true
        XCTAssertEqual(inToolbar, !home.keepsBarInSearch, file: file, line: line)
        XCTAssertEqual(navigation.isToolbarHidden, home.keepsBarInSearch, file: file, line: line)
        guard home.keepsBarInSearch else { return }
        let button = try XCTUnwrap(navigation.view.subviews.first { $0.accessibilityIdentifier == "compose" }, "no compose beside the bar", file: file, line: line)
        XCTAssertFalse(button.isHidden, file: file, line: line)
        XCTAssertEqual(button.alpha, 1, file: file, line: line)
        XCTAssertTrue(navigation.view.bounds.contains(button.frame), "\(button.frame)", file: file, line: line)
    }

    func testChatAndSettingsHaveTheClearBar() async throws {
        for (style, name) in [(UIUserInterfaceStyle.light, "light"), (.dark, "dark")] {
            let (window, navigation, home, sidebar) = try await agentHome(style: style)
            defer { window.isHidden = true }
            let row = try XCTUnwrap(sidebar.view(for: "space:1"))
            sidebar.tap(row, at: CGPoint(x: row.box.midX, y: row.box.midY))
            try await settle(navigation)
            let chat = try XCTUnwrap(navigation.topViewController as? ChatViewController)
            // Back, the name and Share, feedback before it where there is
            // room: no More menu, no Compose (home's alone).
            XCTAssertEqual(chat.navigationItem.rightBarButtonItems?.map(\.accessibilityIdentifier) ?? [],
                           chat.traitCollection.horizontalSizeClass == .regular ? ["chat-share", "feedback-button"] : ["chat-share"])
            XCTAssertNil(chat.navigationItem.leftBarButtonItems, "Back alone at the left")
            // The name and status sit on one capsule of the system's glass,
            // the bar's 44 tall, inside the room the bar gave the title.
            let header = try XCTUnwrap(chat.navigationItem.titleView as? ChatHeaderView)
            XCTAssertTrue(header.capsule.effect is UIGlassEffect, "the title is on Liquid Glass, not a blur")
            XCTAssertEqual(header.capsule.frame.height, ChatHeaderLayout.Metrics.height)
            XCTAssertTrue(header.bounds.contains(header.capsule.frame), "the capsule runs past what the bar gave it")
            // On the line of the bar's buttons, which sit at the top of its 54.
            let capsule = header.capsule.convert(header.capsule.bounds, to: navigation.navigationBar)
            XCTAssertEqual(capsule.midY, header.convert(header.bounds, to: navigation.navigationBar).midY, accuracy: 1, "the capsule is off the title's line")
            XCTAssertTrue(navigation.navigationBar.bounds.contains(capsule), "the capsule leaves the bar")
            XCTAssertGreaterThan(capsule.minX, 16 + 44, "the capsule runs under Back")
            // "Work item 1" is short: the capsule is Telegram's minimum, or
            // as wide as the widest status where that is wider, on the
            // bar's middle, whatever the status says now.
            XCTAssertEqual(capsule.midX, navigation.navigationBar.bounds.midX, accuracy: 1, "a short title is off the bar's middle")
            let status = try XCTUnwrap(Self.subview(UILabel.self, in: header.capsule.contentView) { $0.accessibilityIdentifier == "chat-status" })
            let font = try XCTUnwrap(status.attributedText?.attribute(.font, at: 0, effectiveRange: nil) as? UIFont)
            let widest = header.statuses.map { words -> CGFloat in
                let size = (words as NSString).size(withAttributes: [.font: font]).width
                return size + (Strings.HeaderStatus.spinning.contains(words) ? ChatHeaderLayout.Metrics.spinner + ChatHeaderLayout.Metrics.spinnerGap : 0)
            }.max() ?? 0
            XCTAssertEqual(capsule.width, max(ChatHeaderLayout.Metrics.minContent, widest) + 2 * ChatHeaderLayout.Metrics.padding, accuracy: 1, "a short title's capsule isn't the minimum")
            XCTAssertNotNil(Self.subview(UILabel.self, in: header.capsule.contentView) { $0.accessibilityIdentifier == "chat-status" }, "the status is on the glass")
            XCTAssertNil(chat.navigationItem.standardAppearance, "the bar's own, shared look")
            Self.assertClear(navigation.navigationBar)
            keep(window, "chat-\(name)")
            navigation.popViewController(animated: false)
            try await settle(navigation)
            SettingsViewController.open(context: try XCTUnwrap(Mirror(reflecting: home).descendant("context") as? AppContext), computer: nil, from: home)
            try await until { navigation.topViewController is SettingsViewController && navigation.transitionCoordinator == nil }
            try await Task.sleep(for: .milliseconds(500))
            let settings = try XCTUnwrap(navigation.topViewController as? SettingsViewController)
            XCTAssertNil(settings.navigationItem.standardAppearance)
            XCTAssertFalse((settings.navigationItem.rightBarButtonItems ?? []).contains { $0.accessibilityIdentifier == "settings-qr" }, "no QR in settings' bar")
            XCTAssertEqual(settings.view.window, window)
            Self.assertClear(navigation.navigationBar)
            keep(window, "settings-\(name)")
        }
    }

    private func until(_ condition: () -> Bool) async throws {
        for _ in 0..<300 where !condition() { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition())
    }

    func testLegacyHomeHasTheSwitcherAndTheClearBar() async throws {
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: HeaderNoNetwork(), connector: HeaderNoSockets()
        )
        try await controller.signIn(Credentials(token: "t", secret: Data(repeating: 7, count: 32)))
        let account = try XCTUnwrap(controller.session)
        let context = AppContext(account: controller, variant: .preview, version: "test")
        let home = LegacyHomeViewController(context: context, session: account)
        let navigation = UINavigationController(rootViewController: home)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let scene = try await hostedActiveScene()
        let window = hostedKeyWindow(in: scene, root: navigation)
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(home.navigationItem.accountSwitcher?.accessibilityIdentifier, "account-switcher")
        // Read on screen from the left: filter, compose (when this home
        // composes), settings outermost; an iPhone's settings is its
        // drawer's, behind ☰ at the left. Named, so a test needs no label.
        let trailing = (home.navigationItem.rightBarButtonItems ?? []).reversed().compactMap(\.accessibilityIdentifier)
        XCTAssertEqual(trailing.first, "filter")
        if UIDevice.current.userInterfaceIdiom == .phone {
            XCTAssertFalse(trailing.contains("settings"))
            XCTAssertEqual(home.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "drawer-menu")
        } else {
            XCTAssertEqual(trailing.last, "settings")
        }
        XCTAssertNil(home.navigationItem.standardAppearance)
        Self.assertClear(navigation.navigationBar)
        keep(window, "legacy-home-light")
    }

    /// A signed-in Happy account and an open agent connection each report
    /// themselves active, from two fields that know nothing of each other
    /// (`AccountController.accounts`: the anon ID and the connections'
    /// active ID). The menu must still tick exactly one, and it has to be
    /// the one the button draws, or the switcher says two things at once.
    func testTheMenuTicksOneAccountWithAComputerAndAnAccountBothActive() async throws {
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentTransport: { _ in HeaderUnreachable() },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: HeaderNoNetwork(), connector: HeaderNoSockets()
        )
        try await controller.signIn(Credentials(token: "t", secret: Data(repeating: 12, count: 32)))
        await controller.agentConnections.setForeground(false)
        let computer = try await controller.agentConnections.add(JSONDecoder().decode(AgentConnectionCredentials.self,
            from: Data(#"{"address":"switcher-test","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"test"}"#.utf8)), name: "A computer")
        addTeardownBlock { @MainActor in try? await controller.agentConnections.remove(computer.id) }

        // Both say they are active: that is the case under test.
        let accounts = controller.accounts
        XCTAssertEqual(accounts.filter(\.isActive).count, 2, "the fixture is not the mixed case")

        let context = AppContext(account: controller, variant: .preview, version: "test")
        let host = UIViewController()
        let switcher = AccountSwitcher(context: context, controller: host)
        let actions = switcher.menuElements().flatMap { ($0 as? UIMenu)?.children ?? [$0] }.compactMap { $0 as? UIAction }
        let ticked = actions.filter { $0.state == .on }
        XCTAssertEqual(ticked.count, 1, "the menu ticked \(ticked.map(\.title))")
        // The button draws the first active one, so the tick belongs there.
        let shown = try XCTUnwrap(accounts.first(where: \.isActive))
        XCTAssertEqual(ticked.first?.accessibilityIdentifier, "account-\(shown.id)")
        // Every account is still offered, with one Add (Self Hosted or
        // Happy Cloud, or a scanned code); Manage Accounts is gone
        // (Settings' accounts card signs one out from its row).
        XCTAssertEqual(actions.dropFirst(accounts.count).map(\.accessibilityIdentifier), ["account-add"])
        XCTAssertEqual(actions.count, accounts.count + 1)
        XCTAssertFalse(actions.contains { $0.accessibilityIdentifier == "account-manage" })
    }

    /// No ground, no blur, no line, the same scrolled as at the edge: the
    /// bar is whatever background the screen has.
    private static func assertClear(_ bar: UINavigationBar, file: StaticString = #filePath, line: UInt = #line) {
        for appearance in [bar.standardAppearance, bar.scrollEdgeAppearance, bar.compactAppearance, bar.compactScrollEdgeAppearance].compactMap({ $0 }) {
            XCTAssertTrue(appearance.backgroundColor == nil || appearance.backgroundColor == .clear, file: file, line: line)
            XCTAssertNil(appearance.backgroundEffect, file: file, line: line)
            XCTAssertTrue(appearance.shadowColor == nil || appearance.shadowColor == .clear, file: file, line: line)
            XCTAssertNil(appearance.backgroundImage, file: file, line: line)
        }
        XCTAssertEqual(bar.standardAppearance, bar.scrollEdgeAppearance, "no change between the edge and scrolled", file: file, line: line)
    }

    private func type(_ text: String, into search: HomeSearchField) {
        search.field.text = text
        search.field.sendActions(for: .editingChanged)
    }

    private func settle(_ navigation: UINavigationController) async throws {
        let deadline = ContinuousClock.now + .seconds(5)
        while navigation.transitionCoordinator != nil, ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTAssertNil(navigation.transitionCoordinator, "the transition never ended")
        try await Task.sleep(for: .milliseconds(100))
    }

    private func keep(_ window: UIWindow, _ name: String) {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            _ = window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
            try? image.pngData()?.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(name).png"))
        }
    }

    private static func subview<T: UIView>(_ type: T.Type, in view: UIView, where test: (T) -> Bool = { _ in true }) -> T? {
        if let match = view as? T, test(match) { return match }
        for child in view.subviews {
            if let match = subview(type, in: child, where: test) { return match }
        }
        return nil
    }
}
#endif
