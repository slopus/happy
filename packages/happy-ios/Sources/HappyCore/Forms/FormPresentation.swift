import Foundation
import HappyWire

/// The tray's order (contract v1.1, the same as `GET …/forms`): Happy's own
/// security prompts first, then critical before normal before low,
/// blocking before not, urgent before not, the soonest to expire (one that
/// never does last), then the oldest.
public enum FormOrder {
    public static func tray(_ forms: [FormRequest]) -> [FormRequest] {
        forms.filter(\.isPending).sorted(by: before)
    }

    public static func before(_ a: FormRequest, _ b: FormRequest) -> Bool {
        if a.trusted != b.trusted { return a.trusted }
        if a.severity != b.severity { return a.severity < b.severity }
        if a.blocking != b.blocking { return a.blocking }
        if a.urgency != b.urgency { return a.urgency == .urgent }
        if a.expiresAt != b.expiresAt { return (a.expiresAt ?? .infinity) < (b.expiresAt ?? .infinity) }
        if a.createdAt != b.createdAt { return a.createdAt < b.createdAt }
        return a.id < b.id
    }
}

/// How a form looks, decided from what the server says and never from its
/// words: only Happy's own security prompt (`trusted`) wears the security
/// tone and shield, whatever an agent's title or label claims.
public struct FormLook: Equatable, Sendable {
    public enum Tone: Equatable, Sendable {
        /// Happy's own security prompt: the shield.
        case security
        /// Something waits on it (an escalation, a blocked tool).
        case blocked
        case development
        case general
    }

    public var tone: Tone
    /// The one mark of Happy's own security prompt (`trusted`), a glyph
    /// name from happy-app's Ionicons; every other form has none, so no
    /// agent's form can wear it, whatever it says of itself.
    public var glyph: String?
    /// The severity said in words beside the label; nil for normal.
    public var severity: FormRequest.Severity?

    public init(_ form: FormRequest) {
        if form.trusted { tone = .security }
        else if form.blocking && form.origin == .system { tone = .blocked }
        // An agent never borrows Happy's tones, whatever it says of itself:
        // its forms are development's or general's.
        else if form.category == .development { tone = .development }
        else { tone = .general }
        // Nor its loudness: only Happy's own forms are critical.
        severity = form.severity == .normal || (form.severity == .critical && form.origin == .agent) ? nil : form.severity
        glyph = form.trusted ? Self.shield : nil
    }

    public static let shield = "shield-checkmark-outline"

    /// The top label as the card says it: the server's words, then
    /// critical or urgent as one more word. Only Happy's own forms may be
    /// critical.
    public static func label(_ form: FormRequest) -> String {
        if form.severity == .critical, form.origin == .system { return "\(form.topLabel) · Critical" }
        if form.urgency == .urgent { return "\(form.topLabel) · Urgent" }
        return form.topLabel
    }
}

/// The line that says what waits on a blocking form: "Action blocked: join
/// private computer “core”".
public enum FormBlocked {
    public static func line(_ form: FormRequest) -> String? {
        guard form.blocking, form.isPending else { return nil }
        let params = form.serverAction?.params ?? [:]
        switch form.kind {
        case .joinComputer:
            if let name = params["computerName"]?.stringValue { return L.native_formPresentation_joinComputer(name: name) }
            return L.native_formPresentation_actionBlockedJoinA
        case .permission:
            if let what = params["command"]?.stringValue { return L.native_formPresentation_needsUnlock(what: what) }
            return L.native_formPresentation_actionBlockedNeedsUnlock
        // An old review: its pages are in effect already, so nothing waits on it.
        case .handbookApply: return nil
        case .secret: return L.native_formPresentation_actionBlockedTheAgent_2
        default: return form.origin == .agent ? L.native_formPresentation_theAgentIsWaiting : L.native_formPresentation_actionBlockedUntilYou
        }
    }
}

