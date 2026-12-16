#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import UIKit

/// Settings' rows as the catalog names their controls (`control_used`):
/// a row to another page is `open` with where it leads, a switch its
/// `setting.*` with its new state, an action its own name. Read off the
/// row's id, the one `SettingsIndex` gives it, so every page that shows a
/// row says it alike. A row with no name here sends nothing.
@MainActor
enum SettingsAnalytics {
    /// The control the row `id` is, and where an `open` leads.
    static func control(_ id: String) -> (control: AnalyticsEvent.Control, target: AnalyticsEvent.Place?)? {
        typealias I = SettingsIndex
        func open(_ screen: AnalyticsEvent.Screen) -> (AnalyticsEvent.Control, AnalyticsEvent.Place?) { (.open, .screen(screen)) }
        if id.hasPrefix("theme-") { return (.settingTheme, nil) }
        if id.hasPrefix("profile:") || id.hasPrefix("account:") { return (.accountSwitch, nil) }
        if id.hasPrefix("language-") { return (.settingLanguage, nil) }
        return switch id {
        case I.appearance.id: open(.settingsAppearance)
        case I.profile.id: open(.settingsProfile)
        case I.agentVoice.id: open(.settingsVoice)
        case I.dataStorage.id: open(.settingsDataStorage)
        case I.connection.id: open(.settingsConnection)
        case I.supportBoba.id, I.supportUs.id: open(.settingsSupport)
        case I.agents.id: open(.settingsAgents)
        case I.providers.id: open(.modelProviders)
        case I.providerAccounts.id: open(.providerAccounts)
        case I.computes.id: open(.computers)
        case I.secrets.id: open(.settingsSecrets)
        case I.usage.id: open(.settingsUsage)
        case I.systemMonitor.id: open(.settingsSystemMonitor)
        case I.plugins.id: open(.plugins)
        case I.members.id: open(.teamMembers)
        case I.teams.id: open(.teams)
        case I.billing.id: open(.settingsBilling)
        case I.privacySettings.id: open(.settingsPrivacy)
        case I.account.id: open(.settingsAccount)
        case I.backupRestore.id: open(.settingsBackup)
        case I.language.id: open(.settingsLanguage)
        case I.notifications.id: open(.settingsNotifications)
        case I.instructions.id: open(.settingsInstructions)
        case I.securityPolicy.id: open(.settingsSecurityPolicy)
        case I.whatsNew.id: (.aboutWhatsNew, .screen(.settingsChangelog))
        case I.githubRepo.id: (.aboutGithub, nil)
        case I.reportIssue.id: (.aboutReportIssue, nil)
        case I.privacy.id: (.aboutPrivacy, nil)
        case I.terms.id: (.aboutTerms, nil)
        case I.eula.id: (.aboutEula, nil)
        case I.scanTerminal.id: (.pairScan, nil)
        case I.enterTerminal.id: (.pairEnterLink, nil)
        case I.connectAgent.id, I.addAccount.id: (.accountAdd, nil)
        case I.changeAgentName.id: (.agentEditName, nil)
        case I.changeAgentAvatar.id: (.agentEditAvatar, nil)
        case I.analytics.id: (.settingAnalytics, nil)
        case I.hideProjects.id: (.settingHideProjects, nil)
        case I.shimmerInLowPower.id: (.settingShimmerLowPower, nil)
        case I.groupToolCalls.id: (.settingGroupToolCalls, nil)
        case I.showThinking.id: (.settingShowThinking, nil)
        case I.highlightSubtasks.id: (.settingHighlightSubtasks, nil)
        case I.dictationOpensTask.id: (.settingDictationOpensTask, nil)
        case I.multilingualDictation.id: (.settingMultilingualDictation, nil)
        case I.chatPages.id: (.settingChatPages, nil)
        case I.contextRing.id: (.settingContextRing, nil)
        case I.subtleSend.id: (.settingSubtleSend, nil)
        case "server-sign-in": (.accountSignInAgain, nil)
        case "disconnect": (.accountRemove, nil)
        case "sign-out": (.accountSignOut, nil)
        default: nil
        }
    }

    /// `rows` with each one's use told as `screen`'s control, before what
    /// it does; `screen` is read as the row is used (search changes it).
    static func instrumented(_ rows: [[SettingsRow]], on screen: @escaping () -> AnalyticsEvent.Screen?) -> [[SettingsRow]] {
        rows.map { card in
            card.map { row in
                guard let (control, target) = control(row.id) else { return row }
                var row = row
                if let action = row.action {
                    row.action = {
                        if let screen = screen() { Analytics.shared.controlUsed(control, on: screen, target: target) }
                        action()
                    }
                }
                if let toggled = row.toggled {
                    row.toggled = { on in
                        if let screen = screen() { Analytics.shared.controlUsed(control, on: screen, isOn: on) }
                        toggled(on)
                    }
                }
                return row
            }
        }
    }
}
#endif
