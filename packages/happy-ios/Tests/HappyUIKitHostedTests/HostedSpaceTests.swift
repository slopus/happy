#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyLayout
@testable import HappyUI
import HappyWire
import UIKit
import WebKit
import XCTest

/// Use the actual WKWebView, CONNECT proxy and isolated origin. Only the far
/// end of the authenticated transport is fake. The HTML sees no credential.
@MainActor
final class HostedSpaceTests: XCTestCase {
    private func waitFor(_ label: String, _ condition: () async -> Bool) async throws {
        for _ in 0..<140 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(50))
        }
        XCTFail("Timed out waiting for \(label)")
        throw BrowserError.timeout
    }

    private func connection(_ server: SpaceTestServer) async throws -> (AppContext, Session) {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "space-ui",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server })
        await account.agentConnections.setForeground(false)
        let connection = try await account.agentConnections.add(AgentConnectionCredentials(address: "space-test", port: 1, deviceID: UUID().uuidString, deviceToken: "test-session"), name: "Test")
        let context = AppContext(account: account, variant: .development, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        addTeardownBlock { @MainActor [context] in
            await session.engine.stop()
            Session.forget(connection.id)
            try? await context.account.agentConnections.remove(connection.id)
        }
        await session.store.externalCapabilities(try await session.client.health().capabilities)
        try await waitFor("Spaces capability") { session.snapshot.references.servesSpaces }
        return (context, session)
    }

    func testBackRemainsTappableAfterAccessIsRemoved() async throws {
        try await checkUnavailableBack(Strings.Spaces.removed, preview: false) { await $0.setAllowed(false) }
    }

    func testBackRemainsTappableAfterDraftDisappears() async throws {
        try await checkUnavailableBack(Strings.Spaces.draftGone, preview: true) { await $0.finishDraft() }
    }

    func testBackRemainsTappableDuringInitialLoadRetries() async throws {
        try await checkUnavailableBack(Strings.Spaces.retrying, preview: false)
    }

    func testUnsupportedEditionStopsRetryingAndKeepsBack() async throws {
        try await checkUnavailableBack(Strings.Spaces.unsupported, preview: false)
    }

    func testEscapeCloseWindowAndVoiceOverEscapeDismissTheViewer() async throws {
        let server = SpaceTestServer()
        let (_, session) = try await connection(server)
        let host = UIViewController()
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: host)
        defer { window.isHidden = true }
        for input in [UIKeyCommand.inputEscape, "w", "VoiceOver"] {
            let viewer = SpaceViewController(session: session, id: SpaceTestServer.id, preview: true)
            host.present(viewer, animated: false)
            try await waitFor("page loaded for keyboard test") { (viewer.children.first as? BrowserViewController)?.web?.title == "finished" }
            if input == "VoiceOver" { XCTAssertTrue(viewer.accessibilityPerformEscape()) }
            else {
                let command = try XCTUnwrap(viewer.keyCommands?.first { $0.input == input })
                XCTAssertEqual(command.modifierFlags, input == "w" ? .command : [])
                XCTAssertTrue(command.wantsPriorityOverSystemBehavior)
                let selector = try XCTUnwrap(command.action)
                XCTAssertTrue(UIApplication.shared.sendAction(selector, to: nil, from: command, for: nil))
            }
            try await waitFor("dismissed Space") { host.presentedViewController == nil && host.view.window === window }
        }
    }

    /// An open Space's menu has Edit, on a server that keeps icons, and its
    /// title is the Space's name now, not the one its version was made with.
    func testAnOpenSpaceIsEditedAndNamedByItsSpace() async throws {
        let server = SpaceTestServer()
        let (_, session) = try await connection(server)
        await session.store.externalCapabilities(AgentWire.Health.Capabilities(spaces: true, entityAvatars: true))
        try await waitFor("icons offered") { EntityIconActions.offered(session) }
        let viewer = SpaceViewController(session: session, id: SpaceTestServer.id, preview: false, title: "Before")
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: viewer)
        defer { window.isHidden = true }
        try await waitFor("loaded Space") { (viewer.children.first as? BrowserViewController)?.web?.title == "finished" }
        XCTAssertEqual(viewer.title, "Test")
        let edit = viewer.actionItems().compactMap { $0 as? UIMenu }.flatMap(\.children).compactMap { $0 as? UIAction }.first { $0.title == Strings.EntityIcons.edit }
        XCTAssertEqual(edit?.attributes, [], "its manager may change it")
        let button = try XCTUnwrap(viewer.view.subviews.compactMap { $0 as? UIButton }.first { $0.accessibilityIdentifier == "space-actions" })
        XCTAssertFalse(button.isHidden)
    }

    /// The system installs its own unavailable view. Sending a button action
    /// directly wouldn't detect an overlay intercepting the only way out.
    private func checkUnavailableBack(_ text: String, preview: Bool, afterLoad: ((SpaceTestServer) async -> Void)? = nil) async throws {
        let server = SpaceTestServer()
        let (_, session) = try await connection(server)
        let host = UIViewController()
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: host)
        defer { window.isHidden = true }
        if afterLoad == nil { await server.failReads(text == Strings.Spaces.unsupported ? [200] : [503, 503, 503]) }
        let viewer = SpaceViewController(session: session, id: SpaceTestServer.id, preview: preview)
        host.present(viewer, animated: true)
        try await waitFor("full-screen presentation") { viewer.viewIfLoaded?.window === window && viewer.transitionCoordinator == nil }
        if let afterLoad {
            try await waitFor("loaded Space") { (viewer.children.first as? BrowserViewController)?.web?.title == "finished" }
            await afterLoad(server)
            await session.store.externalEvent(.object(["type": .string("spaces.changed")]))
        }
        try await waitFor(text) { (viewer.contentUnavailableConfiguration as? UIContentUnavailableConfiguration)?.text == text }
        if text == Strings.Spaces.unsupported {
            try await Task.sleep(for: .milliseconds(1200))
            let reads = await server.editionReads.count
            XCTAssertEqual(reads, 1)
            XCTAssertTrue(viewer.children.isEmpty)
        }
        try await Task.sleep(for: .milliseconds(350))
        window.layoutIfNeeded()
        let back = try XCTUnwrap(viewer.view.subviews.compactMap { $0 as? UIButton }.first { $0.accessibilityIdentifier == "space-back" })
        XCTAssertEqual(back.accessibilityValue, text)
        let point = back.convert(CGPoint(x: back.bounds.midX, y: back.bounds.midY), to: window)
        let hit = try XCTUnwrap(window.hitTest(point, with: nil))
        XCTAssertTrue(hit === back || hit.isDescendant(of: back), "Back hit \(type(of: hit)) during \(text)")
        try XCTSkipUnless(HostedFinger.available, "Touch simulation unavailable")
        try await HostedFinger.tap(at: point, in: window)
        try await waitFor("Back returns from \(text)") { host.presentedViewController == nil && host.view.window === window }
    }

    func testInvalidRechecksKeepInputAndWaitForTheNextEventButRefusalClosesThePage() async throws {
        let server = SpaceTestServer()
        let (_, session) = try await connection(server)
        let viewer = SpaceViewController(session: session, id: SpaceTestServer.id, preview: false)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: viewer)
        defer { window.isHidden = true }
        func web() -> WKWebView? { (viewer.children.first as? BrowserViewController)?.web }
        func change() async { await session.store.externalEvent(.object(["type": .string("spaces.changed")])) }
        try await waitFor("authorized live page") { web()?.title == "finished" }
        let original = try XCTUnwrap(web())
        _ = try await original.evaluateJavaScript("document.body.appendChild(document.createElement('input')).value='unsaved'")
        for status in [200, 400, 422] {
            let initial = await server.editionReads.count
            await server.failReads([status]) // A 200 with an empty body fails decoding.
            await change()
            try await waitFor("edition recheck") { await server.editionReads.count > initial }
            try await Task.sleep(for: .milliseconds(1200))
            let reads = await server.editionReads.count
            XCTAssertEqual(reads, initial + 1, "Invalid editions should not start a retry loop")
            XCTAssertTrue(web() === original)
            XCTAssertNil(viewer.contentUnavailableConfiguration)
            let input = try await original.evaluateJavaScript("document.querySelector('input').value") as? String
            XCTAssertEqual(input, "unsaved")
        }
        await server.failReads([401])
        await change()
        try await waitFor("authorization refused") { web() == nil && viewer.contentUnavailableConfiguration != nil }
    }

    func testRecheckKeepsUnsavedWebInputRetriesAndNeverFallsBackToLive() async throws {
        let server = SpaceTestServer()
        let (_, session) = try await connection(server)
        let viewer = SpaceViewController(session: session, id: SpaceTestServer.id, preview: true)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: viewer)
        defer { window.isHidden = true }
        func change() async { await session.store.externalEvent(.object(["type": .string("policies.changed"), "payload": .object([:])])) }
        func web() -> WKWebView? { (viewer.children.first as? BrowserViewController)?.web }
        try await waitFor("working preview") { web()?.title == "finished" }
        let original = try XCTUnwrap(web())
        _ = try await original.evaluateJavaScript("document.body.appendChild(document.createElement('input')).value='unsaved'")
        let initial = await server.editionReads.count
        await server.failReads([0, 503])
        await change()
        try await waitFor("retry after a timeout") { await server.editionReads.count >= initial + 2 }
        XCTAssertTrue(web() === original)
        try await waitFor("automatic recovery after 503") { await server.editionReads.count >= initial + 3 }
        XCTAssertTrue(web() === original)
        let text = try await original.evaluateJavaScript("document.querySelector('input').value") as? String
        XCTAssertEqual(text, "unsaved")
        await server.failReads([500])
        await change()
        try await waitFor("temporary failure") { await server.editionReads.count == initial + 4 }
        await server.finishDraft()
        await change()
        try await waitFor("draft removed") { viewer.children.isEmpty && viewer.contentUnavailableConfiguration != nil }
        XCTAssertEqual((viewer.contentUnavailableConfiguration as? UIContentUnavailableConfiguration)?.text, Strings.Spaces.draftGone)
        try await Task.sleep(for: .milliseconds(1200))
        let reads = await server.editionReads
        XCTAssertEqual(reads.count, initial + 5, "The old retry should have been cancelled")
        XCTAssertTrue(reads.allSatisfy { $0.hasSuffix("/versions/preview") })
        XCTAssertEqual(viewer.view.subviews.compactMap { ($0 as? UIButton)?.accessibilityIdentifier }, ["space-back"])
    }

    func testShowMoreWaitsForNewCursorsAndRefreshKeepsBothLoadedPages() async throws {
        let server = SpaceTestServer()
        await server.setCatalogGeneration(1)
        let (_, session) = try await connection(server)
        let catalog = SpacesViewController(session: session)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: catalog)
        defer { window.isHidden = true }
        func ids() -> [String] { catalog.list.items.map(\.id).filter { !$0.hasPrefix("spaces:") } }
        try await waitFor("first 50 in each group") { ids().count == 100 }
        await server.setCatalogGeneration(2)
        await session.store.externalEvent(.object(["type": .string("policies.changed")]))
        try await waitFor("policy refresh started") { await server.catalogReads.count == 4 }
        for _ in 0..<2 { catalog.list.onSelect?(SpaceListInput.joinedMore) }
        catalog.list.onSelect?(SpaceListInput.discoverMore)
        try await waitFor("second pages") { ids().count == 102 }
        let paths = await server.catalogReads
        XCTAssertFalse(paths.contains { $0.contains("pageCursor=g1") })
        XCTAssertEqual(paths.filter { $0.contains("pageCursor=g2") }.count, 2)
        await server.setCatalogGeneration(3)
        await session.store.externalOpened(missedBefore: nil)
        try await waitFor("fresh pages after reconnect") { ids().count == 102 && ids().allSatisfy { $0.suffix(3).first == "3" } }
        XCTAssertEqual(Set(ids()).count, 102)
    }

    func testOpenViewerRestoresReSharedShortcutUntilExplicitRemoval() async throws {
        let server = SpaceTestServer()
        let (_, session) = try await connection(server)
        await session.engine.start()
        try await waitFor("account live") { session.home.live }
        let viewer = SpaceViewController(session: session, id: SpaceTestServer.id, preview: true)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: viewer)
        defer { window.isHidden = true }
        func listed() -> Bool { session.home.rows.contains { $0.openSpace?.id == SpaceTestServer.id } }
        try await waitFor("viewer shortcut") { listed() }
        await server.finishDraft()
        await server.emit("spaces.changed")
        try await waitFor("expired preview with live shortcut") {
            viewer.children.isEmpty && session.home.rows.compactMap(\.openSpace).first?.preview == false
        }
        await server.newDraft()
        await server.emit("spaces.changed")
        try await waitFor("authorized new preview restores the preview shortcut") {
            !viewer.children.isEmpty && session.home.rows.compactMap(\.openSpace).first?.preview == true
        }
        for manuallyRemoved in [false, true] {
            if manuallyRemoved {
                await session.engine.closeSpace(SpaceTestServer.id)
                try await waitFor("shortcut manually removed") { !listed() }
            }
            await server.setAllowed(false)
            await server.emit("policies.changed")
            try await waitFor("viewer and shortcut revoked") { viewer.children.isEmpty && !listed() }
            await server.setAllowed(true)
            await server.emit("spaces.changed")
            try await waitFor("re-shared viewer") { (viewer.children.first as? BrowserViewController)?.web?.title == "finished" }
            if manuallyRemoved {
                try await Task.sleep(for: .milliseconds(400))
                XCTAssertFalse(listed())
            } else { try await waitFor("shortcut restored with the viewer") { listed() } }
        }
    }

    /// Exercise the real shell and engine even on a system that does not
    /// allow synthetic finger events. No sidebar callbacks are replaced.
    func testProductionSidebarSelectionAccessibilityHoldAndPolicyEvents() async throws {
        let server = SpaceTestServer()
        let (context, session) = try await connection(server)
        let home = AgentHomeViewController(context: context, id: session.accountID)
        let navigation = UINavigationController(rootViewController: home)
        let shell = ShellViewController(context: context, phone: navigation)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: shell)
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        await session.engine.start()
        try await waitFor("the account's task list") { session.home.live && home.rows.contains { $0.targetKind == "task" } }
        let drawer: PhoneDrawer?
        let list: SidebarList
        if UIDevice.current.userInterfaceIdiom == .pad {
            drawer = nil
            XCTAssertTrue(home.traitCollection.isSidebarColumn)
            list = try XCTUnwrap(home.children.compactMap { $0 as? HomeViewController }.first?.homeList)
        } else {
            drawer = try XCTUnwrap(PhoneDrawer.of(navigation))
            drawer?.open(animated: false)
            list = try XCTUnwrap(drawer?.list)
        }
        let original = list.rows.map(\.id)
        let a = SpaceTestServer.id, b = SpaceTestServer.other
        func open(_ id: String, preview: Bool) async throws {
            let edition = try await session.client.spaceEdition(id, preview: preview)
            await session.engine.openedSpace(edition, preview: preview)
        }
        func ids() -> [String] { list.rows.compactMap { $0.openSpace?.id } }
        func shortcut(_ id: String) async throws -> SidebarItemView {
            try await waitFor("mounted Space shortcut") { list.view(for: "open-space:" + id) != nil }
            return try XCTUnwrap(list.view(for: "open-space:" + id))
        }
        try await open(a, preview: false)
        try await open(b, preview: false)
        try await waitFor("two most recent Spaces") { ids() == [b, a] }
        let heading = try XCTUnwrap(list.rows.firstIndex { $0.label == "Spaces" })
        XCTAssertEqual(list.rows[heading].kind, .section)
        XCTAssertEqual(list.rows[(heading - 2)..<heading].map(\.label), ["Helper", "Planner"])
        XCTAssertTrue(list.rows[..<heading].contains { $0.targetKind == "artifacts" })
        if drawer == nil { XCTAssertTrue(list.rows[(heading + 3)...].contains { $0.targetKind == "task" }) }
        let second = try await shortcut(a)
        XCTAssertTrue(second.accessibilityActivate())
        try await waitFor("shortcut opens the Space full-screen") {
            shell.presentedViewController is SpaceViewController && shell.presentedViewController?.transitionCoordinator == nil && ids() == [a, b]
        }
        let viewer = try XCTUnwrap(shell.presentedViewController as? SpaceViewController)
        XCTAssertEqual(viewer.modalPresentationStyle, .fullScreen)
        let back = try XCTUnwrap(viewer.view.subviews.compactMap { $0 as? UIButton }.first { $0.accessibilityIdentifier == "space-back" })
        let beforeBack = await server.editionReads.count
        await server.failReads([503])
        await session.store.externalEvent(.object(["type": .string("spaces.changed")]))
        try await waitFor("viewer waiting to retry") { await server.editionReads.count == beforeBack + 1 }
        back.sendActions(for: .touchUpInside)
        try await waitFor("Back returns to home") { shell.presentedViewController == nil && home.view.window != nil }
        try await Task.sleep(for: .milliseconds(1100))
        let afterBack = await server.editionReads.count
        XCTAssertEqual(afterBack, beforeBack + 1, "Back must stop retries even while the controller is retained")
        XCTAssertTrue(viewer.children.isEmpty)
        drawer?.open(animated: false)
        XCTAssertEqual(ids(), [a, b])
        try await open(a, preview: true)
        try await waitFor("a preview reuses the live shortcut") { ids() == [a, b] && list.rows.compactMap(\.openSpace).first?.preview == true }
        await server.finishDraft()
        await server.emit("spaces.changed")
        try await waitFor("published version remains available") { ids() == [a, b] && list.rows.compactMap(\.openSpace).first?.preview == false }
        let first = try await shortcut(a)
        let action = try XCTUnwrap(first.accessibilityCustomActions?.first)
        XCTAssertEqual(action.name, Strings.Spaces.removeFromSidebar)
        XCTAssertTrue(action.actionHandler?(action) == true)
        try await waitFor("VoiceOver removes only the first shortcut") { ids() == [b] }
        let last = try await shortcut(b)
        list.openHold(last)
        func removeControl(_ view: UIView) -> UIControl? {
            if let control = view as? UIControl, control.accessibilityLabel == Strings.Spaces.removeFromSidebar { return control }
            for child in view.subviews { if let control = removeControl(child) { return control } }
            return nil
        }
        let remove = try XCTUnwrap(removeControl(window))
        remove.sendActions(for: .touchUpInside)
        try await waitFor("last removal restores the original sidebar") { list.rows.map(\.id) == original }
        let changes = await server.membershipChanges
        XCTAssertEqual(changes, 0)
        try await open(b, preview: false)
        try await waitFor("reopened shortcut") { ids() == [b] }
        await server.setAllowed(false)
        await server.emit("policies.changed")
        try await waitFor("lost access retires the shortcut") { list.rows.map(\.id) == original }
    }

    private func sidebarDesktop() throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(#"{"cursor":"c","projects":[],"workspaces":[],"bots":[{"id":"first","name":"Helper","status":"active","agent":{"id":"a","workspaceId":"w","status":"idle"}},{"id":"second","name":"Planner","status":"active","agent":{"id":"b","workspaceId":"w","status":"idle"}}],"tasks":[{"id":"t","name":"Work","status":"active","agent":{"id":"c","workspaceId":"w","status":"idle"}}],"taskMemberships":[{"taskId":"t"}],"surfaces":[]}"#.utf8))
    }

    func testRemovingWhileRecyclingOrCarryingDoesNotLockAReopenedShortcut() async throws {
        let desktop = try sidebarDesktop()
        let controller = UIViewController()
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: controller)
        defer { window.isHidden = true }
        let list = SidebarList()
        controller.view.addSubview(list)
        list.frame = controller.view.bounds
        let a = SpaceApp.Opened(id: SpaceTestServer.id, title: "Ballot", preview: false)
        let b = SpaceApp.Opened(id: SpaceTestServer.other, title: "Check-in", preview: false)
        let rows = SidebarRows.make(desktop, settings: [:], openedSpaces: [a, b])
        list.onReorder = { _ in }
        var removed: [String] = []
        list.spaceRemoval = { row in
            guard let item = row.openSpace else { return nil }
            return MenuItem(title: Strings.Spaces.removeFromSidebar, icon: "remove-circle-outline") { removed.append(item.id) }
        }
        list.apply(rows)
        window.layoutIfNeeded()
        await list.settle()
        let view = try XCTUnwrap(list.view(for: a.row.id))
        let other = try XCTUnwrap(list.view(for: b.row.id))
        let original = view.item
        list.swipeEnded(view, outcome: .open)
        list.tap(view, at: CGPoint(x: view.box.maxX - 25, y: view.box.midY))
        XCTAssertFalse(list.swipes(a.row))
        view.apply(other.item, transition: .none)
        XCTAssertEqual(view.reveal, 0)
        try await waitFor("removal of original Space after reuse") { removed == [a.id] }
        view.apply(original, transition: .none)
        XCTAssertTrue(list.swipes(a.row))
        let action = try XCTUnwrap(view.accessibilityCustomActions?.first)
        XCTAssertTrue(action.actionHandler?(action) == true)
        let bot = try XCTUnwrap(list.mountedViews.first { $0.row.label == "Helper" })
        list.openHold(bot)
        XCTAssertTrue(list.subviews.contains { $0.accessibilityIdentifier == "home-carry" })
        list.apply(SidebarRows.make(desktop, settings: [:], openedSpaces: [b]))
        XCTAssertEqual(list.rows, rows, "A drag freezes the displayed rows")
        list.holdEnded(bot, cancelled: true)
        try await waitFor("held rows applied") { list.rows.compactMap(\.openSpace) == [b] }
        list.apply(rows)
        await list.settle()
        XCTAssertTrue(list.swipes(a.row))
        XCTAssertEqual(removed, [a.id, a.id])
    }

    func testOpenedRowsMoveToFrontAndSwipeRemovesOnlyTheShortcut() async throws {
        try XCTSkipUnless(HostedFinger.available, "Touch simulation unavailable")
        let desktop = try sidebarDesktop()
        let controller = UIViewController()
        let navigation = UINavigationController(rootViewController: controller)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        defer { window.isHidden = true }
        let drawer: PhoneDrawer?
        let list: SidebarList
        if UIDevice.current.userInterfaceIdiom == .phone {
            let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "space-drawer",
                credentialStore: InMemoryCredentialStore(), storeDirectory: nil, agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore())
            let context = AppContext(account: account, variant: .preview, version: "test")
            let phone = PhoneDrawer.attach(home: controller, context: context, id: "test", to: navigation)
            phone.open(animated: false)
            list = phone.list
            drawer = phone
        } else {
            drawer = nil
            list = SidebarList()
            controller.view.addSubview(list)
            list.frame = controller.view.bounds
        }
        let a = SpaceApp.Opened(id: SpaceTestServer.id, title: "Ballot", preview: false)
        let b = SpaceApp.Opened(id: SpaceTestServer.other, title: "Check-in", preview: false)
        var opened = OpenedSpaces()
        func apply() {
            let rows = SidebarRows.make(desktop, settings: [:], openedSpaces: opened.items)
            list.apply(UIDevice.current.userInterfaceIdiom == .phone ? Drawer.items(rows, home: Drawer.homeRow(label: "Home")) : rows)
            window.layoutIfNeeded()
        }
        var selections: [String] = []
        list.onSelect = { row in if let item = row.openSpace { selections.append(item.id); opened.open(item) } }
        list.spaceRemoval = { row in
            guard let item = row.openSpace else { return nil }
            return MenuItem(title: Strings.Spaces.removeFromSidebar, icon: "remove-circle-outline") { opened.close(item.id) }
        }
        apply()
        let original = list.rows
        opened.open(a)
        opened.open(b)
        apply()
        func waitForRow(_ item: SpaceApp.Opened, position: Int) async throws -> SidebarItemView {
            for _ in 0..<80 {
                if let view = list.view(for: item.row.id), let firstID = list.rows.first(where: { $0.openSpace != nil })?.id, let first = list.view(for: firstID),
                   (position == 0 ? first === view : first.convert(first.box, to: list).minY < view.convert(view.box, to: list).minY) { return view }
                try await Task.sleep(for: .milliseconds(50))
            }
            throw BrowserError.timeout
        }
        let second = try await waitForRow(a, position: 1)
        XCTAssertEqual(list.rows.compactMap(\.openSpace), [b, a])
        func point(_ view: SidebarItemView, dx: CGFloat = 0, dy: CGFloat = 0) -> CGPoint {
            view.convert(CGPoint(x: view.box.maxX - 32 + dx, y: view.box.midY + dy), to: window)
        }
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertNil(second.frames.trailing)
        try await HostedFinger.tap(at: point(second), in: window)
        apply()
        let first = try await waitForRow(a, position: 0)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(list.rows.compactMap(\.openSpace), [a, b])
        XCTAssertEqual(first.accessibilityCustomActions?.map(\.name), [Strings.Spaces.removeFromSidebar])
        // An interrupted drag never executes even when it crossed the full-swipe threshold.
        try await HostedFinger.drag(from: point(first), to: point(first, dx: -first.box.width * 0.8), in: window, cancelled: true)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(first.reveal, 0)
        XCTAssertEqual(opened.items, [a, b])
        for cancel in [true, false] {
            try await HostedFinger.drag(from: point(first), to: point(first, dx: -95), in: window)
            try await Task.sleep(for: .milliseconds(500))
            XCTAssertEqual(first.reveal, 84)
            XCTAssertTrue(drawer?.isOut ?? true)
            XCTAssertEqual(opened.items, [a, b])
            try await HostedFinger.tap(at: point(first, dx: cancel ? -125 : 0), in: window)
            try await Task.sleep(for: .milliseconds(550))
            if cancel {
                XCTAssertEqual(first.reveal, 0)
                XCTAssertEqual(opened.items, [a, b])
            }
        }
        apply()
        let last = try await waitForRow(b, position: 0)
        let index = try XCTUnwrap(list.rows.firstIndex(where: { $0.label == "Spaces" }))
        XCTAssertEqual(list.rows[index].kind, .section)
        XCTAssertEqual(list.rows[index - 1].label, "Planner")
        XCTAssertEqual(list.rows[index - 2].label, "Helper")
        XCTAssertTrue(list.rows[..<index].contains { $0.targetKind == "artifacts" })
        if UIDevice.current.userInterfaceIdiom == .pad {
            XCTAssertTrue(list.rows[(index + 2)...].contains { $0.targetKind == "task" })
        }
        XCTAssertEqual(list.rows.compactMap(\.openSpace), [b])
        try await Task.sleep(for: .milliseconds(500))
        try await HostedFinger.drag(from: point(last), to: point(last, dx: -last.box.width * 0.8), in: window)
        try await Task.sleep(for: .milliseconds(550))
        XCTAssertEqual(last.reveal, 84)
        XCTAssertFalse(last.revealFull)
        XCTAssertEqual(opened.items, [b])
        let remove = point(last)
        try await HostedFinger.tap(at: remove, in: window)
        try await HostedFinger.tap(at: remove, in: window)
        _ = last.accessibilityActivate()
        XCTAssertEqual(last.accessibilityCustomActions?.count, 0)
        XCTAssertFalse(list.swipes(last.row))
        try await Task.sleep(for: .milliseconds(550))
        XCTAssertEqual(selections, [a.id])
        apply()
        XCTAssertEqual(list.rows.first?.targetKind, UIDevice.current.userInterfaceIdiom == .phone ? "home" : "artifacts")
        XCTAssertEqual(list.rows, original)
        // With enough content to scroll, vertical movement over a shortcut
        // scrolls the list and a leftward gesture elsewhere closes the drawer.
        for i in 0..<40 { opened.open(.init(id: "example-\(i)", title: "Space \(i)", preview: false)) }
        opened.open(a)
        apply()
        let scrollRow = try await waitForRow(a, position: 0)
        try await Task.sleep(for: .milliseconds(550))
        let offset = list.contentOffsetY
        try await HostedFinger.drag(from: point(scrollRow), to: point(scrollRow, dy: -85), in: window)
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertGreaterThan(list.contentOffsetY, offset)
        XCTAssertEqual(scrollRow.reveal, 0)
        if let drawer {
            XCTAssertTrue(drawer.isOut)
            let foot = try XCTUnwrap(drawer.foot.mountedViews.first)
            try await HostedFinger.drag(from: point(foot), to: point(foot, dx: -foot.box.width * 0.8), in: window)
            try await Task.sleep(for: .milliseconds(550))
            XCTAssertFalse(drawer.isOut)
        }
    }

    func testViewerRechecksAccessOnChangeAndResumeAndClosesWhenCapabilityGoesAway() async throws {
        try await exerciseAccessChanges(make: { SpaceViewController(session: $0, id: SpaceTestServer.id, preview: true) }) { screen, visible in
            !screen.children.isEmpty == visible && (visible || screen.contentUnavailableConfiguration != nil)
        }
    }

    func testJoinedAndDiscoverReconcileWithoutManualRefresh() async throws {
        var selected = false
        try await exerciseAccessChanges(make: { ArtifactsViewController(session: $0) }) { screen, visible in
            guard let sections = screen.navigationItem.titleView as? UISegmentedControl else {
                return selected && !visible && screen.children.isEmpty && screen.navigationItem.searchController?.searchBar.placeholder == Strings.Artifacts.search
            }
            if !selected {
                XCTAssertEqual(sections.titleForSegment(at: 0), Strings.Artifacts.title)
                XCTAssertEqual(sections.titleForSegment(at: 1), Strings.Spaces.title)
                for index in [1, 0, 1] {
                    sections.selectedSegmentIndex = index
                    sections.sendActions(for: .valueChanged)
                    XCTAssertEqual(screen.navigationItem.searchController?.searchBar.placeholder, index == 0 ? Strings.Artifacts.search : Strings.Spaces.search)
                }
                selected = true
            }
            guard let panel = screen.children.compactMap({ $0 as? SpacesViewController }).first else { return false }
            let ids = panel.list.items.map(\.id)
            if !visible { return ids == ["spaces:note"] }
            return ids.filter { !$0.hasPrefix("spaces:") } == [SpaceTestServer.id, SpaceTestServer.other]
        }
    }

    private func exerciseAccessChanges(make: (Session) -> UIViewController, matches: (UIViewController, Bool) -> Bool) async throws {
        let server = SpaceTestServer()
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "spaces-test", credentialStore: InMemoryCredentialStore(), storeDirectory: nil, agentTransport: { _ in server })
        await account.agentConnections.setForeground(false)
        let connection = try await account.agentConnections.add(AgentConnectionCredentials(address: "space-test", port: 1, deviceID: UUID().uuidString, deviceToken: "test-session"), name: "Test")
        let context = AppContext(account: account, variant: .development, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        let served = try await session.client.health()
        await session.store.externalCapabilities(served.capabilities)
        let screen = make(session)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: screen))
        defer {
            window.isHidden = true
            Session.forget(connection.id)
            Task { try? await account.agentConnections.remove(connection.id) }
        }
        func expectAccess(_ visible: Bool) async throws {
            for _ in 0..<100 {
                if matches(screen, visible) { return }
                try await Task.sleep(for: .milliseconds(50))
            }
            XCTFail("\(type(of: screen)) should show Space content: \(visible)")
        }
        try await expectAccess(true)
        await server.setAllowed(false)
        await session.store.externalEvent(.object(["type": .string("spaces.changed"), "payload": .object([:])]))
        try await expectAccess(false)
        await server.setAllowed(true)
        await session.store.externalOpened(missedBefore: nil)
        try await expectAccess(true)
        await server.setAllowed(false)
        await session.store.externalEvent(.object(["type": .string("policies.changed")]))
        try await expectAccess(false)
        await server.setAllowed(true)
        await session.store.externalEvent(.object(["type": .string("member.joined")]))
        try await expectAccess(true)
        await session.store.externalCapabilities(nil)
        try await expectAccess(false)
    }

    func testMemberConsentRevocationPolicyAndStalePreviewPrompt() async throws {
        let server = SpaceTestServer()
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "space-memory",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server })
        await account.agentConnections.setForeground(false)
        let origin = "https://space-test.invalid"
        let connection = try await account.agentConnections.addServer(AgentOrigin(origin),
            signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "test"), userId: "me"),
            access: OAuthAccess(token: "test", expiresAt: nil), name: "Spaces")
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        await session.store.externalCapabilities(try await session.client.health().capabilities)
        let screen = ArtifactsViewController(session: session)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: screen))
        defer {
            window.isHidden = true
            Session.forget(connection.id)
            Task { try? await account.agentConnections.remove(connection.id) }
        }
        func until(_ condition: () -> Bool) async throws {
            for _ in 0..<100 {
                if condition() { return }
                try await Task.sleep(for: .milliseconds(50))
            }
            throw BrowserError.timeout
        }
        try await until { screen.navigationItem.titleView is UISegmentedControl }
        let sections = try XCTUnwrap(screen.navigationItem.titleView as? UISegmentedControl)
        sections.selectedSegmentIndex = 1
        sections.sendActions(for: .valueChanged)
        let panel = try XCTUnwrap(screen.children.compactMap { $0 as? SpacesViewController }.first)
        func rowActions() -> [UIAction] {
            let menu = panel.list.menu?(SpaceTestServer.id)
            return menu?.children.compactMap { $0 as? UIMenu }.flatMap { $0.children.compactMap { $0 as? UIAction } } ?? []
        }
        try await until { !rowActions().isEmpty }
        func customActions() -> [UIAccessibilityCustomAction] {
            panel.list.rowView(SpaceTestServer.id)?.accessibilityCustomActions ?? []
        }
        try await until { !customActions().isEmpty }
        let names = customActions().map(\.name)
        for required in [Strings.Spaces.preview, Strings.Spaces.live, Strings.Spaces.memory(true), Strings.Spaces.memory(false),
                         Strings.Spaces.sharing, Strings.Spaces.publish, Strings.Spaces.discard, Strings.Spaces.leave] {
            XCTAssertTrue(names.contains(required), "Missing VoiceOver action: \(required)")
        }
        XCTAssertEqual(names.filter { $0.hasPrefix(Strings.Spaces.fork) }.count, 2)
        XCTAssertEqual(Set(names).count, names.count)
        func performCustom(_ name: String) throws {
            let action = try XCTUnwrap(customActions().first { $0.name == name })
            XCTAssertTrue(action.actionHandler?(action) == true)
        }
        try performCustom(Strings.Spaces.sharing)
        try await until { screen.presentedViewController is UIAlertController && screen.presentedViewController?.transitionCoordinator == nil }
        let sharing = try XCTUnwrap(screen.presentedViewController as? UIAlertController)
        XCTAssertEqual(sharing.title, Strings.Spaces.sharing)
        XCTAssertTrue(sharing.actions.contains { $0.title == Strings.Spaces.everyone })
        sharing.dismiss(animated: false)
        try await until { screen.presentedViewController == nil }
        try performCustom(Strings.Spaces.preview)
        try await until { screen.presentedViewController is SpaceViewController && screen.presentedViewController?.transitionCoordinator == nil }
        let viewer = try XCTUnwrap(screen.presentedViewController as? SpaceViewController)
        XCTAssertEqual(viewer.modalPresentationStyle, .fullScreen)
        XCTAssertNil(viewer.navigationController)
        XCTAssertNil(viewer.navigationItem.rightBarButtonItems)
        let back = try XCTUnwrap(viewer.view.subviews.compactMap { $0 as? UIButton }.first { $0.accessibilityIdentifier == "space-back" })
        try await until { viewer.children.first != nil }
        let browser = try XCTUnwrap(viewer.children.first as? BrowserViewController)
        try await until { browser.web?.title == "finished" }
        let web = try XCTUnwrap(browser.web)
        let initial = try await web.evaluateJavaScript("window.firstInsets") as? [Double]
        XCTAssertEqual(initial, [Double(back.frame.maxY + 8), Double(viewer.view.safeAreaInsets.right), Double(viewer.view.safeAreaInsets.bottom), Double(viewer.view.safeAreaInsets.left)])
        viewer.additionalSafeAreaInsets = UIEdgeInsets(top: 20, left: 7, bottom: 9, right: 8)
        viewer.view.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(150))
        let updated = try await web.evaluateJavaScript("window.insetChanges.at(-1)") as? [Double]
        XCTAssertEqual(updated, [Double(back.frame.maxY + 8), Double(viewer.view.safeAreaInsets.right), Double(viewer.view.safeAreaInsets.bottom), Double(viewer.view.safeAreaInsets.left)])
        let unchanged = try await web.evaluateJavaScript("window.firstInsets") as? [Double]
        XCTAssertEqual(unchanged, initial)
        back.sendActions(for: .touchUpInside)
        try await until { screen.presentedViewController == nil && screen.view.window != nil && !rowActions().isEmpty }
        XCTAssertEqual(sections.selectedSegmentIndex, 1)
        func prompt() async throws -> UIAlertController {
            try await until { !rowActions().isEmpty && screen.presentedViewController == nil }
            try performCustom(Strings.Spaces.memory(true))
            try await until { screen.presentedViewController is UIAlertController && screen.presentedViewController?.transitionCoordinator == nil }
            return try XCTUnwrap(screen.presentedViewController as? UIAlertController)
        }
        func select(_ action: UIAlertAction) throws {
            // Same hosted-test technique as HostedInstantSignOutTests.
            typealias Handler = @convention(block) (UIAlertAction) -> Void
            let handler = unsafeBitCast(try XCTUnwrap(action.value(forKey: "handler") as AnyObject?), to: Handler.self)
            handler(action)
        }
        for enabled in [true, false] {
            let alert = try await prompt()
            XCTAssertEqual(alert.title, Strings.Spaces.memory(true))
            if enabled { XCTAssertTrue(alert.message?.contains("team’s real Memory") == true) }
            let action = try XCTUnwrap(alert.actions.first { $0.title == (enabled ? Strings.Spaces.memoryAllow : Strings.Spaces.memoryRevoke) })
            alert.dismiss(animated: false)
            try select(action)
            try await Task.sleep(for: .milliseconds(150))
        }
        await server.setMayWrite(false)
        let denied = try await prompt()
        XCTAssertEqual(denied.actions.map(\.title), [Strings.Common.ok])
        denied.dismiss(animated: false)
        await server.setMayWrite(true)
        let stale = try await prompt()
        let allow = try XCTUnwrap(stale.actions.first { $0.title == Strings.Spaces.memoryAllow })
        await server.setAllowed(false)
        await session.store.externalEvent(.object(["type": .string("spaces.changed"), "payload": .object([:])]))
        try await until { rowActions().isEmpty && screen.presentedViewController == nil }
        try select(allow)
        try await Task.sleep(for: .milliseconds(150))
        let writes = await server.memoryChanges
        XCTAssertEqual(writes, ["PUT", "DELETE"])
    }

    /// The language and the insets are both there before a Space's first
    /// script, published or preview, whichever of them changed last.
    func testASpacesLanguageOutlivesAChangeOfInsets() async throws {
        defer { AppLocalization.use(nil) }
        for preview in [false, true] {
            AppLocalization.use(await TranslationCatalog.load("de"))
            let client = AgentClient(transport: SpaceTestServer(), token: "test-session")
            let edition = try await client.spaceEdition(SpaceTestServer.id, preview: preview)
            let page = try await BrowserPage.space(client: client, edition: edition, preview: preview)
            let browser = BrowserViewController(url: page.url, page: page)
            browser.setSpaceInsets(LayoutInsets(top: 10, left: 0, bottom: 20, right: 0))
            let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
            defer { window.isHidden = true }
            func read() async throws -> String {
                let web = try XCTUnwrap(browser.web)
                return try await web.evaluateJavaScript("[window.firstLanguage, window.firstInsets?.[0], document.documentElement.getAttribute('data-happy-language')].join()") as? String ?? ""
            }
            func loaded() async throws -> String {
                try await waitFor("the Space's page") { browser.web?.isLoading == false && browser.web?.title?.isEmpty == false }
                return try await read()
            }
            var told = try await loaded()
            XCTAssertEqual(told, "de,10,de")
            browser.setSpaceInsets(LayoutInsets(top: 30, left: 0, bottom: 20, right: 0))
            browser.web?.reload()
            for _ in 0..<100 where told != "de,30,de" { try await Task.sleep(for: .milliseconds(50)); told = (try? await read()) ?? told }
            XCTAssertEqual(told, "de,30,de", "an inset change keeps the language")
            AppLocalization.use(await TranslationCatalog.load("ja"))
            for _ in 0..<50 where told != "de,30,ja" { try await Task.sleep(for: .milliseconds(50)); told = (try? await read()) ?? told }
            XCTAssertEqual(told, "de,30,ja")
            browser.web?.reload()
            for _ in 0..<100 where told != "ja,30,ja" { try await Task.sleep(for: .milliseconds(50)); told = (try? await read()) ?? told }
            XCTAssertEqual(told, "ja,30,ja", "and a language change the insets")
        }
    }

    func testHTMLArtifactLiveAndPreviewHaveIsolatedStorageAndEquivalentCodeAndNetworkAccess() async throws {
        var hosts = Set<String>()
        for preview: Bool? in [nil, false, true] {
            let server = SpaceTestServer()
            await server.offerHost()
            let client = AgentClient(transport: server, token: "test-session")
            let page: BrowserPage, base: String, version: Int
            if let preview {
                let edition = try await client.spaceEdition(SpaceTestServer.id, preview: preview)
                page = try await BrowserPage.space(client: client, edition: edition, preview: preview)
                base = "/v0/spaces/" + SpaceTestServer.id
                version = preview ? 3 : 2
            } else {
                page = try await BrowserPage.artifact(client: client, id: "art1", version: 3, entry: "index.html")
                base = "/v0/artifacts/art1"
                version = 3
            }
            let host = try XCTUnwrap(page.url.host)
            XCTAssertTrue(hosts.insert(host).inserted)
            XCTAssertFalse(page.configuration.websiteDataStore.isPersistent)
            let browser = BrowserViewController(url: page.url, artifactID: preview == nil ? "art1" : nil, page: page)
            let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
            defer { window.isHidden = true }
            try await waitFor("HTML app finished") { browser.web?.title == "finished" || browser.web?.title?.hasPrefix("failed") == true }
            XCTAssertEqual(browser.web?.title, "finished")
            let web = try XCTUnwrap(browser.web)
            XCTAssertTrue(web.allowsBackForwardNavigationGestures)
            XCTAssertTrue(web.allowsLinkPreview)
            let requests = await server.requests
            let api = base + (preview == true ? "/preview" : "") + "/api/v1/kv/test"
            let files = "\(base)/versions/\(version)/files"
            XCTAssertEqual(requests.map(\.line), ["GET \(files)/index.html HTTP/1.1", "GET \(api) HTTP/1.1", "PUT \(api) HTTP/1.1", "PUT \(files)/memory-access HTTP/1.1"])
            XCTAssertTrue(requests.allSatisfy { $0.value("authorization") == "Bearer test-session" })
            let write = try XCTUnwrap(requests.first { $0.line.hasPrefix("PUT \(api)") })
            XCTAssertEqual(write.value("origin"), "http://" + host)
            XCTAssertEqual(write.value("if-match"), "revision")
            XCTAssertEqual(write.value("x-app-field"), "custom")
            XCTAssertNil(write.value("x-happy-dev-user"))
            let tunnels = await server.tunnels
            XCTAssertFalse(tunnels.isEmpty)
            XCTAssertEqual(Set(tunnels), ["/v0/workspaces/host1/proxy"])
            // A same-origin blob is an in-page navigation, as for HTML artifacts.
            _ = try await web.evaluateJavaScript("location.href = URL.createObjectURL(new Blob(['<title>blob page</title>'], {type: 'text/html'}))")
            try await waitFor("blob navigation") { web.title == "blob page" }
        }
    }
}

