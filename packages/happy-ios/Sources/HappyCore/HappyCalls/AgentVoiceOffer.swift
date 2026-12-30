import Foundation
import HappyWire

/// A member's current server quote. An entry in the catalog alone is never
/// authorization. Each start carries the selected plugin and its rate.
public struct AgentVoiceOffer: Sendable, Equatable {
    public let pluginId: String
    public let name: String
    public let provider: String
    public let enabled: Bool
    public let pricePerMinuteMicros: Int

    public init?(_ value: JSONValue?) {
        guard let id = value?["pluginId"]?.stringValue, !id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let name = value?["name"]?.stringValue, !name.isEmpty,
              let provider = value?["provider"]?.stringValue, !provider.isEmpty,
              let enabled = value?["enabled"]?.boolValue,
              let amount = value?["pricePerMinuteMicros"]?.numberValue,
              amount > 0, amount <= 9_007_199_254_740_991, let micros = Int(exactly: amount) else { return nil }
        self.pluginId = id
        self.name = name
        self.provider = provider
        self.enabled = enabled
        self.pricePerMinuteMicros = micros
    }

    public static func changeNotice(_ current: AgentVoiceOffer?) -> String {
        guard let current else { return "The voice price changed. Check Voice settings before calling again." }
        return "Voice calls now cost \(current.formattedUSD(locale: AppLocalization.locale))/min. Tap Call again to start."
    }

    /// Keep at least cents, while retaining every quoted fractional cent.
    public func formattedUSD(locale: Locale) -> String {
        let amount = Decimal(pricePerMinuteMicros) / 1_000_000
        let style = Decimal.FormatStyle.Currency(code: "USD", locale: locale).precision(.fractionLength(2...6))
        return amount.formatted(style)
    }
}

/// The legacy choice must never cross a member or server boundary, even
/// when the same account signs into more than one Cloud server on this phone.
public struct AgentVoicePreference {
    private let key: String
    private let defaults: UserDefaults

    public init?(server: String?, userId: String?, defaults: UserDefaults = .standard) {
        guard let server, !server.isEmpty, let userId, !userId.isEmpty else { return nil }
        self.key = "happy.voice.legacy.\(Data(server.utf8).base64EncodedString()).\(Data(userId.utf8).base64EncodedString())"
        self.defaults = defaults
    }

    public var legacy: Bool {
        get { defaults.bool(forKey: key) }
        nonmutating set {
            if newValue { defaults.set(true, forKey: key) } else { defaults.removeObject(forKey: key) }
        }
    }
}
