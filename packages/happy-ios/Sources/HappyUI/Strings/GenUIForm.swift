import Foundation
import HappyCore

extension Strings {
    /// A Gen UI form's words: the line under its card, a field's error, its
    /// pickers' buttons. Not in happy-app's catalogs: every language's are in
    /// `TranslationCatalog.nativeSources` (`genUIFormSources`).
    enum GenUIForm {
        static var waiting: String { L.native_genuiForm_waiting }
        static func waiting(until time: String) -> String {
            L.native_genuiForm_waitingUntil(time: time)
        }
        static var open: String { L.native_genuiForm_open }
        static var sending: String { L.native_genuiForm_sending }
        static var answered: String { L.native_genuiForm_answered }
        static var expired: String { L.native_genuiForm_expired }
        static var cancelled: String { L.native_genuiForm_cancelled }
        static var unsupported: String { L.native_genuiForm_unsupported }
        static var failed: String { L.native_genuiForm_failed }
        static var refused: String { L.native_genuiForm_refused }
        static var check: String { L.native_genuiForm_check }
        static var choose: String { L.native_genuiForm_choose }
        /// An empty date field's placeholder.
        static var pickDate: String { L.native_genuiForm_date }
        static var clear: String { L.native_genuiForm_clear }
        /// The row a non-blocking form's answer is drawn as.
        /// Off the main thread, in the planner's `language`.
        static func formAnswered(language: String) -> String {
            appText(for: language).native_genuiForm_formAnswered
        }

        /// What is wrong with a field, under it.
        static func issue(_ issue: GenUIFormIssue) -> String {
            switch issue {
            case .required: L.native_genuiForm_required
            case .mustAccept: L.native_genuiForm_mustAccept
            case .tooShort(let count): L.native_genuiForm_tooShort(count: "\(count)")
            case .tooLong(let count): L.native_genuiForm_tooLong(count: "\(count)")
            case .email: L.native_genuiForm_email
            case .url: L.native_genuiForm_url
            case .number: L.native_genuiForm_number
            case .tooSmall(let value): L.native_genuiForm_tooSmall(value: number(value))
            case .tooLarge(let value): L.native_genuiForm_tooLarge(value: number(value))
            case .date: L.native_genuiForm_date
            case .otherEmpty: L.native_genuiForm_otherEmpty
            case .tooFew(let count): L.native_genuiForm_tooFew(count: "\(count)")
            case .tooMany(let count): L.native_genuiForm_tooMany(count: "\(count)")
            case .server(let message): message.isEmpty ? L.native_genuiForm_check : message
            }
        }

        private static func number(_ value: Double) -> String {
            value.rounded() == value && abs(value) < 1e15 ? String(Int64(value)) : String(value)
        }
    }
}
