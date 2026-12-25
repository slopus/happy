import Foundation
import HappyWire

/// A turn that failed, as desktop's failure card has it (`FailureElement`,
/// `conversationFailureText`): an error service message, read from its
/// typed `failure` where the daemon sends one and its own words otherwise.
public struct Failure: Equatable, Sendable {
    /// What the person did about it (`failure.resolution`).
    public enum Resolution: Equatable, Sendable {
        case retried
        case switched(providerId: String, modelId: String)
        /// An action this phone doesn't know: it was handled all the same.
        case handled
    }

    /// What was sent to a team's own endpoint that refused it
    /// (`provider_error`'s `request`, with its `status` and `code`): the
    /// card's Details, to check against the endpoint's own names.
    public struct Request: Equatable, Sendable {
        public var url: String?
        public var model: String?
        public var status: Int?
        public var code: String?

        public init(url: String? = nil, model: String? = nil, status: Int? = nil, code: String? = nil) {
            self.url = url; self.model = model; self.status = status; self.code = code
        }
    }

    /// The service message, which retry and switch name.
    public var messageId: String
    /// The card's message line, written from the failure's kind.
    public var reason: String
    /// The daemon's manual guidance (`error.recovery.steps`).
    public var steps: [String]
    /// The account and model the failed attempt ran on, when known.
    public var providerId: String?
    public var modelId: String?
    public var resolution: Resolution?
    /// Running it again can help: everything but a conversation too long
    /// even after a reset, which desktop answers with "New chat".
    public var retryable: Bool
    /// The daemon's typed kind (nil for words alone), the failed account's
    /// provider type, whether the turn ran on a routing pool, and when it
    /// happened (Unix milliseconds).
    public var kind: String?
    public var providerType: String?
    public var pool = false
    public var createdAt: Double = 0
    /// The code a provider refused the turn with (`provider_error`'s `code`).
    public var providerErrorCode: String?
    /// The request a team's own endpoint refused; nil for any other failure.
    public var request: Request?
    /// A `usage_limit` that is the team's prepaid Happy credits run out,
    /// which adding credit lifts (`TeamCredit`).
    public var creditsSpent = false

    public init(messageId: String, reason: String, steps: [String] = [], providerId: String? = nil, modelId: String? = nil, resolution: Resolution? = nil, retryable: Bool = true) {
        self.messageId = messageId
        self.reason = reason
        self.steps = steps
        self.providerId = providerId
        self.modelId = modelId
        self.resolution = resolution
        self.retryable = retryable
    }

    /// The failure an error service message carries; nil for any other
    /// message (a notice, housekeeping), which the phone doesn't show.
    public static func of(_ message: AgentWire.Message, now: Date = Date(), timeZone: TimeZone = .current, locale: Locale = AppLocalization.locale) -> Failure? {
        guard message.role == "service", message.error != nil || message.failure != nil else { return nil }
        let text = message.content.compactMap { block -> String? in if case .text(let text) = block { text } else { nil } }
            .joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        let failure = message.failure
        let error = message.error
        let written = failure.flatMap { Self.reason($0, now: now, timeZone: timeZone, locale: locale) }
        let line = written ?? (text.isEmpty ? failure?["message"]?.stringValue ?? L.native_failure_somethingWentWrong : text)
        let steps = error?["recovery"]?["steps"]?.arrayValue?.compactMap(\.stringValue) ?? []
        let resolution: Resolution? = failure?["resolution"].flatMap { value in
            switch value["action"]?.stringValue {
            case "retried": .retried
            case "switched":
                if let providerId = value["providerId"]?.stringValue, let modelId = value["modelId"]?.stringValue { .switched(providerId: providerId, modelId: modelId) } else { .handled }
            case .some: .handled
            case nil: nil
            }
        }
        let mode = error?["mode"]
        var result = Failure(
            messageId: message.id, reason: line, steps: steps,
            providerId: mode?["providerId"]?.stringValue ?? failure?["provider"]?["id"]?.stringValue,
            modelId: mode?["modelId"]?.stringValue ?? failure?["modelId"]?.stringValue,
            resolution: resolution,
            retryable: failure?["kind"]?.stringValue != "context_too_long"
        )
        result.kind = failure == nil ? nil : failure?["kind"]?.stringValue ?? ""
        result.providerType = failure?["provider"]?["type"]?.stringValue
        result.pool = failure?["poolName"] != nil
        result.createdAt = message.createdAt
        result.creditsSpent = failure.map(Self.creditsSpent) ?? false
        // They send the person to Billing, which is read-only here.
        if result.creditsSpent { result.steps = [] }
        if result.kind == "provider_error" { result.providerErrorCode = failure?["code"]?.stringValue }
        if failure?["kind"]?.stringValue == "provider_error", let request = failure?["request"], request.objectValue != nil {
            result.request = Request(url: request["url"]?.stringValue, model: request["model"]?.stringValue,
                                     status: failure?["status"]?.numberValue.map { Int($0) } ?? failure?["status"]?.stringValue.flatMap { Int($0) }, code: failure?["code"]?.stringValue)
        }
        return result
    }

