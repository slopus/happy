import Foundation
import HappyTestSupport
@testable import HappyCore
import HappyWire
import XCTest

/// Documents and todo lists as the tasks they are (`ServerDocument`): what
/// a task says of its content, and kinds and formats made after this app;
/// one made, named and taken away; words never sent once the person lost
/// it; and answers that come after that, which leave nothing on the phone.
final class ServerDocumentTests: XCTestCase {
    /// happy-cluster's tasks and their content, for one person.
    actor Cloud: AgentTransport {
        struct Asked: Equatable { var method: String; var path: String; var body: JSONValue? }
        struct Held {
            var id: String
            var agentId: String
            var name: String?
            var about: JSONValue?
            var draft = false
            var writes = true
            var fields: [String: JSONValue] {
                var agent: [String: JSONValue] = ["id": .string(agentId), "status": .string("idle"), "version": .string("1")]
                var task: [String: JSONValue] = ["id": .string(id), "status": .string("active"), "canEdit": .bool(writes), "ownerUserId": .string("me")]
                if let name { task["name"] = .string(name) }
                if let about { task["about"] = about; agent["about"] = about }
                if draft { task["draft"] = .bool(true) }
                task["agent"] = .object(agent)
                return task
            }
        }
        private(set) var asked: [Asked] = []
        private var held: [String: Held] = [:]
        private var todos: [String: JSONValue] = [:]
        private var content: [String: YDoc] = [:]
        private var seq = 0
        private var online = true
        /// The person's vaults, each with one file; nil: a server without them.
        private var vaults: [String]?
        func setVaults(_ ids: [String]) { vaults = ids }
        private var failing = 0
        private var config = #"{"featureFlags":["documents"],"taskContentKinds":[{"kind":"todo_list","format":1},{"kind":"document","format":1}]}"#
        /// Answers kept back, by their path's end: worked out as they were
        /// asked for, given once let go.
        private var gates: [String: [CheckedContinuation<Void, Never>]] = [:]

        static func about(_ kind: String, _ id: String, format: Int = 1) -> JSONValue { .object(["kind": .string(kind), "id": .string(id), "format": .number(Double(format))]) }

        func hold(_ ref: ServerDocument.Ref, name: String? = "Notes", draft: Bool = false) {
            held[ref.id] = Held(id: "task-" + ref.id, agentId: ref.id, name: name, about: Self.about(ref.kind.wire, ref.id), draft: draft)
        }
        func hold(plain id: String, about: JSONValue? = nil, draft: Bool = false) { held[id] = Held(id: "task-" + id, agentId: id, name: draft ? nil : "Plain", about: about, draft: draft) }
        func drop(_ ref: ServerDocument.Ref) { held[ref.id] = nil }
        /// Taken away by a policy: its content is not found, and its agent says there is one, not for them.
        func shut(_ ref: ServerDocument.Ref) { held[ref.id] = nil; shut.insert(ref.id) }
        private var shut: Set<String> = []
        func setOnline(_ value: Bool) { online = value }
        func setWrites(_ writes: Bool, _ ref: ServerDocument.Ref) { held[ref.id]?.writes = writes }
        func setConfig(_ json: String) { config = json }
        func failNext() { failing += 1 }
        func setContent(_ ref: ServerDocument.Ref, _ base: [UInt8]) throws { let doc = YDoc(clientID: 1); try doc.applyUpdate(base); content[ref.id] = doc }
        func markdown(_ ref: ServerDocument.Ref) -> String { content[ref.id].map { DocumentMarkdown.markdown(DocumentReader.blocks($0)) } ?? "" }
        func sent(_ method: String, _ path: String) -> [Asked] { asked.filter { $0.method == method && $0.path == path } }

        func keepBack(_ end: String) { gates[end] = [] }
        func waiting(_ end: String) -> Int { gates[end]?.count ?? 0 }
        func letGo(_ end: String) { gates.removeValue(forKey: end)?.forEach { $0.resume() } }

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            guard online else { throw URLError(.notConnectedToInternet) }
            let json = try body.map { try JSONValue.decode($0) }
            let route = path.split(separator: "?").first.map(String.init) ?? path
            asked.append(Asked(method: method, path: route, body: json))
            let answer = try answer(method, route, json)
            if let end = gates.keys.first(where: { "\(method) \(route)".hasSuffix($0) }) {
                await withCheckedContinuation { gates[end, default: []].append($0) }
            }
            return answer
        }

        private func answer(_ method: String, _ route: String, _ json: JSONValue?) throws -> HTTP1Response {
            func answer(_ value: JSONValue, _ status: Int = 200) -> HTTP1Response { HTTP1Response(status: status, body: try! JSONEncoder().encode(value)) }
            let missing = answer(.object(["code": .string("not_found")]), 404), refused = answer(.object(["code": .string("forbidden")]), 403)
            let served = #""ready":true,"capabilities":{"taskDrafts":true,"privateTasks":true,"vaultsApi":\#(vaults != nil)}"#
            if route == "/v0/config" { return .init(status: 200, body: Data(config.utf8)) }
            if route == "/v0/health" { return .init(status: 200, body: Data("{\(served)}".utf8)) }
            if route == "/v0/bootstrap/desktop" {
                let tasks = held.values.sorted { $0.id < $1.id }
                return answer(.object(["cursor": .string("c\(events)"), "profile": .object(["userId": .string("me")]), "userSettings": .array([]), "projects": .array([]), "workspaces": .array([]), "bots": .array([]),
                                       "surfaces": .array([]), "health": try JSONValue.decode(Data("{\(served)}".utf8)), "tasks": .array(tasks.map { .object($0.fields) }),
                                       "taskMemberships": .array(tasks.enumerated().map { .object(["taskId": .string($1.id), "orderKey": .string("a\($0)")]) })]))
            }
            if method == "GET", route == "/v0/tasks" { return answer(.object(["tasks": .array(held.values.map { .object($0.fields) }), "memberships": .array(held.values.map { .object(["taskId": .string($0.id), "orderKey": .string("a")]) })])) }
            if route == "/v0/bots" { return answer(.object(["bots": .array([])])) }
            if method == "POST", route == "/v0/tasks" {
                if failing > 0 { failing -= 1; return answer(.object(["error": .string("Try again")]), 500) }
                let id = json?["agent"]?["id"]?.stringValue ?? json?["agentId"]?.stringValue ?? "made"
                let kind = json?["about"]?["kind"]?.stringValue
                if held[id] == nil {
                    held[id] = Held(id: json?["id"]?.stringValue ?? "task-made", agentId: id, name: json?["name"]?.stringValue, about: kind.map { Self.about($0, id) }, draft: json?["draft"]?.boolValue == true)
                }
                return answer(.object(["task": .object(held[id]!.fields)]), 201)
            }
            let parts = route.split(separator: "/").map(String.init)
            if let vaults, method == "GET", parts[1] == "vaults" {
                if parts.count == 2 { return answer(.object(["vaults": .array(vaults.map { .object(["id": .string($0), "name": .string("Designs"), "access": .string("write")]) })])) }
                guard vaults.contains(parts[2]) else { return refused }
                guard parts.last == "items" else { return missing }
                let file = #"{"id":"f1","vaultId":"\#(parts[2])","parentId":null,"name":"design.md","kind":"file","latestVersion":1,"size":4,"sha256":"a","mediaType":"text/markdown","artifact":null,"createdAt":1,"createdBy":{"userId":null,"agentId":null},"updatedAt":1,"updatedBy":{"userId":null,"agentId":null},"deletedAt":null,"version":"a"}"#
                return answer(.object(["items": .array([try JSONValue.decode(Data(file.utf8))]), "nextPageCursor": .null]))
            }
            if method == "GET", parts.count == 3, parts[1] == "agents", shut.contains(parts[2]) { return answer(.object(["code": .string("no_access")]), 403) }
            guard parts.count >= 3, let task = held[parts[2]] else { return missing }
            if parts[1] == "agents", parts.last == "bootstrap" { return answer(.object(["agent": task.fields["agent"]!, "pending": .array([]), "slashCommands": .array([]), "cursor": .string("c\(events)")])) }
            if parts[1] == "agents", parts.last == "messages" { return answer(.object(["runs": .array([]), "hasMore": .bool(false)])) }
            if parts[1] == "agents" { return parts.count == 3 ? answer(.object(["agent": task.fields["agent"]!])) : missing }
            guard let kind = ServerDocument.Kind.allCases.first(where: { $0.entry.path == parts[1] }), task.about?["kind"]?.stringValue == kind.wire else { return missing }
            let key = parts[2]
            switch (method, parts.dropFirst(3).joined(separator: "/")) {
            case ("GET", "state"):
                guard let doc = content[key] else { return missing }
                return answer(.object(["seq": .number(Double(seq)), "update": .string(Data(doc.encodeStateAsUpdate(since: [:])).base64EncodedString()),
                                       "stateVector": .string(Data(YDoc.encodeStateVector(doc.stateVector())).base64EncodedString())]))
            case ("POST", "updates"):
                guard task.writes else { return refused }
                try content[key]?.applyUpdate(Array(Data(base64Encoded: json!["update"]!.stringValue!)!))
                seq += 1
                return answer(.object(["seq": .number(Double(seq))]))
            case ("POST", "subscribe"), ("POST", "unsubscribe"), ("POST", "presence"): return answer(.object(["seq": .number(Double(seq))]))
            case ("GET", "todos"): return answer(.object(["todos": .array(Array(todos.values))]))
            case ("POST", "todos"):
                guard task.writes else { return refused }
                let id = json?["id"]?.stringValue ?? ""
                todos[id] = Self.todo(id, key, json?["text"]?.stringValue ?? "")
                return answer(.object(["todo": todos[id]!]), 201)
            case ("GET", let rest) where rest.hasPrefix("todos/"):
                guard let todo = todos[parts[4]] else { return missing }
                return answer(.object(["todo": todo]))
            default: return missing
            }
        }

