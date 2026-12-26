import Foundation
import HappyCore

// A Happy Cloud server's plugins and their store, in desktop's words.
extension Strings {
    enum Plugins {
        static var title: String { L.native_plugins_title }
        static var installed: String { L.native_plugins_installed }
        static var loading: String { L.native_plugins_loading }
        static var loadFailed: String { L.native_plugins_loadFailed }
        static var tryAgain: String { L.native_plugins_tryAgain }
        static var noneOffered: String { L.native_plugins_noneOffered }
        static var membersCantSetUp: String { L.native_plugins_membersCantSetUp }
        static var notOffered: String { L.native_plugins_notOffered }
        static var noLongerOffered: String { L.native_plugins_noLongerOffered }
        static var uninstall: String { L.native_plugins_uninstall }
        static func uninstallTitle(_ name: String) -> String { L.native_plugins_uninstallTitle(name: name) }
        static func uninstallKeeps(_ name: String) -> String {
            L.native_plugins_uninstallKeeps(name: name)
        }
        static func installBrings(_ name: String) -> String { L.native_plugins_installBrings(name: name) }
        static var uninstallFailed: String { L.native_plugins_uninstallFailed }
        static func version(_ version: String) -> String { L.native_plugins_version(version: version) }

        static var install: String { L.native_plugins_install }
        static var installAgain: String { L.native_plugins_installAgain }
        static var signOut: String { L.native_plugins_signOut }
        static var remove: String { L.native_plugins_remove }
        static func removeTitle(_ name: String) -> String { L.native_plugins_removeTitle(name: name) }
        static var removeMessage: String { L.native_plugins_removeMessage }
        static var removeConfirm: String { L.native_plugins_removeConfirm }
        static var connect: String { L.native_plugins_connect }
        static var installFailed: String { L.native_plugins_installFailed }
        static var removeFailed: String { L.native_plugins_removeFailed }
        static var signOutFailed: String { L.native_plugins_signOutFailed }
        static var connectFailed: String { L.native_plugins_connectFailed }
        static var setupFailed: String { L.native_plugins_setupFailed }
        static var setupHint: String { L.native_plugins_setupHint }

        // The store (after the App Store).
        static var searchPlaceholder: String { L.native_plugins_searchPlaceholder }
        static var discover: String { L.native_plugins_discover }
        static var madeByTeam: String { L.native_plugins_madeByTeam }
        static func segment(_ title: String, count: Int) -> String { count > 0 ? "\(title) \(count)" : title }
        static var open: String { L.native_plugins_open }
        static var configure: String { L.native_plugins_configure }
        static var view: String { L.native_plugins_view }
        static var noResults: String { L.native_plugins_noResults }
        static var nothingInstalledYet: String { L.native_plugins_nothingInstalledYet }
        static var nothingFromTeam: String { L.native_plugins_nothingFromTeam }
        static func pill(_ action: PluginStoreAction) -> String {
            switch action {
            case .install: install
            case .open: open
            case .configure: configure
            case .view: view
            case .working: ""
            }
        }
        static var preview: String { L.native_plugins_preview }
        static var whatAgentsCanDo: String { L.native_plugins_whatAgentsCanDo }
        static var about: String { L.native_plugins_about }
        static var information: String { L.native_plugins_information }
        static func actions(_ count: Int) -> String { L.native_plugins_actions(count: count) }
        static var madeBy: String { L.native_plugins_madeBy }
        static var category: String { L.native_plugins_category }
        static var installedFor: String { L.native_plugins_installedFor }
        static var wholeTeam: String { L.native_plugins_wholeTeam }
        static var justYou: String { L.native_plugins_justYou }
        static var versionLabel: String { L.native_plugins_versionLabel }
        static var more: String { L.native_plugins_more }
        static func installedCount(_ count: Int) -> String { L.native_plugins_installedCount(count: count) }
        static var someMember: String { L.native_plugins_someMember }
        static var off: String { L.native_plugins_off }
        static var notConnectedYet: String { L.native_plugins_notConnectedYet }
        static func connectedBy(_ name: String) -> String { L.native_plugins_connectedBy(name: name) }
        static func addedBy(_ name: String) -> String { L.native_plugins_addedBy(name: name) }
        static var whoFor: String { L.native_plugins_whoFor }
        static var justForMe: String { L.native_plugins_justForMe }
        static var justForMeSummary: String { L.native_plugins_justForMeSummary }
        static var forTheTeam: String { L.native_plugins_forTheTeam }
        static var forTheTeamSummary: String { L.native_plugins_forTheTeamSummary }
        /// Who a plugin's installations are for, before one is made.
        static func who(_ plugin: Plugin) -> String {
            switch plugin.sharing {
            case .team: L.native_plugins_noteTeam
            case .private: L.native_plugins_notePrivate
            case .privateOnly: L.native_plugins_notePrivateOnly
            case .teamOnly, nil: plugin.kind == .feature ? L.native_plugins_who : L.native_plugins_who_2
            }
        }
        /// On the page of a plugin only the reader has.
        static var justForYou: String { L.native_plugins_notePrivateOnly }
        /// The note beside the main button; `mine`: the one installation is the reader's own.
        static func note(_ plugin: Plugin, action: PluginStoreAction, mine: Bool = false) -> String {
            let who = who(plugin)
            switch action {
            case .install, .view:
                switch plugin.pricing.kind {
                case .payPerUse: return L.native_plugins_who_payPerUse(who: "\(who)")
                case .ownAccount: return L.native_plugins_who_ownAccount(who: "\(who)")
                case .free: return who
                }
            case .configure: return mine ? "\(L.native_plugins_installedForYou) \(L.native_plugins_connectToTurnOnShort)" : L.native_plugins_who_configure
            case .open: return plugin.kind == .feature ? L.native_plugins_who_open : mine ? L.native_plugins_installedForYou : L.native_plugins_who_open_2
            case .working: return L.native_plugins_who_working
            }
        }
        static func connectToTurnOn(_ name: String) -> String { L.native_plugins_connectToTurnOn(name: name) }
        static var oneStepLeftLead: String { L.native_plugins_oneStepLeftLead }

