import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import HappyTestSupport
@testable import HappyCore
import HappyWire
import XCTest

/// happy-cluster over plain HTTP on loopback, as one person's phone meets
/// it: its network can be cut, and the events it heard are remembered.
private final class LiveCloud: AgentTransport, @unchecked Sendable {
    private final class Body: NSObject, URLSessionDataDelegate, @unchecked Sendable {
        let continuation: AsyncThrowingStream<Data, Error>.Continuation
        private let lock = NSLock()
        private var head: CheckedContinuation<Int, Error>?
        init(_ continuation: AsyncThrowingStream<Data, Error>.Continuation) { self.continuation = continuation }
        func wait(_ head: CheckedContinuation<Int, Error>) { lock.withLock { self.head = head } }
        private func take() -> CheckedContinuation<Int, Error>? { lock.withLock { defer { head = nil }; return head } }
        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
            take()?.resume(returning: (response as? HTTPURLResponse)?.statusCode ?? 0)
            completionHandler(.allow)
        }
        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) { continuation.yield(data) }
        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            take()?.resume(throwing: error ?? URLError(.badServerResponse))
            continuation.finish(throwing: error ?? URLError(.networkConnectionLost))
        }
    }

    private let base: String, host: String
    private let lock = NSLock()
    private var online = true
    private var streams: [URLSession] = []
    private var heardText = ""
    private var answers: [String] = []

    init(base: String, host: String) { self.base = base; self.host = host }

    func setOnline(_ value: Bool) {
        let cut = lock.withLock { () -> [URLSession] in
            online = value
            guard !value else { return [] }
            defer { streams = [] }
            return streams
        }
        cut.forEach { $0.invalidateAndCancel() }
    }
    func heard(_ event: String) -> Bool { lock.withLock { heardText.contains("\"type\":\"\(event)\"") || heardText.contains("event: \(event)\n") } }
    /// The kinds of what came down the stream after `mark` characters of it.
    var mark: Int { lock.withLock { heardText.count } }
    func kinds(since mark: Int) -> [String] {
        lock.withLock { heardText.dropFirst(mark).split(separator: "\n").filter { $0.hasPrefix("event: ") }.map { String($0.dropFirst(7)) } }
    }
    /// `POST /v0/documents/<id>/updates 403`.
    func answered(_ line: String) -> Bool { lock.withLock { answers.contains(line) } }
    /// How many answers there were to `POST /v0/documents/<id>/updates`, whatever they were.
    func asked(_ line: String) -> Int { lock.withLock { answers.filter { $0.hasPrefix(line + " ") }.count } }

    private func request(_ method: String, _ path: String, _ credential: String, _ headers: [String: String]) throws -> URLRequest {
        guard lock.withLock({ online }) else { throw URLError(.notConnectedToInternet) }
        var request = URLRequest(url: URL(string: base + path)!)
        request.httpMethod = method
        request.setValue(host, forHTTPHeaderField: "Host")
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        return request
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        var request = try request(method, path, credential, headers)
        request.httpBody = body
        if body != nil, request.value(forHTTPHeaderField: "Content-Type") == nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        let (data, response) = try await URLSession.shared.data(for: request)
        let http = response as! HTTPURLResponse
        lock.withLock { answers.append("\(method) \(path.split(separator: "?")[0]) \(http.statusCode)") }
        let fields = Dictionary(http.allHeaderFields.map { ("\($0.key)".lowercased(), "\($0.value)") }, uniquingKeysWith: { first, _ in first })
        return HTTP1Response(status: http.statusCode, headers: fields, body: data)
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        var request = try request("GET", path, credential, headers)
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        request.timeoutInterval = 600
        let (raw, incoming) = AsyncThrowingStream<Data, Error>.makeStream()
        let delegate = Body(incoming)
        let session = URLSession(configuration: .ephemeral, delegate: delegate, delegateQueue: nil)
        lock.withLock { streams.append(session) }
        let status = try await withCheckedThrowingContinuation { head in
            delegate.wait(head)
            session.dataTask(with: request).resume()
        }
        let (body, out) = AsyncThrowingStream<Data, Error>.makeStream()
        let reader = Task {
            do {
                for try await data in raw {
                    lock.withLock { heardText += String(decoding: data, as: UTF8.self) }
                    out.yield(data)
                }
                out.finish()
            } catch { out.finish(throwing: error) }
        }
        out.onTermination = { _ in reader.cancel(); session.invalidateAndCancel() }
        return HTTP1Stream(status: status, body: body)
    }

    func browserConnection() async throws -> any BrowserStream { throw URLError(.unsupportedURL) }
    func close() async {}
}

