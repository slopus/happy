#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyLayout
import HappyWire
@testable import HappyUI
import UIKit
import XCTest

/// A Happy Agent with one task, whose health says its version.
private final class FeedbackAgent: AgentTransport, @unchecked Sendable {
    static let instance = "tz4a98xxat96iws9zmbrgj3a"
    private static let health = #"{"ready":true,"version":{"protocol":40,"daemon":"0.4.87"},"instanceId":"\#(instance)","capabilities":{}}"#
    private static let bootstrap = #"""
    {"cursor":"cursor-1","profile":{"userId":"me","name":"Robin"},"userSettings":[],"projects":[],"workspaces":[],"bots":[],
     "tasks":[{"id":"ship","name":"Ship the cache","status":"active","agent":{"id":"ship-agent","workspaceId":"ship-work","status":"idle"}}],
     "taskMemberships":[{"taskId":"ship"}],"surfaces":[],"health":\#(health)}
    """#

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func answer(_ text: String, _ status: Int = 200) -> HTTP1Response { HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        return switch path.split(separator: "?").first.map(String.init) ?? path {
        case "/v0/bootstrap/desktop": answer(Self.bootstrap)
        case "/v0/health": answer(Self.health)
        case "/v0/config": answer(#"{"config":{"node":{"name":"Studio"}}}"#)
        default: answer("{}", 404)
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"cursor-1\",\"resumed\":false,\"gap\":false}\n\n".utf8))
        return HTTP1Stream(status: 200, body: body)
    }

    func reset() async {}
    func close() async {}
}

private struct Offline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

/// Answers each report in turn, held until `release`.
@MainActor
private final class Desk {
    var answers: [FeedbackFailure?] = []
    private(set) var reports: [FeedbackReport] = []

    func take(_ report: FeedbackReport) async -> FeedbackFailure? {
        reports.append(report)
        try? await Task.sleep(for: .milliseconds(60))
        return answers.isEmpty ? nil : answers.removeFirst()
    }
}

/// The feedback sheet, and where each kind of account says it was written.
@MainActor
final class HostedFeedbackTests: XCTestCase {
    private func wait(_ what: String, _ condition: () -> Bool) async throws {
        let deadline = ContinuousClock.now + .seconds(10)
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition(), what)
    }

    private func make() -> (FeedbackStore, Desk) {
        let desk = Desk()
        return (FeedbackStore(appVersion: "2027.1.1", os: "iOS 26.1") { await desk.take($0) }, desk)
    }

    private func present(_ sheet: FeedbackViewController) async throws -> UIWindow {
        let window = hostedKeyWindow(in: try await hostedActiveScene())
        addTeardownBlock { @MainActor in window.isHidden = true }
        window.rootViewController?.present(sheet.sheet(), animated: false)
        try await wait("the sheet") { sheet.viewIfLoaded?.window != nil }
        sheet.view.layoutIfNeeded()
        return window
    }

    private func type(_ text: String, in sheet: FeedbackViewController) {
        sheet.input.text = text
        sheet.textViewDidChange(sheet.input)
        sheet.view.layoutIfNeeded()
    }

    // MARK: The sheet

    func testItFailsKeepsTheWordsSendsAgainAndThanks() async throws {
        let (store, desk) = make()
        desk.answers = [.unreachable, nil]
        let place = FeedbackPlace(kind: .chat, link: "happy://agents/ship-agent", server: HappyCloud.server(named: "acme"), instanceId: FeedbackAgent.instance)
        let sheet = FeedbackViewController(store: store, context: FeedbackContext(agentVersion: "0.4.87", place: place))
        _ = try await present(sheet)
        try await wait("focused") { sheet.input.isFirstResponder }
        XCTAssertEqual(sheet.title, Strings.Feedback.title)
        XCTAssertFalse(sheet.send.isEnabled)
        // Everything sent along, by its real values.
        let note = sheet.note.string
        for part in ["2027.1.1", "iOS 26.1", "0.4.87", "acme"] { XCTAssertTrue(note.contains(part), "\(part) in \(note)") }

        type("The sidebar jumps", in: sheet)
        XCTAssertTrue(sheet.send.isEnabled)
        sheet.send.onTap?()
        XCTAssertTrue(sheet.send.isLoading)
        try await wait("failed") { store.state.failure == .unreachable }
        sheet.view.layoutIfNeeded()
        XCTAssertEqual(sheet.input.text, "The sidebar jumps")
        XCTAssertFalse(sheet.problem.isHidden)
        XCTAssertEqual(sheet.problem.string, Strings.Feedback.problem(store.state))
        XCTAssertFalse(sheet.problem.frame.intersects(sheet.send.frame))
        XCTAssertTrue(sheet.send.isEnabled)

        sheet.send.onTap?()
        try await wait("sent") { store.state.phase == .sent }
        XCTAssertEqual(desk.reports.map(\.id), [desk.reports[0].id, desk.reports[0].id])
        XCTAssertFalse(sheet.thanks.isHidden)
        // Desktop's crow: once, then its last frame; only that frame under Reduce Motion.
        XCTAssertEqual(sheet.scene.scene, .crowEatingWorm)
        XCTAssertFalse(sheet.scene.isHidden)
        try await wait("read") { sheet.scene.isLoaded }
        if UIAccessibility.isReduceMotionEnabled {
            XCTAssertFalse(sheet.scene.isAnimating)
        } else {
            try await wait("playing") { sheet.scene.isAnimating }
            try await wait("played") { !sheet.scene.isAnimating }
        }
        XCTAssertEqual(sheet.scene.progress, 1, accuracy: 0.01)
        XCTAssertTrue(sheet.input.isHidden)
        sheet.another.onTap?()
        XCTAssertTrue(sheet.thanks.isHidden)
        XCTAssertEqual(sheet.input.text, "")
        XCTAssertTrue(sheet.input.isFirstResponder)
    }

    func testClosingKeepsTheDraftAndEndsAThankYou() async throws {
        let (store, _) = make()
        let first = FeedbackViewController(store: store, context: .none)
        let window = try await present(first)
        type("Half a thought", in: first)
        await withCheckedContinuation { done in window.rootViewController?.dismiss(animated: false) { done.resume() } }
        let second = FeedbackViewController(store: store, context: .none)
        window.rootViewController?.present(second.sheet(), animated: false)
        try await wait("again") { second.viewIfLoaded?.window != nil }
        XCTAssertEqual(second.input.text, "Half a thought")
        XCTAssertEqual(second.input.selectedRange.location, 14, "gone on with at its end")
        second.send.onTap?()
        try await wait("sent") { store.state.phase == .sent }
        await withCheckedContinuation { done in window.rootViewController?.dismiss(animated: false) { done.resume() } }
        XCTAssertEqual(store.state, FeedbackStore.State())
    }

    func testEveryPartIsNamedForVoiceOver() async throws {
        let (store, _) = make()
        let sheet = FeedbackViewController(store: store, context: .none)
        _ = try await present(sheet)
        XCTAssertEqual(sheet.input.accessibilityLabel, Strings.Feedback.title)
        XCTAssertEqual(sheet.send.accessibilityLabel, Strings.Feedback.send)
        XCTAssertEqual(sheet.links.map(\.accessibilityLabel), ["Discord, " + Strings.Feedback.discordPurpose, "@happy__eng, " + Strings.Feedback.xPurpose])
        XCTAssertTrue(sheet.links.allSatisfy { $0.accessibilityTraits.contains(.link) && $0.bounds.height >= 44 })
    }

    // MARK: Where it says it was written

    private struct Rig {
        let shell: ShellViewController
        let session: Session
        let connection: AgentConnection
    }

    private func rig(cloud: Bool) async throws -> Rig {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "feedback",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in FeedbackAgent() })
        await account.agentConnections.setForeground(false)
        let connection: AgentConnection
        if cloud {
            let server = HappyCloud.server(named: "feedback")
            connection = try await account.agentConnections.addServer(AgentOrigin(server),
                signIn: ServerSignInRecord(method: HappyCloud.method(server: server), grant: OAuthGrant(clientId: "test"), userId: "me"),
                access: OAuthAccess(token: "test", expiresAt: nil), name: "Studio", instanceId: FeedbackAgent.instance)
        } else {
            connection = try await account.agentConnections.add(
                JSONDecoder().decode(AgentConnectionCredentials.self, from: Data(#"{"address":"feedback-test","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"token"}"#.utf8)),
                name: "Mac")
        }
        NetworkPath.shared.force(true)
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        let home = AgentHomeViewController(context: context, id: connection.id)
        let shell = ShellViewController(context: context, phone: UINavigationController(rootViewController: home), splits: false)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: shell)
        addTeardownBlock { @MainActor [context] in
            _ = context
            window.isHidden = true
            await session.engine.stop()
            Session.forget(connection.id)
            try? await account.agentConnections.remove(connection.id)
        }
        await session.engine.start()
        try await wait("home live") { session.home.live && session.home.rows.contains { $0.id == "task:ship" } }
        return Rig(shell: shell, session: session, connection: connection)
    }

    private func settled(_ shell: ShellViewController) async throws {
        shell.view.layoutIfNeeded()
        try await wait("settled") { shell.stackTransition == nil }
    }

    /// Home, a chat, its own page and Settings, on `rig`'s server.
    private func places(_ rig: Rig, name: String?, id: String?) async throws {
        XCTAssertEqual(FeedbackScreens.context(rig.shell), FeedbackContext(agentVersion: "0.4.87", place: nil), "nothing open")
        let chat = ChatViewController(session: rig.session, agentId: "ship-agent", title: "Ship the cache", spaceId: nil, intro: nil)
        rig.shell.phone.pushViewController(chat, animated: false)
        try await settled(rig.shell)
        let open = FeedbackScreens.context(rig.shell)
        XCTAssertEqual(open.agentVersion, "0.4.87")
        XCTAssertEqual(open.place?.kind, .chat)
        XCTAssertEqual(open.place?.link, "happy://agents/ship-agent")
        XCTAssertEqual(open.place?.serverName, name)
        XCTAssertEqual(open.place?.serverId, id)
        rig.shell.phone.pushViewController(SessionDetailViewController(session: rig.session, agentId: "ship-agent", title: "Ship the cache", spaceId: nil), animated: false)
        try await settled(rig.shell)
        XCTAssertEqual(FeedbackScreens.context(rig.shell), open, "its own page is about the chat")
        let conversation = Conversation(client: rig.session.client, store: rig.session.store, agentId: "ship-agent", persistence: rig.session.engine)
        let call = ChatItem.Tool(name: "bash", status: "completed", presentation: nil, callId: "call-1")
        rig.shell.phone.pushViewController(AgentToolViewController(session: rig.session, conversation: conversation, agentId: "ship-agent", tool: call), animated: false)
        try await settled(rig.shell)
        XCTAssertEqual(FeedbackScreens.context(rig.shell), open, "so is a tool call's")
        rig.shell.phone.pushViewController(SettingsViewController(context: rig.shell.context, computer: rig.connection.id), animated: false)
        try await settled(rig.shell)
        let settings = FeedbackScreens.context(rig.shell).place
        XCTAssertEqual(settings?.kind, .page)
        XCTAssertEqual(settings?.link, "happy://settings/general")
        XCTAssertEqual(settings?.serverName, name)
    }

    func testAChannelIsAChatByTheLinkItShares() async throws {
        let rig = try await rig(cloud: false)
        let pages = [ChannelViewController(session: rig.session, channelId: "general", title: "general"), ChannelSettingsViewController(session: rig.session, channelId: "general")]
        for page in pages {
            rig.shell.phone.pushViewController(page, animated: false)
            try await settled(rig.shell)
            let place = FeedbackScreens.context(rig.shell).place
            XCTAssertEqual(place?.kind, .chat)
            XCTAssertEqual(place?.link, "happy://surfaces/general")
        }
    }

    func testAHappyCloudServerIsNamed() async throws {
        try await places(rig(cloud: true), name: "feedback", id: FeedbackAgent.instance)
    }

    func testAPairedComputerIsNotNamed() async throws {
        try await places(rig(cloud: false), name: nil, id: nil)
    }

    func testHappyCLIAndSignedOutSayOnlyTheApp() async throws {
        XCTAssertEqual(FeedbackScreens.context(nil), .none)
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: Offline())
        let context = AppContext(account: account, variant: .preview, version: "test")
        let shell = ShellViewController(context: context, phone: UINavigationController(rootViewController: StartViewController(context: context)), splits: false)
        XCTAssertEqual(FeedbackScreens.context(shell), .none)
        try await account.signIn(Credentials(token: "t", secret: Data(repeating: 7, count: 32)))
        shell.setStack([LegacyHomeViewController(context: context, session: try XCTUnwrap(account.session))], animated: false)
        XCTAssertNotNil(shell.legacyHome)
        XCTAssertEqual(FeedbackScreens.context(shell), .none)
        await account.signOut()
    }

    // MARK: Entry points

    func testASignedOutScreensMenuHasItBesideGetHelp() {
        let menu = StartMenu.help(from: UIViewController())
        XCTAssertEqual(menu.children.map(\.title), [Strings.Onboarding.getHelp, Strings.Feedback.title])
    }

    func testTheWaitlistsAccountMenuHasIt() {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "feedback",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil)
        let waitlist = CloudWaitlistViewController(context: AppContext(account: account, variant: .preview, version: "test"), email: "maya@example.org",
                                                   reserved: CloudServer(id: "shared", name: "studio", url: "", role: .owner))
        let rows = CloudAccountMenu.feedback(from: waitlist).compactMap { ($0 as? UIMenu)?.children.map(\.title) }
        XCTAssertEqual(rows, [[Strings.Feedback.title]])
        XCTAssertTrue(CloudAccountMenu.feedback(from: UIViewController()).isEmpty, "the other steps have it in their ⋯")
    }

    func testAChatsHeaderHasItWhereThereIsRoomAndItsPageAlways() async throws {
        let rig = try await rig(cloud: false)
        let chat = ChatViewController(session: rig.session, agentId: "ship-agent", title: "Ship the cache", spaceId: nil, intro: nil)
        rig.shell.phone.pushViewController(chat, animated: false)
        try await settled(rig.shell)
        func shown() -> [String?] { (chat.navigationItem.rightBarButtonItems ?? []).map(\.accessibilityIdentifier) }
        rig.shell.traitOverrides.horizontalSizeClass = .compact
        try await wait("none on a phone") { !shown().contains("feedback-button") }
        rig.shell.traitOverrides.horizontalSizeClass = .regular
        // `rightBarButtonItems` reads from the right: the leftmost is last.
        try await wait("leftmost on a tablet") { shown().last == "feedback-button" }
        let page = SessionDetailViewController(session: rig.session, agentId: "ship-agent", title: "Ship the cache", spaceId: nil)
        rig.shell.phone.pushViewController(page, animated: false)
        try await settled(rig.shell)
        XCTAssertEqual(page.sections.sections.last?.rows.map(\.id), [SettingsIndex.feedback.id])
    }
}
#endif