/// The live countdown on a form that expires.
public enum FormClock {
    /// Seconds left, never below zero; nil for a form that never expires.
    public static func remaining(_ form: FormRequest, now: Double) -> Double? {
        form.expiresAt.map { max(0, ($0 - now) / 1000) }
    }

    /// "1:42" under an hour, "2h 05m" past it; "Expiring…" once its time
    /// is up and until the server says how it ended.
    public static func text(seconds: Double) -> String {
        let whole = Int(seconds.rounded(.up))
        if whole <= 0 { return L.native_formPresentation_expiring }
        if whole < 3600 { return "\(whole / 60):\(String(format: "%02d", whole % 60))" }
        return "\(whole / 3600)h\u{00a0}\(String(format: "%02d", (whole % 3600) / 60))m"
    }

    /// Under this many seconds the countdown turns red.
    public static let soon: Double = 10

    /// What happens when it runs out, said under the countdown.
    public static func onTimeout(_ form: FormRequest) -> String? {
        switch form.onTimeout?.action {
        case .deny?: L.native_formPresentation_deniedWhenTimeRuns
        case .default?: L.native_formPresentation_defaultAnswerWhenTime
        case .cancel?: L.native_formPresentation_canceledWhenTimeRuns
        case nil: nil
        }
    }
}

/// The compact line a resolved form leaves in the transcript, with who
/// answered it, when, and from which device: "Approved by Steve · 3:41 PM
/// · iPhone", "Expired — denied automatically".
public struct FormRecord: Equatable, Sendable {
    public enum Outcome: Equatable, Sendable { case approved, denied, answered, expired, canceled }

    public var formId: String
    public var title: String
    public var line: String
    public var outcome: Outcome
    public var trusted: Bool
    /// When it was resolved (ms): where it goes in the transcript.
    public var at: Double

    public init(formId: String, title: String, line: String, outcome: Outcome, trusted: Bool, at: Double) {
        self.formId = formId
        self.title = title
        self.line = line
        self.outcome = outcome
        self.trusted = trusted
        self.at = at
    }

    /// The record of a resolved form; nil while it is pending.
    public init?(_ form: FormRequest, timeZone: TimeZone = .current, locale: Locale = AppLocalization.locale) {
        guard !form.isPending else { return nil }
        let time: (Double) -> String = { ms in
            let formatter = DateFormatter()
            formatter.locale = locale
            formatter.timeZone = timeZone
            formatter.dateStyle = .none
            formatter.timeStyle = .short
            return formatter.string(from: Date(timeIntervalSince1970: ms / 1000))
        }
        let at = form.response?.answeredAt ?? form.expiresAt ?? form.createdAt
        var outcome = Outcome.answered
        let line: String
        switch form.status {
        case .answered where form.response?.by == .timeout, .expired:
            outcome = .expired
            switch form.onTimeout?.action {
            case .deny?: line = L.native_formPresentation_expiredDeniedAutomatically
            case .default?: line = L.native_formPresentation_expiredDefaultAnswerUsed
            case .cancel?: line = "Expired — canceled"
            case nil: line = L.native_formPresentation_expired
            }
        case .answered:
            let response = form.response
            let action = form.actions.first { $0.id == response?.action }
            // A question is answered, not approved.
            let asks = form.kind == .question || form.kind == .form
            outcome = form.outcome.map(Self.outcome(of:)) ?? (asks ? .answered : Self.outcome(id: response?.action ?? "", style: action?.style))
            let verb = form.outcome.flatMap(Self.verb(of:)) ?? Self.verb(id: response?.action ?? "", label: action?.label, outcome: outcome)
            var parts: [String]
            if response?.by == .system { parts = [L.native_formPresentation_byHappy(verb: verb)] }
            else { parts = [response?.answeredBy.map { L.native_formPresentation_byPerson(verb: verb, name: $0.name) } ?? verb] }
            if let response { parts.append(time(response.answeredAt)) }
            if let device = response?.device { parts.append(Self.device(device)) }
            line = parts.joined(separator: " · ")
        case .canceled:
            outcome = .canceled
            line = form.resolution.map { L.native_formPresentation_canceledBecause(reason: $0) } ?? L.native_formPresentation_canceled
        case .superseded:
            outcome = .canceled
            line = L.native_formPresentation_replacedByANewer
        case .pending:
            return nil
        }
        self.init(formId: form.id, title: form.title, line: line, outcome: outcome, trusted: form.trusted, at: at)
    }

