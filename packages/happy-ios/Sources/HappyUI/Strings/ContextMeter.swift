import Foundation
import HappyCore

// The composer's context meter and the model chip's usage warning, spelled as
// happy-desktop spells them: ContextMeter.tsx (readout, label and title) and
// ComposerModelControl.tsx (`usageWarning`).
extension Strings {
    enum ContextMeter {
        /// `~42%`, or a dash before the first measurement.
        static func percent(_ gauge: AgentContextGauge) -> String {
            gauge.measured ? "\(gauge.approximate ? "~" : "")\(gauge.percent)%" : "—"
        }

        /// `84k/200k`.
        static func tokens(_ gauge: AgentContextGauge) -> String {
            "\(gauge.measured ? AgentContextGauge.tokens(gauge.usedTokens) : "—")/\(AgentContextGauge.tokens(gauge.totalTokens))"
        }

        private static func compactNote(_ gauge: AgentContextGauge) -> String {
            gauge.compactTokens.map { L.native_contextMeter_compactNote(tokens: "\(AgentContextGauge.tokens($0))") } ?? ""
        }

        /// The `aria-label`, read aloud.
        static func label(_ gauge: AgentContextGauge) -> String {
            let used = AgentContextGauge.tokens(gauge.usedTokens), total = AgentContextGauge.tokens(gauge.totalTokens)
            guard gauge.measured else { return L.native_contextMeter_pendingLabel(total: total) + compactNote(gauge) }
            return (gauge.approximate ? L.native_contextMeter_usedApproximate(used: used, total: total) : L.native_contextMeter_usedLabel(used: used, total: total)) + compactNote(gauge)
        }

        /// The `title`: the label, and what the colour asks for.
        static func title(_ gauge: AgentContextGauge) -> String {
            let used = AgentContextGauge.tokens(gauge.usedTokens), total = AgentContextGauge.tokens(gauge.totalTokens)
            guard gauge.measured else {
                return L.native_contextMeter_waiting(total: total, note: compactNote(gauge))
            }
            let advice = switch gauge.tone {
            case .critical: L.native_contextMeter_advice_critical
            case .compact: L.native_contextMeter_advice_compact
            case .ample: ""
            }
            return (gauge.approximate ? L.native_contextMeter_usedApproximateTitle(used: used, total: total) : L.native_contextMeter_usedLabel(used: used, total: total)) + compactNote(gauge) + advice
        }
    }

    /// `usageWarning`'s label: "Weekly limit · 12% left · resets Fri 4:10 PM",
    /// or "Session limit reached · resets 3:05 PM" for a window holding a
    /// spent account back.
    static func usageWarning(_ warning: AccountUsage.Warning, now: Date) -> String {
        let name = warning.window.kind == .week ? L.native_contextMeter_weeklyLimit : L.native_contextMeter_sessionLimit
        let resets = warning.window.resetsAt.map { " · \(Strings.resets(Strings.dayTime($0, now: now)))" } ?? ""
        return warning.window.blocking ? L.native_contextMeter_usageWarning(name: name, resets: resets) : L.native_contextMeter_usageWarning_2(name: name, left: warning.left, resets: resets)
    }

    /// An account whose sign-in is missing or refused, at its row's end.
    static var signedOut: String { L.native_contextMeter_signedOut }
}
