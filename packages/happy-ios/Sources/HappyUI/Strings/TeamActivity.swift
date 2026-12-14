import Foundation
import HappyCore

// Settings › Usage as each person's activity, and Settings › Inference's
// accounts, as happy-desktop says them (HappyAgentTeamActivitySettings.tsx,
// HappyAgentCloudAccounts.tsx). English only, as desktop's.
extension Strings {
    enum TeamActivity {
        static let everyone = "Everyone"
        static let show = "Show activity for"
        static let count = "Count"
        static let loading = "Loading activity…"
        static let emptyTitle = "No activity yet"
        static let emptyBody = "Each day someone on the team talks to an agent fills in here."
        static let failedTitle = "Usage unavailable"
        static let filter = "Filter"
        static let weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

        static func metric(_ metric: ActivityMetric) -> String { metric == .messages ? "Messages" : "Tokens" }

        static let today = "Today"
        static let thisWeek = "This week"
        static let activeDays = "Active days"
        static let activeThisWeek = "Active this week"
        static let lastActive = "Last active"

        /// "12", or tokens as desktop's compact numbers read: "1.4M".
        static func amount(_ value: Int, _ metric: ActivityMetric) -> String {
            metric == .tokens ? UsageOverview.compact(value) : value.formatted(.number.locale(Locale(identifier: "en_US")))
        }

        /// "312 messages", "1 token".
        static func unit(_ value: Int, _ metric: ActivityMetric) -> String {
            let noun = metric == .tokens ? (value == 1 ? "token" : "tokens") : (value == 1 ? "message" : "messages")
            return "\(amount(value, metric)) \(noun)"
        }

        static func share(_ share: HappyCore.TeamActivity.Share) -> String { "\(share.count) of \(share.of)" }

        /// "Today", "Yesterday", or the day: "Dec 3".
        static func lastActive(_ day: String?, today: String) -> String {
            guard let day else { return "Not yet" }
            if day == today { return "Today" }
            if day == UsageDates.adding(-1, to: today) { return "Yesterday" }
            return UsageDates.date(day).map { utc($0, "MMM d") } ?? day
        }

        /// A month's name: "November".
        static func month(_ first: String) -> String { UsageDates.date(first).map { utc($0, "MMMM") } ?? first }

        /// A day as VoiceOver reads it: "Wed, Dec 3 · 12 messages".
        static func day(_ date: String, _ value: Int?, _ metric: ActivityMetric) -> String {
            let name = UsageDates.date(date).map { utc($0, "EEE, MMM d") } ?? date
            guard let value else { return name }
            return "\(name) · \(value > 0 ? unit(value, metric) : "No activity")"
        }

        private static func utc(_ date: Date, _ template: String) -> String {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(identifier: "UTC")
            formatter.dateFormat = template
            return formatter.string(from: date)
        }
    }

    enum CloudAccounts {
        static let team = "Team"
        static let personal = "Personal"
        static let unlabeled = "Unlabeled"
        static let emptyTeam = "No team accounts yet"
        static let emptyPersonal = "You don't have any personal-only accounts set up"
        static let hidden = "Only those who manage the server's providers see its tokens."

        /// "Every agent on the team uses these · 3 accounts · 1 signed out".
        static func meta(_ group: CloudAccountGroup) -> String {
            let whose = group.kind == .team ? "Every agent on the team uses these" : "Only your agents use these"
            return ([whose]
                + (group.accounts == 0 ? [] : [group.accounts == 1 ? "1 account" : "\(group.accounts) accounts"])
                + (group.signedOut > 0 ? ["\(group.signedOut) signed out"] : [])
                + (group.paused > 0 ? ["\(group.paused) paused"] : [])).joined(separator: " · ")
        }

        static func auth(_ auth: CloudAccountGroup.Row.Auth) -> String {
            switch auth {
            case .setupToken: "Setup token"
            case .signIn: "Sign-in"
            case .apiKey: "API key"
            case .awsKeys: "AWS keys"
            case .imported: "Imported sign-in"
            }
        }

        static func note(_ note: CloudAccountGroup.Row.Note) -> String {
            switch note {
            case .signedOut: "Signed out"
            case .paused: "Paused"
            case .billedPerUse: "No quota · billed per use"
            case .noUsage: "No usage yet"
            }
        }

        static func window(_ id: CloudAccountUsage.WindowID) -> String {
            switch id {
            case .fiveHour: "Session"
            case .weekly: "Weekly"
            case .monthly: "Monthly"
            case .fableWeekly: "Weekly Fable"
            }
        }

        /// "62% left".
        static func left(_ left: Int) -> String { "\(left)% left" }

        /// "Weekly 62% left · resets Fri 3:10 PM", or "Resetting" once its reset passed.
        static func window(_ window: CloudAccountUsage.Window, now: Date) -> String {
            let resets = window.resetsAt.map { $0 > now ? "resets \(Strings.dayTime($0, now: now))" : "Resetting" } ?? "Resetting"
            return "\(Self.window(window.id)) \(left(window.left)) · \(resets)"
        }

        /// Under its name: "Max · Sign-in · Resting until 3:10 PM".
        static func detail(_ row: CloudAccountGroup.Row, now: Date) -> String {
            let resting = row.restingUntil.flatMap { $0 > now ? "Resting until \(Strings.clock($0, now: now))" : nil }
            return [row.plan, auth(row.auth), resting].compactMap { $0 }.joined(separator: " · ")
        }

        /// "Average of 3 · 53% left".
        static func pool(_ pool: CloudAccountUsage.Pool) -> String {
            ["Average of \(pool.accounts)", pool.left.map(left)].compactMap { $0 }.joined(separator: " · ")
        }
    }
}
