import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// The chat picker's list: the sidebar's own order, what a search finds
/// beyond it, and each chat's last message on one line.
final class ChatPickerTests: XCTestCase {
    private func message(_ text: String, by author: String = "olga", in channel: String = "c", seq: Int = 1, kind: MessagingWire.Message.Kind = .user, status: MessagingWire.Message.Status = .active,
                         version: String = "v", editedAt: Double? = nil) -> MessagingWire.Message {
        var message = MessagingWire.Message(id: "\(channel)\(seq)", channelId: channel, seq: seq, authorUserId: author, kind: kind, text: text, status: status, createdAt: Double(seq), version: version)
        message.editedAt = editedAt
        return message
    }

    private func channel(_ id: String, at: Double = 1, hidden: Bool = false, archived: Bool = false, last: MessagingWire.Message? = nil) -> MessagingWire.JoinedChannel {
        var membership = MessagingWire.Membership(notify: .all)
        membership.hidden = hidden
        return .init(channel: .init(id: id, kind: .channel, name: id, visibility: .public, createdBy: "steve", archivedAt: archived ? 1 : nil, lastSeq: last?.seq ?? 0, lastMessageAt: at, version: "v"),
                     membership: membership, read: .init(readSeq: 0, lastSeq: last?.seq ?? 0), lastMessage: last)
    }

    private func dm(_ id: String, with people: [String], at: Double = 1) -> MessagingWire.JoinedChannel {
        .init(channel: .init(id: id, kind: .dm, name: nil, visibility: .private, dmUserIds: ["steve"] + people, createdBy: "steve", lastMessageAt: at, version: "v"),
              membership: .init(notify: .all), read: .init(readSeq: 0, lastSeq: 0))
    }

    private func row(_ kind: String, _ id: String, at: Double = 0, widget: String? = nil, placed: Bool = true) -> Row {
        var row = Row(id: "\(kind):\(id)", nodeId: id, kind: .space, label: id, agentId: kind == "channel" ? nil : "agent-\(id)", targetKind: kind)
        row.targetId = id
        row.activityTime = at
        if placed { row.arranged = .init(item: "\(kind):\(id)", widgetId: widget, placed: true) }
        return row
    }

    private func state(_ channels: [MessagingWire.JoinedChannel]) -> MessagingLibrary.State {
        var state = MessagingLibrary.State()
        state.loaded = true
        state.channels = channels
        state.people = ["olga": .init(id: "olga", name: "Olga Petrova"), "sam": .init(id: "sam", name: "Sam Reed")]
        return state
    }

    private func home(_ rows: [Row], arranged: [Row]?) -> HomeSnapshot {
        var home = HomeSnapshot()
        home.userId = "steve"
        home.allRows = rows
        home.arranged = arranged
        return home
    }

    func testTheSidebarsOrderIsThePickersWithEveryKindMixed() {
        var tiles = Row(id: "t", nodeId: "t", kind: .tiles, label: "")
        tiles.arranged = .init(item: nil, widgetId: "w1", placed: true)
        tiles.tiles = [row("bot", "helper", widget: "w1")]
        var split = Row(id: "split", nodeId: "split", kind: .split, label: "")
        split.arranged = .init(item: "split:1", widgetId: nil, placed: true)
        split.tiles = [row("channel", "design", placed: false), row("task", "ship", placed: false)]
        var page = row("artifacts", "all", widget: "w2")
        page.arranged?.item = "nav:artifacts"
        let arranged = [tiles, page, row("channel", "news", widget: "w2"), split, row("automaton", "watch"), row("channel", "general")]
        let agents = [row("bot", "helper"), row("task", "ship"), row("task", "elsewhere")]
        let channels = [channel("design"), channel("general"), channel("news"), channel("hidden", hidden: true), channel("gone", archived: true)]
        let picker = ChatPicker.make(home: home(agents, arranged: arranged), messaging: state(channels), teammates: [], agents: true)
        XCTAssertEqual(picker.pinned.map(\.title), ["helper", "news"])
        XCTAssertEqual(picker.recent.map(\.title), ["design", "ship", "watch", "general"])
        XCTAssertEqual(Set(picker.others.map(\.title)), ["hidden", "elsewhere"])
        XCTAssertEqual(picker.recent[1].destination, .agent("agent-ship"))
        let without = ChatPicker.make(home: home(agents, arranged: arranged), messaging: state(channels), teammates: [], agents: false)
        XCTAssertEqual(without.pinned.map(\.title), ["news"])
        XCTAssertEqual(without.recent.map(\.title), ["design", "general"])
    }

