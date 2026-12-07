import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// A computer keeping a person's settings as happy-agent `API.md` ("User
/// settings") says: last write wins per key on `updatedAt`, a tie applies
/// (the later arrival wins), a time past the computer's clock counts as its
/// clock, each applied write mints a greater version and sends one
/// `user_settings.updated` echoing its `mutationId`, a stale write is
/// answered with what is held and sends nothing, and a full store refuses a
/// key more (`409 settings_full`). An older computer (`settings` false)
/// names no settings and no owner in its bootstrap, and its routes are 404.
private actor ListArchiveComputer: AgentTransport {
    struct Held: Equatable, Sendable {
        var value: JSONValue
        var updatedAt: Double
        var version: String
    }

    struct Put: Equatable, Sendable {
        var key: String
        var body: JSONValue
    }

    /// What happens right after the next write lands, before its answer.
    enum Then: Sendable {
        /// Another device brings the conversation back with the same `updatedAt`.
        case restoreAtTheSameTime
        /// Another device brings it back, by the computer's clock.
        case restoreNow
        /// Reads of a key answer 503 from then on.
        case refuseReads
        /// The answer never reaches the phone.
        case loseTheAnswer
        /// The phone is gone: nothing reaches the computer any more, and its stream ends.
        case die
        /// A moment later by the computer's clock, another device brings it back.
        case restoreLater
    }

    private(set) var held: [String: Held] = [:]
    private var versions = 0
    /// The computer's clock against the phone's (ms): negative, the phone runs ahead.
    var skew: Double = 0
    var capacity = 1_000
    var settings = true
    var owner: JSONValue = .null
    var online = true
    /// Events go nowhere, as down a stream that dropped.
    var muted = false
    var refuseReads = false
    var afterNextWrite: [Then] = []
    /// What happens right after the next read is answered, before anything else.
    var afterNextRead: [Then] = []
    private(set) var puts: [Put] = []
    private(set) var reads: [String] = []
    private(set) var paths: [String] = []
    private var streams: [AsyncThrowingStream<Data, Error>.Continuation] = []
    static let initialCursor = "01991f3a-5c1e-7000-8000-2f9a1b3c4d5e"
    private static let laterCursor = "01991f3a-6d2f-7000-8000-3a0b2c4d5e6f"
    var useJournal = false
    var holdBootstrap = false
    var keyReadToHold: String?
    var includeWorktree = false
    private var journalCursor = ListArchiveComputer.initialCursor
    private var replay: Data?
    private var heldBootstrap: CheckedContinuation<Void, Never>?
    private var heldKeyRead: CheckedContinuation<Void, Never>?
    private var archivedAncestor: Ancestor?
    private(set) var resumedAfter: String?
    var bootstrapWaiting: Bool { heldBootstrap != nil }
    var keyReadWaiting: Bool { heldKeyRead != nil }

    enum Ancestor: String, Sendable {
        case project, workspace, task

        var id: String {
            switch self { case .project: "proj"; case .workspace: "worktree"; case .task: "taskone" }
        }
        var status: String { self == .workspace ? "archiving" : "archived" }
        var agent: String {
            switch self { case .project: "agentone"; case .workspace: "workagent"; case .task: "taskagent" }
        }
    }

    func archive(_ ancestor: Ancestor) {
        archivedAncestor = ancestor
        journalCursor = Self.laterCursor
        emit(.object(["type": .string("\(ancestor.rawValue).updated"), "cursor": .string(journalCursor), "payload": .object([
            "\(ancestor.rawValue)Id": .string(ancestor.id), "previousVersion": .string("v1"), "version": .string("v2"),
            "changes": .object(["status": .string(ancestor.status)]),
        ])]), id: journalCursor)
    }

    func advanceJournal(removing id: String? = nil) {
        journalCursor = Self.laterCursor
        guard let id else { return } // An owner-filtered event has no SSE frame.
        removed.insert(id)
        let data = "{\"cursor\":\(String(reflecting: journalCursor)),\"type\":\"agent.removed\",\"payload\":{\"agentId\":\(String(reflecting: id)),\"previousVersion\":1}}"
        replay = Data("id: \(journalCursor)\nevent: agent.removed\ndata: \(data)\n\n".utf8)
    }

    func releaseReplay() {
        if let replay { for stream in streams { stream.yield(replay) } }
        replay = nil
    }

    func releaseBootstrap() {
        holdBootstrap = false
        heldBootstrap?.resume()
        heldBootstrap = nil
    }

    func releaseKeyRead() {
        keyReadToHold = nil
        heldKeyRead?.resume()
        heldKeyRead = nil
    }

    func configure(_ change: @Sendable (isolated ListArchiveComputer) -> Void) { change(self) }

    func value(_ key: String) -> JSONValue? { held[key]?.value }

    func now() -> Double { (Date().timeIntervalSince1970 * 1000).rounded(.down) + skew }

    /// One write as the computer takes it: its status and answer.
    @discardableResult
    func write(_ key: String, _ value: JSONValue, updatedAt: Double?, mutationId: String?) -> (status: Int, answer: JSONValue) {
        let stamp = min(updatedAt ?? now(), now())
        if let kept = held[key], stamp < kept.updatedAt { return (200, .object(["setting": record(key)])) }
        let grows = value != .null && (held[key]?.value ?? .null) == .null
        if grows, held.values.filter({ $0.value != .null }).count >= capacity {
            return (409, .object(["code": .string("settings_full"), "error": .string("A person may keep at most 1,000 settings.")]))
        }
        versions += 1
        held[key] = Held(value: value, updatedAt: stamp, version: String(format: "v%08d", versions))
        var payload: [String: JSONValue] = ["setting": record(key)]
        if let mutationId { payload["mutationId"] = .string(mutationId) }
        emit(.object(["type": .string("user_settings.updated"), "payload": .object(payload)]))
        return (200, .object(["setting": record(key)]))
    }

    /// Another device's write, while the phone is wherever it is.
    func otherDevice(_ key: String, _ value: JSONValue) { write(key, value, updatedAt: now(), mutationId: "other-device") }

    func record(_ key: String) -> JSONValue {
        guard let kept = held[key] else { return .object(["key": .string(key), "value": .null, "updatedAt": .null, "version": .null]) }
        return .object(["key": .string(key), "value": kept.value, "updatedAt": .number(kept.updatedAt), "version": .string(kept.version)])
    }

    /// As current daemons list them: every agent with its `subtasks`, empty on leaves.
    private static let lists = #"""
    {"projects":[{"id":"proj","name":"App","status":"active","orderKey":"a","agents":[
       {"id":"agentone","workspaceId":"proj","title":"First chat","status":"idle","subtasks":[]},
       {"id":"agenttwo","workspaceId":"proj","title":"Second chat","status":"idle","subtasks":[]},
       {"id":"agentthree","workspaceId":"proj","title":"Third chat","status":"idle","subtasks":[
         {"id":"agentsub","workspaceId":"subwork","parentAgentId":"agentthree","title":"Its subtask","status":"idle","subtasks":[]}]}]}],
     "workspaces":[],
     "bots":[{"id":"botone","name":"Helper","status":"active","agent":{"id":"botagent","workspaceId":"botwork","status":"idle","subtasks":[
       {"id":"botsub","workspaceId":"botsubwork","parentAgentId":"botagent","title":"Bot subtask","status":"running","subtasks":[]}]}}],
     "tasks":[{"id":"taskone","name":"A task","agent":{"id":"taskagent","workspaceId":"taskwork","status":"idle","subtasks":[]}}],
     "taskMemberships":[{"taskId":"taskone","orderKey":"a"}],
     "archivedAgents":[{"id":"agentgone","workspaceId":"proj","title":"Its run ended","status":"idle","archivedAt":1}]}
    """#

    /// Agents the computer no longer lists for the person: archived, or out of their reach.
    var removed: Set<String> = []
    /// Agents whose subtasks it leaves out, as an older daemon may.
    var unsupplied: Set<String> = []
    /// The next write's answer waits, deaf to cancellation, until `releaseAnswer`.
    var holdNextAnswer = false
    private(set) var holding = false
    private var heldAnswer: CheckedContinuation<Void, Never>?

    func releaseAnswer() {
        heldAnswer?.resume()
        heldAnswer = nil
    }

    /// News that makes the phone read the lists again.
    func news() { emit(.object(["type": .string("project.updated"), "payload": .object(["projectId": .string("proj")])])) }

    func bootstrap() throws -> Data {
        func edit(_ value: JSONValue) -> JSONValue {
            switch value {
            case .array(let items):
                return .array(items.filter { $0["id"]?.stringValue.map { !removed.contains($0) } ?? true }.map(edit))
            case .object(var fields):
                if let id = fields["id"]?.stringValue, unsupplied.contains(id) { fields["subtasks"] = nil }
                if let ancestor = archivedAncestor, fields["id"] == .string(ancestor.id) { fields["status"] = .string(ancestor.status) }
                return .object(fields.mapValues(edit))
            default:
                return value
            }
        }
        guard case .object(var object) = edit(try JSONValue.decode(Data(Self.lists.utf8))) else { return Data() }
        if includeWorktree {
            let workspace = try JSONValue.decode(Data(#"""
            {"id":"worktree","projectId":"proj","parentId":"proj","name":"Worktree","kind":"worktree","status":"active","orderKey":"a",
             "agents":[{"id":"workagent","workspaceId":"worktree","title":"Worktree chat","status":"idle","subtasks":[]}]}
            """#.utf8))
            object["workspaces"] = .array([edit(workspace)])
        }
        object["cursor"] = .string(useJournal ? journalCursor : "c1")
        if settings {
            object["profile"] = .object(["userId": owner])
            object["userSettings"] = .array(held.keys.sorted().map(record))
        }
        return try JSONEncoder().encode(JSONValue.object(object))
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        guard online else { throw URLError(.notConnectedToInternet) }
        paths.append("\(method) \(path)")
        if path == "/v0/bootstrap/desktop" {
            if holdBootstrap { await withCheckedContinuation { heldBootstrap = $0 } }
            return .init(status: 200, body: try bootstrap())
        }
        if path.hasPrefix("/v0/user-settings/") {
            guard settings else { return .init(status: 404, body: Data(#"{"error":"Not found"}"#.utf8)) }
            let key = String(path.dropFirst("/v0/user-settings/".count))
            if method == "GET" {
                reads.append(key)
                if refuseReads { return .init(status: 503, body: Data(#"{"error":"Busy"}"#.utf8)) }
                let answer = try JSONEncoder().encode(JSONValue.object(["setting": record(key)]))
                if keyReadToHold == key { await withCheckedContinuation { heldKeyRead = $0 } }
                let then = afterNextRead
                afterNextRead = []
                for step in then where step == .restoreLater {
                    try await Task.sleep(for: .milliseconds(5))
                    otherDevice(key, .null)
                }
                return .init(status: 200, body: answer)
            }
            if method == "PUT" {
                let request = try JSONValue.decode(body ?? Data())
                puts.append(Put(key: key, body: request))
                let (status, answer) = write(key, request["value"] ?? .null, updatedAt: request["updatedAt"]?.numberValue, mutationId: request["mutationId"]?.stringValue)
                let then = afterNextWrite
                afterNextWrite = []
                for step in then {
                    switch step {
                    case .restoreAtTheSameTime: write(key, .null, updatedAt: held[key]?.updatedAt, mutationId: "other-device")
                    case .restoreNow: otherDevice(key, .null)
                    case .restoreLater:
                        try await Task.sleep(for: .milliseconds(5))
                        otherDevice(key, .null)
                    case .refuseReads: refuseReads = true
                    case .loseTheAnswer: throw URLError(.networkConnectionLost)
                    case .die:
                        online = false
                        streams.forEach { $0.finish(throwing: URLError(.networkConnectionLost)) }
                        streams.removeAll()
                        throw URLError(.networkConnectionLost)
                    }
                }
                if holdNextAnswer {
                    holdNextAnswer = false
                    holding = true
                    await withCheckedContinuation { heldAnswer = $0 }
                    holding = false
                }
                return .init(status: status, body: try JSONEncoder().encode(answer))
            }
        }
        return .init(status: 404, body: Data("{}".utf8))
    }

    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
        guard online else { throw URLError(.notConnectedToInternet) }
        let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
        streams.append(continuation)
        if useJournal {
            resumedAfter = headers["Last-Event-ID"]
            continuation.yield(Data("event: hello\ndata: {\"cursor\":\"\(journalCursor)\",\"resumed\":\(resumedAfter != nil),\"gap\":false,\"daemonId\":\"d7f39jk2w1r8h6m4v5a0ptqz\"}\n\n".utf8))
        } else {
            continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"resumed\":true,\"gap\":false}\n\n".utf8))
        }
        return .init(status: 200, body: body)
    }

    private func emit(_ event: JSONValue, id: String? = nil) {
        guard !muted, let data = try? JSONEncoder().encode(event), let json = String(data: data, encoding: .utf8) else { return }
        let cursor = id.map { "id: \($0)\n" } ?? ""
        for stream in streams { stream.yield(Data("\(cursor)event: message\ndata: \(json)\n\n".utf8)) }
    }

    func close() {
        streams.forEach { $0.finish() }
        streams.removeAll()
    }
}

/// Everything an engine said became of its changes, in order.
private actor Settlements {
    private(set) var all: [ListArchive.Settled] = []
    private var following: Task<Void, Never>?

    func follow(_ engine: SyncEngine) async {
        let stream = await engine.listArchiveSettlements()
        following = Task { for await settled in stream { self.add(settled) } }
    }

    private func add(_ settled: ListArchive.Settled) { all.append(settled) }

    var count: Int { all.count }
    var outcomes: [ListArchive.Outcome] { all.map(\.outcome) }
}

private struct Timeout: Error { let what: String }

private func until(_ what: String, seconds: Double = 5, _ condition: @Sendable () async -> Bool) async throws {
    let deadline = ContinuousClock.now + .seconds(seconds)
    while !(await condition()) {
        guard ContinuousClock.now < deadline else { throw Timeout(what: what) }
        try await Task.sleep(for: .milliseconds(5))
    }
}

private func home(_ engine: SyncEngine) async -> HomeSnapshot {
    for await snapshot in await engine.snapshots() { return snapshot }
    return HomeSnapshot()
}

private func folder() -> URL { FileManager.default.temporaryDirectory.appendingPathComponent("list-archive-\(UUID().uuidString)") }

private func makeEngine(_ computer: ListArchiveComputer, _ directory: URL? = nil) -> SyncEngine {
    SyncEngine(client: AgentClient(transport: computer, token: "test"), directory: directory, rereadInterval: .zero)
}

/// Started and read: what the person's list shows is on the phone, and the
/// computer was verified.
private func live(_ engine: SyncEngine) async throws {
    await engine.start()
    try await until("live") { await engine.deliveryAllowed }
    try await until("listed") { await home(engine).loaded }
}

private let one = "happy-desktop.agent.agentone"

final class ListArchiveTests: XCTestCase {
    // MARK: The key and its value

    func testOnlyTheExactValueArchivesAndOnlyAnAgentsKeyIsRead() {
        XCTAssertTrue(ListArchive.isArchived(.object(["archived": .bool(true)])))
        for value: JSONValue? in [nil, .null, .bool(true), .object([:]), .object(["archived": .bool(false)]), .object(["archived": .string("true")]),
                                  .object(["archived": .number(1)]), .object(["archived": .bool(true), "agentId": .string("agentone")])] {
            XCTAssertFalse(ListArchive.isArchived(value), "\(String(describing: value))")
        }
        let settings: [String: JSONValue] = [
            one: ListArchive.archived,
            "happy-desktop.agent.agenttwo": .null,
            "happy-desktop.agent.Agent-Three": ListArchive.archived,
            "happy-desktop.agent.a": ListArchive.archived,
            "happy-desktop.bot.agentfour": ListArchive.archived,
            "happy-desktop.agent.agentfive": .object(["archived": .bool(true), "agentId": .string("agentfive")]),
        ]
        XCTAssertEqual(ListArchive.agents(settings), ["agentone"])
    }

    func testTheKeyIsDesktopsAndOnlyForAnIDTheComputerTakes() {
        XCTAssertEqual(ListArchive.key("k2h4j5l6m7n8p9q0r1s2t3u4"), "happy-desktop.agent.k2h4j5l6m7n8p9q0r1s2t3u4")
        let longest = "a" + String(repeating: "0", count: 95)
        XCTAssertEqual(ListArchive.key(longest)?.count, 116, "within the 128 a key may have")
        for id in ["a", "a" + String(repeating: "0", count: 96), "1abc", "Abc", "ab-c", "ab_c", "ab.c", "", "aé"] {
            XCTAssertNil(ListArchive.key(id), id)
        }
        XCTAssertEqual(ListArchive.agentId(key: one), "agentone")
        XCTAssertNil(ListArchive.agentId(key: "happy-desktop.agent."))
        XCTAssertTrue(ListArchive.owns("happy-desktop.agent.Not-An-Agent"), "the whole prefix stays out of the settings queue")
        XCTAssertFalse(ListArchive.owns("happy-desktop.bot.agentone"))
    }

    // MARK: Changes kept

    func testANewChangeReplacesOneNotSentAndWaitsForOneSent() {
        var kept = ListArchive.Kept()
        let archive = kept.ask("agentone", archived: true, at: 1_000, base: "v1", owner: .null)
        XCTAssertEqual(archive.base, "v1")
        // Changed again before it went: only the newest goes, with what the person saw then.
        let back = kept.ask("agentone", archived: false, at: 900, base: "v2", owner: .null)
        XCTAssertEqual(kept.changes, [back])
        XCTAssertNotEqual(back.id, archive.id)
        XCTAssertEqual(back.updatedAt, 1_001, "later than the change before it, whatever the clock did")
        XCTAssertEqual(back.base, "v2")
        XCTAssertTrue(kept.send(back.id))
        XCTAssertFalse(kept.send(back.id), "sent once")
        XCTAssertFalse(kept.send(archive.id), "a change replaced is never written")
        // Sent with no answer yet: the next one waits for its outcome.
        let again = kept.ask("agentone", archived: true, at: 2_000, base: "v3", owner: .null)
        XCTAssertEqual(again.after, back.id)
        XCTAssertNil(again.base)
        XCTAssertEqual(kept.next(), kept.changes.first, "the sent one is read first")
        XCTAssertEqual(ListArchive.step(again, held: nil, owner: .null), .wait)
        // It applied: the one waiting starts from the version it left.
        XCTAssertEqual(kept.settle(back.id, applied: true, version: "v4")?.id, back.id)
        XCTAssertNil(kept.settle(back.id, applied: true, version: "v4"), "settled once")
        XCTAssertEqual(kept.changes.first?.base, "v4")
        XCTAssertNil(kept.changes.first?.after)
        // Had it not, from the version the person saw before it.
        var other = ListArchive.Kept()
        let first = other.ask("agenttwo", archived: true, at: 1, base: nil, owner: .null)
        other.send(first.id)
        other.ask("agenttwo", archived: false, at: 2, base: "ignored", owner: .null)
        other.settle(first.id, applied: false, version: "v9")
        XCTAssertEqual(other.changes.count, 1)
        XCTAssertNil(other.changes.first?.base)
        XCTAssertNil(other.changes.first?.after)
    }

    func testAChangeGoesOnlyForItsOwnerAndOnTheVersionThePersonSaw() {
        let change = ListArchive.Change(agentId: "agentone", archived: true, updatedAt: 1, base: "v1", owner: .string("alice"))
        let held = UserSetting(key: one, value: .null, version: "v1")
        XCTAssertEqual(ListArchive.step(change, held: held, owner: .string("alice")), .send)
        XCTAssertEqual(ListArchive.step(change, held: held, owner: .string("bob")), .stale, "never into someone else's settings")
        XCTAssertEqual(ListArchive.step(change, held: held, owner: nil), .stale)
        XCTAssertEqual(ListArchive.step(change, held: UserSetting(key: one, value: .null, version: "v2"), owner: .string("alice")), .stale, "the key moved on since")
        XCTAssertEqual(ListArchive.step(change, held: UserSetting(key: one, value: ListArchive.archived, version: "v1"), owner: .string("alice")), .already("v1"))
        let fresh = ListArchive.Change(agentId: "agentone", archived: true, updatedAt: 1, base: nil, owner: .null)
        XCTAssertEqual(ListArchive.step(fresh, held: UserSetting(key: one, value: .null), owner: .null), .send, "nothing held, nothing seen")
        let back = ListArchive.Change(agentId: "agentone", archived: false, updatedAt: 1, base: nil, owner: .null)
        XCTAssertEqual(ListArchive.step(back, held: UserSetting(key: one, value: .null), owner: .null), .already(nil))
        XCTAssertEqual(ListArchive.outcome(change, holding: UserSetting(key: one, value: ListArchive.archived, version: "v2")), .applied)
        XCTAssertEqual(ListArchive.outcome(change, holding: UserSetting(key: one, value: .null, version: "v3")), .notApplied)
    }

    func testMarkCanBeUndoneOnlyBeforeTheRequestStarts() {
        var kept = ListArchive.Kept()
        let first = kept.ask("agentone", archived: true, at: 1, base: "v1", owner: .null)
        XCTAssertTrue(kept.send(first.id))
        XCTAssertNil(kept.cancelBeforeSending(first.id))
        XCTAssertEqual(kept.next(), first, "the original mutation ID, time and base remain ready to be revalidated")
        XCTAssertTrue(kept.send(first.id))
        let newer = kept.ask("agentone", archived: false, at: 2, base: "v2", owner: .null)
        XCTAssertEqual(kept.cancelBeforeSending(first.id)?.id, first.id)
        XCTAssertEqual(kept.next()?.id, newer.id)
        XCTAssertEqual(kept.next()?.base, "v1")
        XCTAssertNil(kept.next()?.after)
        XCTAssertEqual(kept.next()?.sent, false)
    }

    /// The archived section is the conversations the list draws whose key
    /// archives them, each with what nests under it: never a preference
    /// naming a conversation the list doesn't show (gone, or out of the
    /// person's reach), and never the computer's archived agents.
    func testTheArchivedSectionComesOnlyFromConversationsTheListShows() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(#"""
        {"cursor":"c1","profile":{"userId":null},"userSettings":[],
         "projects":[{"id":"proj","name":"App","status":"active","orderKey":"a","agents":[
           {"id":"agentone","workspaceId":"proj","title":"First chat","status":"idle"},
           {"id":"agentthree","workspaceId":"proj","title":"Third chat","status":"idle","subtasks":[
             {"id":"agentsub","workspaceId":"subwork","parentAgentId":"agentthree","title":"Its subtask","status":"idle"}]}]}],
         "workspaces":[],
         "bots":[{"id":"botone","name":"Helper","status":"active","agent":{"id":"botagent","workspaceId":"botwork","status":"idle"}}],
         "archivedAgents":[{"id":"agentgone","workspaceId":"proj","title":"Its run ended","status":"idle","archivedAt":1}]}
        """#.utf8))
        let settings: [String: JSONValue] = [
            "happy-desktop.agent.agentthree": ListArchive.archived,
            "happy-desktop.agent.agentghost": ListArchive.archived,
            "happy-desktop.agent.agentgone": ListArchive.archived,
        ]
        let rows = SidebarRows.make(desktop, settings: settings)
        XCTAssertEqual(Set(rows.filter(ListArchive.archivable).compactMap(\.agentId)), ["agentone", "agentthree", "agentsub"], "a bot is never offered")
        XCTAssertEqual(Set(rows.filter(ListArchive.mirrored).compactMap(\.agentId)), ["botagent", "agentone", "agentthree", "agentsub"], "but it is followed")
        let archived = ListArchive.agents(settings)
        XCTAssertEqual(archived, ["agentthree", "agentghost", "agentgone"])
        let split = ListArchive.split(rows, archived: archived)
        XCTAssertEqual(split.archived.map(\.agentId), ["agentthree", "agentsub"], "only what the list draws, and what nests under it")
        XCTAssertEqual(split.listed.compactMap(\.agentId), ["botagent", "agentone"])
        XCTAssertEqual(split.listed.count + split.archived.count, rows.count)
    }

    /// What the computer lists for the person, before their own filters:
    /// archived for good, in an archived project, or never there is gone;
    /// missing where a tree wasn't supplied is unknown, never gone.
    func testPresenceIsWhatTheComputerListsAndAnOmittedTreeIsNoRemoval() throws {
        let lists = #"""
        {"cursor":"c1","workspaces":[],
         "projects":[{"id":"proj","name":"App","status":"active","orderKey":"a","agents":[
           {"id":"agentone","workspaceId":"proj","status":"idle","subtasks":[]},
           {"id":"agentold","workspaceId":"proj","status":"idle","archivedAt":1,"subtasks":[]},
           {"id":"agentthree","workspaceId":"proj","status":"idle","subtasks":[
             {"id":"agentsub","workspaceId":"w","parentAgentId":"agentthree","status":"idle","subtasks":[]}]}]},
          {"id":"shelf","name":"Old","status":"archived","orderKey":"b","agents":[{"id":"agentshelved","workspaceId":"shelf","status":"idle","subtasks":[]}]}]}
        """#
        let whole = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(lists.utf8))
        XCTAssertEqual(ListArchive.presence("agentone", in: whole), .listed)
        XCTAssertEqual(ListArchive.presence("agentsub", in: whole), .listed)
        XCTAssertEqual(ListArchive.presence("agentold", in: whole), .gone, "archived for good")
        XCTAssertEqual(ListArchive.presence("agentshelved", in: whole), .gone, "its project archived")
        XCTAssertEqual(ListArchive.presence("agentnever", in: whole), .gone)
        let older = lists.replacingOccurrences(of: #""id":"agentthree","workspaceId":"proj","status":"idle","subtasks":["#, with: #""id":"agentthree","workspaceId":"proj","status":"idle","x":["#)
        let partial = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(older.utf8))
        XCTAssertNil(partial.projects[0].agents[2].subtasks)
        XCTAssertEqual(ListArchive.presence("agentsub", in: partial), .unknown, "an omitted tree is no removal")
        XCTAssertEqual(ListArchive.presence("agentnever", in: partial), .unknown)
        XCTAssertEqual(ListArchive.presence("agentone", in: partial), .listed)
    }

    // MARK: Written once

    func testArchivingFromTheListWritesItsKeyOnceAndNeverTheAgentsArchive() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        // No echo: the answer alone makes the person's copy.
        await computer.configure { $0.muted = true }

        let asked = await engine.archiveFromList(["agentone"])
        guard case .kept(let change)? = asked.first else { return XCTFail("\(asked)") }
        XCTAssertEqual(change.key, one)
        XCTAssertNil(change.base, "the computer held nothing for it")
        let shown = await engine.listArchiveState()
        XCTAssertTrue(shown.archived.contains("agentone"), "archived at once")
        try await until("settled") { await settled.count == 1 }

        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.applied])
        let puts = await computer.puts
        XCTAssertEqual(puts.map(\.key), [one])
        XCTAssertEqual(puts.first?.body["value"], ListArchive.archived)
        XCTAssertEqual(puts.first?.body["mutationId"], .string(change.id))
        XCTAssertEqual(puts.first?.body["updatedAt"], .number(change.updatedAt))
        let reads = await computer.reads
        XCTAssertEqual(reads, [one], "one read before the write: the version the person saw")
        let paths = await computer.paths
        XCTAssertFalse(paths.contains { $0.contains("/archive") || $0.hasPrefix("POST /v0/agents") }, "never the agent's own archive: \(paths)")
        let state = await engine.listArchiveState()
        XCTAssertEqual(state.archived, ["agentone"])
        XCTAssertEqual(state.pending, [])
        XCTAssertTrue(state.synced)
        let held = await computer.value(one)
        XCTAssertEqual(held, ListArchive.archived)
        let settings = await engine.userSettings()
        XCTAssertEqual(settings[one], ListArchive.archived, "the answer is the person's copy")
        let rows = await home(engine).allRows
        XCTAssertTrue(rows.contains { $0.agentId == "agentone" }, "home draws nothing of it yet")
        await engine.stop()
    }

    func testBringingItBackClearsTheKey() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        _ = await engine.archiveFromList(["agentone"])
        try await until("archived") { await settled.count == 1 }
        let again = await engine.archiveFromList(["agentone"])
        XCTAssertEqual(again, [.unchanged])
        let back = await engine.restoreToList("agentone")
        guard case .kept(let change) = back else { return XCTFail("\(back)") }
        XCTAssertEqual(change.base, "v00000001", "the version its write left")
        try await until("back") { await settled.count == 2 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.applied, .applied])
        let values = await computer.puts.map { $0.body["value"] }
        XCTAssertEqual(values, [ListArchive.archived, .null])
        let held = await computer.value(one)
        XCTAssertEqual(held, .null)
        let state = await engine.listArchiveState()
        XCTAssertEqual(state.archived, [])
        await engine.stop()
    }

    /// The write lands, another device brings the conversation back with
    /// the same `updatedAt`, and the phone hears neither the answer nor the
    /// echo. Written again, the tie would archive it once more; read, the
    /// other device's choice stands.
    func testALostAnswerIsReadNotWrittenAgainSoARestoreAtTheSameTimeStands() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        await computer.configure { $0.muted = true; $0.afterNextWrite = [.restoreAtTheSameTime, .loseTheAnswer] }
        _ = await engine.archiveFromList(["agentone"])
        try await until("settled") { await settled.count == 1 }

        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.notApplied])
        let puts = await computer.puts
        XCTAssertEqual(puts.count, 1, "written once")
        let reads = await computer.reads
        XCTAssertEqual(reads, [one, one], "checked before, and read after the lost answer")
        let held = await computer.value(one)
        XCTAssertEqual(held, .null, "the other device's choice stands")
        let state = await engine.listArchiveState()
        XCTAssertFalse(state.archived.contains("agentone"))
        // Nothing goes again later: not on news, not on a reconnect.
        await computer.configure { $0.muted = false }
        await engine.pause()
        await engine.start()
        try await until("live again") { await engine.deliveryAllowed }
        try await Task.sleep(for: .milliseconds(200))
        let after = await computer.puts.count
        XCTAssertEqual(after, 1)
        await engine.stop()
        // What the same write sent again would have done.
        let stamp = try XCTUnwrap(puts.first?.body["updatedAt"]?.numberValue)
        await computer.write(one, ListArchive.archived, updatedAt: stamp, mutationId: nil)
        let undone = await computer.value(one)
        XCTAssertEqual(undone, ListArchive.archived, "the tie applies: the hazard this avoids")
    }

    /// The phone's clock runs an hour ahead: its write is cut to the
    /// computer's clock, another device brings the conversation back after
    /// it, and the answer is lost. Written again, it would be cut to the
    /// computer's clock again, later than the restore; read, the restore stands.
    func testAClockAheadIsNeverWrittenAgainOverALaterRestore() async throws {
        let computer = ListArchiveComputer()
        await computer.configure { $0.skew = -3_600_000 }
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        await computer.configure { $0.muted = true; $0.afterNextWrite = [.restoreNow, .loseTheAnswer] }
        _ = await engine.archiveFromList(["agentone"])
        try await until("settled") { await settled.count == 1 }

        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.notApplied])
        let puts = await computer.puts
        XCTAssertEqual(puts.count, 1)
        let held = await computer.value(one)
        XCTAssertEqual(held, .null)
        await engine.stop()
        let stamp = try XCTUnwrap(puts.first?.body["updatedAt"]?.numberValue)
        let computerNow = await computer.now()
        XCTAssertGreaterThan(stamp, computerNow, "the phone's clock is ahead")
        await computer.write(one, ListArchive.archived, updatedAt: stamp, mutationId: nil)
        let undone = await computer.value(one)
        XCTAssertEqual(undone, ListArchive.archived, "cut to the computer's clock, the same write applies: the hazard this avoids")
    }

    /// The answer is lost and the key can't be read, but the write's echo
    /// names its change: written.
    func testTheWritesEchoSettlesItWithoutARead() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        await computer.configure { $0.afterNextWrite = [.refuseReads, .loseTheAnswer] }
        _ = await engine.archiveFromList(["agentone"])
        try await until("settled") { await settled.count == 1 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.applied])
        let puts = await computer.puts.count
        XCTAssertEqual(puts, 1)
        let state = await engine.listArchiveState()
        XCTAssertEqual(state.archived, ["agentone"])
        XCTAssertEqual(state.pending, [])
        await engine.stop()
    }

    // MARK: Where it ends

    /// The read before the write is no compare-and-set: another device
    /// writes between them, and `updatedAt` decides. The person's tap came
    /// before that write, so on honest clocks it loses, and is not sent again.
    func testAWriteBetweenTheReadAndTheWriteWinsOnTime() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        await computer.configure { $0.afterNextRead = [.restoreLater] }
        _ = await engine.archiveFromList(["agentone"])
        try await until("settled") { await settled.count == 1 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.notApplied])
        let puts = await computer.puts.count
        XCTAssertEqual(puts, 1)
        let held = await computer.value(one)
        XCTAssertEqual(held, .null, "the later write stands")
        let state = await engine.listArchiveState()
        XCTAssertEqual(state.archived, [])
        await engine.stop()
    }

    /// A phone whose clock runs behind the computer's: its change carries a
    /// time older than what another device wrote a moment before, by the
    /// computer's clock, and is ignored as stale. Said so, and not sent again.
    func testAClockBehindLosesToAWriteMadeAMomentBefore() async throws {
        let computer = ListArchiveComputer()
        await computer.configure { $0.skew = 5_000 }
        await computer.otherDevice(one, ListArchive.archived)
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        let asked = await engine.restoreToList("agentone")
        guard case .kept(let change) = asked else { return XCTFail("\(asked)") }
        XCTAssertEqual(change.base, "v00000001")
        try await until("settled") { await settled.count == 1 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.notApplied])
        let puts = await computer.puts.count
        XCTAssertEqual(puts, 1)
        let held = await computer.value(one)
        XCTAssertEqual(held, ListArchive.archived)
        let state = await engine.listArchiveState()
        XCTAssertEqual(state.archived, ["agentone"], "what the computer holds shows")
        await engine.stop()
    }

    // MARK: Kept while away

    /// Archived offline and through a relaunch: shown so from the phone's
    /// own database, then written once, when the key is still what the
    /// person saw.
    func testAChangeMadeAwayGoesOnceAfterARelaunchWhenTheKeyDidntMove() async throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer, directory)
        try await live(engine)
        await engine.pause()
        await computer.configure { $0.online = false }
        let asked = await engine.archiveFromList(["agentone"])
        guard case .kept(let change)? = asked.first else { return XCTFail("\(asked)") }
        await engine.stop()

        let reopened = makeEngine(computer, directory)
        let settled = Settlements()
        await settled.follow(reopened)
        await reopened.start()
        try await until("listed from the phone") { await home(reopened).loaded }
        let away = await reopened.listArchiveState()
        XCTAssertEqual(away.archived, ["agentone"])
        XCTAssertEqual(away.pending, [change])
        await reopened.pause()
        await computer.configure { $0.online = true }
        await reopened.start()
        try await until("settled") { await settled.count == 1 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.applied])
        let puts = await computer.puts
        XCTAssertEqual(puts.map { $0.body["mutationId"] }, [.string(change.id)])
        XCTAssertEqual(puts.first?.body["updatedAt"], .number(change.updatedAt), "when the person made it")
        await reopened.stop()
    }

    /// Another device changed the key while the phone was away: the change
    /// made seeing it as it was is never written.
    func testAChangeMadeAwayIsDroppedWhenTheKeyMovedMeanwhile() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        await engine.pause()
        await computer.configure { $0.online = false }
        _ = await engine.archiveFromList(["agentone"])
        await computer.otherDevice(one, ListArchive.archived)
        await computer.otherDevice(one, .null)
        await computer.configure { $0.online = true }
        await engine.start()
        try await until("settled") { await settled.count == 1 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.superseded])
        let puts = await computer.puts.count
        XCTAssertEqual(puts, 0)
        let state = await engine.listArchiveState()
        XCTAssertEqual(state.archived, [], "the other device's choice shows")
        await engine.stop()
    }

    /// Kept as sent before it went: the phone dies with the write on its
    /// way, and after a relaunch the change is only read.
    func testASentChangeIsOnlyReadAfterARelaunch() async throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer, directory)
        try await live(engine)
        await computer.configure { $0.muted = true; $0.afterNextWrite = [.die] }
        _ = await engine.archiveFromList(["agentone"])
        try await until("written") { await computer.puts.count == 1 }
        try await until("kept as sent") { await engine.listArchiveState().pending.first?.sent == true }
        await engine.stop()

        await computer.configure { $0.online = true; $0.muted = false }
        let reopened = makeEngine(computer, directory)
        let settled = Settlements()
        await settled.follow(reopened)
        try await live(reopened)
        try await until("settled") { await settled.count == 1 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.applied], "the write had landed")
        let puts = await computer.puts.count
        XCTAssertEqual(puts, 1, "never written again")
        await reopened.stop()
    }

    /// Brought back while the archive's answer is still unknown: the restore
    /// waits for it, then starts from the version it left. One write each.
    func testAChangeMadeWhileOneIsUnansweredWaitsForItsOutcome() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        await computer.configure { $0.muted = true; $0.afterNextWrite = [.refuseReads, .loseTheAnswer] }
        let first = await engine.archiveFromList(["agentone"])
        try await until("kept as sent") { await engine.listArchiveState().pending.first?.sent == true }
        let second = await engine.restoreToList("agentone")
        guard case .kept(let archive)? = first.first, case .kept(let restore) = second else { return XCTFail("\(first) \(second)") }
        XCTAssertEqual(restore.after, archive.id)
        let shown = await engine.listArchiveState()
        XCTAssertFalse(shown.archived.contains("agentone"), "the newest choice shows")

        await computer.configure { $0.refuseReads = false; $0.muted = false }
        try await until("both settled", seconds: 10) { await settled.count == 2 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.applied, .applied])
        let puts = await computer.puts
        XCTAssertEqual(puts.map { $0.body["value"] }, [ListArchive.archived, .null])
        XCTAssertGreaterThan(puts[1].body["updatedAt"]?.numberValue ?? 0, puts[0].body["updatedAt"]?.numberValue ?? 0)
        let held = await computer.value(one)
        XCTAssertEqual(held, .null)
        await engine.stop()
    }

    // MARK: Still listed when it goes

    func testLiveProjectArchiveStopsAFirstWriteWaitingOnItsKey() async throws {
        try await assertFirstWriteWaitsForArchivedAncestor(.project)
    }

    func testLiveWorkspaceArchiveStopsAFirstWriteWaitingOnItsKey() async throws {
        try await assertFirstWriteWaitsForArchivedAncestor(.workspace)
    }

    func testLiveTaskArchiveReadReopensTheGateAfterHomeAppliesTheEvent() async throws {
        try await assertFirstWriteWaitsForArchivedAncestor(.task)
    }

    func testLiveTaskArchiveKeepsTheFastPathUntilAnArchiveWriteNeedsTheCatalog() async throws {
        let computer = ListArchiveComputer()
        await computer.configure { $0.useJournal = true }
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        try await until("hello") { await home(engine).live }
        await computer.configure { $0.holdBootstrap = true }
        do {
            await computer.archive(.task)
            try await until("home applies the event") { !(await home(engine).allRows.contains { $0.agentId == "taskagent" }) }
            let bootstrapWaiting = await computer.bootstrapWaiting
            XCTAssertFalse(bootstrapWaiting, "the task event alone doesn't reread home")
            _ = await engine.archiveFromList(["agentone"])
            try await until("a first write needs a catalog") { await computer.bootstrapWaiting }
            let writesBeforeBootstrap = await computer.puts
            XCTAssertTrue(writesBeforeBootstrap.isEmpty)
            await computer.releaseBootstrap()
            try await until("applied") { await settled.count == 1 }
            let outcomes = await settled.outcomes
            XCTAssertEqual(outcomes, [.applied])
            await engine.stop()
        } catch {
            await computer.releaseBootstrap()
            await engine.stop()
            throw error
        }
    }

    private func assertFirstWriteWaitsForArchivedAncestor(_ ancestor: ListArchiveComputer.Ancestor) async throws {
        let computer = ListArchiveComputer()
        await computer.configure { $0.useJournal = true; $0.includeWorktree = ancestor == .workspace }
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        try await until("hello") { await home(engine).live }
        let key = ListArchive.prefix + ancestor.agent
        await computer.configure { $0.keyReadToHold = key; $0.holdBootstrap = true }
        _ = await engine.archiveFromList([ancestor.agent])
        do {
            try await until("the first write's GET holds the old key") { await computer.keyReadWaiting }
            await computer.archive(ancestor)
            try await until("the event is consumed and its bootstrap is blocked") { await computer.bootstrapWaiting }
            await computer.releaseKeyRead()
            // Wait for the interrupted pass, not for a timer or the new
            // bootstrap. The old implementation sends the PUT in this pass.
            await engine.waitForListArchivePass()
            let writesBeforeBootstrap = await computer.puts
            XCTAssertTrue(writesBeforeBootstrap.isEmpty, "the stale catalog let a first PUT through")
            await computer.releaseBootstrap()
            try await until("dropped after the bootstrap") { await settled.count == 1 }
            let outcomes = await settled.outcomes
            XCTAssertEqual(outcomes, [.superseded])
            let writes = await computer.puts
            XCTAssertTrue(writes.isEmpty)
            await engine.stop()
        } catch {
            await computer.releaseKeyRead()
            await computer.releaseBootstrap()
            await engine.stop()
            throw error
        }
    }

    func testCatalogGateTracksEligibilityWithoutBlockingOrdinaryStatusEvents() {
        func invalidates(_ type: String, changes: [String: JSONValue] = [:]) -> Bool {
            ListArchive.invalidatesCatalog(.object(["type": .string(type), "payload": .object(["changes": .object(changes)])]))
        }
        for type in ["agent.removed", "project.removed", "workspace.removed", "bot.removed", "task.removed", "task.left"] {
            XCTAssertTrue(invalidates(type), type)
        }
        for type in ["project.updated", "workspace.updated", "bot.updated", "task.updated"] {
            XCTAssertTrue(invalidates(type, changes: ["status": .string("archiving")]), type)
            XCTAssertFalse(invalidates(type, changes: ["name": .string("Renamed")]), type)
        }
        XCTAssertTrue(invalidates("agent.updated", changes: ["archivedAt": .number(1)]))
        XCTAssertTrue(invalidates("agent.updated", changes: ["subtasks": .array([])]))
        XCTAssertFalse(invalidates("agent.updated", changes: ["status": .string("working")]))
        XCTAssertFalse(invalidates("task.membership.updated"))
    }

    /// Archived while away, and meanwhile the computer stopped listing the
    /// conversation for the person: on the next verified read the change is
    /// dropped for good, its key neither read nor written; the others go.
    func testAChangeMadeAwayForAConversationNoLongerListedIsDroppedUnreadAndUnwritten() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        await engine.pause()
        await computer.configure { $0.online = false }
        let asked = await engine.archiveFromList(["agenttwo", "agentone"])
        XCTAssertEqual(asked.count { if case .kept = $0 { true } else { false } }, 2)
        await computer.configure { $0.removed = ["agenttwo"]; $0.online = true }
        await engine.start()
        try await until("settled") { await settled.count == 2 }
        let outcomes = await settled.all.map { "\($0.change.agentId) \($0.outcome)" }
        XCTAssertEqual(outcomes, ["agenttwo superseded", "agentone applied"])
        let reads = await computer.reads, puts = await computer.puts.map(\.key)
        XCTAssertFalse(reads.contains("happy-desktop.agent.agenttwo"), "\(reads)")
        XCTAssertEqual(puts, [one])
        let state = await engine.listArchiveState()
        XCTAssertEqual(state.pending, [])
        await engine.stop()
    }

    func testResumedHelloDoesNotWriteAnArchiveBeforeTheRemovalReplay() async throws {
        let computer = ListArchiveComputer()
        await computer.configure { $0.useJournal = true }
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        try await until("first hello") { await home(engine).live }
        await engine.pause()
        let removedKey = "happy-desktop.agent.agenttwo"
        _ = await engine.archiveFromList(["agenttwo", "agentone"])
        try await engine.setProjectsHidden(true)
        await computer.advanceJournal(removing: "agenttwo")
        await computer.configure { $0.holdBootstrap = true }
        await engine.start()
        do {
            try await until("hello resumed the same daemon") { await computer.resumedAfter == ListArchiveComputer.initialCursor }
            try await until("catalog revalidation or an early archive write") {
                if await computer.bootstrapWaiting { return true }
                return await computer.puts.contains { $0.key == removedKey }
            }
            try await until("the generic queue is online") { await computer.puts.contains { $0.key == DesktopSettingKeys.projectsVisibility } }
            let readsBeforeReplay = await computer.reads
            XCTAssertFalse(readsBeforeReplay.contains(removedKey))
            let writesBeforeReplay = await computer.puts
            XCTAssertFalse(writesBeforeReplay.contains { ListArchive.owns($0.key) })
        } catch {
            await computer.releaseBootstrap()
            await engine.stop()
            throw error
        }
        await computer.releaseReplay()
        await computer.releaseBootstrap()
        try await until("settled after revalidation") { await settled.count == 2 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.superseded, .applied])
        let writes = await computer.puts.map(\.key).filter(ListArchive.owns)
        XCTAssertEqual(writes, [one])
        await engine.stop()
    }

    func testResumedArchiveRevalidatesWhenTheHelloCursorHasNoVisibleEvent() async throws {
        let computer = ListArchiveComputer()
        await computer.configure { $0.useJournal = true }
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        try await until("first hello") { await home(engine).live }
        await engine.pause()
        _ = await engine.archiveFromList(["agentone"])
        let pathsBefore = await computer.paths.count
        await computer.advanceJournal()
        await engine.start()
        try await until("settled without an SSE event at the hello cursor") { await settled.count == 1 }
        let requests = await computer.paths.dropFirst(pathsBefore)
        XCTAssertEqual(requests.filter { $0 == "GET /v0/bootstrap/desktop" || $0.hasSuffix(one) }, [
            "GET /v0/bootstrap/desktop", "GET /v0/user-settings/\(one)", "PUT /v0/user-settings/\(one)",
        ])
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.applied])
        await engine.stop()
    }

    func testResumedArchiveSettlesASentWriteWhileFirstWritesWaitForTheCatalog() async throws {
        let computer = ListArchiveComputer()
        await computer.configure { $0.useJournal = true }
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        try await until("first hello") { await home(engine).live }
        await computer.configure { $0.muted = true; $0.afterNextWrite = [.die] }
        _ = await engine.archiveFromList(["agentone"])
        try await until("write landed and connection dropped") { await computer.puts.count == 1 }
        await engine.pause()
        _ = await engine.archiveFromList(["agenttwo"])
        await computer.advanceJournal(removing: "agenttwo")
        await computer.configure { $0.online = true; $0.holdBootstrap = true }
        await engine.start()
        do {
            try await until("sent change resolved while the new catalog is held") { await settled.count == 1 }
            let writes = await computer.puts.map(\.key)
            XCTAssertEqual(writes, [one])
            let outcomes = await settled.outcomes
            XCTAssertEqual(outcomes, [.applied])
        } catch {
            await computer.releaseBootstrap()
            await engine.stop()
            throw error
        }
        await computer.releaseReplay()
        await computer.releaseBootstrap()
        try await until("unsent change dropped") { await settled.count == 2 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.applied, .superseded])
        await engine.stop()
    }

    /// The computer leaves a tree out, as an older daemon may: a subtask
    /// missing from it isn't taken as gone. Its change waits, neither read
    /// nor written nor dropped, until a read of the computer can say; then it goes.
    func testAMissingSubtaskInATreeLeftOutWaitsForTheNextReadThenGoes() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        await engine.pause()
        await computer.configure { $0.online = false }
        let asked = await engine.archiveFromList(["agentsub"])
        guard case .kept? = asked.first else { return XCTFail("\(asked)") }
        await computer.configure { $0.unsupplied = ["agentthree"]; $0.online = true }
        await engine.start()
        try await until("live") { await engine.deliveryAllowed }
        try await Task.sleep(for: .milliseconds(200))
        let early = (puts: await computer.puts.count, reads: await computer.reads, settled: await settled.count)
        XCTAssertEqual(early.puts, 0)
        XCTAssertEqual(early.reads, [])
        XCTAssertEqual(early.settled, 0)
        let waiting = await engine.listArchiveState()
        XCTAssertEqual(waiting.pending.map(\.agentId), ["agentsub"], "not dropped")
        await computer.configure { $0.unsupplied = [] }
        await computer.news()
        try await until("settled") { await settled.count == 1 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.applied])
        let puts = await computer.puts.map(\.key)
        XCTAssertEqual(puts, ["happy-desktop.agent.agentsub"])
        await engine.stop()
    }

    /// Out of the normal list (its project hidden here), an archived
    /// conversation is still in the Archived section, which is made before
    /// the person's own filters, and comes back from there to where it was.
    func testAConversationOutOfTheNormalListCanComeBack() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        _ = await engine.archiveFromList(["agentone"])
        try await until("archived") { await settled.count == 1 }
        try await engine.setProjectsHidden(true)
        try await until("projects hidden") { DesktopSettingKeys.projectsHidden(await home(engine).settings) }
        let rows = await home(engine).allRows
        let heading = try XCTUnwrap(rows.firstIndex { $0.id == ListArchive.sectionId })
        XCTAssertFalse(rows[..<heading].contains { $0.targetKind == "project" })
        XCTAssertEqual(rows[heading...].first { $0.agentId == "agentone" }?.listArchived, true, "still in Archived")
        let back = await engine.restoreToList("agentone")
        guard case .kept = back else { return XCTFail("\(back)") }
        try await until("back") { await settled.count == 2 }
        let hidden = await home(engine).allRows
        XCTAssertFalse(hidden.contains { $0.agentId == "agentone" }, "back under its project, which is hidden")
        try await engine.setProjectsHidden(false)
        try await until("listed") { await home(engine).allRows.contains { $0.agentId == "agentone" && !$0.inArchive } }
        let held = await computer.value(one)
        XCTAssertEqual(held, .null)
        await engine.stop()
    }

    // MARK: Answers that come late

    /// The write's answer comes after the run that sent it is over: the app
    /// paused, its task cancelled, and the transport deaf to that. It isn't
    /// taken, the change stays sent, and a later run only reads it.
    func testAnAnswerThatComesAfterAPauseIsNotTaken() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        await computer.configure { $0.muted = true; $0.holdNextAnswer = true }
        _ = await engine.archiveFromList(["agentone"])
        try await until("written, its answer held") { await computer.holding }
        let pausing = Task { await engine.pause() }
        try await until("pausing") { !(await engine.deliveryAllowed) }
        await computer.releaseAnswer()
        await pausing.value
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [], "not settled by the late answer")
        let settings = await engine.userSettings()
        XCTAssertNil(settings[one], "not taken as the person's copy")
        let state = await engine.listArchiveState()
        XCTAssertEqual(state.pending.map(\.sent), [true])
        await computer.configure { $0.muted = false }
        await engine.start()
        try await until("settled") { await settled.count == 1 }
        let after = await settled.outcomes
        XCTAssertEqual(after, [.applied], "read: the write had landed")
        let puts = await computer.puts.count
        XCTAssertEqual(puts, 1)
        await engine.stop()
    }

    /// The computer is found to belong to someone else while a write's
    /// answer is on its way: the account stops, and the answer, when it
    /// comes, isn't taken.
    func testAnAnswerThatComesAfterTheOwnerChangedIsNotTaken() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        await computer.configure { $0.muted = true; $0.holdNextAnswer = true }
        _ = await engine.archiveFromList(["agentone"])
        try await until("written, its answer held") { await computer.holding }
        await computer.configure { $0.owner = .string("bob"); $0.muted = false }
        await computer.news()
        try await until("stopped") { await home(engine).error?.contains("different person") == true }
        await computer.releaseAnswer()
        try await until("answered") { !(await computer.holding) }
        try await Task.sleep(for: .milliseconds(100))
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [])
        let settings = await engine.userSettings()
        XCTAssertNil(settings[one])
        let state = await engine.listArchiveState()
        XCTAssertEqual(state.pending.map(\.sent), [true])
        let puts = await computer.puts.count
        XCTAssertEqual(puts, 1)
        await engine.stop()
    }

    // MARK: Many, and which

    func testEachSelectedConversationIsItsOwnWriteAndAFullStoreRefusesOnlyWhatDoesntFit() async throws {
        let computer = ListArchiveComputer()
        await computer.configure { $0.capacity = 1 }
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        let asked = await engine.archiveFromList(["agentone", "agenttwo", "agentthree"])
        XCTAssertEqual(asked.count, 3)
        XCTAssertTrue(asked.allSatisfy { if case .kept = $0 { true } else { false } })
        try await until("settled") { await settled.count == 3 }
        let outcomes = await settled.outcomes
        let full = ListArchive.Outcome.refused("A person may keep at most 1,000 settings.")
        XCTAssertEqual(outcomes, [.applied, full, full])
        let puts = await computer.puts.map(\.key)
        XCTAssertEqual(puts, [one, "happy-desktop.agent.agenttwo", "happy-desktop.agent.agentthree"])
        let state = await engine.listArchiveState()
        XCTAssertEqual(state.archived, ["agentone"])
        await engine.stop()
    }

    /// Only a conversation the list shows: the computer takes any key and
    /// never asks whether its agent exists. A bot's or task's own row has
    /// its own way out.
    func testOnlyConversationsTheListShowsAreArchived() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        let asked = await engine.archiveFromList(["botagent", "nosuchagent", "agentgone", "Agent-One", "taskagent", "agentsub", "botsub"])
        XCTAssertEqual(Array(asked.prefix(4)), Array(repeating: .notListed, count: 4), "a bot is never offered, nor what the list doesn't show")
        XCTAssertEqual(asked.suffix(3).count { if case .kept = $0 { true } else { false } }, 3, "a task and subtasks are")
        try await until("settled") { await settled.count == 3 }
        let puts = await computer.puts.map(\.key)
        XCTAssertEqual(puts, ["happy-desktop.agent.taskagent", "happy-desktop.agent.agentsub", "happy-desktop.agent.botsub"])
        await engine.stop()
    }

    // MARK: Home

    /// Home with the archive laid over it, as desktop lays it: each archived
    /// conversation leaves the list with what nests under it, a project left
    /// with nothing of what it held goes too (an empty worktree stays), and
    /// the Archived section, made before the person's own filters, holds
    /// them all, one archived under another once, in its place.
    func testHomeLaysTheArchiveOverTheListAsDesktopDoes() throws {
        let desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(#"""
        {"cursor":"c1","profile":{"userId":null},"userSettings":[],
         "projects":[
           {"id":"proj","name":"App","status":"active","orderKey":"a","agents":[
             {"id":"agentone","workspaceId":"proj","title":"First","status":"idle","subtasks":[]},
             {"id":"agenttwo","workspaceId":"proj","title":"Second","status":"idle","subtasks":[]}]},
           {"id":"projtwo","name":"Site","status":"active","orderKey":"b","agents":[
             {"id":"agentthree","workspaceId":"projtwo","title":"Third","status":"idle","subtasks":[]}]}],
         "workspaces":[{"id":"worktree","projectId":"projtwo","parentId":"projtwo","name":"Empty","kind":"worktree","status":"active","orderKey":"a","agents":[]}],
         "bots":[{"id":"botone","name":"Helper","status":"active","agent":{"id":"botagent","workspaceId":"botwork","status":"idle","subtasks":[
           {"id":"botsub","workspaceId":"botsubwork","parentAgentId":"botagent","title":"Bot subtask","status":"idle","subtasks":[]}]}}],
         "tasks":[{"id":"taskone","name":"A task","agent":{"id":"taskagent","workspaceId":"taskwork","status":"idle","subtasks":[
           {"id":"tasksub","workspaceId":"tasksubwork","parentAgentId":"taskagent","title":"Task subtask","status":"idle","subtasks":[]}]}}],
         "taskMemberships":[{"taskId":"taskone","orderKey":"a"}]}
        """#.utf8))
        let filters: [String: JSONValue] = ["happy-desktop.bot.botone": .object(["hidden": .bool(true)])]
        let shown = SidebarRows.make(desktop, settings: filters), unfiltered = SidebarRows.make(desktop, settings: [:])
        let archived: Set<String> = ["botsub", "taskagent", "tasksub", "agentone", "agenttwo"]
        let home = ListArchive.home(shown: shown, unfiltered: unfiltered, archived: archived)
        func line(_ row: Row) -> String {
            row.kind == .separator ? "—" : "\(String(repeating: "  ", count: row.depth))\(row.label)\(row.listArchived ? " ↺" : "")"
        }
        XCTAssertEqual(home.map(line), [
            "Artifacts", "—", "—", "—", "Site", "  Third", "  Empty",
            "Archived",
            "Bot subtask ↺",
            "A task ↺", "  Task subtask ↺",
            "First ↺", "Second ↺",
        ])
        let heading = try XCTUnwrap(home.first { $0.id == ListArchive.sectionId })
        XCTAssertEqual(heading.kind, .section)
        XCTAssertEqual(heading.count, 5, "how many can come back")
        XCTAssertEqual(home.map(\.id).count, Set(home.map(\.id)).count, "every row once")
        XCTAssertTrue(home.drop { $0.id != ListArchive.sectionId }.dropFirst().allSatisfy(\.inArchive))
        XCTAssertFalse(home.prefix { $0.id != ListArchive.sectionId }.contains(where: \.inArchive))
        XCTAssertEqual(ListArchive.home(shown: shown, unfiltered: unfiltered, archived: []), shown)
        XCTAssertEqual(ListArchive.home(shown: shown, unfiltered: unfiltered, archived: ["agentghost"]), shown, "nothing listed archived: no section")
    }

    func testArchivedPinnedTaskAndProjectConversationCanBeRestoredFromHome() async throws {
        var desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: await ListArchiveComputer().bootstrap())
        desktop.taskPins = TaskPins(revision: 1, groups: [
            PinGroup(id: "pinned", name: "Pinned", createdAt: 1, updatedAt: 1,
                     tasks: [PinnedTask(taskId: "taskone", pinnedAt: 1)]),
        ])
        let rows = SidebarRows.make(desktop, settings: [:])
        let archived = ListArchive.home(shown: rows, unfiltered: rows, archived: ["taskagent", "agentone"])
        XCTAssertFalse(archived.contains { $0.id == "pin-group:pinned" })
        XCTAssertFalse(Drawer.home(archived).contains { !$0.inArchive && $0.agentId == "agentone" })
        let restorable = Drawer.home(Rows.visible(archived)).filter(\.listArchived)
        XCTAssertEqual(restorable.map(\.agentId), ["taskagent", "agentone"])
        XCTAssertEqual(restorable.first?.pinGroupId, "pinned")
        let restored = ListArchive.home(shown: rows, unfiltered: rows, archived: [])
        XCTAssertTrue(restored.contains { $0.id == "pin-group:pinned" })
        XCTAssertTrue(Drawer.home(restored).contains { !$0.inArchive && $0.agentId == "agentone" })
    }

    /// A task archived from the list: out of it, in the Archived section,
    /// still a task on the computer, its own archive never asked; back on
    /// the list once brought back. Also offline and many at once.
    func testATaskArchivedFromTheListNeverAsksForItsOwnArchiveAndComesBack() async throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer, directory)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        await engine.pause()
        await computer.configure { $0.online = false }
        let asked = await engine.archiveFromList(["taskagent", "botsub", "agentsub"])
        XCTAssertEqual(asked.count { if case .kept = $0 { true } else { false } }, 3)
        let away = await home(engine).allRows
        let heading = try XCTUnwrap(away.firstIndex { $0.id == ListArchive.sectionId }, "archived at once, offline")
        XCTAssertFalse(away[..<heading].contains { ["taskagent", "botsub", "agentsub"].contains($0.agentId ?? "") })
        XCTAssertEqual(away[heading...].first { $0.id == "task:taskone" }?.listArchived, true)
        await computer.configure { $0.online = true }
        await engine.start()
        try await until("settled") { await settled.count == 3 }
        let outcomes = await settled.outcomes
        XCTAssertEqual(outcomes, [.applied, .applied, .applied])
        let paths = await computer.paths
        XCTAssertFalse(paths.contains { $0.hasSuffix("/archive") }, "never a task's, bot's or agent's own archive: \(paths)")
        let lists = try JSONValue.decode(try await computer.bootstrap())
        XCTAssertTrue(lists["tasks"]?.arrayValue?.contains { $0["id"] == .string("taskone") } == true, "still a task")

        let back = await engine.restoreToList("taskagent")
        guard case .kept = back else { return XCTFail("\(back)") }
        try await until("back") { await settled.count == 4 }
        let rows = await home(engine).allRows
        let section = rows.firstIndex { $0.id == ListArchive.sectionId } ?? rows.endIndex
        XCTAssertTrue(rows[..<section].contains { $0.id == "task:taskone" }, "back on the list")
        XCTAssertFalse(rows[section...].contains { $0.agentId == "taskagent" })
        let after = await computer.paths
        XCTAssertFalse(after.contains { $0.hasSuffix("/archive") })
        await engine.stop()
    }

    /// A bot's own conversation archived elsewhere is followed: in the
    /// Archived section with its subtasks, and it can come back; it is never
    /// offered to be archived here.
    func testABotArchivedElsewhereIsFollowedAndComesBackButIsNeverOffered() async throws {
        let computer = ListArchiveComputer()
        await computer.otherDevice("happy-desktop.agent.botagent", ListArchive.archived)
        let engine = makeEngine(computer)
        let settled = Settlements()
        await settled.follow(engine)
        try await live(engine)
        let rows = await home(engine).allRows
        let heading = try XCTUnwrap(rows.firstIndex { $0.id == ListArchive.sectionId })
        XCTAssertEqual(rows[heading].count, 1)
        XCTAssertEqual(rows[heading...].compactMap(\.agentId), ["botagent", "botsub"], "with what nests under it")
        XCTAssertEqual(rows[(heading + 1)...].map(\.listArchived), [true, false])
        let offered = await engine.archiveFromList(["botagent"])
        XCTAssertEqual(offered, [.notListed])
        let back = await engine.restoreToList("botagent")
        guard case .kept = back else { return XCTFail("\(back)") }
        try await until("back") { await settled.count == 1 }
        let after = await home(engine).allRows
        XCTAssertFalse(after.contains { $0.id == ListArchive.sectionId })
        XCTAssertTrue(after.contains { $0.agentId == "botagent" })
        await engine.stop()
    }

    func testChiefOfStaffStaysOutsideTheListArchive() {
        let chief = Row(id: "chief", nodeId: "chief", kind: .space, label: "Chief of Staff",
                        isHappy: true, agentId: "chiefagent", targetKind: "bot")
        XCTAssertFalse(ListArchive.archivable(chief))
        XCTAssertFalse(ListArchive.mirrored(chief))
    }

    /// A preference for a conversation the bootstrap doesn't list is kept
    /// as the computer has it: never read by its ID, never offered.
    func testAPreferenceForAConversationNotListedIsNeverReadByItsID() async throws {
        let computer = ListArchiveComputer()
        await computer.otherDevice("happy-desktop.agent.agentghost", ListArchive.archived)
        await computer.otherDevice(one, ListArchive.archived)
        let engine = makeEngine(computer)
        try await live(engine)
        let state = await engine.listArchiveState()
        XCTAssertEqual(state.archived, ["agentghost", "agentone"], "the person's preferences, as kept")
        let rows = await home(engine).allRows
        XCTAssertEqual(ListArchive.split(rows, archived: state.archived).archived.compactMap(\.agentId), ["agentone"])
        let asked = await engine.restoreToList("agentghost")
        XCTAssertEqual(asked, .notListed)
        try await Task.sleep(for: .milliseconds(100))
        let paths = await computer.paths
        XCTAssertEqual(paths.filter { $0.contains("agentghost") }, [], "no read by ID, no write")
        await engine.stop()
    }

    // MARK: Accounts and older computers

    func testEachAccountKeepsItsOwn() async throws {
        let first = ListArchiveComputer(), second = ListArchiveComputer()
        await second.configure { $0.owner = .string("alice") }
        let firstFolder = folder(), secondFolder = folder()
        defer {
            try? FileManager.default.removeItem(at: firstFolder)
            try? FileManager.default.removeItem(at: secondFolder)
        }
        let mine = makeEngine(first, firstFolder), theirs = makeEngine(second, secondFolder)
        let mineSettled = Settlements(), theirsSettled = Settlements()
        await mineSettled.follow(mine)
        await theirsSettled.follow(theirs)
        try await live(mine)
        try await live(theirs)
        _ = await mine.archiveFromList(["agentone"])
        let asked = await theirs.archiveFromList(["agenttwo"])
        guard case .kept(let change)? = asked.first else { return XCTFail("\(asked)") }
        XCTAssertEqual(change.owner, .string("alice"), "made for the person signed in there")
        try await until("settled") { await mineSettled.count == 1 }
        try await until("settled") { await theirsSettled.count == 1 }
        let mineState = await mine.listArchiveState(), theirsState = await theirs.listArchiveState()
        XCTAssertEqual(mineState.archived, ["agentone"])
        XCTAssertEqual(theirsState.archived, ["agenttwo"])
        let firstPuts = await first.puts.map(\.key), secondPuts = await second.puts.map(\.key)
        XCTAssertEqual(firstPuts, [one])
        XCTAssertEqual(secondPuts, ["happy-desktop.agent.agenttwo"])
        await mine.stop()
        await theirs.stop()
    }

    /// A computer that keeps no settings (an older daemon): the choice stays
    /// on this phone, through a relaunch, and never goes anywhere, not even
    /// once the computer keeps them.
    func testAComputerWithoutSettingsKeepsTheChoiceOnThisPhone() async throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        let computer = ListArchiveComputer()
        await computer.configure { $0.settings = false }
        let engine = makeEngine(computer, directory)
        try await live(engine)
        let asked = await engine.archiveFromList(["agentone"])
        XCTAssertEqual(asked, [.device])
        let state = await engine.listArchiveState()
        XCTAssertFalse(state.synced)
        XCTAssertEqual(state.archived, ["agentone"])
        await engine.stop()

        let reopened = makeEngine(computer, directory)
        try await live(reopened)
        let kept = await reopened.listArchiveState()
        XCTAssertEqual(kept.archived, ["agentone"])
        let back = await reopened.restoreToList("agentone")
        XCTAssertEqual(back, .device)
        _ = await reopened.archiveFromList(["agenttwo"])
        let paths = await computer.paths
        XCTAssertFalse(paths.contains { $0.contains("/v0/user-settings") }, "\(paths)")

        // Updated, it keeps settings: what is kept here doesn't go there.
        await computer.configure { $0.settings = true }
        await reopened.pause()
        await reopened.start()
        try await until("synced") { await reopened.listArchiveState().synced }
        try await Task.sleep(for: .milliseconds(100))
        let synced = await reopened.listArchiveState()
        XCTAssertEqual(synced.archived, [], "the computer's copy decides")
        let puts = await computer.puts.count
        XCTAssertEqual(puts, 0)
        await reopened.stop()
    }

    // MARK: The settings queue, unchanged

    func testTheSettingsQueueRefusesTheseKeysAndStillSendsItsOwnAgain() async throws {
        let computer = ListArchiveComputer()
        let engine = makeEngine(computer)
        try await live(engine)
        do {
            try await engine.setSetting(one, value: ListArchive.archived)
            XCTFail("a list archive key went through the settings queue")
        } catch let refused as ListArchive.KeyRefused {
            XCTAssertEqual(refused.key, one)
        }
        let settings = await engine.userSettings()
        XCTAssertNil(settings[one])
        // Every other setting keeps the queue's own way: an answer lost, the same write goes again.
        await computer.configure { $0.afterNextWrite = [.loseTheAnswer] }
        try await engine.setProjectsHidden(true)
        try await until("sent again") { await computer.puts.count == 2 }
        let puts = await computer.puts
        XCTAssertEqual(puts.map(\.key), [DesktopSettingKeys.projectsVisibility, DesktopSettingKeys.projectsVisibility])
        XCTAssertEqual(puts[0].body, puts[1].body, "the same mutation ID and time")
        await engine.stop()
    }

    // MARK: Kept on the phone

    func testTheChangesAreKeptInTheAccountsDatabaseAndAnAnswerOutranksAReadBegunBefore() async throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        let url = directory.appendingPathComponent("direct.sqlite")
        let storage = try SyncStorage(url: url)
        let revision = await storage.confirmedSettingsRevision()
        try await storage.receiveSetting(one, value: ListArchive.archived, version: "v2")
        do {
            try await storage.commit(.init(value: .object([:]), cursor: "old"), named: "desktop", settings: [], expectedSettingsRevision: revision)
            XCTFail("a read begun before the answer took it back")
        } catch is SyncStorage.ChangedDuringRead {}
        try await storage.receiveSetting(one, value: .null, version: "v1")
        let held = try await storage.confirmedSetting(one)
        XCTAssertEqual(held, UserSetting(key: one, value: ListArchive.archived, version: "v2"), "an older version never replaces it")
        let none = try await storage.confirmedSetting("happy-desktop.agent.agenttwo")
        XCTAssertNil(none)

        let change = try await storage.changeListArchive { $0.ask("agentone", archived: false, at: 5, base: "v2", owner: .null) }.result
        try await storage.changeListArchive { $0.send(change.id) }
        try await storage.changeListArchive { $0.choose("agenttwo", archived: true) }
        try await storage.close()
        let reopened = try SyncStorage(url: url)
        let kept = try await reopened.listArchive()
        XCTAssertEqual(kept.changes.map(\.id), [change.id])
        XCTAssertEqual(kept.changes.first?.sent, true)
        XCTAssertEqual(kept.device, ["agenttwo"])
        let settings = try await reopened.settings()
        XCTAssertEqual(settings[one], ListArchive.archived)
        try await reopened.close()
    }
}
