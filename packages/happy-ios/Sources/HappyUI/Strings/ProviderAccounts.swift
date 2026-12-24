import Foundation
import HappyCore

// Settings › Inference: a computer's Codex, Claude and Grok
// accounts and their sign-in. English only; the words are Android's,
// word for word.
extension Strings {
    enum ProviderAccounts {
        static var title: String { L.native_providerAccounts_title }
        static var accountsHeader: String { L.native_providerAccounts_accountsHeader }
        static var systemLogin: String { L.native_providerAccounts_systemLogin }
        static var signedInToHappy: String { L.native_providerAccounts_signedInToHappy }
        static var configured: String { L.native_providerAccounts_configured }
        static var signedOut: String { L.native_providerAccounts_signedOut }
        static var inProgress: String { L.native_providerAccounts_inProgress }
        static var signInAgain: String { L.native_providerAccounts_signInAgain }
        static var updateToken: String { L.native_providerAccounts_updateToken }
        static var footer: String { L.native_providerAccounts_footer }
        static var ownerOnly: String { L.native_providerAccounts_ownerOnly }
        static var signsInOnComputer: String { L.native_providerAccounts_signsInOnComputer }
        static var empty: String { L.native_providerAccounts_empty }
        static var noAccounts: String { L.native_providerAccounts_noAccounts }
        static var allOff: String { L.native_providerAccounts_allOff(agent: "\(AccountKind.agent)") }
        static var loadFailed: String { L.native_providerAccounts_loadFailed }

        /// The credential line under an account's name.
        static func credential(_ source: ProviderCredential.Source, account: ProviderSignIn.Account?) -> String {
            switch source {
            case .system: return systemLogin
            case .configured: return configured
            case .internal:
                return ([signedInToHappy] + [account?.email, account?.plan].compactMap { $0?.isEmpty == false ? $0 : nil }).joined(separator: " · ")
            }
        }

        /// The vendor's program that signs `cli` in.
        static func program(_ cli: String) -> String {
            switch cli {
            case "codex": "Codex"
            case "claude": "Claude Code"
            case "grok": "Grok"
            default: cli
            }
        }

        static func notInstalled(_ cli: String) -> String { L.native_providerAccounts_notInstalled(cli: "\(program(cli))") }

        // The list's rows: a line under the name, the first that applies.
        static var off: String { L.native_providerAccounts_off }
        static var systemPrefix: String { L.native_providerAccounts_systemPrefix }
        static var notUsedYet: String { L.native_providerAccounts_notUsedYet }

        /// The row's one line. `expires`, while renewing fails and the login
        /// runs out within a day, takes the place of when it was last tried.
        static func status(_ status: ProviderAccountStatus, source: ProviderCredential.Source, account: ProviderSignIn.Account?, expires: Date? = nil, now: Date) -> String {
            switch status {
            case .off:
                return off
            case .needsSignIn(let since):
                return since.map { L.native_providerAccounts_status(shortDate: "\(shortDate($0))") } ?? L.native_providerAccounts_status_2
            case .refreshFailed(let reason, let at):
                let when = expires.map { $0 <= now ? L.native_providerAccounts_when : L.native_providerAccounts_when_2(span: "\(span($0.timeIntervalSince(now)))") } ?? L.native_providerAccounts_when_3(ago: "\(ago(at, now: now))")
                return ([L.native_providerAccounts_status_3] + [reason].compactMap { $0 } + [when]).joined(separator: " · ")
            case .working(_, let system, let used, let refreshed, let checked):
                var parts: [String] = []
                switch used {
                case .never: parts.append(notUsedYet)
                case .at(let date): parts.append(L.native_providerAccounts_status_at(ago: "\(ago(date, now: now))"))
                case nil: break
                }
                if let refreshed { parts.append(L.native_providerAccounts_status_4(ago: "\(ago(refreshed, now: now))")) }
                if let checked, parts.isEmpty { parts.append(L.native_providerAccounts_status_5(ago: "\(ago(checked, now: now))")) }
                if system { return ([systemPrefix] + parts).joined(separator: " · ") }
                return parts.isEmpty ? credential(source, account: account) : parts.joined(separator: " · ")
            }
        }