    func testWithoutALayoutTheLastWordComesFirst() {
        let channels = [channel("old", at: 1), channel("new", at: 9), channel("hidden", at: 10, hidden: true)]
        let picker = ChatPicker.make(home: home([row("bot", "helper", at: 5)], arranged: nil), messaging: state(channels), teammates: [], agents: true)
        XCTAssertEqual(picker.pinned, [])
        XCTAssertEqual(picker.recent.map(\.title), ["new", "helper", "old"])
        XCTAssertEqual(picker.others.map(\.title), ["hidden"])
    }

    /// Every automaton the person sees takes a forward, as desktop offers
    /// them: found by a search though the sidebar has no row for it, once
    /// where it has, and an archived one never.
    func testEveryAutomatonIsAPlaceToSendButAnArchivedOne() {
        var home = home([], arranged: [row("automaton", "watch"), row("automaton", "gone"), row("channel", "general")])
        var watch = Automaton(id: "watch", name: "Watch", agentId: "agent-watch"), captain = Automaton(id: "captain", name: "Release Captain", agentId: "agent-captain")
        captain.avatar = ""
        captain.status = .init(state: .ongoing, title: "Shipping", updatedAt: 7)
        watch.status = .init(state: .ongoing, title: "Watching", updatedAt: 3)
        home.automataListed = [watch, captain]
        home.automataArchived = ["agent-gone": Automaton(id: "gone", name: "Gone", agentId: "agent-gone")]
        let picker = ChatPicker.make(home: home, messaging: state([channel("general", at: 5)]), teammates: [], agents: true)
        XCTAssertEqual(picker.recent.map(\.title), ["watch", "general"], "the sidebar's own rows, no archived one")
        XCTAssertEqual(picker.others.map(\.title), ["Release Captain"])
        XCTAssertEqual(picker.others.first?.destination, .agent("agent-captain"))
        XCTAssertEqual(picker.others.first?.mark, .image(path: "/v0/automata/captain/avatar", thumbhash: nil))
        XCTAssertEqual(picker.sections(query: "captain").flatMap(\.chats).map(\.kind), [.automaton])
        // Without a layout, by when each last moved.
        home.arranged = nil
        XCTAssertEqual(ChatPicker.make(home: home, messaging: state([channel("general", at: 5)]), teammates: [], agents: true).recent.map(\.title), ["Release Captain", "general", "Watch"])
        XCTAssertEqual(ChatPicker.make(home: home, messaging: state([]), teammates: [], agents: false).recent, [], "none where agents take no forwards")
    }

    func testATaskCleaningUpToBeArchivedIsNoPlaceToSend() {
        var home = home([row("task", "ship"), row("task", "stay")], arranged: nil)
        home.archivingTasks = ["ship"]
        XCTAssertEqual(ChatPicker.make(home: home, messaging: state([]), teammates: [], agents: true).recent.map(\.title), ["stay"])
    }

    func testASearchFindsHiddenChatsTheOneItIsInAndPeopleWithoutADM() {
        let team = ["olga": "Olga Petrova", "ollie": "Ollie Ash", "steve": "Steve"].map { TeamUser(id: $0.key, name: $0.value) }
        let picker = ChatPicker.make(home: home([], arranged: nil), messaging: state([channel("holiday", hidden: true), channel("olympics"), dm("d", with: ["olga"])]), teammates: team, agents: false)
        XCTAssertEqual(picker.sections(excluding: .channel("olympics")).flatMap(\.chats).map(\.title), ["Olga Petrova"])
        let found = picker.sections(query: "ol", excluding: .channel("olympics"))
        XCTAssertEqual(found.map(\.title), [nil, .people])
        XCTAssertEqual(Set(found[0].chats.map(\.title)), ["olympics", "Olga Petrova", "holiday"])
        XCTAssertEqual(found[0].chats.last?.title, "holiday", "best match first")
        XCTAssertEqual(found[1].chats.map(\.destination), [.person("ollie")], "a DM there is stands for its person")
        XCTAssertEqual(picker.sections(query: "zzz"), [])
    }

