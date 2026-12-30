import Foundation

/// What a screen showing a document, todo list, quest or artifact knows of its task, as
/// home comes: its name, picture and what the person may do with it. Home
/// not listing it is no end of it (it may be archived, or newer than home):
/// the engine asks the server, and only its 404 is (`HomeSnapshot.lostContent`).
public struct ServerDocumentFollowing: Equatable, Sendable {
    public let ref: ServerDocument.Ref
    /// Its task's row as home last had it.
    public private(set) var row: Row?
    /// Made here just now: the person's own to write until home lists it.
    private let made: Bool
    /// Deleted, or no longer theirs to see.
    public private(set) var gone = false

    public init(_ ref: ServerDocument.Ref, made: Bool = false) {
        self.ref = ref
        self.made = made
    }

    /// Home as it is now; whether the server is to be asked for the one.
    public mutating func heard(_ home: HomeSnapshot) -> Bool {
        guard !gone else { return false }
        if home.lostContent.contains(ref.id) {
            gone = true
            row = nil
            return false
        }
        if let held = home.content(ref.id), held.about == ref {
            row = held
            return false
        }
        return home.loaded && !made
    }

    /// Its name; empty while it has none.
    public var name: String { row.map { $0.isPlaceholder ? "" : $0.label } ?? "" }
    /// Whether the person may change its content, name and picture, as the
    /// server says of its task; nil while it isn't known.
    public var edits: Bool? { gone ? false : row.map { $0.canEdit ?? true } ?? (made ? true : nil) }
}

extension HomeSnapshot {
    /// The row of the task with content whose agent is `agentId`, the
    /// person in it or not; nil for any other conversation.
    public func content(_ agentId: String) -> Row? {
        allRows.first { $0.agentId == agentId && $0.about != nil } ?? unjoinedTasks.first { $0.agentId == agentId && $0.about != nil }
    }

    /// What `about` opens here: nothing on a server with its kind's flag off,
    /// nor where what it holds is nothing this app can show.
    public func shows(_ about: ServerDocument.Ref?) -> ServerDocument.Ref? {
        about.flatMap { documents?.shown.contains($0.kind) == true && !plainContent.contains($0) ? $0 : nil }
    }

    /// Whether the server is known to have `kind`'s flag off.
    public func turnedOff(_ kind: ServerDocument.Kind) -> Bool { documents.map { !$0.shown.contains(kind) } ?? false }

    /// Whether `ref` is known to be the plain task here.
    public func isPlain(_ ref: ServerDocument.Ref) -> Bool { turnedOff(ref.kind) || plainContent.contains(ref) }

    /// The quest `id` as the server lists it, whether or not home has its task.
    public func quest(_ id: String) -> Quest? { quests?.first { $0.id == id } }

    /// The picture of `ref`'s task, or what it wears without one.
    public func mark(_ ref: ServerDocument.Ref) -> Row.Mark {
        content(ref.id)?.mark ?? (ref.kind == .quest ? quest(ref.id)?.mark : nil) ?? ref.kind.unpictured(ref.id)
    }
}

extension ServerDocument.Kind {
    /// The one line an empty chat about one says.
    public func chatLine(edits: Bool) -> String {
        switch (self, edits) {
        case (.document, true): L.native_serverDocuments_chatDocument
        case (.document, false): L.native_serverDocuments_chatDocumentRead
        case (.todoList, true): L.native_serverDocuments_chatList
        case (.todoList, false): L.native_serverDocuments_chatListRead
        case (.quest, true): L.native_quests_chat
        case (.quest, false): L.native_quests_chatRead
        case (.artifact, true): L.native_taskArtifacts_chat
        case (.artifact, false): L.native_taskArtifacts_chatRead
        }
    }

    /// What to ask first; for someone who only reads it, nothing that changes it.
    public func chatSuggestions(edits: Bool) -> [String] {
        switch self {
        case .document:
            [L.native_serverDocuments_askSummarize] + (edits ? [L.native_serverDocuments_askProofread, L.native_serverDocuments_askContinue] : [L.native_serverDocuments_askKeyPoints])
        case .todoList:
            [L.native_serverDocuments_askFirst] + (edits ? [L.native_serverDocuments_askSplit, L.native_serverDocuments_askGroup] : [L.native_serverDocuments_askLeft])
        case .quest:
            [L.native_quests_askStatus] + (edits ? [L.native_quests_askPlan, L.native_serverDocuments_askFirst] : [L.native_serverDocuments_askLeft])
        case .artifact:
            [L.native_taskArtifacts_askExplain] + (edits ? [L.native_taskArtifacts_askImprove] : [L.native_serverDocuments_askKeyPoints])
        }
    }
}