        /// "just now", "4m ago", "3h ago", "2d ago".
        static func ago(_ at: Date, now: Date) -> String {
            let seconds = now.timeIntervalSince(at)
            return seconds < 60 ? L.native_providerAccounts_ago : L.native_providerAccounts_ago_2(seconds: "\(span(seconds))")
        }

        /// "4m", "3h", "2d".
        static func span(_ seconds: TimeInterval) -> String {
            let minutes = max(1, Int(seconds / 60))
            if minutes < 60 { return L.native_providerAccounts_minutes(minutes: minutes) }
            if minutes < 24 * 60 { return L.native_providerAccounts_span(minutes: minutes / 60) }
            return L.native_providerAccounts_span_2(minutes: minutes / (24 * 60))
        }

        static func shortDate(_ date: Date) -> String {
            date.formatted(.dateTime.month(.abbreviated).day().locale(AppLocalization.locale))
        }

        // An account's own page.
        static var vendor: String { L.native_providerAccounts_vendor }
        static var enabled: String { L.native_providerAccounts_enabled }
        static var loginHeader: String { L.native_providerAccounts_loginHeader }
        static var source: String { L.native_providerAccounts_source }
        static var lastUsed: String { L.native_providerAccounts_lastUsed }
        static var lastRefresh: String { L.native_providerAccounts_lastRefresh }
        static var tokenExpires: String { L.native_providerAccounts_tokenExpires }
        static var lastRefreshError: String { L.native_providerAccounts_lastRefreshError }
        /// A value the computer doesn't know, or an error there isn't.
        static let unknown = "—"
        // The sign-in row's value while it can't be used here.
        static var ownerOnlyShort: String { L.native_providerAccounts_ownerOnlyShort }
        static var notInstalledShort: String { L.native_providerAccounts_notInstalledShort }
        static var onComputerShort: String { L.native_providerAccounts_onComputerShort }
        static var couldNotSwitch: String { L.native_providerAccounts_couldNotSwitch }

        static func refreshError(_ error: ProviderAccountHealth.RefreshError) -> String {
            ([error.reason] + [L.native_providerAccounts_refreshError(shortDate: "\(shortDate(error.since))")]).compactMap { $0 }.joined(separator: " · ")
        }

        static func expiry(_ at: Date, now: Date) -> String {
            at <= now ? L.native_providerAccounts_expiry : L.native_providerAccounts_expiry_2(span: "\(span(at.timeIntervalSince(now)))")
        }

        // The sign-in page.
        static var starting: String { L.native_providerAccounts_starting }
        static var deviceInstructions: String { L.native_providerAccounts_deviceInstructions }
        static var browserInstructions: String { L.native_providerAccounts_browserInstructions }
        static var finishOnComputerTitle: String { L.native_providerAccounts_finishOnComputerTitle }
        static var finishOnComputer: String { L.native_providerAccounts_finishOnComputer }
        static var openPage: String { L.native_providerAccounts_openPage }
        static var codePlaceholder: String { L.native_providerAccounts_codePlaceholder }
        static var submitCode: String { L.native_providerAccounts_submitCode }
        static var waiting: String { L.native_providerAccounts_waiting }
        static var checking: String { L.native_providerAccounts_checking }
        static var signedIn: String { L.native_providerAccounts_signedIn }
        static var done: String { L.native_providerAccounts_done }
        static var signInFailed: String { L.native_providerAccounts_signInFailed }
        static var signInExpired: String { L.native_providerAccounts_signInExpired }
        static var saveFailed: String { L.native_providerAccounts_saveFailed }
        static var keptLogin: String { L.native_providerAccounts_keptLogin }
        static var tryAgain: String { L.native_providerAccounts_tryAgain }
        static var close: String { L.native_providerAccounts_close }

        /// A failed sign-in's title, by its code.
        static func failure(_ code: String?) -> String {
            switch code {
            case "expired": signInExpired
            case "save_failed": saveFailed
            default: signInFailed
            }
        }

        // Update token.
        static var tokenMessage: String { L.native_providerAccounts_tokenMessage }
        static var tokenPlaceholder: String { L.native_providerAccounts_tokenPlaceholder }
        static var save: String { L.native_providerAccounts_save }
        static var tokenSaved: String { L.native_providerAccounts_tokenSaved }
        static var tokenFailed: String { L.native_providerAccounts_tokenFailed }
    }
}