        static func todo(_ id: String, _ list: String, _ text: String, version: String = "v1") -> JSONValue {
            .object(["id": .string(id), "todoListId": .string(list), "text": .string(text), "status": .string("active"), "orderKey": .string("a0"),
                     "createdAt": .number(1), "updatedAt": .number(1), "version": .string(version)])
        }
        func seed(_ list: ServerDocument.Ref, _ text: String) { todos["t1"] = Self.todo("t1", list.id, text) }

        private var stream: AsyncThrowingStream<Data, Error>.Continuation?
        private var events = 1
        func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream {
            let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
            stream = continuation
            continuation.yield(Data("event: hello\ndata: {\"cursor\":\"c1\",\"streamId\":\"s1\",\"resumed\":true,\"gap\":false,\"daemonId\":\"d1\"}\n\n".utf8))
            return .init(status: 200, body: body)
        }
        func emit(_ type: String, _ payload: [String: JSONValue] = [:]) throws {
            events += 1
            let event = JSONValue.object(["cursor": .string("c\(events)"), "type": .string(type), "occurredAt": .number(9), "payload": .object(payload)])
            stream?.yield(Data("id: c\(events)\nevent: message\ndata: ".utf8) + (try JSONEncoder().encode(event)) + Data("\n\n".utf8))
        }

