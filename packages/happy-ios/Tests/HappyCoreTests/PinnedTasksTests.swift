import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Pinned tasks (happy-cluster `docs/pinned-tasks.md`): the state as the
/// server sends it, the changes as the routes take them and as this phone
/// lays them over what it holds, Recent's order, home's rows, and moving
/// pinned tasks and groups.
final class PinnedTasksTests: XCTestCase {
    /// Four joined tasks and one the person isn't in; Launch holds t2 then
    /// t1, Someday (folded) holds t4. Recent is t3 alone, and t5 isn't joined.
    static let fixture = #"""
    {"cursor":"cursor-1","profile":{"userId":null},"userSettings":[],
     "projects":[],
     "bots":[{"id":"happy","name":"Happy","systemKey":"chief_of_staff","status":"active","agent":{"id":"happy-agent","workspaceId":"happy-work","status":"idle"}}],
     "tasks":[
       {"id":"t1","name":"One","agent":{"id":"t1-agent","workspaceId":"t1-work","status":"idle","lastActivityAt":1000}},
       {"id":"t2","name":"Two","agent":{"id":"t2-agent","workspaceId":"t2-work","status":"idle","lastActivityAt":2000,"subtasks":[
         {"id":"t2-sub","workspaceId":"t2-work","parentAgentId":"t2-agent","title":"Two's helper","status":"idle"}]}},
       {"id":"t3","name":"Three","agent":{"id":"t3-agent","workspaceId":"t3-work","status":"idle","lastActivityAt":3000}},
       {"id":"t4","name":"Four","agent":{"id":"t4-agent","workspaceId":"t4-work","status":"idle","lastActivityAt":4000}},
       {"id":"t5","name":"Five","agent":{"id":"t5-agent","workspaceId":"t5-work","status":"idle","lastActivityAt":5000}}],
     "taskMemberships":[{"taskId":"t1","orderKey":"a"},{"taskId":"t2","orderKey":"b"},{"taskId":"t3","orderKey":"c","returnedAt":null},{"taskId":"t4","orderKey":"d"}],
     "taskPins":{"revision":7,"groups":[
       {"id":"glaunch","name":"Launch","icon":{"kind":"glyph","name":"sparkles-outline"},"collapsed":false,"createdAt":1,"updatedAt":1,
        "tasks":[{"taskId":"t2","pinnedAt":10},{"taskId":"t1","pinnedAt":11}]},
       {"id":"gsomeday","name":"Someday","icon":{"kind":"image","digest":"abc","mime":"image/png","thumbhash":"th"},"collapsed":true,"createdAt":2,"updatedAt":2,
        "tasks":[{"taskId":"t4","pinnedAt":12}]}]}}
    """#

    private func desktop(_ text: String = fixture) throws -> DesktopSnapshot {
        try JSONDecoder().decode(DesktopSnapshot.self, from: Data(text.utf8))
    }

    private func labels(_ rows: [Row]) -> [String] { rows.map { $0.kind == .separator ? "—" : $0.kind == .section ? "# \($0.label)" : $0.label } }

    // MARK: Reading

    func testTheBootstrapCarriesPinsAndWhenATaskCameBack() throws {
        let desktop = try desktop()
        let pins = try XCTUnwrap(desktop.taskPins)
        XCTAssertEqual(pins.revision, 7)
        XCTAssertEqual(pins.groups.map(\.id), ["glaunch", "gsomeday"])
        XCTAssertEqual(pins.groups[0].icon, .glyph("sparkles-outline"))
        XCTAssertEqual(pins.groups[1].icon, .image(digest: "abc", mime: "image/png", thumbhash: "th"))
        XCTAssertEqual(pins.pinned, ["t1", "t2", "t4"])
        XCTAssertEqual(desktop.taskMemberships?.map(\.returnedAt), [nil, nil, nil, nil])
    }

    /// A server without pins has none; pins or an icon this build can't
    /// read never cost the bootstrap.
    func testPinsItCantReadAreNone() throws {
        let without = Self.fixture.replacingOccurrences(of: #""taskPins":{"#, with: #""ignored":{"#)
        XCTAssertNil(try desktop(without).taskPins)
        let broken = Self.fixture.replacingOccurrences(of: #""revision":7"#, with: #""revision":"seven""#)
        XCTAssertNil(try desktop(broken).taskPins)
        XCTAssertEqual(try desktop(broken).tasks?.count, 5)
        let unknownIcon = Self.fixture.replacingOccurrences(of: #"{"kind":"glyph","name":"sparkles-outline"}"#, with: #"{"kind":"emoji","text":"🚀"}"#)
        XCTAssertNil(try desktop(unknownIcon).taskPins?.groups[0].icon)
        XCTAssertEqual(try desktop(unknownIcon).taskPins?.groups.count, 2)
    }

    /// `task_pins.updated` is the whole state: the highest revision heard stays.
    func testTheNewestRevisionWins() throws {
        var desktop = try desktop()
        func event(_ revision: Int) -> JSONValue {
            .object(["type": .string("task_pins.updated"), "payload": .object(["taskPins": .object(["revision": .number(Double(revision)), "groups": .array([])])])])
        }
        XCTAssertEqual(HomeEvent.apply(event(6), to: &desktop), .unchanged)
        XCTAssertEqual(desktop.taskPins?.groups.count, 2)
        XCTAssertEqual(HomeEvent.apply(event(9), to: &desktop), .applied)
        XCTAssertEqual(desktop.taskPins, TaskPins(revision: 9, groups: []))
        XCTAssertEqual(TaskPins.newest(TaskPins(revision: 9), TaskPins(revision: 8))?.revision, 9)
        XCTAssertEqual(TaskPins.newest(nil, TaskPins(revision: 1))?.revision, 1)
    }

    func testAMembershipUpdateBringsItsReturnTime() throws {
        var desktop = try desktop()
        let event: JSONValue = .object(["type": .string("task.membership.updated"), "payload": .object(["membership": .object([
            "taskId": .string("t1"), "orderKey": .string("a"), "returnedAt": .number(9000),
        ])])])
        XCTAssertEqual(HomeEvent.apply(event, to: &desktop), .applied)
        XCTAssertEqual(desktop.taskMemberships?.first { $0.taskId == "t1" }?.returnedAt, 9000)
    }

    // MARK: Recent

    /// The joined tasks in no group, by `max(lastActivityAt, returnedAt)`,
    /// latest first, then by ID.
    func testRecentGoesByActivityOrReturn() throws {
        let desktop = try desktop()
        let tasks = Dictionary(uniqueKeysWithValues: (desktop.tasks ?? []).map { ($0.id, $0) })
        let memberships: [DesktopSnapshot.Membership] = [
            .init(taskId: "t1", returnedAt: 3500), .init(taskId: "t2"), .init(taskId: "t3"), .init(taskId: "t4", returnedAt: 100),
        ]
        XCTAssertEqual(Recent.order(memberships, tasks: tasks, pinned: []).map(\.id), ["t4", "t1", "t3", "t2"])
        XCTAssertEqual(Recent.order(memberships, tasks: tasks, pinned: ["t4"]).map(\.id), ["t1", "t3", "t2"])
        // Sent back here before the server says so: on top.
        XCTAssertEqual(Recent.order(memberships, tasks: tasks, pinned: [], returned: ["t2": 9000]).map(\.id), ["t2", "t4", "t1", "t3"])
        // A tie goes by ID.
        let tied: [DesktopSnapshot.Membership] = [.init(taskId: "t3", returnedAt: 5000), .init(taskId: "t1", returnedAt: 5000)]
        XCTAssertEqual(Recent.order(tied, tasks: tasks, pinned: []).map(\.id), ["t1", "t3"])
    }

    /// What the engine watches: each Recent task's agent with the time of
    /// the one above it, so activity that passes it re-sorts Recent and
    /// activity that doesn't draws nothing new.
    func testRecentAgentsKnowWhoIsAbove() throws {
        var desktop = try desktop()
        desktop.taskPins?.groups.removeLast()
        let above = SidebarRows.recentAgents(desktop, returned: [:])
        XCTAssertEqual(above.count, 2)
        XCTAssertEqual(above["t4-agent"], .some(nil))
        XCTAssertEqual(above["t3-agent"], .some(4000))
        desktop.taskPins = nil
        XCTAssertTrue(SidebarRows.recentAgents(desktop, returned: [:]).isEmpty)
    }

    // MARK: Home's rows

    /// Each group a heading over its tasks after the bots, a folded one's
    /// tasks hidden, then Recent under its own heading.
    func testHomeShowsGroupsThenRecent() throws {
        let all = SidebarRows.make(try desktop(), settings: [:])
        XCTAssertEqual(labels(Rows.visible(all)), [
            "Artifacts",
            "—", "Happy",
            "# Launch", "Two", "Two's helper", "One",
            "# Someday",
            "—", "# Recent", "Three",
            "—",
        ])
        // Folded, not gone: search still finds it.
        XCTAssertTrue(all.contains { $0.id == "task:t4" })
        let launch = try XCTUnwrap(all.first { $0.id == "pin-group:glaunch" })
        XCTAssertEqual(launch.collapsed, false)
        XCTAssertEqual(launch.mark, .glyph("pin-group:sparkles-outline"))
        XCTAssertEqual(launch.targetKind, "pinGroup")
        XCTAssertEqual(all.first { $0.id == "pin-group:gsomeday" }?.mark, .image(path: "/v0/task-pin-groups/gsomeday/image", thumbhash: "th"))
        XCTAssertEqual(all.first { $0.id == "task:t2" }?.pinGroupId, "glaunch")
        XCTAssertEqual(all.first { $0.id == "task:t3" }?.pinGroupId, nil)
        XCTAssertTrue(all.filter { $0.targetKind == "task" && $0.depth == 0 }.allSatisfy(\.pinnable))
        // The phone's home keeps the groups with the bots and tasks.
        XCTAssertEqual(labels(Drawer.home(Rows.visible(all))), ["Happy", "# Launch", "Two", "Two's helper", "One", "# Someday", "—", "# Recent", "Three"])
    }

    /// Without pins, the tasks stand in the person's own order, untitled, as before.
    func testWithoutPinsTasksKeepTheirOrder() throws {
        let without = Self.fixture.replacingOccurrences(of: #""taskPins":{"#, with: #""ignored":{"#)
        let rows = Rows.visible(SidebarRows.make(try desktop(without), settings: [:]))
        XCTAssertEqual(labels(rows), ["Artifacts", "—", "Happy", "—", "One", "Two", "Two's helper", "Three", "Four", "—"])
        XCTAssertFalse(rows.contains { $0.pinnable })
    }

    /// Every task pinned: no Recent heading over nothing. A group of tasks
    /// the person isn't in shows nothing.
    func testNothingInRecentHasNoHeading() throws {
        var desktop = try desktop()
        desktop.taskPins?.groups[1].tasks.append(PinnedTask(taskId: "t3", pinnedAt: 1))
        desktop.taskPins?.groups.append(PinGroup(id: "gnot", name: "Not mine", tasks: [PinnedTask(taskId: "t5", pinnedAt: 1)]))
        let rows = Rows.visible(SidebarRows.make(desktop, settings: [:]))
        XCTAssertEqual(labels(rows), ["Artifacts", "—", "Happy", "# Launch", "Two", "Two's helper", "One", "# Someday", "—", "—"])
    }

    // MARK: Changes

    func testPinningMovesAndEmptiesGroups() {
        var returned: [String: Double] = [:]
        let pins = TaskPins(revision: 1, groups: [
            PinGroup(id: "ga", name: "A", tasks: [PinnedTask(taskId: "t1", pinnedAt: 1), PinnedTask(taskId: "t2", pinnedAt: 2)]),
            PinGroup(id: "gb", name: "B", tasks: [PinnedTask(taskId: "t3", pinnedAt: 3)]),
        ])
        func ids(_ pins: TaskPins) -> [String] { pins.groups.map { "\($0.id):\($0.tasks.map(\.taskId).joined(separator: ","))" } }
        // A new task, after t1.
        XCTAssertEqual(ids(pins.applying(.pin(taskId: "t9", groupId: "ga", afterTaskId: "t1", newGroup: nil), now: 50, returned: &returned)), ["ga:t1,t9,t2", "gb:t3"])
        // B's only task into A, first: B goes; its pinnedAt kept.
        let moved = pins.applying(.pin(taskId: "t3", groupId: "ga", afterTaskId: nil, newGroup: nil), now: 50, returned: &returned)
        XCTAssertEqual(ids(moved), ["ga:t3,t1,t2"])
        XCTAssertEqual(moved.groups[0].tasks[0].pinnedAt, 3)
        // Into a new group after A; a second try finds it.
        let made = PinChange.NewGroup(id: "gc", name: "C", icon: .glyph("bug-outline"), afterGroupId: "ga")
        let once = pins.applying(.pin(taskId: "t2", groupId: "gc", afterTaskId: nil, newGroup: made), now: 50, returned: &returned)
        XCTAssertEqual(ids(once), ["ga:t1", "gc:t2", "gb:t3"])
        XCTAssertEqual(once.groups[1].icon, .glyph("bug-outline"))
        XCTAssertEqual(once.applying(.pin(taskId: "t2", groupId: "gc", afterTaskId: nil, newGroup: made), now: 60, returned: &returned), once)
        // Into a group that isn't there: nothing.
        XCTAssertEqual(pins.applying(.pin(taskId: "t1", groupId: "gone", afterTaskId: nil, newGroup: nil), now: 50, returned: &returned), pins)
        XCTAssertEqual(returned, [:])
    }

    func testUnpinningAndDeletingSendTasksBackOnTop() {
        var returned: [String: Double] = [:]
        let pins = TaskPins(revision: 1, groups: [
            PinGroup(id: "ga", name: "A", tasks: [PinnedTask(taskId: "t1", pinnedAt: 1), PinnedTask(taskId: "t2", pinnedAt: 2)]),
            PinGroup(id: "gb", name: "B", tasks: [PinnedTask(taskId: "t3", pinnedAt: 3)]),
        ])
        XCTAssertEqual(pins.applying(.unpin(taskId: "t3"), now: 500, returned: &returned).groups.map(\.id), ["ga"])
        XCTAssertEqual(returned, ["t3": 500])
        returned = [:]
        XCTAssertEqual(pins.applying(.unpin(taskId: "t9"), now: 500, returned: &returned), pins)
        XCTAssertEqual(returned, [:])
        // A group's tasks come back in its order: now, now − 1, …
        XCTAssertEqual(pins.applying(.delete(groupId: "ga"), now: 700, returned: &returned).groups.map(\.id), ["gb"])
        XCTAssertEqual(returned, ["t1": 700, "t2": 699])
    }

    func testGroupsAreRenamedFoldedAndMoved() {
        var returned: [String: Double] = [:]
        let pins = TaskPins(revision: 1, groups: ["ga", "gb", "gc"].map { PinGroup(id: $0, name: $0, icon: .glyph("bug-outline"), tasks: [PinnedTask(taskId: "t-\($0)", pinnedAt: 1)]) })
        let edited = pins.applying(.edit(groupId: "gb", name: "Bees", icon: .some(nil), collapsed: true), now: 1, returned: &returned)
        XCTAssertEqual(edited.groups[1].name, "Bees")
        XCTAssertNil(edited.groups[1].icon)
        XCTAssertTrue(edited.groups[1].collapsed)
        // Left out, the icon stays.
        XCTAssertEqual(pins.applying(.edit(groupId: "gb", name: nil, icon: nil, collapsed: nil), now: 1, returned: &returned), pins)
        XCTAssertEqual(pins.applying(.move(groupId: "gc", afterGroupId: nil), now: 1, returned: &returned).groups.map(\.id), ["gc", "ga", "gb"])
        XCTAssertEqual(pins.applying(.move(groupId: "ga", afterGroupId: "gb"), now: 1, returned: &returned).groups.map(\.id), ["gb", "ga", "gc"])
    }

    func testGroupNamesAreTrimmedAndBounded() {
        XCTAssertEqual(PinChange.groupName("  Launch \n"), "Launch")
        XCTAssertNil(PinChange.groupName("   "))
        XCTAssertNil(PinChange.groupName(String(repeating: "a", count: 65)))
        XCTAssertEqual(PinChange.groupName(String(repeating: "a", count: 64))?.count, 64)
        XCTAssertNil(PinChange.groupName("a\u{7}b"))
    }

    // MARK: On the wire

    private func body(_ change: PinChange) -> (String, String, JSONValue) {
        let request = change.request(mutationId: "m1")
        return (request.method, request.path, request.body)
    }

    /// Strict bodies: only what the route takes, and the intent's ID as
    /// its mutation ID; a new group always names its own ID.
    func testEachChangeGoesToItsRoute() {
        let newGroup = PinChange.NewGroup(id: "gnew", name: "New", icon: .glyph("bug-outline"), afterGroupId: nil)
        XCTAssertTrue(body(.pin(taskId: "t1", groupId: "gnew", afterTaskId: nil, newGroup: newGroup)) == ("POST", "/v0/tasks/t1/pin", .object([
            "newGroup": .object(["id": .string("gnew"), "name": .string("New"), "icon": .object(["kind": .string("glyph"), "name": .string("bug-outline")]), "afterGroupId": .null]),
            "afterTaskId": .null, "mutationId": .string("m1"),
        ])))
        XCTAssertTrue(body(.pin(taskId: "t1", groupId: "ga", afterTaskId: "t2", newGroup: nil)) == ("POST", "/v0/tasks/t1/pin", .object([
            "groupId": .string("ga"), "afterTaskId": .string("t2"), "mutationId": .string("m1"),
        ])))
        XCTAssertTrue(body(.unpin(taskId: "t1")) == ("POST", "/v0/tasks/t1/unpin", .object(["mutationId": .string("m1")])))
        XCTAssertTrue(body(.edit(groupId: "ga", name: nil, icon: .some(nil), collapsed: true)) == ("PATCH", "/v0/task-pin-groups/ga", .object([
            "icon": .null, "collapsed": .bool(true), "mutationId": .string("m1"),
        ])))
        XCTAssertTrue(body(.edit(groupId: "ga", name: "A", icon: nil, collapsed: nil)) == ("PATCH", "/v0/task-pin-groups/ga", .object([
            "name": .string("A"), "mutationId": .string("m1"),
        ])))
        XCTAssertTrue(body(.move(groupId: "ga", afterGroupId: "gb")) == ("POST", "/v0/task-pin-groups/ga/reorder", .object([
            "afterGroupId": .string("gb"), "mutationId": .string("m1"),
        ])))
        XCTAssertTrue(body(.delete(groupId: "ga")) == ("DELETE", "/v0/task-pin-groups/ga", .object(["mutationId": .string("m1")])))
    }

    /// Kept as an intent and read back, each change is itself, and each
    /// has a slot of its own, so they all go, in the order made.
    func testAChangeIsKeptAsItself() {
        let changes: [PinChange] = [
            .pin(taskId: "t1", groupId: "gnew", afterTaskId: nil, newGroup: .init(id: "gnew", name: "New", icon: .glyph("bug-outline"), afterGroupId: "ga")),
            .pin(taskId: "t1", groupId: "ga", afterTaskId: "t2", newGroup: nil),
            .unpin(taskId: "t1"),
            .edit(groupId: "ga", name: "A", icon: .some(.glyph("bug-outline")), collapsed: false),
            .edit(groupId: "ga", name: nil, icon: .some(nil), collapsed: nil),
            .move(groupId: "ga", afterGroupId: nil),
            .delete(groupId: "ga"),
        ]
        var slots = Set<String>()
        for (index, change) in changes.enumerated() {
            let (kind, target, value) = change.intent
            let intent = Intent(id: "i\(index)", kind: kind, target: target, value: value, createdAt: Int64(index))
            XCTAssertTrue(intent.kind.isPin)
            XCTAssertEqual(PinChange(intent), change)
            slots.insert(intent.slot)
        }
        XCTAssertEqual(slots.count, changes.count)
    }

    /// Laid over what the server said, in the order made, until it has them.
    func testTheOverlayLaysChangesInOrder() {
        let pins = TaskPins(revision: 1, groups: [PinGroup(id: "ga", name: "A", tasks: [PinnedTask(taskId: "t1", pinnedAt: 1)])])
        func intent(_ change: PinChange, at: Int64) -> Intent {
            let (kind, target, value) = change.intent
            return Intent(id: "i\(at)", kind: kind, target: target, value: value, createdAt: at)
        }
        let overlay = IntentOverlay([
            intent(.unpin(taskId: "t1"), at: 30),
            intent(.pin(taskId: "t2", groupId: "ga", afterTaskId: "t1", newGroup: nil), at: 20),
        ])
        var returned: [String: Double] = [:]
        XCTAssertEqual(overlay.pins(pins, returned: &returned)?.groups.map { $0.tasks.map(\.taskId) }, [["t2"]])
        XCTAssertEqual(returned, ["t1": 30])
        XCTAssertNil(overlay.pins(nil, returned: &returned))
    }

    // MARK: Moving

    private func rows() throws -> [Row] {
        var desktop = try desktop()
        desktop.taskPins?.groups[1].collapsed = false
        return Rows.visible(SidebarRows.make(desktop, settings: [:]))
    }

    func testRecentStaysAndPinnedAndGroupsMove() throws {
        let rows = try rows()
        XCTAssertEqual(rows.filter(SidebarReorder.movable).map(\.label), ["Happy", "Launch", "Two", "One", "Someday", "Four"])
        XCTAssertEqual(rows.filter(SidebarReorder.archivable).map(\.label), ["Happy", "Two", "One", "Four", "Three"])
        let index = try XCTUnwrap(rows.firstIndex { $0.label == "One" })
        // Among pinned tasks, the headings mark where each group starts.
        XCTAssertEqual(try XCTUnwrap(SidebarReorder.family(rows, at: index)).map { labels(Array(rows[$0])) },
                       [["# Launch"], ["Two", "Two's helper"], ["One"], ["# Someday"], ["Four"]])
        // A group carries its tasks.
        let heading = try XCTUnwrap(rows.firstIndex { $0.label == "Someday" })
        XCTAssertEqual(try XCTUnwrap(SidebarReorder.family(rows, at: heading)).map { labels(Array(rows[$0])) },
                       [["# Launch", "Two", "Two's helper", "One"], ["# Someday", "Four"]])
    }

    func testAPinnedTaskMovesIntoAnyGroup() throws {
        let rows = try rows()
        let one = try XCTUnwrap(rows.firstIndex { $0.label == "One" })
        // Among the others: Launch, Two, Someday, Four. After Four: last in Someday.
        XCTAssertEqual(SidebarReorder.move(rows, at: one, to: 4), .init(kind: "pin", id: "t1", afterId: "t4", groupId: "gsomeday"))
        // Right after Someday's heading: first there.
        XCTAssertEqual(SidebarReorder.move(rows, at: one, to: 3), .init(kind: "pin", id: "t1", afterId: nil, groupId: "gsomeday"))
        // Before every heading is first in the first group.
        XCTAssertEqual(SidebarReorder.move(rows, at: one, to: 0), .init(kind: "pin", id: "t1", afterId: nil, groupId: "glaunch"))
        // Where it is: nothing.
        XCTAssertNil(SidebarReorder.move(rows, at: one, to: 2))
        let moved = SidebarReorder.moved(rows, .init(kind: "pin", id: "t1", afterId: "t4", groupId: "gsomeday"))
        XCTAssertEqual(Array(labels(moved)[3...8]), ["# Launch", "Two", "Two's helper", "# Someday", "Four", "One"])
        XCTAssertEqual(moved.first { $0.label == "One" }?.pinGroupId, "gsomeday")
    }

    func testAGroupMovesWithItsTasks() throws {
        let rows = try rows()
        let someday = try XCTUnwrap(rows.firstIndex { $0.label == "Someday" })
        let move = try XCTUnwrap(SidebarReorder.move(rows, at: someday, to: 0))
        XCTAssertEqual(move, .init(kind: "pinGroup", id: "gsomeday", afterId: nil))
        XCTAssertEqual(Array(labels(SidebarReorder.moved(rows, move))[3...8]), ["# Someday", "Four", "# Launch", "Two", "Two's helper", "One"])
    }
}

private func == (a: (String, String, JSONValue), b: (String, String, JSONValue)) -> Bool {
    a.0 == b.0 && a.1 == b.1 && a.2 == b.2
}
