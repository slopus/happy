import Foundation
import HappyWire

/// A Happy Cloud server's document, todo list, quest or artifact: an ordinary task that
/// says it is one (`AgentWire.About`), while the server's flag for its kind
/// is on.
/// Its name, picture, owner, privacy, menu, sidebar row, link and search
/// result are its task's; its ID is the task's agent's. What is here is the
/// little the app knows beside that: which kinds there are, and how a
/// kind's content is named.
///
/// Not a `rich_document` or `todo` artifact, which stay what they are,
/// though they open the same editor and the same list; nor one of the
/// catalog's artifacts (`ArtifactSource`).
public enum ServerDocument {
    /// The kinds of content this app can show. A server may have others,
    /// and newer formats of these: such a task is the plain task it is.
    /// Everything about a kind is its `entry`, and what draws it, its
    /// `KindScreen`; nothing else asks which kind one is but its own code.
    public enum Kind: String, CaseIterable, Codable, Sendable {
        case document
        case todoList
        case quest
        case artifact

        struct Entry {
            /// As `about` and the server's config call it.
            var wire: String
            /// The one content format this app reads and writes.
            var format: Int
            /// The `GET /v0/config` feature flag that turns it on.
            var flag: String
            /// Its content's own routes, `/v0/<path>/<agent ID>`; nil for
            /// one with none, which is all in its task: nothing is asked of
            /// the server for it but its task and its conversation.
            var path: String?
            /// What its content is kept under on the phone, `<key>:<agent ID>`.
            var key: String
            /// Its glyph.
            var glyph: String
            /// One without a picture of its own wears its glyph; else the
            /// placeholder its ID picks.
            var wearsGlyph: Bool
            /// The person may make one in the app; else agents alone do.
            var isMade: Bool
            /// What it is: a search hit's detail, its row on the New Tab page.
            var label: String
            /// What an unnamed one is shown as, never sent as its name.
            var untitled: String
        }

        var entry: Entry {
            switch self {
            case .document:
                Entry(wire: "document", format: 1, flag: "documents", path: "documents", key: "document", glyph: "doc", wearsGlyph: true, isMade: true,
                      label: L.native_serverDocuments_document, untitled: L.native_serverDocuments_untitledDocument)
            case .todoList:
                Entry(wire: "todo_list", format: 1, flag: "documents", path: "todo-lists", key: "todolist", glyph: "tasks", wearsGlyph: true, isMade: true,
                      label: L.native_serverDocuments_todoList, untitled: L.native_serverDocuments_untitledList)
            case .quest:
                Entry(wire: "quest", format: 1, flag: Quest.featureFlag, path: nil, key: "quest", glyph: "quests", wearsGlyph: false, isMade: false,
                      label: L.native_quests_untitled, untitled: L.native_quests_untitled)
            case .artifact:
                Entry(wire: "artifact", format: 1, flag: TaskArtifact.featureFlag, path: "task-artifacts", key: "task-artifact", glyph: "doc", wearsGlyph: true, isMade: false,
                      label: L.native_searchShown_artifact, untitled: L.native_agents_untitledArtifact)
            }
        }

        /// The kind a server means by `wire`, where this app reads its `format`.
        public init?(wire: String?, format: Int?) {
            guard let kind = Kind.allCases.first(where: { $0.wire == wire }), kind.entry.format == format else { return nil }
            self = kind
        }

        public var wire: String { entry.wire }
        public var glyph: String { entry.glyph }
        public var label: String { entry.label }
        public var untitled: String { entry.untitled }
        public var isMade: Bool { entry.isMade }

        /// What `id`'s wears while it has no picture of its own.
        public func unpictured(_ id: String) -> Row.Mark { entry.wearsGlyph ? .glyph(entry.glyph) : .placeholder(seed: id) }
    }

    /// One's content: its kind and its agent's ID.
    public struct Ref: Hashable, Sendable, Codable {
        public var kind: Kind
        public var id: String

        public init(_ kind: Kind, _ id: String) {
            self.kind = kind
            self.id = id
        }

        public init?(_ key: String) {
            guard let colon = key.firstIndex(of: ":") else { return nil }
            let id = String(key[key.index(after: colon)...])
            guard !id.isEmpty, let kind = Kind.allCases.first(where: { $0.entry.key == key[..<colon] }) else { return nil }
            self.init(kind, id)
        }

        /// What the content engines (`DocumentSync`, `TodoLibrary`) know it
        /// by, in the place of an artifact's ID: an ID never holds a colon,
        /// so the two can't be mistaken for each other, on disk either.
        public var key: String { "\(kind.entry.key):\(id)" }
        /// `/v0/documents/<id>`; nil for a kind with no content of its own.
        public var path: String? { kind.entry.path.map { "/v0/\($0)/\(AgentClient.escape(id))" } }
    }

    /// What a server says of them in `GET /v0/config`.
    public struct Offer: Equatable, Sendable {
        /// The kinds whose flag is on: one of any other is shown as a
        /// plain task.
        public var shown: Set<Kind>
        /// Those of them a person may make here, in the server's order.
        public var kinds: [Kind]

