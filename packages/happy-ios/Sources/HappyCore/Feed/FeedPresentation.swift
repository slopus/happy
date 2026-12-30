import Foundation
import HappyWire

/// What a Feed entry is about, as far as its glyph and its changes' noun
/// go (desktop's `feedSubjectKind`): its subject's type and, for an
/// artifact, the type the directory says it is: a todo list's changes are
/// its new todos, a document's its edits.
public enum FeedSubjectKind: String, Equatable, Hashable, Sendable {
    case task, bot, artifact, document, todoList, calendar, surface, unknown

    public init(subject: String, artifactType: String? = nil) {
        switch subject {
        case "task": self = .task
        case "bot": self = .bot
        case "artifact":
            switch artifactType {
            case "todo": self = .todoList
            case "rich_document": self = .document
            case "calendar": self = .calendar
            default: self = .artifact
            }
        case "surface", "vault": self = .surface
        default: self = .unknown
        }
    }
}

/// An avatar on the Feed: a mark as home draws it (a picture over its
/// ThumbHash, a placeholder, Happy's own), round for a person and a
/// rounded square for anything else, or a kind's glyph on its tile.
public enum FeedFace: Equatable, Sendable {
    case mark(Row.Mark, round: Bool)
    case tile(FeedSubjectKind, artifactType: String?)
    /// A cluster with no face of its own: its kind's glyph.
    case clusterTile(String)
}

/// The Feed's words in one language, read from its catalog's own keys
/// (`TranslationCatalog.nativeSources`), so work off the main thread says
/// them in the language its input carries, never the screens' current one.
public struct FeedWords: Equatable, Sendable {
    public let language: String
    private let text: any AppText

    /// A catalog, such as the screens' own (`AppLocalization.screens`);
    /// nil is English.
    public init(catalog: TranslationCatalog?) {
        text = catalog?.text ?? EnglishText()
        language = text.language
    }

    public static let english = FeedWords(catalog: nil)

    /// The catalogs are compiled in, so a language always has the same words.
    public static func == (lhs: FeedWords, rhs: FeedWords) -> Bool { lhs.language == rhs.language }

    /// The CLDR plural form a count takes in `language`.
    static func pluralCategory(language: String, count: Int) -> String {
        TranslationCatalog.pluralCategory(language: language, count: count)
    }

    public var activity: String { text.native_feed_activity }
    public var following: String { text.native_feed_following }
    /// Team's segment: other people's tasks, with how many are open.
    public func team(unread: Int) -> String { unread > 0 ? "\(text.native_feed_teamView) · \(unread)" : text.native_feed_teamView }
    public var teamEmpty: String { text.native_feed_teamViewEmpty }
    public var markAllRead: String { text.native_feed_markAllRead }
    public var open: String { text.native_feed_open }
    public var peek: String { text.native_feed_peek }
    public var empty: String { text.native_feed_empty }
    public var loading: String { text.native_feed_loading }
    public var unavailable: String { text.native_feed_unavailable }
    public var unsupported: String { text.native_feed_unsupported }
    public var everywhere: String { text.native_feed_everywhere }
    public var places: String { text.native_feed_places }
    public var noClusters: String { text.native_feed_noClusters }
    public var loadingClusters: String { text.native_feed_loadingClusters }
    public var clustersUnavailable: String { text.native_feed_clustersUnavailable }
    public var peekEmpty: String { text.native_feed_peekEmpty }
    public var unreadMark: String { text.native_feed_unreadMark }
    public var you: String { text.native_feed_you }
    /// The places that are no one thing: everything, and the team.
    public var everything: String { text.native_feed_everything }
    public var team: String { text.native_feed_team }
    public var muted: String { text.native_feed_muted }
    /// The feed's filter: everything, or its artifacts and tasks.
    public var filter: String { text.native_feed_filter }
    public var all: String { text.native_feed_all }
    public var highlights: String { text.native_feed_highlights }
    public var noHighlightsTitle: String { text.native_feed_noHighlightsTitle }
    public var noHighlights: String { text.native_feed_noHighlights }
    /// A post's long summary, cut at its fourth line, and opened in full.
    public var showMore: String { text.native_feed_showMore }
    public var showLess: String { text.native_feed_showLess }

    public func name(_ filter: FeedFilter) -> String {
        switch filter {
        case .all: all
        case .highlights: highlights
        }
    }

    /// What a place in Following is called.
    public func name(_ name: FeedPlace.Name) -> String {
        switch name {
        case .everything: everything
        case .team: team
        case .named(let name): name
        }
    }

    public func name(_ name: FeedActorName) -> String {
        switch name {
        case .you: you
        case .named(let name): name
        }
    }

    public func follow(_ name: String) -> String { text.native_feed_follow(name: name) }
    public func mute(_ name: String) -> String { text.native_feed_mute(name: name) }
    public func followFailed(_ reason: String) -> String { text.native_feed_followFailed(reason: reason) }
    public func unread(_ count: Int) -> String { text.native_feed_unread(count: count) }

    /// What happened, as the folded changes add up: made, changed some
    /// number of times, or both. A todo list's changes are its new todos,
    /// a document's its edits, an artifact's its new versions.
    public func activity(created: Bool, updates: Int, kind: FeedSubjectKind) -> String {
        var changes = ""
        if updates > 0 {
            switch kind {
            case .todoList: changes = text.native_feed_newTodos(count: updates)
            case .document: changes = text.native_feed_edits(count: updates)
            case .artifact: changes = text.native_feed_versions(count: updates)
            default: changes = text.native_feed_updates(count: updates)
            }
        }
        if created && !changes.isEmpty { return text.native_feed_createdWith(changes: changes) }
        if created { return text.native_feed_created }
        return changes.isEmpty ? text.native_feed_changed : changes
    }

    /// A row's second line: the newest change's own words where it has
    /// them (a new todo's text, as the todo reads now), else what happened.
    public func summary(_ row: FeedRow) -> String {
        row.detail ?? activity(created: row.created, updates: row.updates, kind: row.kind)
    }

    /// Who acted, for VoiceOver: one or two names in full, then how many
    /// more, counting those not known by name yet.
    public func actors(named names: [FeedActorName], count: Int) -> String {
        actors(names.map(name), count: count)
    }

    public func actors(_ names: [String], count: Int) -> String {
        let total = max(count, names.count)
        guard let first = names.first else { return "" }
        if total == 1 { return first }
        if total == 2, names.count >= 2 { return text.native_feed_two(first: first, second: names[1]) }
        let others = total - 1
        return text.native_feed_others(name: first, count: others)
    }
}
