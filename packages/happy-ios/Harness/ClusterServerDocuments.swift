#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit

/// A Happy Cloud server's documents and todo lists on `ClusterServer`
/// (`-serverdocuments`): the `documents` flag on, and tasks with content as
/// happy-cluster lists them, their content and conversations.
/// `-open document:<agent>` or `-open todolist:<agent>` opens one's screen, `-open agentlink:<agent>`
/// its conversation as a link or a notification does; `-chatted -longchat`: with thirty turns in it.
/// `-access read` is a person who may only read them; `-accessto read|none <seconds>` changes it while
/// the screen is open, as someone else would. `-panel chat` opens the right sidebar, `-chatted` with a
/// turn in it, `chattyping` with its keyboard up; `-panel refused` adds a todo just as someone takes
/// editing away, `-panel completed` shows a list's completed ones. `-open composemenu` is compose's list
/// (`-createfails`: the first one made there is refused).
/// `-becomes document|todo_list|quest|artifact|whiteboard <seconds>`: the plain task "Offsite" (`offsite`) turns into one
/// while it is open. `-named <seconds>`: an unnamed one is named that long after it was made.
/// `-resize <width> <seconds> [<width> <seconds>…]`: an iPad's window made that wide, that long after it
/// opened (0 for the whole screen), as a drag of its edge does. `-long`: "Launch plan" is many screens long.
/// `-documentsoff`: the same server with the flag off.
/// `-withvault`: a vault beside them ("Launch files"), in the sidebar and in search, with two files that open.
/// `-loses vault|<agent> <path part> <seconds>`: the person loses it that long after the server is first asked for a path with that in it.
/// With `-quests`, `ClusterQuests`' too, served as the tasks they are; alone, the server has no documents.
/// With `-taskartifacts`, `ClusterTaskArtifacts`' too.
actor ClusterServerDocuments {
    static let documents = ProcessInfo.processInfo.arguments.contains("-serverdocuments")
    static let served = documents || ClusterQuests.served
    static let off = ProcessInfo.processInfo.arguments.contains("-documentsoff")
    static let shared = ClusterServerDocuments()
    static let withVault = ProcessInfo.processInfo.arguments.contains("-withvault")
    static let items = (withVault ? ["vault:launchfiles"] : []) + (ClusterQuests.served ? ["qstrelaunch"] : []).map { "task:task-" + $0 }
        + (documents ? ["docplan", "listlaunch", "docnotes", "offsite"] : ["offsite"]).map { "task:task-" + $0 }
        + (ClusterTaskArtifacts.served ? ClusterTaskArtifacts.made.map { "task:task-" + $0.id } : [])
    static let now = 1_798_000_000_000.0

    private struct Held {
        var about: ServerDocument.Kind?
        /// A kind made after this app.
        var odd: String?
        var name: String
        var emoji: String?
        var draft = false
        var isPrivate = false
        var version = 1
        var owner = "steve"
        /// The person is in it.
        var joined = true
        /// It has a picture (`ClusterServer.cardImage`).
        var pictured = false
        /// An artifact's type and newest version.
        var artifactType = "html"
        var artifactVersion = 1
    }

    private var held: [String: Held] = [:]
    private var writes = value("-access") != "read"
    private var content: [ServerDocument.Ref: YDoc] = [:]
    private var todos: [ServerDocument.Ref: [JSONValue]] = [:]
    private var said: [String: [JSONValue]] = [:]
    private var seq = 1
    /// Updates taken, for a test to read (`UpdatesProbe`).
    private var updates = 0
    /// `-createfails`: the first one asked for is not made.
    private var createFails = ProcessInfo.processInfo.arguments.contains("-createfails")

    static func value(_ name: String, _ offset: Int = 1) -> String? {
        let arguments = ProcessInfo.processInfo.arguments
        guard let index = arguments.firstIndex(of: name), arguments.indices.contains(index + offset) else { return nil }
        return arguments[index + offset]
    }

    init() {
        held = [
            "docplan": Held(about: .document, name: "Launch plan", emoji: "🚀"), "docnotes": Held(about: .document, name: "Interview notes"),
            "docbare": Held(about: .document, name: "Written by an agent"), "docmixed": Held(about: .document, name: "תוכנית ההשקה"), "docempty": Held(about: .document, name: "New Task"), "listlaunch": Held(about: .todoList, name: "Launch checklist", emoji: "✅"),
            "listtrip": Held(about: .todoList, name: "Offsite in Lisbon"), "listempty": Held(about: .todoList, name: "Someday"),
            "offsite": Held(name: "Offsite"),
        ]
        if ClusterPeopleShares.served {
            held["docplan"]?.isPrivate = true
            if ClusterPeopleShares.theirs { held["docplan"]?.owner = "ann" }
        }
        if !Self.documents { held = held.filter { $0.key == "offsite" } }
        if ClusterQuests.served { for quest in ClusterQuests.made { held[quest.id] = Held(about: .quest, name: quest.name, emoji: quest.emoji, owner: quest.owner, joined: quest.joined, pictured: quest.pictured) } }
        if ClusterTaskArtifacts.served { for one in ClusterTaskArtifacts.made { held[one.id] = Held(about: .artifact, name: one.name, emoji: one.emoji, artifactType: one.type) } }
        var long: [(type: String, text: String, props: [String: YAny])] = []
        if ProcessInfo.processInfo.arguments.contains("-long") { for line in 1...80 { long.append(("paragraph", "Line \(line)", [:])) } }
        content[ServerDocument.Ref(.document, "docplan")] = Self.write(long + [
            ("heading", "Launch plan", ["level": .number(1)]),
            ("paragraph", "We ship documents and todo lists to everyone on Tuesday. This page is what is decided and what is left.", [:]),
            ("heading", "What ships", ["level": .number(2)]),
            ("bulletListItem", "Documents you can write together, live", [:]),
            ("bulletListItem", "Todo lists that anyone you share with can tick off", [:]),
            ("bulletListItem", "An agent beside each one, ready to help", [:]),
            ("heading", "Before Tuesday", ["level": .number(2)]),
            ("checkListItem", "Agree on the announcement", ["checked": .bool(true)]),
            ("checkListItem", "Record the short demo", ["checked": .bool(false)]),
            ("checkListItem", "Tell support what is new", ["checked": .bool(false)]),
            ("quote", "Small and finished beats large and almost.", [:]),
        ])
        content[ServerDocument.Ref(.document, "docnotes")] = Self.write([("paragraph", "Three people, three very different mornings.", [:])])
        content[ServerDocument.Ref(.document, "docmixed")] = Self.write([
            ("heading", "תוכנית ההשקה", ["level": .number(1)]),
            ("paragraph", "אנחנו משחררים מסמכים ורשימות ביום שלישי, וכל מה שנשאר כתוב כאן.", [:]),
            ("bulletListItem", "מסמכים שכותבים יחד, בזמן אמת", [:]), ("bulletListItem", "Written in English, between the others", [:]), ("bulletListItem", "רשימות שכל אחד יכול לסמן ב-Happy", [:]),
            ("numberedListItem", "أولا نتفق على الإعلان", [:]), ("numberedListItem", "Then record the short demo", [:]), ("numberedListItem", "وأخيرا نخبر فريق الدعم", [:]),
            ("checkListItem", "להסכים על ההודעה", ["checked": .bool(true)]), ("checkListItem", "Tell support what is new", ["checked": .bool(false)]), ("checkListItem", "להקליט את ההדגמה הקצרה לפני יום שלישי בבוקר", ["checked": .bool(false)]),
            ("quote", "קטן וגמור עדיף על גדול וכמעט.", [:]), ("codeBlock", "let launch = \"שלישי\"", [:]),
        ])
        content[ServerDocument.Ref(.document, "docempty")] = YDoc(clientID: 7)
        content[ServerDocument.Ref(.document, "docbare")] = Self.bare(["Its blocks have no IDs,", "as another editor may write them."])
        let launch = ["Agree on the announcement", "Record the short demo", "Tell support what is new", "Check the pricing page in every language", "Book the room for Tuesday"]
        todos[ServerDocument.Ref(.todoList, "listlaunch")] = launch.enumerated().map { Self.todo("t\($0)", "listlaunch", $1, key: "a\($0)") }
        todos[ServerDocument.Ref(.todoList, "listtrip")] = [
            Self.todo("trip", "listtrip", "Book the flights", key: "a0"),
            Self.todo("trip-h1", "listtrip", "# Where we stay", key: "a1"),
            Self.todo("trip-1", "listtrip", "Compare the two houses near the river", key: "a2"),
            Self.todo("trip-2", "listtrip", "Ask who shares a room", key: "a3"),
            Self.todo("trip-h2", "listtrip", "# Food", key: "a4"),
            Self.todo("trip-3", "listtrip", "Reserve a table for twelve on Thursday", key: "a5"),
            Self.todo("trip-4", "listtrip", "Pick the dates", key: "a6", status: "completed"),
            Self.todo("trip-5", "listtrip", "Tell everyone to check their passport", key: "a7", status: "completed"),
        ]
        todos[ServerDocument.Ref(.todoList, "listempty")] = []
    }

    private static func write(_ lines: [(type: String, text: String, props: [String: YAny])]) -> YDoc {
        let doc = YDoc(clientID: 7)
        let editor = DocumentEditor(doc: doc)
        editor.reconcile(lines.enumerated().map { index, line in
            var props = Dictionary(uniqueKeysWithValues: DocumentSchema.defaults(line.type))
            props.merge(line.props) { $1 }
            return DocumentBlock(id: "block-\(index)", type: line.type, props: props, content: .inline([DocumentRun(line.text)]))
        })
        editor.onLinesChange = nil
        return doc
    }

    private static func bare(_ lines: [String]) -> YDoc {
        let doc = YDoc(clientID: 7)
        doc.transact { tr in
            let group = YDoc.element("blockGroup")
            doc.getXmlFragment(DocumentSchema.fragment).insert(tr, at: 0, [group])
            for (index, line) in lines.enumerated() {
                let container = YDoc.element("blockContainer"), paragraph = YDoc.element("paragraph"), text = YDoc.text()
                group.insert(tr, at: index, [container])
                container.insert(tr, at: 0, [paragraph])
                paragraph.insert(tr, at: 0, [text])
                text.insertText(tr, at: 0, line)
            }
        }
        return doc
    }

    /// A todo's ID as the server makes them, 24 letters and digits: the list
    /// takes no tap on a row of any other.
    private static func todoID(_ short: String) -> String {
        let letters = short.filter { $0.isLetter || $0.isNumber }
        return letters + String(repeating: "x", count: max(0, 24 - letters.count))
    }

    private static func todo(_ id: String, _ list: String, _ text: String, key: String, status: String = "active") -> JSONValue {
        .object(["id": .string(todoID(id)), "todoListId": .string(list), "text": .string(text), "status": .string(status), "orderKey": .string(key),
                 "authorUserId": .string("steve"), "createdAt": .number(now), "updatedAt": .number(now), "version": .string("1")])
    }

    // MARK: Its tasks

    private func about(_ id: String) -> JSONValue? {
        guard let task = held[id], task.about.map({ !Self.off || $0 == .quest }) ?? !Self.off, let kind = task.about?.wire ?? task.odd else { return nil }
        return .object(["kind": .string(kind), "id": .string(id), "format": .number(1)])
    }

    private func agent(_ id: String) -> JSONValue {
        var agent: [String: JSONValue] = ["id": .string(id), "status": .string("idle"), "version": .string("\(held[id]?.version ?? 1)")]
        if let about = about(id) { agent["about"] = about }
        return .object(agent)
    }

    private func task(_ id: String) -> JSONValue {
        guard let one = held[id] else { return .null }
        var task: [String: JSONValue] = ["id": .string("task-" + id), "name": .string(one.name), "ownerUserId": .string(one.owner), "status": .string("active"), "canEdit": .bool(writes),
                                         "draft": .bool(one.draft), "private": .bool(one.isPrivate), "version": .string("\(one.version)"), "agent": agent(id)]
        if let emoji = one.emoji { task["avatar"] = .object(["kind": .string("emoji"), "emoji": .string(emoji)]) }
        if one.pictured { task["avatar"] = Self.picture }
        if let about = about(id) { task["about"] = about }
        if ClusterPeopleShares.served, !ClusterPeopleShares.old { task["sharedWith"] = sharedWith(id) }
        return .object(task)
    }

    private func sharedWith(_ id: String) -> JSONValue { .array((ClusterPeopleShares.people["task:task-" + id] ?? []).map(JSONValue.string)) }

    /// Its people changed (`ClusterPeopleShares`); the events to tell.
    func sharedNow(_ id: String) -> [(type: String, payload: String)] { updated(id, ["sharedWith": sharedWith(id)]) }

    private static let picture = JSONValue.object(["kind": .string("image"), "thumbhash": .string(ClusterServer.cardImage.thumbhash), "source": .string("user")])

    /// `GET /v0/quests`: those there are, newest first, and last one as a
    /// server lists it whose quests are no tasks yet.
    private func quests() -> JSONValue {
        let order = ClusterQuests.made.map(\.id)
        let ids = held.keys.filter { held[$0]?.about == .quest }.sorted { (order.firstIndex(of: $0) ?? -1) < (order.firstIndex(of: $1) ?? -1) }
        return .object(["quests": .array(ids.map { id in
            let one = held[id]!, task = task(id)
            return .object(["id": .string(id), "agentId": .string(id), "taskId": .string("task-" + id), "name": .string(one.name), "avatar": task["avatar"] ?? .null, "ownerUserId": .string(one.owner),
                            "creatorAgentId": .null, "private": .bool(one.isPrivate), "createdAt": .number(Self.now), "updatedAt": .number(Self.now), "version": .number(Self.now), "taskVersion": .string("\(one.version)")])
        } + [.object(["id": .string("qsthiring"), "name": .string("Hiring"), "avatar": .null, "ownerUserId": .null, "creatorAgentId": .null, "version": .number(1)])])])
    }

    private static func text(_ value: JSONValue) -> String { String(decoding: (try? JSONEncoder().encode(value)) ?? Data(), as: UTF8.self) }

    /// The bootstrap with them among its tasks.
    func added(to bootstrap: String) -> String {
        let ids = held.keys.sorted()
        return bootstrap.replacingOccurrences(of: #""tasks":["#, with: #""tasks":["# + ids.map { Self.text(task($0)) + "," }.joined())
            .replacingOccurrences(of: #""taskMemberships":["#, with: #""taskMemberships":["# + ids.filter { held[$0]?.joined == true }.map { #"{"taskId":"task-\#($0)"},"# }.joined())
            .replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"search":true,"taskDrafts":true,"entityAvatars":true,"entityIcons":true,"entityArt":true,"entityEmoji":true,"entityCanEdit":true,"# + (ClusterPeopleShares.served && !ClusterSidebarFolders.served ? ClusterPeopleShares.capabilities.joined(separator: ",") + "," : ""))
    }

    private func updated(_ id: String, _ changes: [String: JSONValue]) -> [(type: String, payload: String)] {
        guard var one = held[id] else { return [] }
        let previous = one.version
        one.version += 1
        held[id] = one
        func event(_ key: String, _ value: String, _ changes: [String: JSONValue]) -> String {
            Self.text(.object([key: .string(value), "previousVersion": .string("\(previous)"), "version": .string("\(one.version)"), "changes": .object(changes)]))
        }
        var events = [(type: "task.updated", payload: event("taskId", "task-" + id, changes))]
        if let about = changes["about"] { events.append((type: "agent.updated", payload: event("agentId", id, ["about": about].merging(changes.filter { $0.key == "updatedAt" }) { $1 }))) }
        if one.about == .quest { events.append((type: Quest.event, payload: #"{"questId":"\#(id)"}"#)) }
        return events
    }

    /// Someone else changes what the person may do; the events to tell.
    func change(_ id: String, to access: String) -> [(type: String, payload: String)] {
        if access == "none" {
            let quest = held.removeValue(forKey: id)?.about == .quest
            // A quest made private is said by its list alone, naming none.
            return quest ? [(type: Quest.event, payload: "{}")] : [(type: "task.removed", payload: #"{"taskId":"task-\#(id)"}"#)]
        }
        writes = access != "read"
        return [(type: "policies.changed", payload: "{}")]
    }

    // MARK: Its vault

    private var holdsVault = withVault
    private var loses = value("-loses")
    private static let files = [
        (id: "announcement", name: "Announcement.md", type: "text/markdown", text: "# We are live\n\nDocuments and todo lists are here for everyone.\n"),
        (id: "timeline", name: "Timeline.txt", type: "text/plain", text: "Monday: rehearsal\nTuesday: launch\n"),
    ]

    /// What `-loses` takes away once `path` is asked for, and when; once.
    func losing(_ path: String) -> (seconds: Double, events: @Sendable () async -> [(type: String, payload: String)])? {
        guard let what = loses, let part = Self.value("-loses", 2), path.contains(part), let seconds = Self.value("-loses", 3).flatMap(Double.init) else { return nil }
        loses = nil
        return (seconds, { what == "vault" ? await self.loseVault() : await self.change(what, to: "none") })
    }

    private func loseVault() -> [(type: String, payload: String)] {
        holdsVault = false
        return [(type: "policies.changed", payload: "{}")]
    }

    private static func item(_ file: (id: String, name: String, type: String, text: String)) -> JSONValue {
        let by = JSONValue.object(["userId": .string("steve"), "agentId": .null])
        return .object(["id": .string(file.id), "vaultId": .string("launchfiles"), "parentId": .null, "name": .string(file.name), "kind": .string("file"), "latestVersion": .number(1),
                        "size": .number(Double(file.text.utf8.count)), "sha256": .null, "mediaType": .string(file.type), "artifact": .null, "createdAt": .number(now), "createdBy": by,
                        "updatedAt": .number(now), "updatedBy": by, "deletedAt": .null, "version": .string("v1")])
    }

    /// `/v0/vaults/launchfiles` and what is in it; the list of vaults with it.
    private func vault(_ route: String) -> HTTP1Response? {
        func ok(_ value: JSONValue, _ status: Int = 200) -> HTTP1Response { HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(Self.text(value).utf8)) }
        let one = JSONValue.object(["id": .string("launchfiles"), "name": .string("Launch files"), "access": .string("write")])
        if route == "/v0/vaults" {
            let files = JSONValue.object(["id": .string("files"), "name": .string("Files"), "access": .string("write"), "defaultVault": .bool(true)])
            return ok(.object(["vaults": .array([files] + (holdsVault ? [one] : []))]))
        }
        let path = "/v0/vaults/launchfiles"
        guard route.hasPrefix(path) else { return nil }
        guard holdsVault else { return ok(.object(["code": .string("forbidden"), "error": .string("No policy allows it.")]), 403) }
        switch route.dropFirst(path.count) {
        case "": return ok(.object(["vault": one]))
        case "/items": return ok(.object(["items": .array(Self.files.map(Self.item)), "nextPageCursor": .null]))
        case let rest:
            let parts = rest.split(separator: "/")
            guard parts.count >= 2, parts[0] == "files", let file = Self.files.first(where: { $0.id == parts[1] }) else { return ok(.object(["code": .string("not_found"), "error": .string("Not found")]), 404) }
            if parts.last == "content" { return HTTP1Response(status: 200, headers: ["content-type": file.type], body: Data(file.text.utf8)) }
            return ok(.object(["file": Self.item(file), "path": .string(file.name), "ancestors": .array([]), "inTrash": .bool(false)]))
        }
    }

    /// The vault and its files a search for `asked` finds.
    private func vaultFound(_ asked: String, from rank: Int) -> [JSONValue] {
        guard holdsVault, !asked.isEmpty else { return [] }
        var found: [JSONValue] = []
        func add(_ type: String, _ key: String, _ more: [String: JSONValue]) {
            found.append(.object(["type": .string(type), "key": .string(key), "rank": .number(Double(rank + found.count + 1)), "vaultId": .string("launchfiles")].merging(more) { $1 }))
        }
        if "launch files".contains(asked) { add("vault", "vault:launchfiles", ["name": .string("Launch files")]) }
        for file in Self.files where (file.name + file.text).lowercased().contains(asked) {
            add("vault_file", "vault_file:" + file.id, ["fileId": .string(file.id), "name": .string(file.name), "path": .string(file.name), "kind": .string("file")])
        }
        return found
    }

    /// The plain task's agent turns it into `kind`.
    func become(_ kind: String) -> [(type: String, payload: String)] {
        if let known = ServerDocument.Kind(wire: kind, format: 1) {
            held["offsite"]?.about = known
            let ref = ServerDocument.Ref(known, "offsite")
            if known == .quest || known == .artifact { return updated("offsite", ["about": about("offsite")!, "updatedAt": .number(Self.now)]) }
            if known == .document { content[ref] = Self.write([("heading", "Offsite", ["level": .number(1)]), ("paragraph", "Lisbon, the first week of March.", [:])]) } else { todos[ref] = [Self.todo("o1", "offsite", "Book the house", key: "a0")] }
        } else { held["offsite"]?.odd = kind }
        guard let about = about("offsite") else { return [] }
        return updated("offsite", ["about": about])
    }

    /// Its agent makes the next version of the artifact `id`'s task holds.
    func makeVersion(_ id: String) -> [(type: String, payload: String)] {
        guard var one = held[id], one.about == .artifact else { return [] }
        one.artifactVersion += 1
        held[id] = one
        return [(type: TaskArtifact.event, payload: Self.text(.object([
            "taskArtifactId": .string(id), "agentId": .string(id), "previousVersion": .string(ClusterTaskArtifacts.stamp(id, one.artifactVersion - 1)), "version": .string(ClusterTaskArtifacts.stamp(id, one.artifactVersion)),
            "changes": ClusterTaskArtifacts.changes(id, name: one.name, type: one.artifactType, version: one.artifactVersion),
        ])))]
    }

    /// The server names an unnamed one.
    func name(_ id: String) -> [(type: String, payload: String)] {
        guard held[id]?.name == "New Task" else { return [] }
        held[id]?.name = "Ideas for the offsite"
        return updated(id, ["name": .string("Ideas for the offsite")])
    }

    /// Written in, titled or written to: a draft is one no longer.
    private func publish(_ id: String) -> [(type: String, payload: String)] {
        guard held[id]?.draft == true else { return [] }
        held[id]?.draft = false
        return updated(id, ["draft": .bool(false)])
    }

    // MARK: Routes

    func answer(_ method: String, _ path: String, sent: JSONValue?) -> (response: HTTP1Response, events: [(type: String, payload: String)])? {
        guard Self.served else { return nil }
        let route = path.split(separator: "?").first.map(String.init) ?? path
        func ok(_ value: JSONValue, _ status: Int = 200, _ events: [(type: String, payload: String)] = []) -> (HTTP1Response, [(type: String, payload: String)]) {
            (HTTP1Response(status: status, headers: ["content-type": "application/json"], body: (try? JSONEncoder().encode(value)) ?? Data()), events)
        }
        let missing = ok(.object(["code": .string("not_found"), "error": .string("Not found")]), 404)
        if method == "GET", route == "/v0/config" {
            let documents = Self.documents && !Self.off, quests = ClusterQuests.served
            let kinds = ServerDocument.Kind.allCases.filter { $0.isMade ? documents : $0 == .quest && quests }.map { JSONValue.object(["kind": .string($0.wire), "format": .number(1)]) }
            return ok(.object(["config": .object(["taskContentKinds": .array(kinds), "featureFlags": .array((documents ? [.string("documents")] : []) + (quests ? [.string(Quest.featureFlag)] : []) + (ClusterTaskArtifacts.served && !Self.off ? [.string(TaskArtifact.featureFlag)] : []))])]))
        }
        if ClusterQuests.served, method == "GET", route == "/v0/quests" {
            return ClusterQuests.fails ? ok(.object(["error": .string("internal")]), 500) : ok(ClusterQuests.none ? .object(["quests": .array([])]) : quests())
        }
        if Self.withVault, method == "GET", let answer = vault(route) { return (answer, []) }
        if method == "POST", route == "/v0/search" {
            let asked = sent?["q"]?.stringValue?.lowercased() ?? ""
            var found: [JSONValue] = []
            for (id, one) in held.sorted(by: { $0.key < $1.key }) where !asked.isEmpty && one.name.lowercased().contains(asked) {
                var result: [String: JSONValue] = ["type": .string("task"), "key": .string("task:task-" + id), "rank": .number(Double(found.count + 1)), "id": .string("task-" + id), "agentId": .string(id), "title": .string(one.name), "joined": .bool(true)]
                if let about = about(id) { result["about"] = about }
                if one.about == .quest { result["taskId"] = result["id"]; result["avatar"] = task(id)["avatar"]; result["joined"] = .bool(one.joined) }
                found.append(.object(result))
            }
            // Vaults only where the phone asks for them.
            let types = sent?["types"]?.arrayValue ?? []
            found += vaultFound(asked, from: found.count).filter { $0["type"].map(types.contains) == true }
            return ok(.object(["results": .array(found), "truncated": .bool(false), "partial": .bool(false)]))
        }
        if method == "POST", route == "/v0/tasks", let wire = sent?["about"]?["kind"]?.stringValue, let kind = ServerDocument.Kind(wire: wire, format: 1) {
            if createFails {
                createFails = false
                return ok(.object(["code": .string("unavailable"), "error": .string("Try again")]), 500)
            }
            let id = sent?["agentId"]?.stringValue ?? "made", taskId = sent?["id"]?.stringValue ?? ""
            // Named by the phone; the harness's own are `task-<agent>`.
            names[taskId] = id
            var events: [(type: String, payload: String)] = []
            if held[id] == nil {
                held[id] = Held(about: kind, name: sent?["name"]?.stringValue ?? "New Task", draft: sent?["draft"]?.boolValue == true)
                // With no blocks at all, as the server makes one.
                if kind == .document { content[.init(kind, id)] = YDoc(clientID: 7) } else { todos[.init(kind, id)] = [] }
                events = [(type: "task.created", payload: Self.text(.object(["task": task(id)]))), (type: "task.joined", payload: #"{"membership":{"taskId":"task-\#(id)","orderKey":"a","userId":"steve"}}"#)]
            }
            return ok(.object(["task": task(id), "membership": .object(["taskId": .string("task-" + id)])]), 201, events)
        }
        let parts = route.split(separator: "/").map(String.init)
        guard parts.count >= 3 else { return nil }
        if parts[1] == "tasks" {
            let id = parts[2].hasPrefix("task-") ? String(parts[2].dropFirst(5)) : names[parts[2]] ?? ""
            guard held[id] != nil else { return nil }
            if parts.count == 4, parts[3] == "avatar", method == "GET", held[id]?.pictured == true { return (HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: ClusterServer.cardImage.png), []) }
            if parts.count == 4, parts[3] == "join", method == "POST" {
                held[id]?.joined = true
                let membership = JSONValue.object(["taskId": .string("task-" + id), "orderKey": .string("a"), "userId": .string("steve")])
                return ok(.object(["task": task(id), "membership": membership]), 200, [(type: "task.joined", payload: Self.text(.object(["membership": membership])))])
            }
            if parts.count == 4, parts[3] == "avatar", method == "PUT" || method == "DELETE" {
                let emoji = sent?["emoji"]?.stringValue
                held[id]?.emoji = emoji
                held[id]?.pictured = false
                return ok(.object(["task": task(id)]), 200, updated(id, ["avatar": emoji.map { .object(["kind": .string("emoji"), "emoji": .string($0)]) } ?? .null]))
            }
            guard parts.count == 3 else { return nil }
            guard method == "PATCH" else { return ok(.object(["task": task(id)])) }
            guard writes else { return ok(.object(["code": .string("forbidden"), "error": .string("You can only read this.")]), 403) }
            var changes: [String: JSONValue] = [:]
            if let name = sent?["name"]?.stringValue {
                held[id]?.name = name
                changes["name"] = .string(name)
                if held[id]?.draft == true { held[id]?.draft = false; changes["draft"] = .bool(false) }
            }
            if let isPrivate = sent?["private"]?.boolValue { held[id]?.isPrivate = isPrivate; changes["private"] = .bool(isPrivate) }
            let events = updated(id, changes)
            return ok(.object(["task": task(id)]), 200, events)
        }
        if parts[1] == "agents", held[parts[2]] != nil || Self.items.contains("task:task-" + parts[2]) {
            guard held[parts[2]] != nil else { return missing }
            return chat(method, parts, sent).map { ok($0.0, 200, $0.1) }
        }
        guard let kind = ServerDocument.Kind.allCases.first(where: { $0.entry.path == parts[1] }) else { return nil }
        let ref = ServerDocument.Ref(kind, parts[2]), rest = parts.dropFirst(3).joined(separator: "/")
        let absent = kind == .artifact ? ok(.object(["code": .string("not_found"), "error": .string("No such agent.")]), 404) : missing
        guard Self.documents, !Self.off, let one = held[ref.id], one.about == kind else { return absent }
        if kind == .artifact {
            return ClusterTaskArtifacts.answer(method, parts, name: one.name, type: one.artifactType, version: one.artifactVersion, writes: writes).map { ($0, []) } ?? absent
        }
        // Someone who may only read changes nothing.
        guard method == "GET" || writes || ["subscribe", "unsubscribe", "presence"].contains(rest) else {
            return ok(.object(["code": .string("forbidden"), "error": .string("You can only read this.")]), 403)
        }
        switch (method, rest) {
        case ("GET", "state"):
            guard let doc = content[ref] else { return missing }
            return ok(.object(["seq": .number(Double(seq)), "update": .string(Data(doc.encodeStateAsUpdate(since: [:])).base64EncodedString()),
                               "stateVector": .string(Data(YDoc.encodeStateVector(doc.stateVector())).base64EncodedString())]))
        case ("POST", "updates"):
            if let update = sent?["update"]?.stringValue.flatMap({ Data(base64Encoded: $0) }) { try? content[ref]?.applyUpdate(Array(update)) }
            seq += 1
            updates += 1
            let count = updates
            Task { @MainActor in UpdatesProbe.show(count) }
            return ok(.object(["seq": .number(Double(seq))]), 200, publish(ref.id))
        case ("POST", "subscribe"), ("POST", "unsubscribe"), ("POST", "presence"): return ok(.object(["seq": .number(Double(seq))]))
        case ("GET", "todos"):
            let scope = URLComponents(string: path)?.queryItems?.first { $0.name == "scope" }?.value ?? "active"
            return ok(.object(["todos": .array((todos[ref] ?? []).filter { $0["status"]?.stringValue == scope })]))
        case ("POST", "todos"):
            let made = Self.todo(sent?["id"]?.stringValue ?? "", ref.id, sent?["text"]?.stringValue ?? "", key: "Z")
            todos[ref, default: []].insert(made, at: 0)
            return ok(.object(["todo": made]), 201, publish(ref.id))
        default:
            guard method == "PATCH", parts.count == 5, parts[3] == "todos", let index = todos[ref]?.firstIndex(where: { $0["id"]?.stringValue == parts[4] }),
                  var todo = todos[ref]?[index].objectValue else { return missing }
            for field in ["text", "status"] { if let value = sent?[field] { todo[field] = value } }
            todo["version"] = .string("2")
            todos[ref]?[index] = .object(todo)
            return ok(.object(["todo": .object(todo)]))
        }
    }

    /// The task IDs the phone gave, by their agents.
    private var names: [String: String] = [:]
    private var lastMade: String? { names.values.first }
    /// The one made here last, to be named.
    func made() -> String? { lastMade }

    /// Its agent's conversation: empty, or with one turn (`-chatted`).
    private func chat(_ method: String, _ parts: [String], _ sent: JSONValue?) -> (JSONValue, [(type: String, payload: String)])? {
        let id = parts[2], rest = parts.dropFirst(3).joined(separator: "/")
        if method == "GET", rest.isEmpty { return (.object(["agent": agent(id)]), []) }
        if rest == "bootstrap" {
            let mode = JSONValue.object(["providerId": .string("claude-code"), "modelId": .string("anthropic/opus-5"), "effort": .string("high"), "serviceTier": .null, "permissionMode": .string("auto")])
            return (.object(["agent": agent(id), "mode": mode, "pending": .array([]), "slashCommands": .array([])]), [])
        }
        // Taken, and counted for a test to read.
        if ClusterTaskArtifacts.served, method == "POST", rest == "send" {
            updates += 1
            let count = updates
            Task { @MainActor in UpdatesProbe.show(count) }
            return (.object([:]), [])
        }
        guard method == "GET", rest == "messages" else { return nil }
        guard ProcessInfo.processInfo.arguments.contains("-chatted") else { return (.object(["hasMore": .bool(false), "runs": .array([])]), []) }
        func text(_ words: String) -> JSONValue { .array([.object(["type": .string("text"), "text": .string(words)])]) }
        // `-longchat`: turns enough to scroll through, each named by its number.
        if ProcessInfo.processInfo.arguments.contains("-longchat") {
            func turn(_ number: Int) -> JSONValue {
                let at = Self.now + Double(number) * 60_000, run = "r\(number)"
                let asked: [String: JSONValue] = ["id": .string("q\(number)"), "role": .string("user"), "createdAt": .number(at), "status": .string("accepted"), "delivery": .string("queue"), "mode": .null,
                                                  "runId": .string(run), "metadata": .object([:]), "content": text("Question \(number)")]
                let answered: [String: JSONValue] = ["id": .string("a\(number)"), "role": .string("agent"), "createdAt": .number(at + 8000), "metadata": .object([:]),
                                                     "content": text("Answer \(number).\n\nA second line of it.")]
                return .object(["id": .string(run), "status": .string("completed"), "startedAt": .number(at), "endedAt": .number(at + 9000), "reason": .string("completed"),
                                "messages": .array([.object(asked), .object(answered)])])
            }
            return (.object(["hasMore": .bool(false), "runs": .array((1...30).map(turn))]), [])
        }
        return (.object(["hasMore": .bool(false), "runs": .array([.object([
            "id": .string("r"), "status": .string("completed"), "startedAt": .number(Self.now), "endedAt": .number(Self.now + 9000), "reason": .string("completed"),
            "messages": .array([
                .object(["id": .string("q"), "role": .string("user"), "createdAt": .number(Self.now), "status": .string("accepted"), "delivery": .string("queue"), "mode": .null,
                         "runId": .string("r"), "metadata": .object([:]), "content": text("What is left before Tuesday?")]),
                .object(["id": .string("a"), "role": .string("agent"), "createdAt": .number(Self.now + 8000), "metadata": .object([:]),
                         "content": text("Two things are still open:\n\n- **Record the short demo**\n- **Tell support what is new**\n\nThe announcement is agreed. I can draft the note to support if you like.")]),
            ]),
        ])])]), [])
    }

    // MARK: What `-open` shows

    /// Home as it comes to know of them, within a moment.
    @MainActor private static func known(_ session: Session) async {
        for _ in 0..<100 where session.home.documents == nil || !session.home.loaded { try? await Task.sleep(for: .milliseconds(50)) }
    }

    /// `-open` and `-panel`, on home in the phone's stack or the app's shell.
    @MainActor static func open(_ open: String, session: Session, home: AgentHomeViewController, window: UIWindow, show: (UIViewController) -> Void) async -> Bool {
        UpdatesProbe.install(in: window)
        if ProcessInfo.processInfo.arguments.contains("-sizes") { sizes(window) }
        await known(session)
        if open == "composemenu" {
            show(NewTabViewController(session: session))
            return true
        }
        if open.hasPrefix("agentlink:") {
            show(ChatViewController(session: session, agentId: String(open.dropFirst("agentlink:".count)), title: "", spaceId: nil, intro: nil))
            return true
        }
        if open.hasPrefix("questlink:") {
            // As a tap on `happy://quests/<id>` in a message.
            home.openReference(.init(kind: "quest", id: String(open.dropFirst("questlink:".count))), references: session.snapshot.references, rows: session.snapshot.allRows, session: session)
            return true
        }
        guard let ref = ServerDocument.Ref(open) else { return false }
        let screen = ServerDocumentScreens.make(session: session, ref: ref, name: nil)
        show(screen)
        try? await Task.sleep(for: .seconds(2))
        let page = (screen as? any ServerDocumentShowing)?.server
        resize(window)
        switch value("-panel") {
        case "chat": page?.openSidebar()
        case "share":
            if let row = session.home.content(ref.id) { ShareActions.documentItem(row, session: session, from: screen)?.run() }
        case "chattyping":
            page?.openSidebar()
            try? await Task.sleep(for: .seconds(2))
            if let chat = window.rootViewController?.view.window.flatMap({ top($0) }) { textView(in: chat.view)?.becomeFirstResponder() }
        case "completed": (screen as? TodoListViewController)?.activated(TodoListItems.toggleID)
        case "refused":
            _ = await shared.change(ref.id, to: "read")
            await session.engine.todos.add(ref.key, text: "Order the cake")
        default: break
        }
        return true
    }

    @MainActor private static func resize(_ window: UIWindow) {
        for step in 0..<8 {
            guard let width = value("-resize", step * 2 + 1).flatMap(Double.init), let seconds = value("-resize", step * 2 + 2).flatMap(Double.init) else { return }
            Task {
                try? await Task.sleep(for: .seconds(seconds))
                let screen = window.screen.bounds
                window.frame = CGRect(x: 0, y: 0, width: width == 0 ? screen.width : width, height: screen.height)
            }
        }
    }

    @MainActor private static func folds(_ window: UIWindow) -> String {
        guard #available(iOS 27.1, *) else { return "" }
        let all = window.reservedRegions(kind: .division, options: .includeInactive) + window.reservedRegions(kind: .occlusion, options: .includeInactive)
        return " bar=\(window.traitCollection.verticalBarEdge.rawValue) folds=" + all.map { "\($0.kind == .division ? "div" : "occ")\($0.frame) m=\($0.margins) on=\($0.isActive)" }.joined(separator: "; ")
    }

    /// `-sizes`: the window's size, class and safe area on the console, whenever they change.
    @MainActor private static func sizes(_ window: UIWindow) {
        Task {
            var last = ""
            while !Task.isCancelled {
                let traits = window.traitCollection, safe = window.safeAreaInsets
                let now = "SIZES \(window.bounds.size) h=\(traits.horizontalSizeClass.rawValue) v=\(traits.verticalSizeClass.rawValue) safe=\(safe) idiom=\(traits.userInterfaceIdiom.rawValue) scale=\(traits.displayScale)" + folds(window)
                if now != last { print(now); last = now }
                try? await Task.sleep(for: .milliseconds(200))
            }
        }
    }

    @MainActor private static func top(_ window: UIWindow) -> UIViewController? {
        var top = window.rootViewController
        while let over = top?.presentedViewController { top = over }
        return top
    }

    @MainActor private static func textView(in view: UIView) -> UIView? {
        if let view = view as? UITextView, view.isEditable, view.window != nil { return view }
        return view.subviews.lazy.compactMap { textView(in: $0) }.first
    }
}

/// How many document updates the server took: the value of a 1-point
/// element, "harness-document-updates".
@MainActor
enum UpdatesProbe {
    private static let view = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))

    static func install(in window: UIWindow) {
        view.isAccessibilityElement = true
        view.accessibilityIdentifier = "harness-document-updates"
        if view.accessibilityValue == nil { view.accessibilityValue = "0" }
        window.addSubview(view)
    }

    static func show(_ count: Int) { view.accessibilityValue = "\(count)" }
}
#endif