/// Documents and todo lists against a real happy-cluster on loopback, with
/// the `documents` flag on and two members beside its owner. `RUN_ENV` names
/// the JSON its launcher writes: `api`, `apiHost`, and `users`, each with an
/// `id` and a `token`. Skipped without it.
final class ServerDocumentLiveTests: XCTestCase {
    private struct Run: Decodable {
        struct User: Decodable { var id: String; var token: String }
        var api: String
        var apiHost: String
        var users: [User]
        /// The server's onboarding gym model answers (`#fake:` in a message).
        var fakeModel: Bool?
    }

    /// One person's phone.
    private struct Phone {
        let id: String
        let cloud: LiveCloud
        let engine: SyncEngine
        let directory: URL
        var client: AgentClient { engine.client }

        func home() async -> HomeSnapshot? {
            for await home in await engine.snapshots() { return home }
            return nil
        }
        func shown(_ ref: ServerDocument.Ref) async -> Row? { await home()?.content(ref.id) }
        func row(_ agent: String) async -> Row? { await home().flatMap { home in (home.allRows + home.unjoinedTasks).first { $0.agentId == agent } } }
        func told(_ ref: ServerDocument.Ref) async -> UnsavedEdits? { await home()?.unsavedEdits.first { $0.ref == ref } }
        /// Its files that hold `words`.
        func files(with words: String) -> [String] {
            let all = FileManager.default.enumerator(at: directory, includingPropertiesForKeys: nil)?.compactMap { $0 as? URL } ?? []
            return all.filter { (try? Data(contentsOf: $0))?.range(of: Data(words.utf8)) != nil }.map(\.lastPathComponent)
        }
    }

    private typealias Made = (taskId: String, ref: ServerDocument.Ref)

    private var run: Run!

    override func setUpWithError() throws {
        guard let file = ProcessInfo.processInfo.environment["RUN_ENV"] else { throw XCTSkip("Set RUN_ENV to run against a local happy-cluster.") }
        run = try JSONDecoder().decode(Run.self, from: Data(contentsOf: URL(fileURLWithPath: file)))
    }

    /// `user` 0 owns the server; 1 and 2 are members.
    private func phone(_ user: Int) async -> Phone {
        let cloud = LiveCloud(base: run.api, host: run.apiHost)
        let directory = TestScratch.directory.appendingPathComponent("live-documents-\(UUID().uuidString)", isDirectory: true)
        let engine = SyncEngine(client: AgentClient(transport: cloud, token: run.users[user].token, signsIn: true, cluster: true), directory: directory, cloud: true, connectionID: "live-\(user)")
        await engine.start()
        addTeardownBlock { await engine.stop(); try? FileManager.default.removeItem(at: directory) }
        return Phone(id: run.users[user].id, cloud: cloud, engine: engine, directory: directory)
    }

