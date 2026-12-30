#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation

/// A Happy Cloud server's quests on `ClusterServer` (`-quests`): the
/// `quests` flag on in `GET /v0/config`, and quests as the tasks they are,
/// served by `ClusterServerDocuments`: one in a picture, made by an agent
/// for Steve and first in his sidebar, one of Olga's he is not in, in an
/// emoji, and one with no picture. The Quests page lists them
/// and one more, "Hiring", as a server does whose quests are no tasks yet.
/// `-open quests` opens that page (`-questsnone`: there are none;
/// `-questsfail`: the list can't be read), `-open quest:<id>` a quest,
/// `-open questlink:<id>` one by its link. `-find <query>` types it into
/// home's search.
enum ClusterQuests {
    static let served = ProcessInfo.processInfo.arguments.contains("-quests")
    static let none = ProcessInfo.processInfo.arguments.contains("-questsnone")
    static let fails = ProcessInfo.processInfo.arguments.contains("-questsfail")

    /// Newest first.
    static let made: [(id: String, name: String, owner: String, emoji: String?, pictured: Bool, joined: Bool)] = [
        ("qstrelaunch", "Website relaunch", "steve", nil, true, true),
        ("qstlaunch", "Q1 launch", "olga", "🚀", false, false),
        ("qstpricing", "New pricing", "steve", nil, false, true),
    ]
}
#endif