        // Configure.
        static func setUpTitle(_ name: String) -> String { L.native_plugins_setUpTitle(name: name) }
        /// Whose account agents will act as, said before anyone signs in.
        static func setUpSubtitle(mine: Bool) -> String { mine ? L.native_plugins_setUpMine : L.native_plugins_setUpTeam }
        /// A setup step's header: "2 · Connect".
        static func step(_ number: Int, _ title: String) -> String { "\(number) · \(title)" }
        static var howItSignsIn: String { L.native_plugins_howItSignsIn }
        static var connectStep: String { L.native_plugins_connectStep }
        static var pasteStep: String { L.native_plugins_pasteStep }
        static var whatAgentsMayDo: String { L.native_plugins_whatAgentsMayDo }
        static var recommended: String { L.native_plugins_recommended }
        static func connectWith(_ label: String) -> String { L.native_plugins_connectWith(label: label) }
        static var connectHint: String { L.native_plugins_connectHint }
        static var copySignInLink: String { L.native_plugins_copySignInLink }
        static var copySignInLinkHint: String { L.native_plugins_copySignInLinkHint }
        static func enterFields(_ label: String) -> String { L.native_plugins_enterFields(label: label) }
        static var connected: String { L.native_plugins_connected }
        static var howToGet: String { L.native_plugins_howToGet }
        static func groupsOn(_ on: Int, of total: Int) -> String { L.native_plugins_groupsOn(on: on, total: total) }
        static var groupsFailed: String { L.native_plugins_groupsFailed }
        static var groupsNeedSetup: String { L.native_plugins_groupsNeedSetup }
        static var done: String { L.native_plugins_done }

        static func words(_ error: any Error) -> String {
            if let refusal = Strings.refusal(error) { return refusal }
            switch error {
            case let refusal as PluginFieldsRefusal: return refusal.message ?? L.native_plugins_words_let
            case AgentClientError.status(501, _, _): return L.native_plugins_words_AgentClientError
            case AgentClientError.status(_, _, let message?): return message
            default: return error.localizedDescription
            }
        }

        static func status(_ installation: PluginInstallation) -> String {
            guard installation.available else { return L.native_plugins_status }
            switch installation.status {
            case .active: return L.native_plugins_status_active
            case .installing: return L.native_plugins_status_installing
            case .failed: return L.native_plugins_status_failed
            case .notConfigured: return L.native_plugins_status_notConfigured
            case .methodUnavailable: return L.native_plugins_status_methodUnavailable
            }
        }
    }
}
