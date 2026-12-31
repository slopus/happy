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

        static func details(_ key: CloudAccountGroup.Row.KeyHealth, now: Date) -> [String] {
            func timestamp(_ date: Date) -> String {
                let day: Date.FormatStyle.DateStyle = Calendar.current.isDate(date, inSameDayAs: now) ? .omitted : .abbreviated
                return date.formatted(Date.FormatStyle(date: day, time: .shortened).locale(AppLocalization.locale))
            }
            var lines: [String] = []
            if let used = key.lastUsedAt { lines.append("\(L.native_providerAccounts_lastUsed) \(timestamp(used))") }
            if let error = key.lastErrorAt { lines.append("Last provider error \(timestamp(error))") }
            if let spend = key.spend30d {
                let amount = spend.usd > 0 && spend.usd < 0.01 ? "<$0.01" : String(format: "$%.2f", spend.usd)
                lines.append("\(amount) reported via Happy · 30 days" + (spend.partial ? " (partial)" : ""))
            }
            return lines
        }
    }
}
