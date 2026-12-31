import Foundation
import HappyCore

// Settings › Usage as each person's activity, and Settings › Inference's
// accounts, as happy-desktop says them (HappyAgentTeamActivitySettings.tsx,
// HappyAgentCloudAccounts.tsx). English only, as desktop's.
extension Strings {
    enum TeamActivity {
        static var everyone: String { L.native_teamActivity_everyone }
        static var show: String { L.native_teamActivity_show }
        static var count: String { L.native_teamActivity_count }
        static var loading: String { L.native_teamActivity_loading }
        static var emptyTitle: String { L.native_teamActivity_emptyTitle }
        static var emptyBody: String { L.native_teamActivity_emptyBody }
        static var failedTitle: String { L.native_teamActivity_failedTitle }
        static var filter: String { L.native_teamActivity_filter }
        /// Monday first, in the screens' language.
        static var weekdays: [String] { AppLocalization.weekdaySymbols(mondayFirst: true) }

        static func metric(_ metric: ActivityMetric) -> String { metric == .messages ? L.native_teamActivity_metric : L.native_teamActivity_metric_2 }

        static var today: String { L.native_teamActivity_today }
        static var thisWeek: String { L.native_teamActivity_thisWeek }
        static var activeDays: String { L.native_teamActivity_activeDays }
        static var activeThisWeek: String { L.native_teamActivity_activeThisWeek }
        static var lastActive: String { L.native_teamActivity_lastActive }

        /// "12", or tokens as desktop's compact numbers read: "1.4M".
        static func amount(_ value: Int, _ metric: ActivityMetric) -> String {
            metric == .tokens ? UsageOverview.compact(value) : value.formatted(.number.locale(AppLocalization.locale))
        }

        /// "312 messages", "1 token".
        static func unit(_ value: Int, _ metric: ActivityMetric) -> String {
            metric == .tokens
                ? L.native_teamActivity_tokens(value: value, amount: amount(value, metric))
                : L.native_teamActivity_messages(value: value, amount: amount(value, metric))
        }

        static func share(_ share: HappyCore.TeamActivity.Share) -> String { L.native_teamActivity_share(count: share.count, of: "\(share.of)") }

        /// "Today", "Yesterday", or the day: "Dec 3".
        static func lastActive(_ day: String?, today: String) -> String {
            guard let day else { return L.native_teamActivity_lastActive_2 }
            if day == today { return L.native_teamActivity_lastActive_3 }
            if day == UsageDates.adding(-1, to: today) { return L.native_teamActivity_lastActive_4 }
            return UsageDates.date(day).map { utc($0, "MMMd") } ?? day
        }

        /// A month's name: "November".
        static func month(_ first: String) -> String { UsageDates.date(first).map { utc($0, "MMMM") } ?? first }

        /// A day as VoiceOver reads it: "Wed, Dec 3 · 12 messages".
        static func day(_ date: String, _ value: Int?, _ metric: ActivityMetric) -> String {
            let name = UsageDates.date(date).map { utc($0, "EEEMMMd") } ?? date
            guard let value else { return name }
            return "\(name) · \(value > 0 ? unit(value, metric) : L.native_teamActivity_noActivity)"
        }

        private static func utc(_ date: Date, _ template: String) -> String {
            let formatter = DateFormatter()
            formatter.locale = AppLocalization.locale
            formatter.timeZone = TimeZone(identifier: "UTC")
            formatter.setLocalizedDateFormatFromTemplate(template)
            return formatter.string(from: date)
        }
    }

    enum CloudAccounts {
        static var team: String { L.native_cloudAccounts_team }
        static var personal: String { L.native_cloudAccounts_personal }
        static var unlabeled: String { L.native_cloudAccounts_unlabeled }
        static var emptyTeam: String { L.native_cloudAccounts_emptyTeam }
        static var emptyPersonal: String { L.native_cloudAccounts_emptyPersonal }
        static var hidden: String { L.native_cloudAccounts_hidden }

        /// "Every agent on the team uses these · 3 accounts · 1 signed out".
        static func meta(_ group: CloudAccountGroup) -> String {
            let whose = group.kind == .team ? L.native_cloudAccounts_whose : L.native_cloudAccounts_whose_2
            return ([whose]
                + (group.accounts == 0 ? [] : [L.native_cloudAccounts_meta(accounts: group.accounts)])
                + (group.signedOut > 0 ? [L.native_cloudAccounts_meta_2(signedOut: "\(group.signedOut)")] : [])
                + (group.invalidKeys > 0 ? [Strings.KeyHealth.invalid(group.invalidKeys)] : [])
                + (group.paused > 0 ? [L.native_cloudAccounts_meta_3(paused: "\(group.paused)")] : [])).joined(separator: " · ")
        }

        static func auth(_ auth: CloudAccountGroup.Row.Auth) -> String {
            switch auth {
            case .setupToken: L.native_cloudAccounts_auth_setupToken
            case .signIn: L.native_cloudAccounts_auth_signIn
            case .apiKey: L.native_cloudAccounts_auth_apiKey
            case .awsKeys: L.native_cloudAccounts_auth_awsKeys
            case .imported: L.native_cloudAccounts_auth_imported
            }
        }

        static func note(_ note: CloudAccountGroup.Row.Note) -> String {
            switch note {
            case .signedOut: L.native_cloudAccounts_note_signedOut
            case .paused: L.native_cloudAccounts_note_paused
            case .billedPerUse: L.native_cloudAccounts_note_billedPerUse
            case .noUsage: L.native_cloudAccounts_note_noUsage
            }
        }

        static func window(_ id: CloudAccountUsage.WindowID) -> String {
            switch id {
            case .fiveHour: L.native_cloudAccounts_window_fiveHour
            case .weekly: L.native_cloudAccounts_window_weekly
            case .monthly: L.native_cloudAccounts_window_monthly
            case .fableWeekly: L.native_cloudAccounts_window_fableWeekly
            }
        }

        /// "62% left".
        static func left(_ left: Int) -> String { L.native_cloudAccounts_left(left: left) }

        /// "Weekly 62% left · resets Fri 3:10 PM", or "Resetting" once its reset passed.
        static func window(_ window: CloudAccountUsage.Window, now: Date) -> String {
            let resets = window.resetsAt.map { $0 > now ? L.native_cloudAccounts_resets(dayTime: "\(Strings.dayTime($0, now: now))") : L.native_cloudAccounts_resets_2 } ?? L.native_cloudAccounts_resets_3
            return "\(Self.window(window.id)) \(left(window.left)) · \(resets)"
        }

        /// Under its name: "Max · Sign-in · Resting until 3:10 PM".
        static func detail(_ row: CloudAccountGroup.Row, now: Date) -> String {
            let resting = row.restingUntil.flatMap { $0 > now ? L.native_cloudAccounts_resting(clock: "\(Strings.clock($0, now: now))") : nil }
            return [row.plan, auth(row.auth), resting].compactMap { $0 }.joined(separator: " · ")
        }

        /// "Average of 3 · 53% left".
        static func pool(_ pool: CloudAccountUsage.Pool) -> String {
            [L.native_cloudAccounts_pool(accounts: "\(pool.accounts)"), pool.left.map(left)].compactMap { $0 }.joined(separator: " · ")
        }
    }
}
