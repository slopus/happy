import Foundation
import HappyCore

/// The Automations screen's words in one language (desktop's Automations
/// page), read from its catalog's own keys (`TranslationCatalog.nativeSources`,
/// `automationsSources`), so the list derived off the main thread says
/// them in the language its input carries.
struct AutomationWords: Equatable, Sendable {
    let language: String
    /// The name the Chief of Staff goes by (`Session.chiefName`), which the
    /// empty list asks.
    let chief: String
    private let text: any AppText

    init(catalog: TranslationCatalog?, chief: String? = nil) {
        text = catalog?.text ?? EnglishText()
        language = text.language
        self.chief = chief ?? text.native_cloudOnboarding_chiefOfStaff
    }

    static let english = AutomationWords(catalog: nil)

    /// The screens' own, for the main thread.
    @MainActor static func screens(chief: String? = nil) -> AutomationWords { AutomationWords(catalog: AppLocalization.screens, chief: chief) }

    /// The catalogs are compiled in, so a language always has the same words.
    static func == (lhs: AutomationWords, rhs: AutomationWords) -> Bool { lhs.language == rhs.language && lhs.chief == rhs.chief }

    var title: String { text.native_automations_title }
    var loading: String { text.native_automations_loading }
    var empty: String { text.native_automations_empty }
    var emptyDetail: String {
        text.native_automations_emptyDetail(name: chief)
    }
    var ask: String { text.native_automations_ask(name: chief) }
    /// The lock beside a name only some people see, for VoiceOver.
    var restricted: String { text.native_automations_restricted }

    /// Its status pill: the state, and how it ended where it did.
    func pill(_ status: Automaton.Status) -> String {
        let state = switch status.state {
        case .ongoing: text.native_automations_ongoing
        case .blocked: text.native_automations_blocked
        case .paused: text.native_automations_paused
        case .completed: text.native_automations_completed
        }
        guard let outcome = status.outcome else { return state }
        let ended = switch outcome {
        case .success: text.native_automations_success
        case .failure: text.native_automations_failure
        case .canceled: text.native_automations_canceled
        }
        return "\(state) · \(ended)"
    }

    /// When it last changed, as desktop's activity cards say it.
    func updated(_ at: Double, now: Date) -> String {
        let seconds = max(0, Int((now.timeIntervalSince1970 * 1000 - at) / 1000))
        if seconds < 30 { return text.native_automations_updatedJustNow }
        if seconds < 60 { return text.native_automations_updatedSeconds(count: seconds) }
        let minutes = seconds / 60
        if minutes < 60 { return text.native_automations_updatedMinutes(count: minutes) }
        let hours = minutes / 60
        if hours < 24 { return text.native_automations_updatedHours(count: hours) }
        return text.native_automations_updatedDays(count: hours / 24)
    }
}
