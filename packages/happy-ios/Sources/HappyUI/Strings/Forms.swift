import Foundation
import HappyCore

extension Strings {
    /// The GenUI Forms tray's own words. Not in happy-app's catalogs: every
    /// language's are in `TranslationCatalog.nativeSources` (`formsSources`).
    /// A form's label, title and body are the server's and shown as written.
    enum Forms {
        private static func word(_ key: String, _ english: String) -> String {
            localized("native.forms.\(key)", english)
        }

        private static func word(_ key: String, _ values: [String: TranslationValue], _ english: String) -> String {
            localized("native.forms.\(key)", values, english)
        }

        static func page(_ page: Int, of count: Int) -> String {
            word("page", ["page": .number(page), "count": .number(count)], "\(page) of \(count)")
        }
        static var previous: String { word("previous", "Previous request") }
        static var next: String { word("next", "Next request") }
        static var showChanges: String { word("showChanges", "Show changes") }
        static var hideChanges: String { word("hideChanges", "Hide changes") }
        static func timeLeft(_ time: String) -> String { word("timeLeft", ["time": .text(time)], "\(time) left") }
        /// What VoiceOver says of the shield on Happy's own security prompt.
        static var securityCheck: String { word("securityCheck", "Security check") }
        static var secretValue: String { word("secretValue", "Paste the secret value") }
        static var secretMissing: String { word("secretMissing", "Paste the value first") }
        static var cannotAnswer: String { word("cannotAnswer", "Waiting for someone who can answer this") }
        static var failed: String { word("failed", "Couldn’t send. Try again.") }
        static var refused: String { word("refused", "Couldn’t send this answer") }
    }
}
