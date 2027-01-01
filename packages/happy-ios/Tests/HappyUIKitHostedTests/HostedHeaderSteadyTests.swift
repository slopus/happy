#if canImport(UIKit)
import Foundation
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

private struct SteadyNoNetwork: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        throw URLError(.notConnectedToInternet)
    }
}

private struct SteadyNoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection {
        throw URLError(.notConnectedToInternet)
    }
}

private struct SteadyAgentTransport: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response { throw URLError(.cannotConnectToHost) }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

/// Takes a new name, and is otherwise never there.
private struct RenamedAgentTransport: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        guard method == "PATCH" else { throw URLError(.cannotConnectToHost) }
        return HTTP1Response(status: 200, body: Data("{}".utf8))
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
    func reset() async {}
    func close() async {}
}

/// A connection that comes and goes moves nothing in the header or under
/// it: the switcher's picture stays where it is while "Connecting…" takes
/// the name's place and goes, and a chat's name stays put while "Thinking"
/// does. Stills
/// of each state go to the repository's `.context/evidence/header-steady`
/// when that folder's parent exists.
@MainActor
final class HostedHeaderSteadyTests: XCTestCase {
    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
    }

    private static let evidence: URL? = {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { root.deleteLastPathComponent() }
        let context = root.appendingPathComponent(".context")
        guard FileManager.default.fileExists(atPath: context.path) else { return nil }
        let folder = context.appendingPathComponent("evidence/header-steady")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }()

    private func capture(_ window: UIWindow, _ name: String) {
        guard let folder = Self.evidence else { return }
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        try? image.pngData()?.write(to: folder.appendingPathComponent("\(name).png"))
    }

    private func metrics(_ name: String, _ frames: [CGRect]) {
        guard let folder = Self.evidence else { return }
        try? frames.map { String(describing: $0) }.joined(separator: "\n").write(to: folder.appendingPathComponent("\(name).txt"), atomically: true, encoding: .utf8)
    }

    private func until(_ condition: () -> Bool) async throws {
        for _ in 0..<300 where !condition() { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition())
    }

    private static func subviews<T: UIView>(_ type: T.Type, in view: UIView) -> [T] {
        view.subviews.flatMap { ($0 as? T).map { [$0] } ?? [] + subviews(type, in: $0) }
    }

    /// Where everything a flip could move is, in the window.
    private struct Where: Equatable {
        var bar: CGRect
        var switcher: CGRect
        var name: CGRect
        var list: CGRect
        var offset: CGPoint
        var inset: UIEdgeInsets
        var firstRow: CGRect
    }

    func testTheAccountsNameHoldsStillAsTheConnectionComesAndGoes() async throws {
        let controller = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: SteadyNoNetwork(), connector: SteadyNoSockets()
        )
        try await controller.signIn(Credentials(token: "t", secret: Data(repeating: 5, count: 32)))
        let account = try XCTUnwrap(controller.session)
        let store = account.store
        try await Task.detached { try SeededAccount.seed(store) }.value
        let feed = Task { for await _ in account.homeFeed.snapshots() {} }
        defer { feed.cancel() }
        try await until { account.homeFeed.latest?.sessions.isEmpty == false }
        let context = AppContext(account: controller, variant: .preview, version: "test")
        let home = LegacyHomeViewController(context: context, session: account)
        let navigation = UINavigationController(rootViewController: home)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let scene = try await hostedActiveScene()
        let window = hostedKeyWindow(in: scene, root: navigation)
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        try await until { home.children.contains { $0 is SessionListViewController } }
        try await Task.sleep(for: .milliseconds(400))
        let switcher = try XCTUnwrap(home.navigationItem.accountSwitcher)
        let list = try XCTUnwrap(home.children.compactMap { $0 as? SessionListViewController }.first)
        let scroll = try XCTUnwrap((list.view as? UIScrollView) ?? Self.subviews(UIScrollView.self, in: list.view).first { $0.bounds.height > 200 })

        func now() throws -> Where {
            window.layoutIfNeeded()
            let name = switcher.nameLabel
            let rows = scroll.subviews.filter { !$0.isHidden && $0.frame.height > 20 && $0.frame.maxY > scroll.contentOffset.y + scroll.adjustedContentInset.top }
            let first = try XCTUnwrap(rows.min { $0.frame.minY < $1.frame.minY })
            return Where(
                bar: navigation.navigationBar.convert(navigation.navigationBar.bounds, to: window),
                switcher: switcher.convert(switcher.bounds, to: window).integral,
                // In its lane: the lane lifts it away as the status comes.
                // Rounded past float noise from a fractional width.
                name: name.frame.rounded(),
                list: scroll.convert(scroll.bounds, to: window),
                offset: scroll.contentOffset, inset: scroll.contentInset,
                firstRow: first.convert(first.bounds, to: window)
            )
        }

        home.headerState = .online
        try await Task.sleep(for: .milliseconds(300))
        let live = try now()
        let liveMiddle = switcher.convert(switcher.bounds, to: window).midX
        let liveName = switcher.nameLabel.string
        XCTAssertFalse(liveName.isEmpty)
        capture(window, "1-legacy-home-connected")
        // An open iPhone Duo's title has room for the whole status, which is
        // wider than the name: it grows about its middle, so the name may
        // shift left while the status shows, and is back where it rested
        // once the connection is.
        let openDuo = UIDevice.current.userInterfaceIdiom == .phone && window.bounds.width > window.bounds.height
        let flips: [LinkState] = [.connecting, .online, .connecting, .waitingForNetwork, .syncing, .online, .connecting]
        for (index, state) in flips.enumerated() {
            home.headerState = state
            try await Task.sleep(for: .milliseconds(120))
            let seen = try now()
            if index < 2 { capture(window, "\(index + 2)-legacy-home-\(state)") }
            XCTAssertEqual(seen.bar, live.bar, "the bar moved at \(state)")
            if openDuo, state != .online {
                XCTAssertTrue(home.navigationItem.titleView === switcher, "an open Duo's switcher is the bar's title")
                XCTAssertEqual(switcher.convert(switcher.bounds, to: window).midX, liveMiddle, accuracy: 1, "the title's middle moved at \(state)")
                XCTAssertLessThanOrEqual(seen.switcher.minX, live.switcher.minX, "the name shifted right at \(state)")
                XCTAssertEqual(seen.switcher.minY, live.switcher.minY, "the switcher moved at \(state)")
            } else {
                XCTAssertEqual(seen.switcher.origin, live.switcher.origin, "the switcher moved at \(state)")
            }
            XCTAssertEqual(seen.switcher.height, live.switcher.height)
            XCTAssertEqual(seen.name.origin, live.name.origin, "the account's name moved at \(state)")
            XCTAssertEqual(seen.list, live.list, "the list moved at \(state)")
            XCTAssertEqual(seen.offset, live.offset, "the list scrolled at \(state)")
            XCTAssertEqual(seen.inset, live.inset, "the list's inset changed at \(state)")
            XCTAssertEqual(seen.firstRow, live.firstRow, "the first row moved at \(state)")
        }
        // Back for good: the real name, whole, where it rested.
        home.headerState = .online
        try await until { self.rests(switcher) }
        XCTAssertEqual(try now(), live, "the header isn't back where it rested")
        XCTAssertEqual(switcher.nameLabel.string, liveName)
        XCTAssertNil(switcher.status)
        await controller.signOut()
    }

    /// The name alone stands in the title, with nothing still moving, and
    /// nothing is left of a status or an earlier name.
    private func rests(_ switcher: AccountSwitcherButton) -> Bool {
        let lanes = [switcher.titleLaneView, switcher.nameLaneView, switcher.statusLaneView]
        return ([switcher] + lanes).allSatisfy { ($0.layer.animationKeys() ?? []).isEmpty && ($0 === switcher || $0.transform == .identity) }
            && switcher.titleLaneView.alpha == 1 && switcher.nameLaneView.alpha == 1 && switcher.statusLaneView.alpha == 0
            && switcher.titleLaneView.subviews == [switcher.nameLaneView]
    }

    /// A new account shows its kind's name until its own is known, which
    /// can be while it connects, as the name comes back, or after: each time
    /// the real name morphs into its place, the title holding its middle (an
    /// item's its leading edge), and a drop that turns round half way sends
    /// the name back the way it was going.
    func testANameLearnedLateMorphsIntoItsPlaceAndAQuickDropTurnsRoundWhereItIs() async throws {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentTransport: { _ in RenamedAgentTransport() },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: SteadyNoNetwork(), connector: SteadyNoSockets()
        )
        await account.agentConnections.setForeground(false)
        let connection = try await account.agentConnections.add(
            JSONDecoder().decode(AgentConnectionCredentials.self, from: Data(#"{"address":"late-name","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"token"}"#.utf8)),
            name: "Studio Mac"
        )
        defer { Session.forget(connection.id) }
        let context = AppContext(account: account, variant: .preview, version: "test")
        let home = AgentHomeViewController(context: context, id: connection.id)
        let navigation = UINavigationController(rootViewController: home)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        // The states are given by hand below, once the computer that never
        // answers has said its own "Connecting…", which it does once.
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        await session.engine.stop()
        try await until { home.headerState == .connecting }
        let switcher = try XCTUnwrap(home.navigationItem.accountSwitcher)
        let isTitle = home.navigationItem.titleView === switcher
        home.headerState = .online
        try await until { self.rests(switcher) }

        struct Frame { var time: CFTimeInterval; var anchor, minX, maxX: CGFloat; var name: String; var seen: Float }
        func drawn() throws -> Frame {
            let layer = try XCTUnwrap(switcher.layer.presentation())
            let face = layer.convert(layer.bounds, to: window.layer.presentation())
            let seen = (switcher.titleLaneView.layer.presentation()?.opacity ?? 0) * (switcher.nameLaneView.layer.presentation()?.opacity ?? 0)
            return Frame(time: CACurrentMediaTime(), anchor: isTitle ? face.midX : face.minX, minX: face.minX, maxX: face.maxX, name: switcher.nameLabel.string, seen: seen)
        }
        func settled() throws -> Frame {
            window.layoutIfNeeded()
            return try drawn()
        }
        let resting = try settled()
        XCTAssertEqual(resting.name, "Studio Mac")
        func rename(_ name: String) async throws { try await account.agentConnections.rename(connection.id, to: name) }

        enum Learned: CaseIterable { case connecting, comingBack, online }
        for learned in Learned.allCases {
            try await rename("Happy Agent")
            try await until { self.rests(switcher) && switcher.nameLabel.string == "Happy Agent" }
            var frames: [Frame] = []
            let ticks = TickRecorder { _ in if let frame = try? drawn() { frames.append(frame) } }
            defer { ticks.stop() }
            home.headerState = .connecting
            try await until { switcher.statusLaneView.alpha == 1 && (switcher.statusLaneView.layer.animationKeys() ?? []).isEmpty }
            if learned == .connecting { try await rename("Studio Mac") }
            home.headerState = .online
            switch learned {
            case .connecting: break
            case .comingBack: try await rename("Studio Mac")
            case .online:
                try await until { self.rests(switcher) }
                try await rename("Studio Mac")
            }
            try await until { self.rests(switcher) }
            // The last frame is drawn after the animations are gone.
            try await Task.sleep(for: .milliseconds(150))
            ticks.stop()
            let end = try settled()
            XCTAssertEqual(end.name, "Studio Mac", "learned \(learned)")
            XCTAssertEqual(end.minX, resting.minX, accuracy: 0.5, "the name isn't at its place, learned \(learned)")
            XCTAssertEqual(end.maxX, resting.maxX, accuracy: 0.5, "the title isn't as wide as its name, learned \(learned)")
            XCTAssertNil(switcher.status)
            // At no frame is it thrown to one side.
            let strayed = frames.map { abs($0.anchor - resting.anchor) }.max() ?? 0
            XCTAssertLessThanOrEqual(strayed, 1.5, "the title jumped sideways, learned \(learned)")
            // The new name fades in; it isn't swapped for the old one.
            XCTAssertTrue(frames.contains { $0.name == "Studio Mac" && $0.seen > 0.02 && $0.seen < 0.98 }, "the name came in one frame, learned \(learned)")
            for (before, after) in zip(frames, frames.dropFirst()) where after.time - before.time < 0.025 {
                SpeedLimit.atMost(abs(after.maxX - before.maxX), 6, "the title's edge in one frame, learned \(learned)")
            }
        }

        // A drop that ends while the name is still on its way out: it goes
        // back from above its line, never by way of below it.
        var turned = false
        for _ in 0..<5 where !turned {
            home.headerState = .connecting
            let lane = switcher.titleLaneView.layer
            for _ in 0..<100 where (lane.presentation()?.opacity ?? 1) > 0.8 { try await Task.sleep(for: .milliseconds(5)) }
            turned = (lane.presentation()?.opacity ?? 0) > 0.1
            var lowest: CGFloat = -.greatestFiniteMagnitude
            let ticks = TickRecorder { _ in lowest = max(lowest, lane.presentation()?.affineTransform().ty ?? 0) }
            home.headerState = .online
            try await until { self.rests(switcher) }
            ticks.stop()
            if turned { XCTAssertLessThanOrEqual(lowest, 0.5, "the name jumped below its line as the drop ended") }
        }
        XCTAssertTrue(turned, "no drop ended half way")
        let end = try settled()
        XCTAssertEqual(end.minX, resting.minX, accuracy: 0.5)
        XCTAssertEqual(end.name, "Studio Mac")
        try await account.agentConnections.remove(connection.id)
    }

    /// The agent's work comes and goes under a chat's name many times a
    /// minute: the name stays on its line throughout.
    func testAChatsNameHoldsStillAsTheAgentStartsAndStops() async throws {
        let screen = UIViewController()
        screen.view.backgroundColor = .systemBackground
        let transcript = UIScrollView(frame: screen.view.bounds)
        transcript.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        transcript.contentInsetAdjustmentBehavior = .always
        transcript.contentSize = CGSize(width: 300, height: 1_000)
        let firstRow = UILabel(frame: CGRect(x: 20, y: 24, width: 280, height: 44))
        firstRow.text = "Write a poem about a pineapple"
        transcript.addSubview(firstRow)
        screen.view.addSubview(transcript)
        let header = ChatHeaderView()
        header.status = Strings.HeaderStatus.text(.online)
        header.titleView.text = "Pineapple poem"
        header.maxWidth = 274
        screen.navigationItem.titleView = header
        let navigation = UINavigationController(rootViewController: screen)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let scene = try await hostedActiveScene()
        let window = hostedKeyWindow(in: scene, root: navigation)
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        try await Task.sleep(for: .milliseconds(200))
        func name() -> CGRect {
            window.layoutIfNeeded()
            return header.titleView.convert(header.titleView.bounds, to: window)
        }
        let idle = name()
        let headerFrame = header.convert(header.bounds, to: window)
        let rowFrame = firstRow.convert(firstRow.bounds, to: window)
        let transcriptFrame = transcript.convert(transcript.bounds, to: window)
        let inset = transcript.adjustedContentInset
        let bar = navigation.navigationBar.convert(navigation.navigationBar.bounds, to: window)
        metrics("chat-frames-bar-header-title-firstRow-transcript", [bar, headerFrame, idle, rowFrame, transcriptFrame])
        capture(window, "5-chat-idle")
        let statuses = Strings.HeaderStatus.all + Strings.HeaderStatus.all.reversed()
        for (index, status) in statuses.enumerated() {
            header.status = status
            try await Task.sleep(for: .milliseconds(80))
            XCTAssertFalse(header.status.isEmpty)
            let label = try XCTUnwrap(Self.subviews(UILabel.self, in: header).first { $0.accessibilityIdentifier == "chat-status" })
            XCTAssertEqual(label.text, status)
            XCTAssertFalse(label.isHidden)
            XCTAssertEqual(name(), idle, "the chat's name moved at \(status)")
            XCTAssertEqual(header.convert(header.bounds, to: window), headerFrame)
            XCTAssertEqual(firstRow.convert(firstRow.bounds, to: window), rowFrame)
            XCTAssertEqual(transcript.convert(transcript.bounds, to: window), transcriptFrame)
            XCTAssertEqual(transcript.adjustedContentInset, inset)
            XCTAssertEqual(navigation.navigationBar.convert(navigation.navigationBar.bounds, to: window), bar)
            try await Task.sleep(for: .milliseconds(150))
            XCTAssertEqual(name(), idle, "the name moved after the fade")
            if index < Strings.HeaderStatus.all.count { capture(window, "chat-status-\(index)") }
            if status == Strings.HeaderStatus.all[3] { capture(window, "6-chat-thinking") }
        }
    }

    func testAgentHomeKeepsItsHeaderThroughEveryStatusItsRowsUnderTheNotice() async throws {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentTransport: { _ in SteadyAgentTransport() },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) },
            transport: SteadyNoNetwork(), connector: SteadyNoSockets()
        )
        await account.agentConnections.setForeground(false)
        let connection = try await account.agentConnections.add(
            JSONDecoder().decode(AgentConnectionCredentials.self, from: Data(#"{"address":"steady-test","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"token"}"#.utf8)),
            name: "Mac"
        )
        defer { Session.forget(connection.id) }
        let home = AgentHomeViewController(context: AppContext(account: account, variant: .preview, version: "test"), id: connection.id)
        let navigation = UINavigationController(rootViewController: home)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        defer { window.isHidden = true }
        window.layoutIfNeeded()
        // The states are given by hand below: this computer, which answers
        // nothing, would say its own again each time it is tried.
        let session = try XCTUnwrap(Session.session(for: connection.id, context: AppContext(account: account, variant: .preview, version: "test")))
        await session.engine.stop()
        let sidebar = try XCTUnwrap(Self.subviews(SidebarList.self, in: home.view).first)
        let rows = (0..<30).map { Row(id: "s:\($0)", nodeId: "n\($0)", kind: .space, label: "Work \($0)", mark: .happy, agentId: "a\($0)", spaceId: "s\($0)") }
        let content = try XCTUnwrap(home.children.compactMap { $0 as? HomeViewController }.first)
        var snapshot = HomeSnapshot()
        snapshot.loaded = true
        snapshot.rows = rows
        snapshot.allRows = rows
        try await Task.sleep(for: .milliseconds(300))
        content.applyConnection(snapshot)
        await sidebar.settle()
        try await Task.sleep(for: .milliseconds(200))
        window.layoutIfNeeded()
        let switcher = try XCTUnwrap(home.navigationItem.accountSwitcher)
        let name = switcher.nameLabel
        /// The switcher's width follows its title; its place doesn't: an
        /// item's left edge, a centred title's (an iPhone's) middle.
        var middle: CGFloat?
        func frames() -> [CGRect] {
            window.layoutIfNeeded()
            // The bar's glass round it is placed in fractions of a point.
            let exact = switcher.convert(switcher.bounds, to: window)
            let switcherFrame = exact.rounded()
            // A middle to the point of where it first stood: one that stands
            // on half a point (an open iPhone Duo's) rounds either way.
            let first = middle ?? exact.midX
            middle = first
            let x = home.navigationItem.titleView === switcher ? (exact.midX - first).rounded() : switcherFrame.minX
            // The name in its lane: the lane lifts it away as the status comes.
            return [navigation.navigationBar, sidebar].map { $0.convert($0.bounds, to: window) } + [name.frame.rounded()]
                + [CGRect(x: x, y: switcherFrame.minY, width: 0, height: switcherFrame.height)]
        }
        /// The first row, as it rests. A notice is the list's first row
        /// (`SidebarList.notice`), so the row would stand under it.
        func firstRow() throws -> CGRect {
            let row = try XCTUnwrap(sidebar.view(for: "s:0"))
            return row.convert(row.bounds, to: window)
        }
        home.headerState = .online
        try await Task.sleep(for: .milliseconds(250))
        let original = frames()
        let originalRow = try firstRow()
        metrics("home-frames-bar-switcher-title-sidebar-firstRow", original + [originalRow])
        let inset = sidebar.contentInsets
        let offset = sidebar.contentOffsetY
        capture(window, "7-agent-home-online")
        for state in Strings.HeaderStatus.State.allCases + Strings.HeaderStatus.State.allCases.reversed() {
            home.headerState = state
            snapshot.live = state == .online
            content.applyConnection(snapshot)
            try await Task.sleep(for: .milliseconds(80))
            XCTAssertEqual(frames(), original, "mid-fade at \(state)")
            XCTAssertEqual(sidebar.contentInsets, inset)
            XCTAssertEqual(sidebar.contentOffsetY, offset)
            XCTAssertEqual(sidebar.rows.map(\.id), rows.map(\.id))
            try await Task.sleep(for: .milliseconds(250))
            XCTAssertEqual(frames(), original, "settled at \(state)")
            XCTAssertEqual(switcher.status, Strings.HeaderStatus.title(state), "the title at \(state)")
            let notice = snapshot.error == nil ? 0 : try XCTUnwrap(sidebar.list.settledFrame(at: 0)).height
            XCTAssertEqual(try firstRow(), originalRow.offsetBy(dx: 0, dy: notice), "the first row isn't under the notice at \(state)")
            capture(window, "agent-home-\(state)")
            if state == .connecting { capture(window, "8-agent-home-connecting") }
        }
        try await account.agentConnections.remove(connection.id)
    }

    func testConnectionAndActivityPriorityAndEveryShippedLanguage() async throws {
        let thinking = Activity(phase: .thinking, startedAt: nil)
        for state in Strings.HeaderStatus.State.allCases where state != .online {
            XCTAssertEqual(Strings.HeaderStatus.text(state, activity: thinking, loaded: true), Strings.HeaderStatus.text(state))
        }
        XCTAssertEqual(Strings.HeaderStatus.text(.online, activity: thinking, loaded: false), "updating…")
        XCTAssertEqual(Strings.HeaderStatus.text(.online, activity: thinking, loaded: true), "Thinking")
        XCTAssertEqual(Strings.HeaderStatus.text(.online, activity: nil, loaded: true), "online")
        XCTAssertEqual(Strings.HeaderStatus.text(.online, activity: Activity(phase: .awaitingAnswer, startedAt: nil), loaded: true), "Waiting for your answer")
        for language in AppLanguage.supported {
            let catalog = TranslationCatalog.catalog(for: language.code)
            XCTAssertEqual(catalog.language, language.code)
            let text = catalog.text
            let labels = [
                text.native_headerStatus_online, text.native_headerStatus_syncing, text.native_headerStatus_connecting,
                text.native_headerStatus_waitingForNetwork, text.native_headerStatus_restarting,
                text.native_headerStatus_captivePortal, text.native_headerStatus_networkBlocked,
                text.native_headerStatus_thinking, text.native_headerStatus_working, text.native_headerStatus_awaitingAnswer,
            ]
            XCTAssertEqual(labels.count, Strings.HeaderStatus.all.count, language.code)
            XCTAssertTrue(labels.allSatisfy { !$0.isEmpty }, language.code)
        }
        var snapshot = HomeSnapshot()
        XCTAssertEqual(Session.headerState(snapshot: snapshot), .connecting, "connecting until the stream's hello")
        snapshot.loaded = true; snapshot.live = true
        XCTAssertEqual(Session.headerState(snapshot: snapshot), .syncing, "an open stream is still catching up")
        snapshot.syncing = false
        XCTAssertEqual(Session.headerState(snapshot: snapshot), .online)
        // No link is ever offline: not live, for any reason, it is connecting.
        XCTAssertFalse(Strings.HeaderStatus.State.allCases.contains { "\($0)" == "offline" })
        snapshot.live = false
        XCTAssertEqual(Session.headerState(snapshot: snapshot), .connecting)
        // An engine stopped for a reason home's notice says (a pairing to
        // redo, a sign-in that ended): the header says connecting beside it.
        snapshot.error = "This device was disconnected. Pair it again."
        XCTAssertEqual(Session.headerState(snapshot: snapshot), .connecting)
        XCTAssertEqual(Session.headerState(snapshot: snapshot, network: false), .waitingForNetwork)
        snapshot.error = nil
        // The stream is open: live, whatever the pairing's check last said.
        snapshot.live = true
        XCTAssertEqual(Session.headerState(snapshot: snapshot), .online)
        XCTAssertEqual(Session.headerState(snapshot: snapshot, network: false), .waitingForNetwork)
        // A stream on its way back, a server's or a computer's: connecting,
        // whatever the pairing's own check says, until it is live again.
        snapshot.live = false; snapshot.reconnecting = true
        XCTAssertEqual(Session.headerState(snapshot: snapshot), .connecting)
        XCTAssertEqual(Session.headerState(snapshot: snapshot, network: false), .waitingForNetwork)
        snapshot.live = true; snapshot.syncing = true
        XCTAssertEqual(Session.headerState(snapshot: snapshot), .syncing, "live again, it catches up")
    }
}

private extension CGRect {
    /// To a thousandth of a point.
    func rounded() -> CGRect {
        func r(_ value: CGFloat) -> CGFloat { (value * 1_000).rounded() / 1_000 }
        return CGRect(x: r(minX), y: r(minY), width: r(width), height: r(height))
    }
}
#endif