    private func soon(_ why: String, _ timeout: Duration = .seconds(45), file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async {
        let met = await DocumentSyncTests.eventually(timeout, condition)
        XCTAssertTrue(met, why, file: file, line: line)
    }

    private func make(_ kind: ServerDocument.Kind, by phone: Phone) async throws -> Made {
        try await phone.client.makeDocument(kind, .make(), mutationId: ClientID.make())
    }

    /// Made and named, so that everyone has it.
    private func make(_ kind: ServerDocument.Kind, _ name: String, by phone: Phone) async throws -> Made {
        let made = try await make(kind, by: phone)
        try await phone.client.renameTask(made.taskId, name: name)
        return made
    }

    /// Opens it as a screen does: known to be open, live, and given a line where it is empty.
    private func open(_ ref: ServerDocument.Ref, on phone: Phone) async throws -> (DocumentSync, DocumentEditor) {
        await phone.engine.contentOpened(ref)
        let sync = await phone.engine.documents.document(ref.key)
        let opening = await sync.start()
        XCTAssertEqual(opening, .ready)
        let editor = try await DocumentSyncTests.attach(sync)
        await soon("live") { phone.cloud.answered("POST \(ref.path)/subscribe 200") }
        editor.giveALine()
        return (sync, editor)
    }

    private func words(_ sync: DocumentSync) async -> String {
        await sync.editor().map { DocumentMarkdown.markdown($0.editor.blocks) } ?? ""
    }

    private func stored(_ ref: ServerDocument.Ref, by phone: Phone) async throws -> (text: String, seq: Int) {
        let state = try await phone.client.documentState(ref.key), doc = YDoc(clientID: 9)
        try doc.applyUpdate(state.update)
        return (DocumentMarkdown.markdown(DocumentReader.blocks(doc)), state.seq)
    }

    private func todos(_ ref: ServerDocument.Ref, on phone: Phone) async -> TodoListState? {
        for await state in await phone.engine.todos.states(ref.key) { return state }
        return nil
    }

    private func status(_ body: () async throws -> Void) async -> Int {
        do { try await body(); return 200 } catch AgentClientError.status(let status, _, _) { return status } catch { return -1 }
    }

    /// What `phone`'s person may no longer do with a task, by a policy of the owner's.
    @discardableResult
    private func deny(_ actions: [String], _ made: Made, to phone: Phone, by owner: Phone) async throws -> String {
        let answer = try await owner.client.decode(JSONValue.self, "POST", "/v0/policies", json: .object([
            "targets": .object(["kind": .string("agent"), "ids": .array([.string(made.taskId)])]), "mode": .string("deny"), "description": .string("A test."),
            "rules": .object(["rules": .array([.object(["users": .array([.string(phone.id)]), "actions": .array(actions.map(JSONValue.string))])])]),
        ]))
        return try XCTUnwrap(answer["policy"]?["id"]?.stringValue)
    }

    private func say(_ words: String, to agent: String, by phone: Phone) async throws {
        // An agent has no mode of its own until its first message: the server's default.
        let config = try await phone.client.decode(JSONValue.self, "GET", "/v0/config")
        let defaults = try JSONDecoder().decode(AgentWire.Mode.self, from: JSONEncoder().encode(try XCTUnwrap(config["config"]?["defaults"], "the server's default")))
        let own = try await phone.client.bootstrap(agent).mode
        var mode = own ?? defaults
        // The fake model gives no verdict on a tool call, which Auto waits for. A throwaway server only.
        mode.permissionMode = "full_access"
        try await phone.client.sendMessage(agent, id: ClientID.make(), text: words, images: [], mode: mode)
    }

    private func said(_ agent: String, _ phone: Phone) async -> String {
        let runs = (try? await phone.client.messages(agent))?.runs ?? []
        return runs.flatMap { $0.messages ?? [] }.map { "\($0.content)" }.joined(separator: "\n")
    }

    // MARK: Made and named

    func testBothKindsAreOfferedAndADraftIsItsMakersAloneUntilItIsNamed() async throws {
        let owner = await phone(0), ada = await phone(1)
        let offer = ServerDocument.Offer(config: try await owner.client.serverConfig())
        XCTAssertTrue(offer.shown.isSuperset(of: [.document, .todoList]))
        XCTAssertEqual(offer.kinds, [.document, .todoList])
        for kind in ServerDocument.Kind.allCases where kind.isMade {
            let made = try await make(kind, by: owner)
            await soon("the owner has the \(kind)") { await owner.shown(made.ref)?.isPlaceholder == true }
            let label = await owner.shown(made.ref)?.label
            XCTAssertEqual(label, kind.untitled, "never the server's own words for it")
            let hers = await status { _ = try await ada.client.agent(made.ref.id) }
            XCTAssertEqual(hers, 404)
            try await owner.client.renameTask(made.taskId, name: "Launch plan")
            await soon("Ada hears of it") { await ada.shown(made.ref)?.label == "Launch plan" }
            let row = await ada.shown(made.ref)
            XCTAssertEqual(row?.about, made.ref)
            XCTAssertNotEqual(row?.canEdit, false)
            let agent = try await ada.client.agent(made.ref.id)
            XCTAssertEqual(agent.about?.document, made.ref, "a link or a notification finds it")
        }
    }

    /// The server names it from what is written, the page as it was.
    func testAnUnnamedOneIsNamedFromItsWordsAndNothingInItMoves() async throws {
        let owner = await phone(0)
        let made = try await make(.document, by: owner)
        await soon("listed") { await owner.shown(made.ref) != nil }
        let (sync, editor) = try await open(made.ref, on: owner)
        var title = TitleTyping(name: "")
        DocumentSyncTests.type(editor, "Everything we need for the summer party", line: 0)
        let events = await sync.events(), lines = editor.lines
        let moved = Task { () -> Int in
            var count = 0
            for await event in events { switch event { case .remote, .reset, .gone, .notice: count += 1; default: break } }
            return count
        }
        await soon("named", .seconds(90)) { await owner.shown(made.ref)?.isPlaceholder == false }
        let row = await owner.shown(made.ref), name = row?.label ?? ""
        XCTAssertFalse(ServerDocument.isUnnamed(name))
        XCTAssertEqual(row?.about, made.ref)
        XCTAssertEqual(title.heard(name), name, "a title field left untouched shows it")
        XCTAssertNil(title.ended(with: name), "and saves nothing")
        XCTAssertEqual(editor.lines, lines)
        moved.cancel()
        let count = await moved.value
        XCTAssertEqual(count, 0, "the page heard nothing")
        await sync.release()
    }

    // MARK: Content

    /// What Android and desktop found: opening one is no change to it.
    func testOpeningOneSendsNoUpdate() async throws {
        let owner = await phone(0)
        for (what, blocks, named) in [("empty", 0, true), ("written", 3, true), ("written without block IDs", 3, false)] {
            let made = try await make(.document, by: owner)
            if blocks > 0 {
                let doc = YDoc(clientID: 5)
                doc.transact { tr in
                    let group = YDoc.element("blockGroup")
                    doc.getXmlFragment(DocumentSchema.fragment).insert(tr, at: 0, [group])
                    for index in 0..<blocks {
                        let container = YDoc.element("blockContainer"), paragraph = YDoc.element("paragraph"), text = YDoc.text()
                        group.insert(tr, at: index, [container])
                        container.insert(tr, at: 0, [paragraph])
                        paragraph.insert(tr, at: 0, [text])
                        text.insertText(tr, at: 0, "Line \(index)")
                        if named { container.setAttribute(tr, "id", .string("b\(index)")) }
                    }
                }
                _ = try await owner.client.sendDocumentUpdate(made.ref.key, mutationId: ClientID.make(), update: doc.encodeStateAsUpdate(since: [:]))
            }
            let path = "POST \(made.ref.path)/updates", before = owner.cloud.asked(path), stood = try await stored(made.ref, by: owner)
            for _ in 0..<2 {
                let (sync, editor) = try await open(made.ref, on: owner)
                XCTAssertEqual(editor.lines.count, max(1, blocks), what)
                // A caret in it, as a tap gives.
                sync.presence.yield(DocumentPeer.state(name: "Steve", color: "#ff0000", anchor: nil, head: nil))
                try await Task.sleep(for: .seconds(2))
                await sync.release()
                try await Task.sleep(for: .milliseconds(500))
            }
            let after = try await stored(made.ref, by: owner)
            XCTAssertEqual(owner.cloud.asked(path) - before, 0, what)
            XCTAssertEqual(after.seq, stood.seq, what)
            print("wire: \(what): \(owner.cloud.asked(path) - before) updates, seq \(stood.seq) to \(after.seq)")

            let (sync, editor) = try await open(made.ref, on: owner)
            DocumentSyncTests.type(editor, "!", line: 0)
            await soon("\(what): typed in, it is sent") { (try? await self.stored(made.ref, by: owner).text.contains("!")) == true }
            try await Task.sleep(for: .seconds(1))
            XCTAssertEqual(owner.cloud.asked(path) - before, 1, "\(what): in one update")
            let text = try await stored(made.ref, by: owner).text
            XCTAssertEqual(text.split(separator: "\n").map(String.init), blocks == 0 ? ["!"] : ["Line 0!", "Line 1", "Line 2"], what)
            await sync.release()
        }
    }

    func testWordsAndTodosReachTheOtherPersonLive() async throws {
        let owner = await phone(0), ada = await phone(1)
        let made = try await make(.document, "Notes", by: owner)
        let (mine, editor) = try await open(made.ref, on: owner), (theirs, _) = try await open(made.ref, on: ada)
        DocumentSyncTests.type(editor, "Hello Ada", line: 0)
        await soon("Ada reads them as they are typed") { await self.words(theirs).contains("Hello Ada") }
        await mine.release(); await theirs.release()

        let list = try await make(.todoList, "Groceries", by: owner)
        await soon("Ada reads the list") { await self.todos(list.ref, on: ada)?.status == .ready }
        let id = await owner.engine.todos.add(list.ref.key, text: "Milk")
        await soon("Ada sees the todo") { await self.todos(list.ref, on: ada)?.active.map(\.text) == ["Milk"] }
        await ada.engine.todos.setDone(list.ref.key, try XCTUnwrap(id), true)
        await soon("the owner sees it done") { await self.todos(list.ref, on: owner)?.completed.map(\.text) == ["Milk"] }
    }

    // MARK: Its agent

    /// A plain task two people have open: its agent makes it a document,
    /// and later edits it while they read.
    func testATaskBecomesOneWhileItIsOpenAndItsAgentEditsItLive() async throws {
        try XCTSkipUnless(run.fakeModel == true, "The server has no model.")
        let owner = await phone(0), ada = await phone(1)
        for kind in ServerDocument.Kind.allCases where kind.isMade {
            let identity = Identity.make()
            let made = try await owner.client.makeTask(identity, mutationId: ClientID.make(), name: "Offsite")
            let ref = ServerDocument.Ref(kind, made.agentId)
            var watching: [Task<[ServerDocument.Ref?], Never>] = []
            var chats: [Conversation] = []
            for one in [owner, ada] {
                await soon("the plain task") { await one.row(made.agentId) != nil }
                let plain = await one.shown(ref)
                XCTAssertNil(plain)
                let chat = Conversation(client: one.client, store: one.engine.spaces, agentId: made.agentId)
                let (loaded, load) = AsyncStream<Void>.makeStream()
                watching.append(Task {
                    var heard: [ServerDocument.Ref?] = []
                    for await snapshot in chat.updates {
                        guard snapshot.loaded else { continue }
                        load.finish()
                        if heard.last != .some(snapshot.about) { heard.append(snapshot.about) }
                        if snapshot.about != nil { break }
                    }
                    return heard
                })
                await chat.start()
                await chat.setVisible(true)
                for await _ in loaded {}
                chats.append(chat)
            }
            let turn = kind == .document ? #"{"kind":"document","text":"Where we go"}"# : #"{"kind":"todo_list","todos":["Where we go"]}"#
            try await say("Make it one\n#fake: call turn_task_into \(turn); say It is one now", to: made.agentId, by: owner)
            for (index, watch) in watching.enumerated() {
                let limit = Task { try? await Task.sleep(for: .seconds(45)); watch.cancel() }
                let heard = await watch.value
                limit.cancel()
                XCTAssertEqual(heard, [nil, ref], "phone \(index): the open conversation says so, once")
            }
            for one in [owner, ada] {
                await soon("its row is one") { await one.shown(ref)?.about == ref }
                let row = await one.shown(ref)
                XCTAssertEqual(row?.targetId, made.taskId, "the same task")
                XCTAssertEqual(row?.label, "Offsite", "with its name")
                await soon("and its conversation, answered") {
                    let said = await self.said(made.agentId, one)
                    return said.contains("Make it one") && said.contains("It is one now")
                }
            }
            switch kind {
            case .document:
                let (sync, editor) = try await open(ref, on: ada)
                XCTAssertEqual(editor.lines.map(\.block.plainText), ["Where we go"])
                try await say(#"Decide\#n#fake: call edit_document {"documentId":"\#(ref.id)","old_string":"Where we go","new_string":"We go to Lisbon"}; say Done"#, to: ref.id, by: owner)
                await soon("Ada sees the agent's edit in the open document") { await self.words(sync).contains("We go to Lisbon") }
                await sync.release()
            case .todoList:
                await soon("Ada reads the list") { await self.todos(ref, on: ada)?.active.map(\.text) == ["Where we go"] }
                try await say(#"Add one\#n#fake: call create_todo {"todoListId":"\#(ref.id)","text":"Book the flights","authorUserId":null}; say Done"#, to: ref.id, by: owner)
                await soon("Ada sees the agent's todo in the open list") { Set(await self.todos(ref, on: ada)?.active.map(\.text) ?? []) == ["Where we go", "Book the flights"] }
                print("agent: \(kind): list \(await todos(ref, on: ada)?.active.map(\.text) ?? []); said \(await said(ref.id, ada).suffix(2500))")
            case .quest, .artifact: XCTFail("made by agents alone")
            }
            for chat in chats { await chat.stop() }
        }
    }

    // MARK: Lost while open

    private enum Loss: String, CaseIterable { case madePrivate, readByPolicy, writeByPolicy }
    /// Where the phone is as it happens.
    private enum Away: String, CaseIterable { case open, offline, background }

    private final class Seen: @unchecked Sendable {
        private let lock = NSLock()
        private var value = false
        func set() { lock.withLock { value = true } }
        var now: Bool { lock.withLock { value } }
    }

    private func lossesWhileOpen(_ kind: ServerDocument.Kind) async throws {
        let owner = await phone(0)
        for loss in Loss.allCases {
            for away in Away.allCases {
                let ada = await phone(1), secret = "Marmalade\(Int.random(in: 1000...9999))", why = "\(kind), \(loss), \(away)"
                let made = try await make(kind, "\(secret) plan", by: owner)
                await soon("\(why): Ada sees it") { await ada.shown(made.ref) != nil }
                let gone = Seen()
                var held: DocumentSync?, following: Task<Void, Never>?
                switch kind {
                case .document:
                    let (mine, writer) = try await open(made.ref, on: owner)
                    DocumentSyncTests.type(writer, secret, line: 0)
                    let (sync, _) = try await open(made.ref, on: ada)
                    held = sync
                    await soon("\(why): she reads it") { await self.words(sync).contains(secret) }
                    let events = await sync.events()
                    following = Task { for await event in events { if case .gone = event { gone.set() } } }
                    await mine.release()
                case .todoList:
                    await ada.engine.contentOpened(made.ref)
                    await owner.engine.todos.add(made.ref.key, text: secret)
                    await soon("\(why): she reads it") { await self.todos(made.ref, on: ada)?.active.map(\.text) == [secret] }
                case .quest, .artifact: XCTFail("made by agents alone")
                }
                try await say("\(secret), says the owner\n#fake: say Noted", to: made.ref.id, by: owner)
                let chat = Conversation(client: ada.client, store: ada.engine.spaces, agentId: made.ref.id, persistence: ada.engine)
                await chat.start()
                await chat.setVisible(true)
                await soon("\(why): it is on her phone") { !ada.files(with: secret).isEmpty }
                // Its page, as `ServerDocumentPage` follows home.
                var page = ServerDocumentFollowing(made.ref)
                if let home = await ada.home() { _ = page.heard(home) }
                XCTAssertEqual(page.edits, true, why)

                switch away {
                case .open: break
                case .offline: ada.cloud.setOnline(false)
                case .background: await ada.engine.background(); await ada.engine.pause()
                }
                var policy = ""
                let mark = ada.cloud.mark, start = ContinuousClock.now
                switch loss {
                case .madePrivate: try await owner.client.setTaskPrivate(made.taskId, true)
                case .readByPolicy: try await deny(["*"], made, to: ada, by: owner)
                case .writeByPolicy: policy = try await deny(["write"], made, to: ada, by: owner)
                }
                // The server's own answers, at once, on a line of their own.
                let direct = AgentClient(transport: LiveCloud(base: run.api, host: run.apiHost), token: run.users[1].token, signsIn: true, cluster: true)
                let answers = await [
                    status { _ = try await direct.agent(made.ref.id) },
                    status { _ = try await direct.send("GET", made.ref.path! + (kind == .document ? "/state" : "/todos")) },
                    kind == .document ? status { _ = try await direct.sendDocumentUpdate(made.ref.key, mutationId: ClientID.make(), update: YDoc(clientID: 3).encodeStateAsUpdate(since: [:])) }
                        : status { _ = try await direct.send("POST", made.ref.path! + "/todos", json: .object(["text": .string("no")])) },
                ]
                if away != .open { try await Task.sleep(for: .seconds(2)) }
                let back = ContinuousClock.now
                switch away {
                case .open: break
                case .offline: ada.cloud.setOnline(true)
                case .background: await ada.engine.foreground()
                }
                let from = away == .open ? start : back
                var took: Duration?
                let end = ContinuousClock.now + .seconds(40)
                while ContinuousClock.now < end {
                    if let home = await ada.home() { _ = page.heard(home) }
                    if loss == .writeByPolicy ? page.edits == false : page.gone { took = ContinuousClock.now - from; break }
                    try await Task.sleep(for: .milliseconds(50))
                }
                print("loss: \(why): took \(took.map { "\($0)" } ?? "never"); server read, content, write \(answers); heard \(ada.cloud.kinds(since: mark)); home lists it \(await ada.row(made.ref.id) != nil), canEdit \(String(describing: await ada.row(made.ref.id)?.canEdit))")
                XCTAssertNotNil(took, why)
                XCTAssertEqual(answers, loss == .writeByPolicy ? [200, 200, 403] : [loss == .readByPolicy ? 403 : 404, 404, 404], why)
                if loss == .writeByPolicy {
                    XCTAssertFalse(gone.now, "\(why): still read")
                    // Given back, she edits it again.
                    let version = try await owner.client.decode(JSONValue.self, "GET", "/v0/policies/\(policy)")["policy"]?["version"]?.stringValue ?? ""
                    let again = ContinuousClock.now
                    _ = try await owner.client.send("DELETE", "/v0/policies/\(policy)", headers: ["If-Match": version])
                    await soon("\(why): editing is back") {
                        if let home = await ada.home() { _ = page.heard(home) }
                        return page.edits == true
                    }
                    print("back: \(why): after \(ContinuousClock.now - again)")
                } else if took != nil {
                    if kind == .document { await soon("\(why): its page is told") { gone.now } }
                    await chat.setVisible(false)
                    await soon("\(why): nothing of it is left") { ada.files(with: secret).isEmpty }
                    try await Task.sleep(for: .seconds(2))
                    XCTAssertEqual(ada.files(with: secret), [], why)
                    let listed = await ada.row(made.ref.id)
                    XCTAssertNil(listed, why)
                    let told = await ada.told(made.ref)
                    XCTAssertNil(told, "\(why): she wrote nothing, so there is nothing to hand back")
                }
                await chat.stop()
                following?.cancel()
                await held?.release()
                await ada.engine.stop()
            }
        }
    }

    func testADocumentLostWhileItIsOpen() async throws { try await lossesWhileOpen(.document) }
    func testATodoListLostWhileItIsOpen() async throws { try await lossesWhileOpen(.todoList) }

    // MARK: Beside a vault

    /// A vault and a document open on the same phone are each lost on their
    /// own, wherever the phone is; and the vault comes back.
    func testAVaultAndADocumentAreEachLostOnTheirOwn() async throws {
        let owner = await phone(0)
        for away in Away.allCases {
            let ada = await phone(1), number = Int.random(in: 1000...9999), why = "\(away)"
            let inVault = "Tangerine\(number)", inDocument = "Marmalade\(number)"
            let made = try await make(.document, "\(inDocument) plan", by: owner)
            let (mine, writer) = try await open(made.ref, on: owner)
            DocumentSyncTests.type(writer, inDocument, line: 0)
            let answer = try await owner.client.decode(JSONValue.self, "POST", "/v0/vaults", json: .object(["name": .string("\(inVault) files")]))
            let vault = try XCTUnwrap(answer["vault"]?["id"]?.stringValue)
            let text = Data("\(inVault), in a file".utf8), upload = try await owner.client.createVaultUpload(size: text.count)
            _ = try await owner.client.appendVaultUpload(upload.id, bytes: text, start: 0, total: text.count, sent: { _ in })
            let file = try await owner.client.createVaultEntry(vault, id: ClientID.make(), parentId: nil, name: "\(inVault).md", folder: false, uploadId: upload.id, mutationId: ClientID.make())

            let (sync, _) = try await open(made.ref, on: ada)
            await soon("\(why): she reads the document") { await self.words(sync).contains(inDocument) }
            await mine.release()
            await soon("\(why): and has its row") { await ada.shown(made.ref) != nil }
            func folder() async -> VaultFolderState? {
                for await state in await ada.engine.vaults.states(vault, folder: nil) { return state }
                return nil
            }
            func listed() async -> Bool { ((try? await ada.engine.listedVaults()) ?? nil)?.contains { $0.id == vault } == true }
            await soon("\(why): the vault is listed") { await listed() }
            await soon("\(why): and open") { await folder()?.entries.map(\.id) == [file.id] }
            // Its Markdown, opened as the app does, through the media library.
            let media = try MediaLibrary(namespace: "live-\(vault)", directory: XCTUnwrap(ada.engine.media).directory), client = ada.client
            let source = MediaSource(length: text.count) { range in
                let response = try await client.vaultContent(vault, file.id, version: 1, range: MediaPiece.header(range))
                return try MediaPiece.http(status: response.status, headers: response.headers, body: response.body)
            }
            let read = try await media.downloads.data("vault/\(vault)/\(file.id)/1/\(file.name)", source: source)
            XCTAssertEqual(read, text)
            await soon("\(why): both are on her phone") { !ada.files(with: inVault).isEmpty && !ada.files(with: inDocument).isEmpty }
            let kept = ada.files(with: inVault)

            func leave() async {
                switch away {
                case .open: break
                case .offline: ada.cloud.setOnline(false)
                case .background: await ada.engine.background(); await ada.engine.pause()
                }
            }
            func comeBack() async throws {
                if away != .open { try await Task.sleep(for: .seconds(2)) }
                switch away {
                case .open: break
                case .offline: ada.cloud.setOnline(true)
                case .background: await ada.engine.foreground()
                }
            }
            await leave()
            let policy = try await owner.client.decode(JSONValue.self, "POST", "/v0/policies", json: .object([
                "targets": .object(["kind": .string("vault"), "ids": .array([.string(vault)])]), "mode": .string("deny"), "description": .string("A test."),
                "rules": .object(["rules": .array([.object(["users": .array([.string(ada.id)]), "actions": .array([.string("*")])])])]),
            ]))["policy"]
            let direct = AgentClient(transport: LiveCloud(base: run.api, host: run.apiHost), token: run.users[1].token, signsIn: true, cluster: true)
            let refused = await status { _ = try await direct.vaultContent(vault, file.id, version: 1) }
            XCTAssertTrue([403, 404].contains(refused), "\(why): \(refused)")
            try await comeBack()
            let start = ContinuousClock.now
            await soon("\(why): the open vault says it is gone") { let state = await folder(); return state?.status == .missing && state?.entries.isEmpty == true }
            await soon("\(why): nothing of it is left") { ada.files(with: inVault).isEmpty }
            print("vault: \(why): lost after \(ContinuousClock.now - start), kept in \(kept), server \(refused)")
            try await Task.sleep(for: .seconds(2))
            XCTAssertEqual(ada.files(with: inVault), [], why)
            let still = await words(sync), row = await ada.shown(made.ref), lost = await ada.home()?.lostContent
            XCTAssertTrue(still.contains(inDocument), "\(why): the document stays")
            XCTAssertNotNil(row, why)
            XCTAssertEqual(lost, [], why)
            XCTAssertFalse(ada.files(with: inDocument).isEmpty, why)

            _ = try await owner.client.send("DELETE", "/v0/policies/\(policy?["id"]?.stringValue ?? "")", headers: ["If-Match": policy?["version"]?.stringValue ?? ""])
            await soon("\(why): the vault is back, its file too") { await folder()?.entries.map(\.id) == [file.id] }

            await leave()
            try await owner.client.setTaskPrivate(made.taskId, true)
            try await comeBack()
            await soon("\(why): the document is lost") { await ada.home()?.lostContent.contains(made.ref.id) == true }
            await soon("\(why): nothing of it is left") { ada.files(with: inDocument).isEmpty }
            let state = await folder(), there = await listed()
            XCTAssertEqual(state?.entries.map(\.id), [file.id], "\(why): the vault stays")
            XCTAssertTrue(there, why)
            await sync.release()
            await ada.engine.stop()
        }
    }

    /// Opened from a link: at once as the app starts, and archived, where
    /// home never lists it. Then its owner makes it private.
    func testOneOpenedBeforeItsTaskWasReadIsLostToo() async throws {
        let owner = await phone(0)
        for archived in [false, true] {
            let secret = "Marmalade\(Int.random(in: 1000...9999))", why = archived ? "archived" : "cold"
            let made = try await make(.document, "\(secret) plan", by: owner)
            let (mine, writer) = try await open(made.ref, on: owner)
            DocumentSyncTests.type(writer, secret, line: 0)
            await soon("stored") { (try? await self.stored(made.ref, by: owner).text.contains(secret)) == true }
            await mine.release()
            if archived { try await owner.client.archiveTask(made.taskId) }
            let ada = await phone(1)
            let (sync, _) = try await open(made.ref, on: ada)
            let seen = await words(sync)
            XCTAssertTrue(seen.contains(secret), why)
            let events = await sync.events()
            let gone = Seen()
            let following = Task { for await event in events { if case .gone = event { gone.set() } } }
            await soon("home read") { await ada.home()?.loaded == true }
            // As its screen does where home doesn't list it.
            if archived { await ada.engine.checkContent(made.ref); try await Task.sleep(for: .seconds(2)) }
            if archived { let listed = await ada.shown(made.ref); XCTAssertNil(listed) }
            try await owner.client.setTaskPrivate(made.taskId, true)
            await soon("\(why): said to be lost") { await ada.home()?.lostContent.contains(made.ref.id) == true }
            await soon("\(why): its page is told") { gone.now }
            following.cancel()
            await soon("\(why): nothing of it is left") { ada.files(with: secret).isEmpty }
            await ada.engine.stop()
        }
    }

    /// Written offline, by one who may then only read it or not even that.
    func testWordsWrittenOfflineAreHandedBackWhenRefusedOrTakenAway() async throws {
        let owner = await phone(0)
        for (actions, status) in [(["write"], 403), (["*"], 404)] {
            for kind in ServerDocument.Kind.allCases where kind.isMade {
                let ada = await phone(1), why = "\(kind) \(status)"
                let made = try await make(kind, "Notes", by: owner)
                await soon("Ada sees it") { await ada.shown(made.ref) != nil }
                var held: DocumentSync?
                if kind == .document {
                    let (sync, editor) = try await open(made.ref, on: ada)
                    held = sync
                    ada.cloud.setOnline(false)
                    DocumentSyncTests.type(editor, "typed offline", line: 0)
                    await soon("kept on the phone") { await sync.kept > 0 }
                } else {
                    await ada.engine.contentOpened(made.ref)
                    await soon("Ada reads the list") { await self.todos(made.ref, on: ada)?.status == .ready }
                    ada.cloud.setOnline(false)
                    await ada.engine.todos.add(made.ref.key, text: "typed offline")
                }
                try await deny(actions, made, to: ada, by: owner)
                ada.cloud.setOnline(true)
                await soon("\(why): she is told, with her words") { await ada.told(made.ref)?.text.contains("typed offline") == true }
                if status == 403 {
                    await soon("\(why): and only reads it") { await ada.shown(made.ref)?.canEdit == false }
                } else {
                    await soon("\(why): and it is off her list") { await ada.shown(made.ref) == nil }
                }
                if kind == .document {
                    let stands = try await stored(made.ref, by: owner).text
                    XCTAssertFalse(stands.contains("typed offline"), why)
                } else {
                    let stands = await todos(made.ref, on: owner)
                    XCTAssertEqual(stands?.active, [], why)
                }
                if let told = await ada.told(made.ref) { _ = await ada.engine.dismissUnsavedEdits(told) }
                let again = await ada.told(made.ref)
                XCTAssertNil(again, "told once")
                await held?.release()
                await ada.engine.stop()
            }
        }
    }

    // MARK: Found

    func testSearchFindsOnlyWhatThePersonSees() async throws {
        let owner = await phone(0), ada = await phone(1)
        let word = "Quokka\(Int.random(in: 1000...9999))"
        for kind in ServerDocument.Kind.allCases where kind.isMade {
            let made = try await make(kind, "\(word) \(kind.rawValue)", by: owner)
            func found(_ phone: Phone) async -> Bool {
                let answer = try? await phone.client.search(word, v2: true)
                return answer?.results.contains { $0.agentId == made.ref.id && $0.about?.document == made.ref } == true
            }
            await soon("Ada finds the \(kind)") { await found(ada) }
            try await owner.client.setTaskPrivate(made.taskId, true)
            await soon("private, she doesn't") { await !found(ada) }
            await soon("its owner does") { await found(owner) }
        }
    }
}