        func browserConnection() async throws -> any BrowserStream { throw PairingError.unavailable }
        func close() async {}
    }

    private actor Told {
        private(set) var edits: [UnsavedEdits] = []
        func hear(_ more: UnsavedEdits) { edits.append(more) }
    }

    private static let notes = ServerDocument.Ref(.document, "doc1")
    private static let groceries = ServerDocument.Ref(.todoList, "list1")

    // MARK: What a task has

    private static let odd = [#"{"kind":"whiteboard","id":"a1","format":1}"#, #"{"kind":"document","id":"a1","format":2}"#, #"{"kind":"todo_list","id":"a1","format":99}"#,
                              #"{"kind":"document","id":"a1"}"#, #"{"kind":"document","id":"a1","format":"1"}"#, #"{"kind":7,"id":[],"format":null}"#, #""document""#, "[]", "3", "{}"]

    func testAKnownKindInItsFormatIsRead() throws {
        for ref in [Self.notes, Self.groceries] {
            let agent = try JSONDecoder().decode(AgentWire.Agent.self, from: Data(#"{"id":"\#(ref.id)","status":"idle","version":"1","about":{"kind":"\#(ref.kind.wire)","id":"\#(ref.id)","format":1}}"#.utf8))
            XCTAssertEqual(agent.about?.document, ref)
            XCTAssertEqual(agent.applying(["status": .string("working")], version: "2")?.about?.document, ref, "a change to the agent keeps it")
        }
        XCTAssertNil(try JSONDecoder().decode(AgentWire.Agent.self, from: Data(#"{"id":"a","status":"idle","about":null}"#.utf8)).about)
    }

    /// Kinds and formats made after this app: the task is a plain one, and
    /// neither it nor the list it is in fails to be read.
    func testAnUnknownKindOrFormatIsThePlainTaskItIs() throws {
        for odd in Self.odd {
            let bootstrap = #"{"cursor":"c1","projects":[],"workspaces":[],"bots":[],"tasks":[{"id":"t1","name":"Plan","status":"active","about":\#(odd),"agent":{"id":"a1","status":"idle","about":\#(odd)}},{"id":"t2","name":"Mine","status":"active","agent":{"id":"a2","status":"idle"}}],"taskMemberships":[{"taskId":"t1","orderKey":"a"},{"taskId":"t2","orderKey":"b"}]}"#
            var desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(bootstrap.utf8))
            XCTAssertEqual(desktop.tasks?.map(\.id), ["t1", "t2"], odd)
            let row = try XCTUnwrap(SidebarRows.make(desktop, settings: [:], shown: Set(ServerDocument.Kind.allCases)).first { $0.agentId == "a1" }, odd)
            XCTAssertNil(row.about, odd)
            XCTAssertEqual(row.label, "Plan", odd)
            let plain = try XCTUnwrap(SidebarRows.make(desktop, settings: [:], shown: Set(ServerDocument.Kind.allCases)).first { $0.agentId == "a2" })
            XCTAssertEqual(row.targetKind, plain.targetKind, odd)
            // Not joined, and found by its name.
            desktop.taskMemberships = []
            let unjoined = SidebarRows.unjoinedTasks(desktop, shown: Set(ServerDocument.Kind.allCases))
            XCTAssertEqual(Set(unjoined.compactMap(\.agentId)), ["a1", "a2"], odd)
            XCTAssertTrue(unjoined.allSatisfy { $0.about == nil }, odd)
            // Kept on the phone and read again, it is still there.
            let kept = try JSONDecoder().decode(DesktopSnapshot.self, from: JSONEncoder().encode(desktop))
            XCTAssertEqual(kept.tasks?.count, 2, odd)
            // As search answers it.
            let result = try JSONDecoder().decode(Search.Result.self, from: Data(#"{"type":"task","key":"task:t1","rank":1,"id":"t1","agentId":"a1","title":"Plan","about":\#(odd)}"#.utf8))
            let shown = try XCTUnwrap(Search.shown(result, names: .init(v2: true, kinds: Set(ServerDocument.Kind.allCases))), odd)
            XCTAssertEqual(shown.opens, .conversation(agentId: "a1", title: "Plan"), odd)
            XCTAssertEqual(shown.glyph, "agents", odd)
        }
    }

    func testAnEventThatMakesOneOfAnUnknownKindKeepsTheTaskPlain() throws {
        for odd in Self.odd + [#"{"kind":"document","id":"a1","format":1}"#] {
            var desktop = try JSONDecoder().decode(DesktopSnapshot.self, from: Data(#"{"cursor":"c1","projects":[],"workspaces":[],"bots":[],"tasks":[{"id":"t1","name":"Plan","status":"active","agent":{"id":"a1","status":"idle"}}],"taskMemberships":[{"taskId":"t1","orderKey":"a"}]}"#.utf8))
            let event = try JSONValue.decode(Data(#"{"type":"task.updated","payload":{"taskId":"t1","version":"2","changes":{"about":\#(odd)}}}"#.utf8))
            _ = HomeEvent.apply(event, to: &desktop)
            let known = odd.contains(#""document","id":"a1","format":1"#)
            XCTAssertEqual(desktop.tasks?.first?.document, known ? .init(.document, "a1") : nil, odd)
            XCTAssertEqual(SidebarRows.make(desktop, settings: [:], shown: Set(ServerDocument.Kind.allCases)).first { $0.agentId == "a1" }?.label, "Plan", odd)
        }
    }

    func testASearchResultSaysWhatItIsOnlyWithTheFlag() throws {
        let result = try JSONDecoder().decode(Search.Result.self, from: Data(#"{"type":"task","key":"task:t1","rank":1,"id":"t1","agentId":"list1","title":"New Task","about":{"kind":"todo_list","id":"list1","format":1}}"#.utf8))
        let shown = try XCTUnwrap(Search.shown(result, names: .init(v2: true, kinds: Set(ServerDocument.Kind.allCases))))
        XCTAssertEqual(shown.title, ServerDocument.Kind.todoList.untitled)
        XCTAssertEqual(shown.detail, ServerDocument.Kind.todoList.label)
        XCTAssertEqual(shown.glyph, ServerDocument.Kind.todoList.glyph)
        XCTAssertEqual(try XCTUnwrap(Search.shown(result, names: .init(v2: true))).glyph, "agents")
    }

    // MARK: What the server offers

    func testOfferedAreTheKindsBothKnowInTheServersOrder() throws {
        func offer(_ json: String) throws -> ServerDocument.Offer { ServerDocument.Offer(config: try JSONValue.decode(Data(json.utf8))) }
        let kinds = #""taskContentKinds":[{"kind":"keynote","format":1},{"kind":"todo_list","format":1},{"kind":"document","format":2},{"kind":"document","format":1},{"kind":"todo_list","format":1},"odd",null]"#
        XCTAssertEqual(try offer("{\"featureFlags\":[\"documents\"],\(kinds)}"), .init(shown: [.document, .todoList], kinds: [.todoList, .document]))
        XCTAssertEqual(try offer("{\"featureFlags\":[\"projects\"],\(kinds)}"), .init(shown: []), "off, none is made")
        XCTAssertEqual(try offer(#"{"featureFlags":["documents"]}"#), .init(shown: [.document, .todoList]), "on, and none named: they open, and none is made")
        XCTAssertEqual(ServerDocument.Offer(config: nil), .init(shown: []))
        let kept = try offer("{\"featureFlags\":[\"documents\"],\(kinds)}")
        XCTAssertEqual(ServerDocument.Offer(config: kept.kept), kept, "as the phone keeps it")
    }

    func testKeysTellContentFromArtifacts() {
        for ref in [Self.notes, Self.groceries] { XCTAssertEqual(ServerDocument.Ref(ref.key), ref) }
        for other in ["doc1", "artifact:doc1", "document:", ":doc1"] { XCTAssertNil(ServerDocument.Ref(other), other) }
    }

    // MARK: Making one

    func testOneIsMadeUnnamedAndAskedForAgainWithTheSameNames() async throws {
        let cloud = Cloud(), client = AgentClient(transport: cloud, token: "t"), identity = Identity.make()
        await cloud.failNext()
        do { _ = try await client.makeDocument(.todoList, identity, mutationId: "m1"); XCTFail("made") } catch {}
        let made = try await client.makeDocument(.todoList, identity, mutationId: "m1")
        XCTAssertEqual(made.ref.kind, .todoList)
        let sent = await cloud.sent("POST", "/v0/tasks").compactMap(\.body)
        XCTAssertEqual(sent.count, 2)
        XCTAssertEqual(sent[0], sent[1], "the same request")
        XCTAssertEqual(sent[0]["about"], .object(["kind": .string("todo_list")]))
        XCTAssertEqual(sent[0]["draft"], .bool(true))
        XCTAssertNil(sent[0]["name"]?.stringValue, "its placeholder is never sent as its name")
        XCTAssertFalse("\(sent[0])".contains(ServerDocument.Kind.todoList.untitled))
    }

    // MARK: Its name

    func testATitleOnlyFocusedTakesTheNewNameAndSavesNothing() {
        var typing = TitleTyping(name: "")
        XCTAssertEqual(typing.heard("Offsite ideas"), "Offsite ideas")
        XCTAssertNil(typing.heard("Offsite ideas"), "nothing new to show")
        XCTAssertNil(typing.ended(with: "Offsite ideas"))
        XCTAssertNil(TitleTyping(name: "").ended(with: ""), "left untouched")
        XCTAssertNil(TitleTyping(name: "").ended(with: ServerDocument.Kind.document.untitled), "nothing was typed")
    }

    func testWhatIsTypedWinsOverANameThatComesMeanwhile() {
        var typing = TitleTyping(name: "")
        typing.edited()
        XCTAssertNil(typing.heard("Made by the server"))
        XCTAssertEqual(typing.ended(with: " My plan \n"), "My plan")
        XCTAssertNil(typing.ended(with: "Made by the server"), "it is called that already")
        XCTAssertNil(typing.ended(with: "   "), "an emptied field gives no name")
    }

    func testATypedTitleIsOneLineTheServerTakes() {
        XCTAssertEqual(ServerDocument.title("A\u{7}\tb\nc"), "A b c")
        XCTAssertEqual(ServerDocument.title(String(repeating: "\u{1F469}", count: 400))?.unicodeScalars.count, ServerDocument.titleLimit)
        XCTAssertNil(ServerDocument.title(" \n "))
    }

    // MARK: A screen on one

    private func home(_ row: Row?, on: Bool = true, lost: Set<String> = []) -> HomeSnapshot {
        var home = HomeSnapshot()
        home.loaded = true
        home.documents = .init(shown: on ? Set(ServerDocument.Kind.allCases) : [])
        home.unjoinedTasks = row.map { [$0] } ?? []
        home.lostContent = lost
        return home
    }

    private func row(_ label: String, canEdit: Bool = true, placeholder: Bool = false) -> Row {
        var row = Row(id: "r", nodeId: "r", kind: .space, label: label, targetKind: "task")
        (row.agentId, row.targetId, row.about, row.canEdit, row.isPlaceholder) = ("doc1", "task-doc1", Self.notes, canEdit, placeholder)
        return row
    }

    func testAScreenFollowsItsTask() {
        var screen = ServerDocumentFollowing(Self.notes)
        XCTAssertNil(screen.edits, "not known yet")
        XCTAssertFalse(screen.heard(home(row("Untitled document", placeholder: true))))
        XCTAssertEqual(screen.name, "", "a placeholder is no name")
        XCTAssertEqual(screen.edits, true)
        _ = screen.heard(home(row("Plan", canEdit: false)))
        XCTAssertEqual(screen.name, "Plan")
        XCTAssertEqual(screen.edits, false)
        XCTAssertTrue(screen.heard(home(nil)), "home no longer lists it: the server is asked")
        XCTAssertFalse(screen.gone, "and until it answers, it stays")
        XCTAssertFalse(screen.heard(home(nil, lost: ["doc1"])))
        XCTAssertTrue(screen.gone)
        XCTAssertEqual(screen.edits, false)
    }

    func testOneMadeJustNowIsThePersonsToWriteBeforeHomeListsIt() {
        var screen = ServerDocumentFollowing(Self.notes, made: true)
        XCTAssertFalse(screen.heard(home(nil)), "newer than home: nothing to ask")
        XCTAssertEqual(screen.edits, true)
    }

    func testWithTheFlagOffNothingOpensAsContent() {
        XCTAssertEqual(home(nil).shows(Self.notes), Self.notes)
        XCTAssertNil(home(nil, on: false).shows(Self.notes))
        XCTAssertNil(HomeSnapshot().shows(Self.notes), "nor before the flag is known")
    }

    func testAReaderIsOfferedNothingThatEdits() {
        let changing = [L.native_serverDocuments_askProofread, L.native_serverDocuments_askContinue, L.native_serverDocuments_askSplit, L.native_serverDocuments_askGroup]
        for kind in ServerDocument.Kind.allCases {
            let edits = kind.chatSuggestions(edits: true), reads = kind.chatSuggestions(edits: false)
            XCTAssertTrue((2...3).contains(edits.count) && (2...3).contains(reads.count))
            XCTAssertNotEqual(kind.chatLine(edits: true), kind.chatLine(edits: false))
            XCTAssertTrue(Set(reads).isDisjoint(with: changing))
        }
    }

    // MARK: Heard from the server

    private func running(_ cloud: Cloud, directory: URL? = nil) async -> SyncEngine {
        let engine = SyncEngine(client: AgentClient(transport: cloud, token: "t", signsIn: true, cluster: true), directory: directory, cloud: true, connectionID: "server-documents")
        await engine.start()
        return engine
    }

    private func home(of engine: SyncEngine) async -> HomeSnapshot? {
        for await home in await engine.snapshots() { return home }
        return nil
    }

    private func soon(_ why: String, file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async {
        let met = await DocumentSyncTests.eventually(.seconds(12), condition)
        XCTAssertTrue(met, why, file: file, line: line)
    }

    private func event(_ ref: ServerDocument.Ref, _ changes: [String: JSONValue], version: Int) -> [String: JSONValue] {
        ["taskId": .string("task-" + ref.id), "version": .string("\(version)"), "changes": .object(changes)]
    }

    func testTheNameTheServerGivesComesLive() async throws {
        let cloud = Cloud()
        await cloud.hold(Self.notes, name: "New Task", draft: true)
        let engine = await running(cloud)
        await soon("its row, unnamed") {
            let row = await self.home(of: engine)?.content("doc1")
            return row?.label == ServerDocument.Kind.document.untitled && row?.isPlaceholder == true && row?.mark == .glyph("doc")
        }
        try await cloud.emit("task.updated", event(Self.notes, ["name": .string("Offsite ideas"), "draft": .bool(false)], version: 2))
        await soon("its name") {
            let row = await self.home(of: engine)?.content("doc1")
            return row?.label == "Offsite ideas" && row?.isPlaceholder == false && row?.isDraft == false
        }
        await engine.stop()
    }

    func testATaskBecomesOneLiveAndIsPlainWithTheFlagOff() async throws {
        for on in [true, false] {
            let cloud = Cloud()
            await cloud.hold(plain: "doc1")
            if !on { await cloud.setConfig(#"{"featureFlags":[]}"#) }
            let engine = await running(cloud)
            await soon("the task") {
                guard let home = await self.home(of: engine) else { return false }
                return home.documents?.shown.isEmpty == !on && home.allRows.contains { $0.agentId == "doc1" }
            }
            let before = await home(of: engine)?.content("doc1")
            XCTAssertNil(before)
            try await cloud.emit("task.updated", event(Self.notes, ["about": Cloud.about("document", "doc1"), "name": .string("Now a document")], version: 2))
            await soon("the change") { await self.home(of: engine)?.allRows.first { $0.agentId == "doc1" }?.label == "Now a document" }
            let row = await home(of: engine)?.allRows.first { $0.agentId == "doc1" }
            XCTAssertEqual(row?.about, on ? Self.notes : nil)
            XCTAssertEqual(row?.targetId, "task-doc1", "the same task")
            await engine.stop()
        }
    }

    func testTheConversationSaysItBecameOneWhileItIsOpen() async throws {
        let cloud = Cloud()
        await cloud.hold(plain: "doc1")
        let engine = await running(cloud)
        let conversation = Conversation(client: engine.client, store: engine.spaces, agentId: "doc1")
        let (loaded, load) = AsyncStream<Void>.makeStream()
        let abouts = Task { () -> [ServerDocument.Ref?] in
            var heard: [ServerDocument.Ref?] = []
            for await snapshot in conversation.updates {
                guard snapshot.loaded else { continue }
                load.finish()
                if heard.last != .some(snapshot.about) { heard.append(snapshot.about) }
                if snapshot.about != nil { break }
            }
            return heard
        }
        await conversation.start()
        await conversation.setVisible(true)
        for await _ in loaded {}
        for (kind, format, version) in [("whiteboard", 1, 2), ("document", 2, 3), ("document", 1, 4)] {
            try await cloud.emit("agent.updated", ["agentId": .string("doc1"), "version": .string("\(version)"), "changes": .object(["about": Cloud.about(kind, "doc1", format: format)])])
        }
        let limit = Task { try? await Task.sleep(for: .seconds(10)); abouts.cancel() }
        let heard = await abouts.value
        limit.cancel()
        XCTAssertEqual(heard, [nil, Self.notes], "a kind or a format it doesn't know leaves it a conversation")
        await conversation.stop()
        await engine.stop()
    }

    func testAnEmptyDocumentDraftIsNeverReopenedAsNewWork() async throws {
        let cloud = Cloud()
        await cloud.hold(Self.notes, name: nil, draft: true)
        await cloud.hold(plain: "odd", about: Cloud.about("whiteboard", "odd"), draft: true)
        await cloud.hold(plain: "work", draft: true)
        let engine = await running(cloud)
        await soon("all three drafts") { await self.home(of: engine)?.allRows.filter(\.isDraft).count == 3 }
        try await cloud.emit("task.updated", ["taskId": .string("task-work"), "version": .string("2"), "changes": .object([:])])
        await soon("the store has read them") { await engine.spaces.newTask(openingDraft: "task-work") != nil }
        let document = await engine.spaces.newTask(openingDraft: "task-doc1"), odd = await engine.spaces.newTask(openingDraft: "task-odd")
        XCTAssertNil(document)
        XCTAssertNil(odd, "nor one of a kind made after this app")
        await engine.stop()
    }

    // MARK: Taken away

    /// Everything that may take it out of reach, and what is left after.
    func testOneTakenAwayLeavesNothingOnThePhone() async throws {
        let ways: [(String, [String: JSONValue])] = [
            ("task.removed", ["taskId": .string("task-doc1")]), ("task.deleted", ["taskId": .string("task-doc1")]),
            ("task.updated", ["taskId": .string("task-doc1"), "version": .string("9"), "changes": .object(["private": .bool(true)])]),
            ("task.left", ["membership": .object(["taskId": .string("task-doc1"), "userId": .string("me")])]), ("policies.changed", [:]), ("team.updated", [:]),
        ]
        for (type, payload) in ways {
            let cloud = Cloud(), directory = scratch(), key = "conversation:doc1"
            await cloud.hold(Self.notes)
            try await cloud.setContent(Self.notes, DocumentSyncTests.base)
            let engine = await running(cloud, directory: directory)
            await soon("listed") { await self.home(of: engine)?.content("doc1") != nil }
            await engine.contentOpened(Self.notes)
            let sync = await engine.documents.document(Self.notes.key)
            let opening = await sync.start()
            XCTAssertEqual(opening, .ready)
            let owner = SyncStorage.ConversationOwner()
            try await engine.claimConversation(key, owner: owner)
            let kept = try await engine.keepConversation(key, value: Data("\"secret\"".utf8), owner: owner)
            XCTAssertTrue(kept)
            let keep = DocumentKeep(directory: DocumentKeep.directory(offline: directory, artifactId: Self.notes.key))
            XCTAssertTrue(keep.exists)

            await cloud.drop(Self.notes)
            try await cloud.emit(type, payload)
            await soon("\(type): said to be lost") { await self.home(of: engine)?.lostContent == ["doc1"] }
            await soon("\(type): the conversation is gone") { ((try? await engine.keptConversation(key)) ?? nil) == nil }
            await soon("\(type): and the document") { !keep.exists }
            let listed = await home(of: engine)?.content("doc1")
            XCTAssertNil(listed, type)
            let again = try await engine.keepConversation(key, value: Data("\"secret\"".utf8), owner: owner)
            XCTAssertFalse(again, "\(type): the chat still open writes nothing back")
            await engine.stop()
        }
    }

    /// The policies, with home read a moment ago: soon all the same, for both kinds.
    func testOneAPolicyTakesAwayIsLostSoon() async throws {
        for ref in [Self.notes, Self.groceries] {
            let cloud = Cloud(), directory = scratch()
            await cloud.hold(ref)
            try await cloud.setContent(ref, DocumentSyncTests.base)
            let engine = await running(cloud, directory: directory)
            await soon("listed") { await self.home(of: engine)?.content(ref.id) != nil }
            await engine.contentOpened(ref)
            // News that waits its turn, as a working agent's does.
            try await cloud.emit("task.reordered", [:])
            await cloud.shut(ref)
            let start = ContinuousClock.now
            try await cloud.emit("policies.changed", [:])
            await soon("lost") { await self.home(of: engine)?.lostContent == [ref.id] }
            XCTAssertLessThan(ContinuousClock.now - start, .seconds(4), "not home's ordinary ten seconds")
            await engine.stop()
        }
    }

    /// One policy's news may take away a document, a vault or both: each
    /// goes whole, and the other stays as it was.
    func testAVaultAndADocumentAreEachLostOnTheirOwn() async throws {
        for (losesDocument, losesVault) in [(true, false), (false, true), (true, true)] {
            let cloud = Cloud(), directory = scratch(), why = "document \(losesDocument), vault \(losesVault)"
            await cloud.hold(Self.notes)
            await cloud.setVaults(["v1"])
            try await cloud.setContent(Self.notes, DocumentSyncTests.base)
            let engine = await running(cloud, directory: directory)
            await soon("listed") { await self.home(of: engine)?.content("doc1") != nil }
            await engine.contentOpened(Self.notes)
            let sync = await engine.documents.document(Self.notes.key)
            let opening = await sync.start()
            XCTAssertEqual(opening, .ready)
            let keep = DocumentKeep(directory: DocumentKeep.directory(offline: directory, artifactId: Self.notes.key))
            XCTAssertTrue(keep.exists)
            let library = engine.vaults, folder = VaultLibrary.resource("v1", folder: nil)
            func root() async -> VaultFolderState? {
                for await state in await library.states("v1", folder: nil) { return state }
                return nil
            }
            func keptFolder() async -> Bool { ((try? await engine.cachedResource(folder)) ?? nil) != nil }
            func listsVault() async -> Bool { ((try? await engine.listedVaults()) ?? nil)?.map(\.id) == ["v1"] }
            await soon("\(why): the vaults are read") { await listsVault() }
            await soon("\(why): its folder is open") { await root()?.entries.map(\.id) == ["f1"] }
            await soon("\(why): and kept") { await keptFolder() }
            // A picture of each opened, one read whole and one stopped half
            // way, and a chat's of another task.
            let media = try MediaLibrary(namespace: "lost-\(UUID().uuidString)", directory: XCTUnwrap(engine.media).directory)
            let (ofVault, halfOfVault) = ("vault/v1/f1/1/cat.png", "vault/v1/f2/1/long.mp4")
            let (ofDocument, elsewhere) = (Media.attachmentResource(agentId: "doc1", id: "a1"), Media.attachmentResource(agentId: "other", id: "a2"))
            for id in [ofVault, ofDocument, elsewhere] { try media.store.keep(id, data: Data("cat".utf8)) }
            try media.store.partial(halfOfVault).setTotal(6)
            try media.store.partial(halfOfVault).write(Data("cat".utf8), at: 0)
            func bytes(_ id: String) -> Bool {
                let file = media.store.completeURL(id)
                return ["", ".part", ".part.meta"].contains { FileManager.default.fileExists(atPath: file.path + $0) }
            }

            if losesDocument { await cloud.shut(Self.notes) }
            if losesVault { await cloud.setVaults([]) }
            let asked = await cloud.sent("GET", "/v0/vaults").count, read = await cloud.sent("GET", "/v0/bootstrap/desktop").count
            for _ in 0..<3 { try await cloud.emit("policies.changed", [:]) }
            await soon("\(why): both are looked at") {
                let vaults = await cloud.sent("GET", "/v0/vaults").count, home = await cloud.sent("GET", "/v0/bootstrap/desktop").count
                return vaults > asked && home > read
            }
            if losesDocument {
                await soon("\(why): the document is lost") { await self.home(of: engine)?.lostContent == ["doc1"] }
                await soon("\(why): and off the phone") { !keep.exists }
            }
            if losesVault {
                await soon("\(why): the vault isn't there") { await root()?.status == .missing }
                await soon("\(why): and off the phone") { await !keptFolder() }
            }
            try await Task.sleep(for: .seconds(1))
            let lost = await home(of: engine)?.lostContent, document = await home(of: engine)?.content("doc1") != nil
            XCTAssertEqual(lost, losesDocument ? ["doc1"] : [], why)
            XCTAssertEqual(document, !losesDocument, why)
            XCTAssertEqual(keep.exists, !losesDocument, why)
            let state = await root(), held = await keptFolder(), listed = await listsVault()
            XCTAssertEqual(state?.status, losesVault ? .missing : .ready, why)
            XCTAssertEqual(state?.entries.map(\.id), losesVault ? [] : ["f1"], why)
            XCTAssertEqual(held, !losesVault, why)
            XCTAssertEqual(listed, !losesVault, why)
            XCTAssertEqual([ofVault, halfOfVault, ofDocument, elsewhere].map(bytes), [!losesVault, !losesVault, !losesDocument, true], why)
            await engine.stop()
        }
    }

    /// Opened from a link while home doesn't list it, and asked about once
    /// already: the event that takes it away names a task unknown here.
    func testOneHomeNeverListedIsLostToo() async throws {
        let cloud = Cloud(), directory = scratch()
        await cloud.hold(Self.groceries)
        let engine = await running(cloud, directory: directory)
        await soon("home") { await self.home(of: engine)?.content("list1") != nil }
        // Held after home was read, so home doesn't have it.
        await cloud.hold(Self.notes)
        try await cloud.setContent(Self.notes, DocumentSyncTests.base)
        await engine.contentOpened(Self.notes)
        let sync = await engine.documents.document(Self.notes.key)
        let opening = await sync.start()
        XCTAssertEqual(opening, .ready)
        await engine.checkContent(Self.notes)
        await soon("asked: still readable") { await !cloud.sent("GET", "/v0/agents/doc1").isEmpty }
        try await Task.sleep(for: .milliseconds(200))
        let listed = await home(of: engine)?.content("doc1")
        XCTAssertNil(listed)
        await cloud.drop(Self.notes)
        try await cloud.emit("task.removed", ["taskId": .string("task-doc1")])
        await soon("said to be lost") { await self.home(of: engine)?.lostContent == ["doc1"] }
        let keep = DocumentKeep(directory: DocumentKeep.directory(offline: directory, artifactId: Self.notes.key))
        await soon("and gone") { !keep.exists }
        await engine.stop()
    }

    /// Archived, or left by a person who may still read it: home doesn't
    /// list it, and the server still has it.
    func testOneStillReadableStays() async throws {
        let cloud = Cloud(), directory = scratch()
        await cloud.hold(Self.notes)
        try await cloud.setContent(Self.notes, DocumentSyncTests.base)
        let engine = await running(cloud, directory: directory)
        await soon("listed") { await self.home(of: engine)?.content("doc1") != nil }
        await engine.contentOpened(Self.notes)
        let sync = await engine.documents.document(Self.notes.key)
        _ = await sync.start()
        let before = await cloud.sent("GET", "/v0/agents/doc1").count
        try await cloud.emit("task.left", ["membership": .object(["taskId": .string("task-doc1"), "userId": .string("me")])])
        await soon("asked") { await cloud.sent("GET", "/v0/agents/doc1").count > before }
        try await Task.sleep(for: .milliseconds(200))
        let lost = await home(of: engine)?.lostContent
        XCTAssertEqual(lost, [])
        XCTAssertTrue(DocumentKeep(directory: DocumentKeep.directory(offline: directory, artifactId: Self.notes.key)).exists)
        await engine.stop()
    }

    private func keeps(_ engine: SyncEngine, _ words: String) async -> Bool {
        let data = (try? await engine.keptConversation(TodoLibrary.resource(Self.groceries.key))) ?? nil
        return data.map { String(decoding: $0, as: UTF8.self).contains(words) } == true
    }

    /// Lost while the app was closed: found out as it starts.
    func testOneLostWhileTheAppWasClosedGoesAtTheNextLaunch() async throws {
        let cloud = Cloud(), directory = scratch()
        await cloud.hold(Self.groceries)
        await cloud.seed(Self.groceries, "Secret milk")
        let first = await running(cloud, directory: directory)
        await soon("listed") { await self.home(of: first)?.content("list1") != nil }
        await first.contentOpened(Self.groceries)
        let states = await first.todos.states(Self.groceries.key)
        for await state in states where state.active.map(\.text) == ["Secret milk"] { break }
        await soon("kept") { await self.keeps(first, "Secret milk") }
        await first.stop()
        await cloud.drop(Self.groceries)
        let second = await running(cloud, directory: directory)
        await soon("gone from the phone") { await !self.keeps(second, "Secret milk") }
        await second.stop()
    }

    // MARK: Answers that come too late

    private func todoLibrary(_ cloud: Cloud, _ keep: MemoryTodoKeep, events: AsyncStream<Store.ConversationEvent> = AsyncStream { _ in }) -> (TodoLibrary, IntentOutbox) {
        let delivery = TodoDelivery()
        let outbox = IntentOutbox(storage: MemoryIntentStorage(), deliver: { try await delivery.deliver($0) })
        let library = TodoLibrary(routes: AgentClient(transport: cloud, token: "t"), outbox: outbox, keep: keep, events: { events })
        delivery.library = library
        return (library, outbox)
    }

    private func nothing(_ keep: MemoryTodoKeep, _ library: TodoLibrary, _ words: String, file: StaticString = #filePath, line: UInt = #line) async {
        try? await Task.sleep(for: .milliseconds(200))
        let values = await keep.values
        XCTAssertFalse("\(values)".contains(words), "kept again", file: file, line: line)
        let left = await library.outstanding([Self.groceries.key])
        XCTAssertEqual(left[Self.groceries.key] ?? 0, 0, "held again", file: file, line: line)
    }

    func testAListReadUnderWayIsNotKeptOnceItWasLost() async throws {
        let cloud = Cloud(), keep = MemoryTodoKeep()
        await cloud.hold(Self.groceries)
        await cloud.seed(Self.groceries, "Secret")
        await cloud.keepBack("GET /v0/todo-lists/list1/todos")
        let (library, _) = todoLibrary(cloud, keep)
        let states = await library.states(Self.groceries.key)
        await soon("asked") { await cloud.waiting("GET /v0/todo-lists/list1/todos") == 2 }
        await cloud.drop(Self.groceries)
        await library.lost(Self.groceries.key)
        await cloud.letGo("GET /v0/todo-lists/list1/todos")
        await nothing(keep, library, "Secret")
        for await state in states { XCTAssertEqual(state.active, []); break }
    }

    func testATodoReadUnderWayIsNotKeptOnceTheListWasLost() async throws {
        let cloud = Cloud(), keep = MemoryTodoKeep()
        await cloud.hold(Self.groceries)
        await cloud.seed(Self.groceries, "Milk")
        let (events, heard) = AsyncStream<Store.ConversationEvent>.makeStream()
        let (library, _) = todoLibrary(cloud, keep, events: events)
        let states = await library.states(Self.groceries.key)
        for await state in states where state.active.map(\.text) == ["Milk"] { break }
        await cloud.seed(Self.groceries, "Secret")
        await cloud.keepBack("todos/t1")
        // A change without its todo is read.
        heard.yield(.event(.object(["type": .string("todoList.todo.updated"), "payload": .object(["todoListId": .string("list1"), "todoId": .string("t1"), "version": .string("v2"), "changes": .object([:])])])))
        await soon("asked") { await cloud.waiting("todos/t1") == 1 }
        await library.lost(Self.groceries.key)
        await cloud.letGo("todos/t1")
        await nothing(keep, library, "Secret")
    }

    func testATodoBeingSavedIsNotKeptOnceTheListWasLost() async throws {
        let cloud = Cloud(), keep = MemoryTodoKeep()
        await cloud.hold(Self.groceries)
        let (library, outbox) = todoLibrary(cloud, keep)
        _ = await library.states(Self.groceries.key)
        await cloud.keepBack("POST /v0/todo-lists/list1/todos")
        await outbox.setOnline(true)
        await library.add(Self.groceries.key, text: "Secret")
        await soon("sent") { await cloud.waiting("POST /v0/todo-lists/list1/todos") == 1 }
        await cloud.drop(Self.groceries)
        await library.lost(Self.groceries.key)
        await cloud.letGo("POST /v0/todo-lists/list1/todos")
        await soon("nothing is left to send") { await outbox.pending().isEmpty }
        await nothing(keep, library, "Secret")
    }

    /// The write itself under way as it is lost: what it wrote goes again.
    func testAListBeingWrittenIsWipedOnceItWasLost() async throws {
        actor SlowKeep: TodoKeep {
            private(set) var values: [String: JSONValue] = [:]
            private var waiting: CheckedContinuation<Void, Never>?
            var isWriting: Bool { waiting != nil }
            func letGo() { waiting?.resume(); waiting = nil }
            func read(_ key: String) async -> JSONValue? { values[key] }
            func write(_ key: String, _ value: JSONValue) async {
                if "\(value)".contains("Secret") { await withCheckedContinuation { waiting = $0 } }
                values[key] = value
            }
        }
        let cloud = Cloud(), keep = SlowKeep()
        await cloud.hold(Self.groceries)
        await cloud.seed(Self.groceries, "Secret")
        let library = TodoLibrary(routes: AgentClient(transport: cloud, token: "t"), outbox: IntentOutbox(storage: MemoryIntentStorage(), deliver: { _ in }), keep: keep, events: { AsyncStream { _ in } })
        _ = await library.states(Self.groceries.key)
        await soon("being written") { await keep.isWriting }
        await library.lost(Self.groceries.key)
        await keep.letGo()
        await soon("wiped") { await keep.values[TodoLibrary.resource(Self.groceries.key)] == .null }
        try await Task.sleep(for: .milliseconds(100))
        let left = await keep.values
        XCTAssertFalse("\(left)".contains("Secret"))
    }

    func testADocumentsAnswersUnderWayWriteNothingOnceItWasLost() async throws {
        for end in ["/state", "/updates"] {
            let cloud = Cloud(), directory = scratch(), told = Told()
            await cloud.hold(Self.notes)
            try await cloud.setContent(Self.notes, DocumentSyncTests.base)
            let library = DocumentLibrary(client: AgentClient(transport: cloud, token: "t"), directory: directory, unsaved: { await told.hear($0) })
            let sync = await library.document(Self.notes.key)
            let keep = DocumentKeep(directory: DocumentKeep.directory(offline: directory, artifactId: Self.notes.key))
            var starting: Task<Void, Never>?
            if end == "/state" {
                await cloud.keepBack(end)
                starting = Task { _ = await sync.start() }
            } else {
                _ = await sync.start()
                let editor = try await DocumentSyncTests.attach(sync)
                await library.opened(.object(["streamId": .string("s1")]))
                await cloud.keepBack(end)
                DocumentSyncTests.type(editor, " secret")
            }
            await soon("\(end): asked") { await cloud.waiting(end) == 1 }
            await cloud.drop(Self.notes)
            await library.lost(Self.notes.key)
            await cloud.letGo(end)
            await starting?.value
            try await Task.sleep(for: .milliseconds(1500))
            XCTAssertFalse(keep.exists, end)
        }
    }

    /// Signed out of the server, nothing on its way is stored in its place.
    func testLeavingTheServerKeepsNothingOnItsWay() async throws {
        let cloud = Cloud(), directory = scratch()
        await cloud.hold(Self.groceries)
        await cloud.seed(Self.groceries, "Secret")
        let engine = await running(cloud, directory: directory)
        await soon("listed") { await self.home(of: engine)?.content("list1") != nil }
        await cloud.keepBack("GET /v0/todo-lists/list1/todos")
        _ = await engine.todos.states(Self.groceries.key)
        await soon("asked") { await cloud.waiting("GET /v0/todo-lists/list1/todos") == 2 }
        await engine.stop()
        try FileManager.default.removeItem(at: directory)
        await cloud.letGo("GET /v0/todo-lists/list1/todos")
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.path), "its folder is not made again")
    }

    // MARK: Opening is no change

    private func opened(_ cloud: Cloud, _ library: DocumentLibrary) async throws -> (DocumentSync, DocumentEditor) {
        let sync = await library.document(Self.notes.key)
        let opening = await sync.start()
        XCTAssertEqual(opening, .ready)
        let editor = try await DocumentSyncTests.attach(sync)
        await library.opened(.object(["streamId": .string("s1")]))
        await soon("live") { await !cloud.sent("POST", "/v0/documents/doc1/subscribe").isEmpty }
        return (sync, editor)
    }

    /// The server publishes a draft on its first update: opening an empty
    /// one, which gives it a line to type in, sends none.
    func testOpeningAnEmptyDocumentSendsNothingUntilItIsTypedIn() async throws {
        let cloud = Cloud(), directory = scratch()
        await cloud.hold(Self.notes, name: nil, draft: true)
        try await cloud.setContent(Self.notes, YDoc(clientID: 5).encodeStateAsUpdate(since: [:]))
        let library = DocumentLibrary(client: AgentClient(transport: cloud, token: "t"), directory: directory)
        let (first, unused) = try await opened(cloud, library)
        unused.giveALine()
        XCTAssertEqual(unused.lines.count, 1)
        try await Task.sleep(for: .milliseconds(700))
        await first.release()
        try await Task.sleep(for: .milliseconds(300))
        var sent = await cloud.sent("POST", "/v0/documents/doc1/updates").count
        XCTAssertEqual(sent, 0)

        let (sync, editor) = try await opened(cloud, library)
        XCTAssertEqual(editor.lines.count, 0, "nothing of it was kept either")
        editor.giveALine()
        DocumentSyncTests.type(editor, "Hello", line: 0)
        await soon("typed") { await cloud.markdown(Self.notes).trimmingCharacters(in: .whitespacesAndNewlines) == "Hello" }
        sent = await cloud.sent("POST", "/v0/documents/doc1/updates").count
        XCTAssertGreaterThan(sent, 0)
        XCTAssertEqual(editor.lines.map(\.block.plainText), ["Hello"], "its line is there once")
        await sync.release()
    }

    /// Blocks an agent or another editor wrote without IDs: opening one
    /// gives them none, and each is still its own line to type in.
    func testOpeningWrittenDocumentsSendsNothingEvenWithBlocksThatHaveNoIDs() async throws {
        for named in [true, false] {
            let cloud = Cloud()
            await cloud.hold(Self.notes)
            let doc = YDoc(clientID: 5)
            doc.transact { tr in
                let group = YDoc.element("blockGroup")
                doc.getXmlFragment(DocumentSchema.fragment).insert(tr, at: 0, [group])
                for (index, words) in ["One", "Two", "Three"].enumerated() {
                    let container = YDoc.element("blockContainer"), paragraph = YDoc.element("paragraph"), text = YDoc.text()
                    group.insert(tr, at: index, [container])
                    container.insert(tr, at: 0, [paragraph])
                    paragraph.insert(tr, at: 0, [text])
                    text.insertText(tr, at: 0, words, attributes: [])
                    if named { container.setAttribute(tr, "id", .string("b\(index)")) }
                }
            }
            try await cloud.setContent(Self.notes, doc.encodeStateAsUpdate(since: [:]))
            let library = DocumentLibrary(client: AgentClient(transport: cloud, token: "t"), directory: scratch())
            let (first, unused) = try await opened(cloud, library)
            unused.giveALine()
            XCTAssertEqual(unused.lines.map(\.block.plainText), ["One", "Two", "Three"])
            XCTAssertEqual(Set(unused.lines.map(\.id)).count, 3)
            try await Task.sleep(for: .milliseconds(700))
            await first.release()
            try await Task.sleep(for: .milliseconds(300))
            let sent = await cloud.sent("POST", "/v0/documents/doc1/updates").count
            XCTAssertEqual(sent, 0, "named: \(named)")

            let (sync, editor) = try await opened(cloud, library)
            DocumentSyncTests.type(editor, "!", line: 0)
            await soon("typed") { await cloud.markdown(Self.notes).contains("!") }
            XCTAssertEqual(editor.lines.map(\.block.plainText), ["One!", "Two", "Three"], "the line typed in, and no other")
            let left = await cloud.markdown(Self.notes)
            XCTAssertEqual(left.split(separator: "\n").map(String.init), ["One!", "Two", "Three"])
            await sync.release()
        }
    }

    /// An artifact's document is as it was: its line goes as it opens, and
    /// what is typed first is there once.
    func testAnArtifactsDocumentStillSendsItsLineAsItOpens() throws {
        let editor = DocumentEditor(doc: YDoc(clientID: 10)), other = DocumentEditor(doc: YDoc(clientID: 20))
        var sent: [[UInt8]] = []
        editor.onLocalUpdate = { sent.append($0) }
        editor.giveALine()
        XCTAssertEqual(sent.count, 1)
        DocumentSyncTests.type(editor, "Hello", line: 0)
        for update in sent { try other.apply(remote: update) }
        XCTAssertEqual(other.lines.map(\.block.plainText), ["Hello"])
        XCTAssertEqual(other.lines, editor.lines)
    }

    /// Both have it open and empty, each with a line of their own.
    func testWhatSomeoneElseBeganIsNotHiddenByAnUnsentLine() throws {
        let empty = YDoc(clientID: 5).encodeStateAsUpdate(since: [:])
        for (mine, theirs) in [(10, 20), (20, 10)] {
            let a = DocumentEditor(doc: YDoc(clientID: mine), holdsFirstLine: true), b = DocumentEditor(doc: YDoc(clientID: theirs), holdsFirstLine: true)
            var toB: [[UInt8]] = [], toA: [[UInt8]] = []
            a.onLocalUpdate = { toB.append($0) }
            b.onLocalUpdate = { toA.append($0) }
            for editor in [a, b] { try editor.apply(remote: empty); editor.giveALine() }
            XCTAssertTrue(toA.isEmpty && toB.isEmpty)
            DocumentSyncTests.type(b, "Olga", line: 0)
            for update in toA { try a.apply(remote: update) }
            XCTAssertEqual(a.lines.map(\.block.plainText), ["Olga"], "hers, and no empty line beside it")
            XCTAssertTrue(toB.isEmpty, "and still nothing of mine is sent")
            DocumentSyncTests.type(a, "!", line: 0)
            for update in toB { try b.apply(remote: update) }
            XCTAssertEqual(a.lines.map(\.block.plainText), ["Olga!"])
            XCTAssertEqual(b.lines, a.lines)
            // Somebody who opens it later has the same.
            let late = DocumentEditor(doc: YDoc(clientID: 30))
            for update in toA + toB { try late.apply(remote: update) }
            XCTAssertEqual(late.lines, a.lines)
        }
    }

    // MARK: Words never sent

    private func scratch() -> URL {
        let directory = TestScratch.directory.appendingPathComponent("server-documents-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        return directory
    }

    private func typed(_ cloud: Cloud, _ library: DocumentLibrary, _ text: String) async throws -> (DocumentSync, DocumentEditor) {
        let sync = await library.document(Self.notes.key)
        let opening = await sync.start()
        XCTAssertEqual(opening, .ready)
        let editor = try await DocumentSyncTests.attach(sync)
        await cloud.setOnline(false)
        DocumentSyncTests.type(editor, text)
        let kept = await DocumentSyncTests.eventually { await sync.kept >= text.count }
        XCTAssertTrue(kept)
        return (sync, editor)
    }

    func testWordsRefusedToAReaderAreHandedBackAndTheServersCopyShown() async throws {
        let cloud = Cloud(), told = Told(), directory = scratch()
        await cloud.hold(Self.notes)
        try await cloud.setContent(Self.notes, DocumentSyncTests.base)
        let before = await cloud.markdown(Self.notes)
        let library = DocumentLibrary(client: AgentClient(transport: cloud, token: "t"), directory: directory, unsaved: { await told.hear($0) })
        let (sync, _) = try await typed(cloud, library, " kept words")
        await cloud.setWrites(false, Self.notes)
        await cloud.setOnline(true)
        await library.opened(.object(["streamId": .string("stream-1")]))
        let heard = await DocumentSyncTests.eventually(.seconds(12)) { await !told.edits.isEmpty }
        XCTAssertTrue(heard)
        let edits = await told.edits
        XCTAssertEqual(edits.map(\.ref), [Self.notes])
        XCTAssertTrue(edits.first?.text.contains("kept words") == true, edits.first?.text ?? "nothing")
        let after = await cloud.markdown(Self.notes)
        XCTAssertEqual(after, before)
        let handoff = await sync.editor()
        XCTAssertEqual(handoff.map { DocumentMarkdown.markdown($0.editor.blocks) }, before, "the editor is back on the server's words")
        await sync.release()
    }

    func testNothingOfALostDocumentStaysOnThePhone() async throws {
        let cloud = Cloud(), told = Told(), directory = scratch()
        await cloud.hold(Self.notes)
        try await cloud.setContent(Self.notes, DocumentSyncTests.base)
        let library = DocumentLibrary(client: AgentClient(transport: cloud, token: "t"), directory: directory, unsaved: { await told.hear($0) })
        let (sync, _) = try await typed(cloud, library, " secret")
        let events = await sync.events()
        let gone = Task { for await event in events { if case .gone = event { return true } }; return false }
        await cloud.drop(Self.notes)
        await library.lost(Self.notes.key)
        let closed = await gone.value
        XCTAssertTrue(closed, "an open editor is closed")
        let edits = await told.edits
        XCTAssertEqual(edits.count, 1)
        XCTAssertTrue(edits.first?.text.contains("secret") == true)
        XCTAssertFalse(DocumentKeep(directory: DocumentKeep.directory(offline: directory, artifactId: Self.notes.key)).exists)
    }

    func testTodosRefusedToAReaderAreHandedBackOnceAndNeverSentAgain() async throws {
        let cloud = Cloud(), told = Told(), keep = MemoryTodoKeep()
        await cloud.hold(Self.groceries)
        let client = AgentClient(transport: cloud, token: "t"), delivery = TodoDelivery()
        let outbox = IntentOutbox(storage: MemoryIntentStorage(), deliver: { try await delivery.deliver($0) })
        let library = TodoLibrary(routes: client, outbox: outbox, keep: keep, events: { AsyncStream { _ in } }, unsaved: { await told.hear($0) })
        delivery.library = library
        await outbox.setOnline(false)
        await library.add(Self.groceries.key, text: "Milk")
        await library.add(Self.groceries.key, text: "Bread")
        await cloud.setWrites(false, Self.groceries)
        await outbox.setOnline(true)
        let heard = await DocumentSyncTests.eventually(.seconds(8)) {
            let edits = await told.edits, pending = await outbox.pending()
            return !edits.isEmpty && pending.isEmpty
        }
        XCTAssertTrue(heard)
        let edits = await told.edits
        XCTAssertEqual(edits.count, 1, "said once for both")
        XCTAssertEqual(Set(edits.first?.text.split(separator: "\n").map(String.init) ?? []), ["Milk", "Bread"])
        let sent = await cloud.sent("POST", "/v0/todo-lists/list1/todos")
        XCTAssertEqual(sent.count, 1, "the second is never tried")
    }

    func testNothingOfALostListStaysOnThePhone() async throws {
        let cloud = Cloud(), told = Told(), keep = MemoryTodoKeep()
        await cloud.hold(Self.groceries)
        let client = AgentClient(transport: cloud, token: "t"), delivery = TodoDelivery()
        let outbox = IntentOutbox(storage: MemoryIntentStorage(), deliver: { try await delivery.deliver($0) })
        let library = TodoLibrary(routes: client, outbox: outbox, keep: keep, events: { AsyncStream { _ in } }, unsaved: { await told.hear($0) })
        delivery.library = library
        await outbox.setOnline(true)
        let states = await library.states(Self.groceries.key)
        await library.add(Self.groceries.key, text: "Milk")
        let saved = await DocumentSyncTests.eventually { await keep.values.values.contains { "\($0)".contains("Milk") } }
        XCTAssertTrue(saved)
        await cloud.drop(Self.groceries)
        await library.lost(Self.groceries.key)
        let left = await keep.values.values.contains { "\($0)".contains("Milk") }
        XCTAssertFalse(left)
        for await state in states where state.status == .missing {
            XCTAssertTrue(state.active.isEmpty)
            break
        }
        let edits = await told.edits
        XCTAssertTrue(edits.isEmpty, "nothing was waiting")
    }

    func testUnsavedEditsOfOneAreSaidTogether() {
        let first = UnsavedEdits(ref: Self.notes, title: "", text: "one"), second = UnsavedEdits(ref: Self.notes, title: "Notes", text: "two")
        XCTAssertEqual(UnsavedEdits.adding(second, to: [first]), [UnsavedEdits(ref: Self.notes, title: "Notes", text: "one\ntwo")])
    }

    func testWhatWasRefusedWhileThePersonReadIsStillToBeTold() {
        let told = UnsavedEdits(ref: Self.notes, title: "Notes", text: "one"), other = UnsavedEdits(ref: Self.groceries, title: "Groceries", text: "milk")
        XCTAssertEqual(UnsavedEdits.dropping(told, from: [told, other]), [other])
        let grown = UnsavedEdits.adding(UnsavedEdits(ref: Self.notes, text: "two"), to: [told, other])
        XCTAssertEqual(UnsavedEdits.dropping(told, from: grown), [UnsavedEdits(ref: Self.notes, title: "Notes", text: "two"), other])
    }

    // MARK: Live frames

    func testLiveFramesNameAServersDocument() throws {
        let frame = try JSONDecoder().decode(DocumentUpdateFrame.self, from: Data(#"{"documentId":"doc1","seq":2,"update":"AA==","mutationId":null,"actor":{"userId":"olga","agentId":null},"source":"api"}"#.utf8))
        XCTAssertEqual(frame.artifactId, Self.notes.key)
        let old = try JSONDecoder().decode(DocumentUpdateFrame.self, from: Data(#"{"artifactId":"doc1","seq":2,"update":"AA==","actor":{"userId":null,"agentId":null},"source":"api"}"#.utf8))
        XCTAssertEqual(old.artifactId, "doc1", "an artifact of the same ID is another thing")
    }

    func testATodoOfAServersListIsItsOwn() throws {
        let event = try JSONValue.decode(Data(#"{"type":"todoList.todo.created","payload":{"todoListId":"list1","todo":{"id":"t1","todoListId":"list1","text":"Milk","status":"active","orderKey":"a0","createdAt":1,"updatedAt":1,"version":"v1"}}}"#.utf8))
        var confirmed: [String: TodoItem] = [:]
        XCTAssertEqual(TodoReducer.receive(event, artifactId: "list1", into: &confirmed), .ignored)
        XCTAssertEqual(TodoReducer.receive(event, artifactId: Self.groceries.key, into: &confirmed), .applied)
        XCTAssertEqual(confirmed["t1"]?.text, "Milk")
    }
}