private actor SpaceTestServer: AgentTransport {
    static let id = "testspace123456789012345"
    static let other = "testspace123456789012346"
    private var allowed = true
    func setAllowed(_ allowed: Bool) { self.allowed = allowed }
    private var hasDraft = true
    func finishDraft() { hasDraft = false }
    func newDraft() { hasDraft = true }
    private var failures: [Int] = []
    func failReads(_ codes: [Int]) { failures = codes }
    private(set) var editionReads: [String] = []
    private(set) var membershipChanges = 0
    private var catalogGeneration = 0
    private(set) var catalogReads: [String] = []
    func setCatalogGeneration(_ generation: Int) { catalogGeneration = generation }
    private var stream: AsyncThrowingStream<Data, Error>.Continuation?
    private var eventID = 1
    func emit(_ event: String) {
        eventID += 1
        stream?.yield(Data("id: cursor-\(eventID)\nevent: event\ndata: {\"type\":\"\(event)\",\"payload\":{}}\n\n".utf8))
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        stream = continuation
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"cursor-1\",\"resumed\":false,\"gap\":false}\n\n".utf8))
        return HTTP1Stream(status: 200, body: body)
    }
    func reset() async {}
    private var mayWrite = true
    func setMayWrite(_ value: Bool) { mayWrite = value }
    private(set) var memoryChanges: [String] = []
    private(set) var requests: [BrowserHTTPHead] = []
    private var offersHost = false
    private(set) var tunnels: [String] = []
    func offerHost() { offersHost = true }

    func proxyTunnel(_ path: String, credential: String) async throws -> any BrowserStream {
        tunnels.append(path)
        // The simulated workspace refuses this destination. No direct fallback.
        throw BrowserError.upstream(403)
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if path == "/v0/bootstrap/desktop" {
            return HTTP1Response(status: 200, body: Data(#"""
            {"cursor":"cursor-1","health":{"capabilities":{"spaces":true}},"projects":[],"workspaces":[],"surfaces":[],
             "bots":[{"id":"first","name":"Helper","status":"active","agent":{"id":"a","workspaceId":"w","status":"idle"}},
                     {"id":"second","name":"Planner","status":"active","agent":{"id":"b","workspaceId":"w","status":"idle"}}],
             "tasks":[{"id":"t","name":"Work","status":"active","agent":{"id":"c","workspaceId":"w","status":"idle"}}],"taskMemberships":[{"taskId":"t"}]}
            """#.utf8))
        }
        if path == "/v0/health" { return HTTP1Response(status: 200, body: Data(#"{"capabilities":{"spaces":true}}"#.utf8)) }
        if path == "/v0/artifacts/art1" { return HTTP1Response(status: 200, body: Data(#"{"artifact":{"id":"art1"}}"#.utf8)) }
        if path == "/v0/workspaces", offersHost {
            return HTTP1Response(status: 200, body: Data(#"{"workspaces":[{"id":"remote","status":"active","compute":{"type":"host","runnerId":"runner"}},{"id":"host1","status":"active","compute":{"type":"host"}}]}"#.utf8))
        }
        if path == "/v0/members" { return HTTP1Response(status: 200, body: Data(#"{"members":[]}"#.utf8)) }
        if path.hasSuffix("/join") || path.hasSuffix("/leave") { membershipChanges += 1 }
        func app(_ id: String, joined: Bool) -> String {
            #"{"id":"\#(id)","title":"Test","type":"html","ownerUserId":"owner","version":"42a9e04d-42be-4c15-88ed-dc466cb11ccc","publishedVersion":2,"draftVersion":\#(hasDraft ? "3" : "null"),"joined":\#(joined),"sharing":{"kind":"users","userIds":[]}}"#
        }
        if path.hasPrefix("/v0/spaces?joined=") {
            let joined = path.contains("joined=true")
            catalogReads.append(path)
            if catalogGeneration != 0 {
                let generation = catalogGeneration
                let more = path.contains("pageCursor=")
                if generation == 2 { try await Task.sleep(for: .milliseconds(250)) }
                if more && !path.hasSuffix("pageCursor=g\(generation)") { return HTTP1Response(status: 400) }
                let prefix = joined ? "j" : "d"
                let ids = (0..<(more ? 1 : 50)).map { prefix + String(format: "%023d", generation * 100 + (more ? 50 : $0)) }
                let apps = ids.map { app($0, joined: joined) }.joined(separator: ",")
                let cursor = more ? "null" : "\"g\(generation)\""
                return HTTP1Response(status: 200, body: Data(#"{"spaces":[\#(apps)],"nextPageCursor":\#(cursor)}"#.utf8))
            }
            let space = app(joined ? Self.id : Self.other, joined: joined)
            let answer = #"{"spaces":[\#(allowed ? space : "")],"nextPageCursor":null}"#
            return HTTP1Response(status: 200, body: Data(answer.utf8))
        }
        let id = path.contains(Self.other) ? Self.other : Self.id
        let base = "/v0/spaces/\(id)"
        if path == base {
            guard allowed else { return HTTP1Response(status: 403) }
            return HTTP1Response(status: 200, body: Data(#"{"space":\#(app(id, joined: false))}"#.utf8))
        }
        if path == base + "/preview/api/v1/memory/access", method == "GET" {
            let write = memoryChanges.last == "PUT"
            let grant = write ? #"{"access":"write"}"# : "null"
            let result = #"{"access":"\#(write ? "write" : "read")","maySeekWrite":\#(mayWrite),"grant":\#(grant)}"#
            return HTTP1Response(status: 200, body: Data(result.utf8))
        }
        if path == base + "/preview/memory-access" {
            memoryChanges.append(method)
            if method == "DELETE" { return HTTP1Response(status: 204) }
            return HTTP1Response(status: 200, body: Data(#"{"grant":{"access":"write"}}"#.utf8))
        }
        let preview = path.hasSuffix("/preview")
        guard path == base + "/versions/preview" || path == base + "/versions/latest" else { return HTTP1Response(status: 404) }
        editionReads.append(path)
        if !failures.isEmpty {
            let code = failures.removeFirst()
            if code == 0 { throw URLError(.timedOut) }
            return HTTP1Response(status: code)
        }
        if !allowed { return HTTP1Response(status: 403, body: Data()) }
        if preview && !hasDraft { return HTTP1Response(status: 404) }
        let answer = #"""
        {"space":\#(app(id, joined: false)),
         "version":{"number":\#(preview ? 3 : 2),"title":"Made as","spaceId":"\#(id)","entryPath":"index.html","files":[{"path":"index.html","mimeType":"text/html","size":500}]}}
        """#
        return HTTP1Response(status: 200, body: Data(answer.utf8))
    }

    func browserConnection() async throws -> any BrowserStream { Socket(server: self) }
    func close() async { stream?.finish(); stream = nil }

    private func answer(_ head: BrowserHTTPHead) -> Data {
        requests.append(head)
        if head.line.contains("/files/memory-access ") {
            return Data("HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8)
        }
        let html = #"""
        <!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>waiting</title><script>
        window.firstInsets = ['top','right','bottom','left'].map(k=>parseFloat(document.documentElement.style.getPropertyValue('--happy-inset-' + k)) || 0);
        window.insetChanges = [];
        window.firstLanguage = document.documentElement.getAttribute('data-happy-language');
        addEventListener('happy:insetschange', ({detail:d}) => window.insetChanges.push([d.top,d.right,d.bottom,d.left]));
        (async function() {
          if (!(await fetch('/api/v1/kv/test')).ok) throw Error('GET failed');
          if (self.origin !== location.origin || !location.hostname.endsWith('.happy-artifact.invalid')) throw Error('private origin');
          if (localStorage.getItem('active')) throw Error('shared browser storage');
          localStorage.setItem('active', 'yes');
          if (new Function('return 21 * 2')() !== 42) throw Error('dynamic JS');
          if (await (await fetch('data:text/plain,offline')).text() !== 'offline') throw Error('data URL');
          const response = await fetch('/api/v1/kv/test', {method:'PUT',headers:{'content-type':'application/json','if-match':'revision','x-app-field':'custom','x-happy-dev-user':'other','authorization':'page'},body:'{}'});
          if (!response.ok || (await response.json()).ok !== true) throw Error('PUT failed');
          if (response.headers.get('Authorization')) throw Error('credentials exposed');
          const grant = await fetch('/memory-access', {method:'PUT',headers:{'content-type':'application/json'},body:'{"access":"write"}'}).then(r=>r.ok,()=>false);
          if (grant) throw Error('page granted itself Memory access');
          const escaped = await fetch('https://forbidden.invalid/anything').then(()=>true,()=>false);
          if (escaped) throw Error('offsite');
          document.title = 'finished';
        })().catch(error=>document.title='failed: '+error);
        </script>
        """#
        let entry = head.line.contains("/files/index.html")
        let type = entry ? "text/html" : "application/json"
        let text = entry ? html : #"{"ok":true}"#
        let policy = entry ? "Content-Security-Policy: sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads\r\nCache-Control: private, no-store\r\n" : "Authorization: Bearer test-session\r\n"
        return Data("HTTP/1.1 200 OK\r\n\(policy)Content-Type: \(type)\r\nContent-Length: \(text.utf8.count)\r\nConnection: close\r\n\r\n\(text)".utf8)
    }

    private actor Socket: BrowserStream {
        let server: SpaceTestServer
        var response = Data()
        init(server: SpaceTestServer) { self.server = server }
        func write(_ data: Data) async throws {
            if let (request, _) = try BrowserHTTPHead.parse(data) { response = await server.answer(request) }
        }
        func read(maximumBytes: Int) async throws -> Data {
            let part = Data(response.prefix(maximumBytes))
            response.removeFirst(part.count)
            return part
        }
        func close() async {}
    }
}
#endif
