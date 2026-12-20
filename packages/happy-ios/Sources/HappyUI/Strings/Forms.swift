import Foundation
import HappyCore

extension Strings {
    /// The GenUI Forms tray's own words. Not in happy-app's catalogs: every
    /// language's are in `TranslationCatalog.nativeSources` (`formsSources`).
    /// A form's label, title and body are the server's and shown as written.
    enum Forms {

        static func page(_ page: Int, of count: Int) -> String {
            L.native_forms_page(page: page, count: count)
        }
        static var previous: String { L.native_forms_previous }
        static var next: String { L.native_forms_next }
        static var showChanges: String { L.native_forms_showChanges }
        static var hideChanges: String { L.native_forms_hideChanges }
        static func timeLeft(_ time: String) -> String { L.native_forms_timeLeft(time: time) }
        /// What VoiceOver says of the shield on Happy's own security prompt.
        static var securityCheck: String { L.native_forms_securityCheck }
        static var secretValue: String { L.native_forms_secretValue }
        static var secretMissing: String { L.native_forms_secretMissing }
        static var cannotAnswer: String { L.native_forms_cannotAnswer }
        static var failed: String { L.native_forms_failed }
        static var refused: String { L.native_forms_refused }
    }
}
