#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// A server with one channel, which makes channels and DMs, slowly, and
/// keeps count of what was asked of it.
private actor ListServer: AgentTransport {
    private(set) var posts: [(path: String, body: JSONValue?)] = []
    private var failures = 0
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []

    func failNext() { failures = 1 }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        try await answer(method: method, path: path, body: body)
    }

    func send(method: String, path: String, credential: String, body: Data, upload: Bool, sent: @escaping @Sendable (Int) -> Void) async throws -> HTTP1Response {
        sent(body.count)
        return try await answer(method: method, path: path, body: body)
    }

    func stream(path: String, credential: String, headers: [String: String]) -> HTTP1Stream {
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        streams.append(continuation)
        continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c\",\"resumed\":true}\n\n".utf8))
        return .init(status: 200, body: body)
    }

    func reset() {}
    func close() { streams.forEach { $0.finish() }; streams.removeAll() }

    private static func channel(_ id: String, _ name: String?, _ users: [String]? = nil) -> MessagingWire.JoinedChannel {
        .init(channel: .init(id: id, kind: users == nil ? .channel : .dm, name: name, visibility: users == nil ? .public : .private, dmUserIds: users, createdBy: "steve", memberCount: 2, version: "v"),
              membership: .init(notify: .all), read: .init(readSeq: 0, lastSeq: 0))
    }

    private func answer(method: String, path: String, body: Data?) async throws -> HTTP1Response {
        let json = body.flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) }
        let route = path.split(separator: "?").first.map(String.init) ?? path
        if method == "GET", route == "/v0/messaging/channels" {
            let list = String(decoding: try JSONEncoder().encode([Self.channel("general", "general")]), as: UTF8.self)
            return .init(status: 200, body: Data(#"{"channels":\#(list),"cursor":"c"}"#.utf8))
        }
        if method == "POST", route == "/v0/tasks", let about = json?["about"], let kind = ServerDocument.Kind(wire: about["kind"]?.stringValue, format: 1) {
            posts.append((route, json))
            try await Task.sleep(for: .milliseconds(300))
            if failures > 0 {
                failures -= 1
                return .init(status: 500, body: Data(#"{"error":"Try again"}"#.utf8))
            }
            let id = json?["agentId"] ?? .null
            let content: JSONValue = .object(["kind": .string(kind.wire), "id": id, "format": .number(1)])
            let made: JSONValue = .object([
                "id": json?["id"] ?? .null, "name": .string("New Task"), "status": .string("active"), "ownerUserId": .string("steve"), "canEdit": .bool(true), "about": content,
                "agent": .object(["id": id, "status": .string("idle"), "about": content]),
            ])
            return .init(status: 201, body: try JSONEncoder().encode(JSONValue.object(["task": made])))
        }
        if method == "POST", !route.hasSuffix("/open"), !route.hasSuffix("/read") {
            posts.append((route, json))
            if route == "/v0/messaging/channels" || route == "/v0/messaging/dms" {
                try await Task.sleep(for: .milliseconds(300))
                if failures > 0 {
                    failures -= 1
                    return .init(status: 500, body: Data(#"{"error":"Try again"}"#.utf8))
                }
                let made = route.hasSuffix("/dms") ? Self.channel("dm-ada", nil, ["ada", "steve"]) : Self.channel("made", json?["name"]?.stringValue)
                return .init(status: 200, body: try JSONEncoder().encode(made))
            }
        }
        return .init(status: 200, body: Data("{}".utf8))
    }
}

/// Compose's list and its pickers over a home: what each row pushes, that
/// a double tap opens or makes one thing, and that none of the steps stays
/// in the stack under where they lead.
@MainActor
final class HostedComposeListTests: XCTestCase {
    private var window: UIWindow?
    private var server: ListServer!
    private var session: Session!
    private var navigation: UINavigationController!
    private let home = UIViewController()
    private var list: NewTabViewController!

    override func setUp() async throws {
        try await super.setUp()
        let server = ListServer()
        self.server = server
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "compose-list",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil, agentTransport: { _ in server })
        await account.agentConnections.setForeground(false)
        let paired = try await account.agentConnections.add(JSONDecoder().decode(AgentConnectionCredentials.self,
            from: Data(#"{"address":"compose-list","port":1,"deviceID":"\#(UUID().uuidString)","deviceToken":"test"}"#.utf8)), name: "Studio Mac")
        addTeardownBlock { @MainActor in
            Session.forget(paired.id)
            try await account.agentConnections.remove(paired.id)
        }
        let context = AppContext(account: account, variant: .preview, version: "test")
        session = try XCTUnwrap(Session.session(for: paired.id, context: context))
        await session.engine.start()
        await session.engine.messaging.start()
        try await wait("the channels") { self.session.engine.messaging.latest.available }
        navigation = UINavigationController(rootViewController: home)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        list = NewTabViewController(session: session)
        navigation.pushViewController(list, animated: false)
        window?.layoutIfNeeded()
        try await settle()
    }

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    private func wait(_ what: String, _ condition: () async -> Bool) async throws {
        for _ in 0..<300 {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("never: \(what)")
        throw CancellationError()
    }

    private func settle() async throws {
        try await wait("a settled stack") { self.navigation.transitionCoordinator == nil && self.navigation.topViewController?.view.window != nil }
        try await Task.sleep(for: .milliseconds(50))
    }

    private func row(_ id: String) throws -> NewTabRow {
        func find(_ view: UIView) -> UIView? { view.accessibilityIdentifier == id ? view : view.subviews.lazy.compactMap(find).first }
        return try XCTUnwrap(find(list.view) as? NewTabRow)
    }

    private func picker(_ option: NewTabViewController.Option) async throws -> MessagingPickerViewController {
        list.open(option)
        try await settle()
        return try XCTUnwrap(navigation.topViewController as? MessagingPickerViewController)
    }

    /// Nothing here takes a keyboard, is picked or is made by opening it;
    /// what the server lacks can't be tapped.
    func testTheListIsRowsAlone() async throws {
        func all(_ view: UIView) -> [UIView] { [view] + view.subviews.flatMap(all) }
        let views = all(list.view)
        XCTAssertFalse(views.contains { $0 is UITextField || $0 is UITextView || $0 is AgentInputCardView })
        let rows = views.compactMap { $0 as? NewTabRow }
        XCTAssertEqual(rows.count, 12)
        XCTAssertFalse(rows.contains { $0.isSelected })
        XCTAssertEqual(list.title, Strings.newWork)
        XCTAssertTrue(try row("new-tab-channel").isEnabled)
        XCTAssertFalse(try row("new-tab-go-spaces").isEnabled)
        let posts = await server.posts
        XCTAssertTrue(posts.isEmpty, "opening the list asked the server for \(posts.map(\.path))")
    }

    func testThreadOpensOneNewWorkOverTheListAndTheListGoesOnceItIsSent() async throws {
        try row("new-tab-thread").sendActions(for: .touchUpInside)
        try row("new-tab-thread").sendActions(for: .touchUpInside)
        try await wait("new work") { self.navigation.topViewController is ChatViewController }
        try await settle()
        let chat = try XCTUnwrap(navigation.topViewController as? ChatViewController)
        XCTAssertEqual(navigation.viewControllers, [home, list, chat])
        XCTAssertTrue(chat.card.textView.isFirstResponder, "the keyboard didn't come with new work")
        XCTAssertEqual(chat.card.text, "")

        chat.card.setText("Tidy the notes", selection: NSRange(location: 14, length: 0))
        chat.card.delegate?.agentInputCardDidPressSend(chat.card)
        try await wait("the list gone") { self.navigation.viewControllers == [self.home, chat] }
    }

    func testBackFromNewWorkUnsentIsTheList() async throws {
        list.open(.thread)
        try await wait("new work") { self.navigation.topViewController is ChatViewController }
        try await settle()
        navigation.popViewController(animated: true)
        try await settle()
        XCTAssertEqual(navigation.viewControllers, [home, list])
        // And it opens again.
        list.open(.thread)
        try await wait("new work again") { self.navigation.topViewController is ChatViewController }
    }

    func testAChannelPickedStandsOverHome() async throws {
        let picker = try await picker(.channel)
        XCTAssertEqual(navigation.viewControllers, [home, list, picker])
        XCTAssertTrue(picker.items.contains(.target(.channel(id: "general", name: "general"))), "\(picker.items)")
        picker.pick(.target(.channel(id: "general", name: "general")))
        picker.pick(.target(.channel(id: "general", name: "general")))
        try await settle()
        let channel = try XCTUnwrap(navigation.topViewController as? ChannelViewController)
        XCTAssertEqual(channel.channelId, "general")
        XCTAssertEqual(navigation.viewControllers, [home, channel])
    }

    func testBackFromAPickerIsTheList() async throws {
        _ = try await picker(.dm)
        navigation.popViewController(animated: true)
        try await settle()
        XCTAssertEqual(navigation.viewControllers, [home, list])
    }

    /// A double tap makes one channel; a failure says so and stays, and the
    /// same name again is the same request.
    func testCreateMakesOneChannelAndARetryIsTheSameRequest() async throws {
        let picker = try await picker(.channel)
        await server.failNext()
        picker.pick(.create(name: "launch"))
        try await wait("the error") { picker.presentedViewController is UIAlertController }
        XCTAssertEqual(navigation.viewControllers, [home, list, picker])
        picker.dismiss(animated: false)
        try await settle()
        picker.pick(.create(name: "launch"))
        picker.pick(.create(name: "launch"))
        try await wait("the channel") { self.navigation.topViewController is ChannelViewController }
        try await settle()
        XCTAssertEqual(navigation.viewControllers.count, 2)
        XCTAssertEqual((navigation.topViewController as? ChannelViewController)?.channelId, "made")
        let made = await server.posts.filter { $0.path == "/v0/messaging/channels" }
        XCTAssertEqual(made.count, 2)
        XCTAssertNotNil(made[0].body?["mutationId"])
        XCTAssertEqual(made[0].body?["mutationId"], made[1].body?["mutationId"])
    }

    func testAPersonsDMIsMadeOnceAndStandsOverHome() async throws {
        let picker = try await picker(.dm)
        picker.pick(.target(.person(id: "ada", name: "Ada")))
        picker.pick(.target(.person(id: "ada", name: "Ada")))
        try await wait("the DM") { self.navigation.topViewController is ChannelViewController }
        try await settle()
        XCTAssertEqual(navigation.viewControllers.count, 2)
        XCTAssertEqual((navigation.topViewController as? ChannelViewController)?.channelId, "dm-ada")
        let made = await server.posts.filter { $0.path == "/v0/messaging/dms" }
        XCTAssertEqual(made.count, 1)
    }

    /// New channel's own page over the picker, the steps still under it.
    func testNewChannelOpensItsPageOverThePicker() async throws {
        let picker = try await picker(.channel)
        picker.pick(.new)
        try await settle()
        XCTAssertEqual(Array(navigation.viewControllers.prefix(3)), [home, list, picker])
        let page = try XCTUnwrap(navigation.topViewController as? CreateChannelViewController)
        // Made, the channel takes the page's place and the steps' with it.
        let channel = ChannelViewController(session: session, channelId: "made")
        MessagingScreens.replace(page, with: channel)
        try await settle()
        XCTAssertEqual(navigation.viewControllers, [home, channel])
    }

    /// New group DM's people, over the picker; the DM they make, over home.
    func testNewGroupDMStandsOverHome() async throws {
        let picker = try await picker(.dm)
        picker.pick(.new)
        try await settle()
        let people = try XCTUnwrap(navigation.topViewController as? PeoplePickerViewController)
        XCTAssertEqual(navigation.viewControllers, [home, list, picker, people])
        let made = try await XCTUnwrap(people.openChannel)(["ada", "olga"])
        MessagingScreens.replace(people, with: made)
        try await settle()
        XCTAssertEqual(navigation.viewControllers, [home, made])
    }

    // MARK: Document and Todo list

    /// The list as it is where the server has documents, heard while it is open.
    private func offered() {
        var home = session.home
        home.documents = .init(shown: [.document, .todoList], kinds: [.document, .todoList])
        session.receive(home: home)
        list.view.layoutIfNeeded()
    }

    func testDocumentAndTodoListComeAfterDMWhereTheServerHasThem() async throws {
        offered()
        func all(_ view: UIView) -> [UIView] { [view] + view.subviews.flatMap(all) }
        let ids = all(list.view).compactMap { $0 as? NewTabRow }.sorted { $0.frame.minY < $1.frame.minY }.compactMap(\.accessibilityIdentifier)
        XCTAssertEqual(ids.prefix(6), ["new-tab-thread", "new-tab-channel", "new-tab-dm", "new-tab-document", "new-tab-todoList", "new-tab-go-spaces"])
        XCTAssertEqual(ids.count, 14)
        XCTAssertTrue(try row("new-tab-document").isEnabled)
    }

    /// Only what is both offered and known here, in the server's order;
    /// gone again when the flag goes off.
    func testTheListHoldsTheKindsTheServerOffersInItsOrder() async throws {
        for (kinds, ids) in [([ServerDocument.Kind.todoList, .document], ["new-tab-todoList", "new-tab-document"]), ([.document], ["new-tab-document"]), ([], [])] {
            var home = session.home
            home.documents = .init(shown: Set(ServerDocument.Kind.allCases), kinds: kinds + [.quest])
            session.receive(home: home)
            list.view.layoutIfNeeded()
            func all(_ view: UIView) -> [UIView] { [view] + view.subviews.flatMap(all) }
            let rows = all(list.view).compactMap { $0 as? NewTabRow }.sorted { $0.frame.minY < $1.frame.minY }.compactMap(\.accessibilityIdentifier)
            XCTAssertEqual(Array(rows.dropFirst(3).prefix(while: { !$0.hasPrefix("new-tab-go-") })), ids)
        }
    }

    func testADoubleTapMakesOneAndItStandsOverHome() async throws {
        offered()
        try row("new-tab-todoList").sendActions(for: .touchUpInside)
        try row("new-tab-todoList").sendActions(for: .touchUpInside)
        try await wait("the todo list") { self.navigation.topViewController is TodoListViewController }
        try await settle()
        XCTAssertEqual(navigation.viewControllers.count, 2, "the list is gone from under it")
        let made = await server.posts.filter { $0.path == "/v0/tasks" }
        XCTAssertEqual(made.count, 1)
        XCTAssertEqual(made.first?.body?["about"], .object(["kind": .string("todo_list")]))
        XCTAssertNil(made.first?.body?["name"], "the server names it")
    }

    /// It says so and stays; asked again, it is the same request.
    func testOneThatCannotBeMadeStaysOnTheList() async throws {
        offered()
        await server.failNext()
        list.open(.content(.document))
        try await wait("the error") { self.list.presentedViewController is UIAlertController }
        XCTAssertEqual(navigation.viewControllers, [home, list])
        list.dismiss(animated: false)
        try await settle()
        list.open(.content(.document))
        try await wait("the document") { self.navigation.topViewController is DocumentViewController }
        let made = await server.posts.filter { $0.path == "/v0/tasks" }
        XCTAssertEqual(made.count, 2)
        for field in ["id", "agentId", "mutationId"] {
            XCTAssertNotNil(made[0].body?[field], field)
            XCTAssertEqual(made[0].body?[field], made[1].body?[field], field)
        }
    }

    func testAPlaceStandsOverHome() async throws {
        list.open(.memory)
        list.open(.files)
        try await settle()
        XCTAssertEqual(navigation.viewControllers.count, 2)
        XCTAssertTrue(navigation.topViewController is MemoryViewController)
    }
}
#endif
