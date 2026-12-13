import Foundation
import HappyCore

extension Strings {
    /// A Gen UI form's words: the line under its card, a field's error, its
    /// pickers' buttons. Not in happy-app's catalogs: every language's are in
    /// `TranslationCatalog.nativeSources` (`genUIFormSources`).
    enum GenUIForm {
        static var waiting: String { localized("native.genuiForm.waiting", "Waiting for your answer") }
        static func waiting(until time: String) -> String {
            localized("native.genuiForm.waitingUntil", ["time": .text(time)], "Waiting for your answer until \(time)")
        }
        static var open: String { localized("native.genuiForm.open", "Not answered yet") }
        static var sending: String { localized("native.genuiForm.sending", "Sending…") }
        static var answered: String { localized("native.genuiForm.answered", "Answered") }
        static var expired: String { localized("native.genuiForm.expired", "This form expired") }
        static var cancelled: String { localized("native.genuiForm.cancelled", "This form was cancelled") }
        static var unsupported: String { localized("native.genuiForm.unsupported", "This server can’t take answers from here") }
        static var failed: String { localized("native.genuiForm.failed", "Couldn’t send. Try again.") }
        static var refused: String { localized("native.genuiForm.refused", "Couldn’t send this answer") }
        static var check: String { localized("native.genuiForm.check", "Check the marked fields") }
        static var choose: String { localized("native.genuiForm.choose", "Choose…") }
        /// An empty date field's placeholder.
        static var pickDate: String { localized("native.genuiForm.date", "Pick a date") }
        static var clear: String { localized("native.genuiForm.clear", "Clear") }
        static var done: String { localized("native.genuiForm.done", "Done") }
        /// The row a non-blocking form's answer is drawn as.
        /// Off the main thread, in the planner's `language`.
        static func formAnswered(language: String) -> String {
            language == "en" ? "Form answered" : TranslationCatalog.catalog(for: language)("native.genuiForm.formAnswered")
        }

        /// What is wrong with a field, under it.
        static func issue(_ issue: GenUIFormIssue) -> String {
            switch issue {
            case .required: localized("native.genuiForm.required", "Required")
            case .mustAccept: localized("native.genuiForm.mustAccept", "Turn this on to go on")
            case .tooShort(let count): localized("native.genuiForm.tooShort", ["count": .text("\(count)")], "At least \(count) characters")
            case .tooLong(let count): localized("native.genuiForm.tooLong", ["count": .text("\(count)")], "At most \(count) characters")
            case .email: localized("native.genuiForm.email", "Enter an email address")
            case .url: localized("native.genuiForm.url", "Enter a web address")
            case .number: localized("native.genuiForm.number", "Enter a number")
            case .tooSmall(let value): localized("native.genuiForm.tooSmall", ["value": .text(number(value))], "At least \(number(value))")
            case .tooLarge(let value): localized("native.genuiForm.tooLarge", ["value": .text(number(value))], "At most \(number(value))")
            case .date: localized("native.genuiForm.date", "Pick a date")
            case .otherEmpty: localized("native.genuiForm.otherEmpty", "Type your answer")
            case .tooFew(let count): localized("native.genuiForm.tooFew", ["count": .text("\(count)")], "Pick at least \(count)")
            case .tooMany(let count): localized("native.genuiForm.tooMany", ["count": .text("\(count)")], "Pick at most \(count)")
            case .server(let message): message.isEmpty ? localized("native.genuiForm.check", "Check the marked fields") : message
            }
        }

        private static func number(_ value: Double) -> String {
            value.rounded() == value && abs(value) < 1e15 ? String(Int64(value)) : String(value)
        }
    }
}