    /// The record a tool call's `formRef` gives, before (or without) the
    /// form itself: its title and how it went, in the server's words; nil
    /// while it is pending, when the form is the tray's.
    public init?(_ ref: FormRef, at: Double) {
        guard !ref.isPending else { return nil }
        let word = ref.outcome ?? ref.status ?? ""
        let outcome = Self.outcome(of: word)
        let line: String
        switch word {
        case "expired": line = L.native_formPresentation_expired
        case "canceled": line = L.native_formPresentation_canceled
        case "superseded": line = L.native_formPresentation_replacedByANewer
        default: line = Self.verb(of: word) ?? L.native_formPresentation_answered
        }
        self.init(formId: ref.formId, title: ref.title ?? "", line: line, outcome: outcome, trusted: false, at: at)
    }

    /// The server's `outcome` (v1.1), when it says one.
    static func outcome(of word: String) -> Outcome {
        switch word {
        case "approved", "applied": .approved
        case "denied", "dismissed": .denied
        case "expired": .expired
        case "canceled", "superseded": .canceled
        default: .answered
        }
    }

    static func verb(of word: String) -> String? {
        switch word {
        case "approved": L.native_formPresentation_approved
        case "denied": L.native_formPresentation_denied
        case "applied": L.native_formPresentation_applied
        case "dismissed": L.native_formPresentation_dismissed
        case "answered": L.native_formPresentation_answered
        default: nil
        }
    }

    static func outcome(id: String, style: FormRequest.Action.Style?) -> Outcome {
        if style == .destructive || ["deny", "reject", "decline", "cancel"].contains(id) { return .denied }
        if style == .primary || ["approve", "allow", "apply", "save"].contains(id) { return .approved }
        return .answered
    }

    static func verb(id: String, label: String?, outcome: Outcome) -> String {
        switch id {
        case "approve", "allow": return L.native_formPresentation_approved
        case "deny": return L.native_formPresentation_denied
        case "reject": return L.native_formPresentation_rejected
        case "apply": return L.native_formPresentation_applied
        case "save": return L.native_formPresentation_saved
        default: return outcome == .denied ? L.native_formPresentation_denied : outcome == .approved ? L.native_formPresentation_approved : L.native_formPresentation_answered
        }
    }

    /// The device in a word: what kind of app answered.
    static func device(_ device: FormRequest.Device) -> String {
        switch device.platform {
        case .ios: device.name?.localizedCaseInsensitiveContains("iPad") == true ? "iPad" : "iPhone"
        case .android: "Android"
        case .desktop: L.native_formPresentation_desktop
        case .web: L.native_formPresentation_web
        case .unknown: device.name ?? L.native_formPresentation_anotherDevice
        }
    }
}

/// The chat list's words for a conversation with forms waiting.
public enum FormAlert {
    /// The first form's label, as the server wrote it.
    public static func label(_ summary: FormSummary) -> String {
        summary.topLabel.isEmpty ? (summary.count == 1 ? "1 waiting" : "\(summary.count) waiting") : summary.topLabel
    }
}

extension FormRequest {
    /// Whether answering with `action` says no: a secret goes only with
    /// an answer that doesn't.
    public func denies(_ action: String) -> Bool {
        FormRecord.outcome(id: action, style: actions.first { $0.id == action }?.style) == .denied
    }
}
