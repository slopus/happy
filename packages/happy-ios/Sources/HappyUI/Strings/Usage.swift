import Foundation
import HappyCore

// Settings › Usage, as happy-desktop's HappyAgentUsageSettings.tsx and
// UsageActivityGrid.tsx say it, word for word. English only, as desktop's.
extension Strings {
    enum Usage {
        static var title: String { L.native_usage_title }
        static var activity: String { L.native_usage_activity }
        /// A service the server doesn't configure.
        static var otherAccounts: String { L.native_usage_otherAccounts }
        static var loading: String { L.native_usage_loading }
        static var emptyTitle: String { L.native_usage_emptyTitle }
        static var emptyBody: String { L.native_usage_emptyBody }
        static var noUsage: String { L.native_usage_noUsage }
        static var gridLabel: String { L.native_usage_gridLabel }
        static func stripLabel(_ account: String) -> String { L.native_usage_stripLabel(account: account) }
        static var byModel: String { L.native_usage_byModel }

        /// "1.4B tokens in the last year", or since the first day known
        /// when that falls inside it.
        static func activity(_ tokens: Int, since: String?) -> String {
            let amount = L.native_usage_tokens(count: tokens, amount: UsageOverview.compact(tokens))
            guard let since, let date = UsageDates.date(since) else { return L.native_usage_amount_2(amount: amount) }
            return L.native_usage_activity_2(amount: amount, day: day(date, "MMMd"))
        }

        /// "1.4M tokens", "1 token".
        static func tokens(_ count: Int) -> String {
            L.native_usage_tokens(count: count, amount: UsageOverview.compact(count))
        }

        /// The callout's day: "Wed, Oct 11, 2023".
        static func callout(_ date: String) -> String {
            UsageDates.date(date).map { day($0, "EEEMMMdy") } ?? date
        }

        /// A month's name over the grid: "Nov".
        static func month(_ date: String) -> String {
            UsageDates.date(date).map { day($0, "MMM") } ?? ""
        }

        /// The weekday column's three: Mon, Wed, Fri.
        static var weekdays: [String] {
            let days = AppLocalization.weekdaySymbols(mondayFirst: true)
            return [days[0], days[2], days[4]]
        }

        /// "5.7M day · 37.4M week · 134.7M month", leaving out a window with
        /// nothing in it.
        static func modelTotals(_ model: UsageOverview.ModelLine) -> String {
            [(model.day, L.native_usage_modelTotals), (model.week, L.native_usage_modelTotals_2), (model.month, L.native_usage_modelTotals_3)]
                .filter { $0.0 > 0 }
                .map { "\(UsageOverview.compact($0.0)) \($0.1)" }
                .joined(separator: " · ")
        }

        /// A day named in the screens' language, on the UTC calendar that names it.
        private static func day(_ date: Date, _ template: String) -> String {
            let formatter = DateFormatter()
            formatter.locale = AppLocalization.locale
            formatter.timeZone = TimeZone(identifier: "UTC")
            formatter.setLocalizedDateFormatFromTemplate(template)
            return formatter.string(from: date)
        }
    }
}
