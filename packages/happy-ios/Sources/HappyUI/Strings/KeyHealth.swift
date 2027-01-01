import Foundation
import HappyCore

extension Strings {
    enum KeyHealth {
        static func status(_ status: CloudAccountGroup.Row.KeyHealth.Status) -> String {
            switch status {
            case .ready: L.native_pluginStore_ready
            case .invalid: "Invalid key"
            case .disabled: L.native_sessionDetails_disabled
            case .rateLimited: "Rate limited"
            case .usageLimit: "Usage limit"
            case .cooling: "Cooling down"
            }
        }

        static func invalid(_ count: Int) -> String {
            count == 1 ? "1 invalid key" : "\(count) invalid keys"
        }

        static func latestError(_ key: CloudAccountGroup.Row.KeyHealth, now: Date) -> String? {
            guard let date = key.lastErrorAt else { return nil }
            let label = switch key.lastErrorKind {
            case .network: "Network error"
            case .transient: "Temporary provider error"
            case .invalidResponse: "Invalid response"
            case nil: "Provider error"
            }
            let day: Date.FormatStyle.DateStyle = Calendar.current.isDate(date, inSameDayAs: now) ? .omitted : .abbreviated
            let when = date.formatted(Date.FormatStyle(date: day, time: .shortened).locale(AppLocalization.locale))
            return "\(label) · \(when)"
        }
    }
}