    func testNothingMovesWhileItIsOpen() {
        let first = ChatPicker.make(home: home([], arranged: nil), messaging: state([channel("a", at: 3), channel("b", at: 2), channel("c", at: 1)]), teammates: [], agents: false)
        let next = ChatPicker.make(home: home([], arranged: nil), messaging: state([channel("a", at: 3), channel("c", at: 9, last: message("hi", seq: 4)), channel("d", at: 10)]), teammates: [], agents: false)
        let shown = first.refreshed(by: next)
        XCTAssertEqual(shown.recent.map(\.title), ["a", "c"])
        XCTAssertEqual(shown.recent[1].line, "Olga: hi")
        XCTAssertEqual(shown.others.map(\.title), ["d"])
    }

    func testTheLineSaysWhoAndWhat() {
        func line(_ message: MessagingWire.Message) -> String { ChatPicker.line(message, me: "steve", names: ["olga": "Olga Petrova"]) { $0 } }
        XCTAssertEqual(line(message("See you")), "Olga: See you")
        XCTAssertEqual(line(message("On it", by: "steve")), "You: On it")
        XCTAssertEqual(line(message("**Done**", kind: .agent)), "Happy: Done")
        XCTAssertEqual(line(message("", status: .deleted)), MessageExcerpt.deleted.words)
        XCTAssertEqual(line(message("Ann joined.", kind: .service)), "Ann joined.")
        XCTAssertNil(ChatPicker.make(home: home([], arranged: nil), messaging: state([channel("a")]), teammates: [], agents: false).recent[0].line)
    }

    func testItIsKeptWhole() throws {
        let picker = ChatPicker.make(home: home([row("bot", "helper")], arranged: nil), messaging: state([channel("a", last: message("hi")), dm("d", with: ["olga"])]), teammates: [], agents: true)
        XCTAssertEqual(try JSONDecoder().decode(ChatPicker.self, from: JSONEncoder().encode(picker)), picker)
    }

    // MARK: The last message

    private func event(_ type: String, _ message: MessagingWire.Message) throws -> JSONValue {
        .object(["type": .string(type), "payload": .object(["message": try .decode(JSONEncoder().encode(message))])])
    }

    func testTheLastMessageIsReadAndMissingIsUnknown() throws {
        let joined = channel("c", last: message("hi"))
        let json = try JSONEncoder().encode(joined)
        XCTAssertEqual(try JSONDecoder().decode(MessagingWire.JoinedChannel.self, from: json).lastMessage?.text, "hi")
        XCTAssertNil(try JSONDecoder().decode(MessagingWire.JoinedChannel.self, from: JSONEncoder().encode(channel("c"))).lastMessage)
    }

    func testEventsKeepTheLastMessage() throws {
        let list = [channel("c", last: message("one", seq: 1))]
        guard case .changed(let posted) = MessagingRules.apply(try event("messaging.message.created", message("two", by: "steve", seq: 2)), to: list, me: "steve") else { return XCTFail("not applied") }
        XCTAssertEqual(posted[0].lastMessage?.text, "two")
        guard case .changed(let edited) = MessagingRules.apply(try event("messaging.message.updated", message("two!", by: "steve", seq: 2, version: "w", editedAt: 5)), to: posted, me: "steve") else { return XCTFail("not applied") }
        XCTAssertEqual(edited[0].lastMessage?.text, "two!")
        XCTAssertEqual(MessagingRules.apply(try event("messaging.message.updated", message("one!", by: "steve", seq: 1, version: "w", editedAt: 5)), to: posted, me: "steve"), .none, "an earlier one isn't the last")
        // Another's unread one, changed: the line now, its counts from the server.
        guard case .changedReading(let deleted, "c") = MessagingRules.apply(try event("messaging.message.updated", message("", seq: 1, status: .deleted, version: "w")), to: list, me: "steve") else { return XCTFail("not applied") }
        XCTAssertEqual(deleted[0].lastMessage?.status, .deleted)
    }

    func testAnOlderReadNeverPutsBackAnEarlierLastMessage() {
        let held = channel("c", last: message("two", seq: 2)), late = channel("c", last: message("one", seq: 1))
        XCTAssertEqual(MessagingRules.snapshot(late, over: held).lastMessage?.text, "two")
        // One that moved on without saying what was said: unknown.
        var unknown = channel("c")
        unknown.channel.lastSeq = 3
        XCTAssertNil(MessagingRules.snapshot(unknown, over: held).lastMessage)
    }
}
