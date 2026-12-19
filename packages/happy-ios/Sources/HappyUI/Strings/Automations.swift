import Foundation
import HappyCore

/// The Automations screen's words in one language (desktop's Automations
/// page), read from its catalog's own keys (`TranslationCatalog.nativeSources`,
/// `automationsSources`), so the list derived off the main thread says
/// them in the language its input carries.
struct AutomationWords: Equatable, Sendable {
    let language: String
    /// Nil while that is English.
    private let catalog: TranslationCatalog?

    init(catalog: TranslationCatalog?) {
        self.catalog = catalog?.language == "en" ? nil : catalog
        language = catalog?.language ?? "en"
    }

    static let english = AutomationWords(catalog: nil)

    /// The screens' own, for the main thread.
    @MainActor static var screens: AutomationWords { AutomationWords(catalog: AppLocalization.screens) }

    /// The catalogs are compiled in, so a language always has the same words.
    static func == (lhs: AutomationWords, rhs: AutomationWords) -> Bool { lhs.language == rhs.language }

    private func word(_ key: String, _ english: String) -> String {
        catalog.map { $0("native.automations.\(key)") } ?? english
    }

    private func word(_ key: String, count: Int, _ english: String) -> String {
        catalog.map { $0("native.automations.\(key)", ["count": .number(count)]) } ?? english
    }

    var title: String { word("title", "Automations") }
    var loading: String { word("loading", "Loading automations…") }
    var empty: String { word("empty", "No automations yet") }
    var emptyDetail: String {
        word("emptyDetail", "An automation is an agent that keeps working on its own, on a schedule or as things happen. Ask the Chief of Staff to set one up.")
    }
    var ask: String { word("ask", "Ask the Chief of Staff") }
    /// The lock beside a name only some people see, for VoiceOver.
    var restricted: String { word("restricted", "Only some people can see it") }

    /// Its status pill: the state, and how it ended where it did.
    func pill(_ status: Automaton.Status) -> String {
        let state = switch status.state {
        case .ongoing: word("ongoing", "Ongoing")
        case .blocked: word("blocked", "Blocked")
        case .paused: word("paused", "Paused")
        case .completed: word("completed", "Completed")
        }
        guard let outcome = status.outcome else { return state }
        let ended = switch outcome {
        case .success: word("success", "Succeeded")
        case .failure: word("failure", "Failed")
        case .canceled: word("canceled", "Canceled")
        }
        return "\(state) · \(ended)"
    }

    /// When it last changed, as desktop's activity cards say it.
    func updated(_ at: Double, now: Date) -> String {
        let seconds = max(0, Int((now.timeIntervalSince1970 * 1000 - at) / 1000))
        if seconds < 30 { return word("updatedJustNow", "Updated just now") }
        if seconds < 60 { return word("updatedSeconds", count: seconds, "Updated \(seconds)s ago") }
        let minutes = seconds / 60
        if minutes < 60 { return word("updatedMinutes", count: minutes, "Updated \(minutes)m ago") }
        let hours = minutes / 60
        if hours < 24 { return word("updatedHours", count: hours, "Updated \(hours)h ago") }
        return word("updatedDays", count: hours / 24, "Updated \(hours / 24)d ago")
    }
}