    private static func creditsSpent(_ failure: JSONValue) -> Bool {
        failure["kind"]?.stringValue == "usage_limit" && failure["creditsSpent"]?.boolValue == true
    }

    /// Desktop's `conversationFailureMessage`; nil for a kind it would
    /// read the daemon's `message` for.
    static func reason(_ failure: JSONValue, now: Date, timeZone: TimeZone, locale: Locale) -> String? {
        let provider = failure["provider"]
        let vendor = provider?["vendorName"]?.stringValue
        let label = provider?["label"]?.stringValue
        func until(_ value: JSONValue?) -> String? {
            guard let ms = value?.numberValue else { return nil }
            return moment(Date(timeIntervalSince1970: ms / 1000), now: now, timeZone: timeZone, locale: locale)
        }
        switch failure["kind"]?.stringValue {
        case "signin_missing":
            guard let label else { return nil }
            if let command = failure["command"]?.stringValue, let product = failure["product"]?.stringValue {
                return L.native_failure_signedOut(product: product, command: command)
            }
            return L.native_failure_authFailed(label: label)
        case "usage_limit":
            if creditsSpent(failure) { return L.native_failure_creditsSpent }
            return vendor.map { vendor in until(failure["resetsAt"]).map { L.native_failure_usageLimitUntil(vendor: vendor, until: $0) } ?? L.native_failure_usageLimit(vendor: vendor) }
        case "no_account_available":
            guard let pool = failure["poolName"]?.stringValue else { return nil }
            return until(failure["resetsAt"]).map { L.native_failure_poolOutUntil(pool: pool, until: $0) } ?? L.native_failure_poolOut(pool: pool)
        case "rate_limited":
            return vendor.map { L.native_failure_rateLimited(vendor: $0) }
        case "provider_unavailable":
            return vendor.map { L.native_failure_overloaded(vendor: $0) }
        case "network":
            return vendor.map { L.native_failure_unreachable(vendor: $0) }
        case "context_too_long":
            return failure["modelId"]?.stringValue.map { L.native_failure_tooLong(model: $0) }
        case "provider_disabled":
            return label.map { L.native_failure_turnedOff(label: $0) }
        case "internal":
            return failure["detail"]?.stringValue.map { L.native_failure_internal(detail: $0) }
        default:
            return failure["message"]?.stringValue
        }
    }

    /// Desktop's `localMoment`: the local time, with a day whenever it is
    /// not today: tomorrow, the coming week's weekday, else the date.
    static func moment(_ at: Date, now: Date, timeZone: TimeZone, locale: Locale) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        func formatted(_ template: String) -> String {
            let formatter = DateFormatter()
            formatter.locale = locale
            formatter.timeZone = timeZone
            formatter.setLocalizedDateFormatFromTemplate(template)
            return formatter.string(from: at)
        }
        let time = formatted("jmm")
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: at)).day ?? 0
        if days == 0 { return time }
        if days == 1 { return L.native_failure_tomorrowAt(time: time) }
        if days > 1, days < 7 { return L.native_failure_dayAt(day: formatted("EEEE"), time: time) }
        let sameYear = calendar.component(.year, from: at) == calendar.component(.year, from: now)
        return L.native_failure_dayAt(day: formatted(sameYear ? "MMMd" : "yMMMd"), time: time)
    }
}
