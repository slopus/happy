import Foundation
import HappyCore

extension Strings {
    /// Sharing a Space or an automaton with people (`Shares`). Not in
    /// happy-app's catalogs: every language's are in
    /// `TranslationCatalog.nativeSources` (`sharesSources`).
    enum Shares {
        private static func word(_ key: String, _ english: String) -> String {
            localized("native.shares.\(key)", english)
        }

        private static func word(_ key: String, _ values: [String: TranslationValue], _ english: String) -> String {
            localized("native.shares.\(key)", values, english)
        }

        /// The menu's item that opens the people picker.
        static var share: String { word("share", "Share…") }
        /// The system share sheet with the item's link.
        static var shareLink: String { word("shareLink", "Share Link…") }
        /// The picker's title.
        static var title: String { word("title", "Share") }
        /// The picker's button that shares.
        static var send: String { word("send", "Share") }
        static var people: String { word("people", "People") }
        static var search: String { word("search", "Search people") }
        static var message: String { word("message", "Message") }
        static var messagePlaceholder: String { word("messagePlaceholder", "Add a message (optional)") }
        static var messageNone: String { word("messageNone", "None") }
        static var loading: String { word("loading", "Loading people…") }
        static var empty: String { word("empty", "No one else is on this server yet.") }
        static var noMatches: String { word("noMatches", "No one matches your search.") }
        static var failedTitle: String { word("failedTitle", "Couldn’t Share") }
        static var notAllowed: String { word("notAllowed", "You can’t share this.") }
        static var notVisible: String { word("notVisible", "This is no longer available to you.") }
        static var badPeople: String { word("badPeople", "Some of the people you picked aren’t on this server.") }
        static func tooMany(_ count: Int) -> String { word("tooMany", ["count": .number(count)], "Pick at most \(count) people.") }
        static var failed: String { word("failed", "Something went wrong. Try again.") }
        /// A shared row's line, while it is new.
        static func sharedBy(_ name: String?) -> String {
            guard let name, !name.isEmpty else { return word("sharedWithYou", "Shared with you") }
            return word("sharedBy", ["name": .text(name)], "Shared by \(name)")
        }
        /// What a share's confirmation says.
        static func shared(_ count: Int) -> String {
            let form = TranslationCatalog.pluralCategory(language: AppLocalization.language, count: count)
            return word("shared.\(form)", ["count": .number(count)], count == 1 ? "Shared with 1 person" : "Shared with \(count) people")
        }

        static func failure(_ failure: HappyCore.Shares.Failure) -> String {
            switch failure {
            case .notAllowed: notAllowed
            case .notVisible: notVisible
            case .badPeople: badPeople
            case .tooMany: tooMany(HappyCore.Shares.maxPeople)
            case .other: failed
            }
        }
    }
}
