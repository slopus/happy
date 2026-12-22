import Foundation
import HappyCore

// The model chip's usage warning, spelled as happy-desktop's
// ComposerModelControl.tsx spells `usageWarning`.
extension Strings {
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