        public init(shown: Set<Kind>, kinds: [Kind] = []) {
            self.shown = shown
            self.kinds = kinds.filter { shown.contains($0) && $0.isMade }
        }

        public init(config: JSONValue?) {
            let config = config?["config"]?["featureFlags"] != nil ? config?["config"] : config
            let flags = config?["featureFlags"]?.arrayValue ?? []
            var kinds: [Kind] = []
            for offered in config?[Self.field]?.arrayValue ?? [] {
                guard let kind = Kind(wire: offered["kind"]?.stringValue, format: offered["format"]?.numberValue.flatMap(Int.init(exactly:))), !kinds.contains(kind) else { continue }
                kinds.append(kind)
            }
            self.init(shown: Set(Kind.allCases.filter { flags.contains(.string($0.entry.flag)) }), kinds: kinds)
        }

        /// The config's list of them: `[{ kind, format }]`.
        static let field = "taskContentKinds"

        /// As the phone keeps it between launches, and as `init(config:)` reads it.
        var kept: JSONValue {
            .object(["featureFlags": .array(Set(shown.map(\.entry.flag)).sorted().map(JSONValue.string)),
                     Self.field: .array(kinds.map { .object(["kind": .string($0.wire), "format": .number(Double($0.entry.format))]) })])
        }
    }

    /// Whether `name`, a task's as the server says it, is none yet: until
    /// it is named, by a person or from what is in it, the server calls
    /// every task "New Task", in English and with nothing else to tell it by.
    static func isUnnamed(_ name: String?) -> Bool { name?.isEmpty != false || name == "New Task" }
    /// The most a task's name holds.
    public static let titleLimit = 256

    /// Whether an event may have changed what the person may read or write,
    /// with no word of the tasks it touches.
    static func movesAccess(_ event: String) -> Bool {
        ["policies.changed", "member.updated", "member.removed"].contains(event) || event.hasPrefix("team.") || event.hasPrefix("role.")
    }

    /// What a person typed as a title: one line, its ends trimmed; nil for nothing.
    public static func title(_ typed: String) -> String? {
        // The server takes no control character: a tab pasted in is a space, the rest nothing.
        let spaced = typed.components(separatedBy: CharacterSet.newlines.union(CharacterSet(charactersIn: "\t"))).joined(separator: " ")
        let line = String(String.UnicodeScalarView(spaced.unicodeScalars.filter { $0.properties.generalCategory != .control })).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !line.isEmpty else { return nil }
        return String(String.UnicodeScalarView(line.unicodeScalars.prefix(titleLimit))).trimmingCharacters(in: .whitespaces)
    }
}

/// The title field while it has the keyboard. Until something is typed in
/// it, it goes on showing the name as it changes (the server names an
/// unnamed one by itself, once); what is typed then wins and is saved.
/// A field left as it was saves nothing.
public struct TitleTyping: Equatable, Sendable {
    /// Its name now; empty for none.
    public private(set) var name: String
    public private(set) var typed = false

    public init(name: String) { self.name = name }

    /// Something was typed, or taken away.
    public mutating func edited() { typed = true }

    /// Its name changed meanwhile: what the field shows now, or nil to leave it alone.
    public mutating func heard(_ name: String) -> String? {
        guard name != self.name else { return nil }
        self.name = name
        return typed ? nil : name
    }

    /// The name to save as the field is left, if any.
    public func ended(with text: String) -> String? {
        guard typed, let title = ServerDocument.title(text), title != name else { return nil }
        return title
    }
}

/// Changes a person made that will never be saved: they lost the right to
/// make them while the changes waited. Held until they were told, so they
/// can copy their words.
public struct UnsavedEdits: Equatable, Sendable, Identifiable {
    public var ref: ServerDocument.Ref
    /// Its title when it was last known.
    public var title: String
    /// What they wrote, a line for each block or todo.
    public var text: String

    public var id: String { ref.key }

    public init(ref: ServerDocument.Ref, title: String = "", text: String) {
        self.ref = ref
        self.title = title
        self.text = text
    }

    /// `more` after what `list` holds for the same one.
    static func adding(_ more: UnsavedEdits, to list: [UnsavedEdits]) -> [UnsavedEdits] {
        guard let index = list.firstIndex(where: { $0.ref == more.ref }) else { return list + [more] }
        var list = list
        if !more.text.isEmpty { list[index].text = list[index].text.isEmpty ? more.text : list[index].text + "\n" + more.text }
        if list[index].title.isEmpty { list[index].title = more.title }
        return list
    }

    /// `list` once the person was told of `told`: what was refused while they read it is still to be told.
    static func dropping(_ told: UnsavedEdits, from list: [UnsavedEdits]) -> [UnsavedEdits] {
        guard let index = list.firstIndex(where: { $0.ref == told.ref }) else { return list }
        var list = list
        if list[index].text != told.text, list[index].text.hasPrefix(told.text + "\n") {
            list[index].text = String(list[index].text.dropFirst(told.text.count + 1))
        } else {
            list.remove(at: index)
        }
        return list
    }
}
