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
    /// Keep the original error for the UI. Only its catalog code is recorded.
    static func change<T>(_ action: AnalyticsEvent.ConfigAction, on screen: AnalyticsEvent.Screen,
                          _ perform: () async throws -> T) async rethrows -> T {
        let attempt = Analytics.shared.configStarted(action, on: screen)
        do {
            let result = try await perform()
            attempt.succeeded()
            return result
        } catch {
            attempt.ended(error)
            throw error
        }
    }

    typealias Use = (control: AnalyticsEvent.Control, target: AnalyticsEvent.Place?)

    /// The control the row `id` is on `screen`, and where an `open` leads:
    /// a configuration page's own rows first, then the rows any page may show.
    static func control(_ id: String, on screen: AnalyticsEvent.Screen) -> Use? {
        if let page = page(id, on: screen) { return page }
        return control(id)
    }

    /// A configuration page's own rows, by the page; `use` nil says the row
    /// has no name, whatever a shared row of that id would be.
    private static func page(_ id: String, on screen: AnalyticsEvent.Screen) -> Use?? {
        func has(_ prefix: String) -> Bool { id.hasPrefix(prefix) }
        func u(_ control: AnalyticsEvent.Control, _ target: AnalyticsEvent.Place? = nil) -> Use?? { .some((control, target)) }
        let unnamed: Use?? = .some(nil)
        return switch screen {
        case .modelProviders:
            has("providers-add") ? u(.providerAdd) : has("cloud-account-") ? u(.open, .screen(.providerAccount))
                : has("cloud-remove-") ? u(.providerDisconnect) : has("providers-failed") ? u(.retry) : nil
        case .providerAccounts, .providerAccount:
            has("provider-account-") ? u(.open, .screen(.providerAccount)) : has("provider-sign-in-") ? u(.providerSignIn)
                : has("provider-token-") ? u(.providerConnect) : has("provider-accounts-failed") ? u(.retry) : nil
        case .providerAdd:
            has("provider-family-") || has("provider-method-") ? u(.providerAdd) : has("provider-plugin-") ? u(.open, .screen(.plugin)) : nil
        case .providerModels:
            has("plugin-model-") ? u(.providerModels) : has("plugin-provider-remove") ? u(.providerDisconnect) : nil
        case .computers:
            has("compute-add") ? u(.computerAdd) : has("compute-node-") ? u(.open, .screen(.computer)) : nil
        case .computerAdd:
            has("compute-copy-") || has("compute-command-") ? u(.computerCopyCommand) : has("compute-access-") ? u(.open, .screen(.computerAdd)) : nil
        case .teamMembers:
            has("member-") ? u(.memberOpen, .screen(.memberProfile)) : nil
        case .memberProfile:
            id == "member-owner" ? u(.memberChangeRole) : id == "member-remove" ? u(.memberRemove)
                // Its teams' rows say whether they add or take out themselves.
                : id == "member-profile" || has("member-") ? unnamed : nil
        case .teams:
            id == "teams-new" ? u(.teamCreate) : has("team-") ? u(.open, .screen(.team)) : nil
        case .team:
            id == "team-rename" ? u(.teamRename) : id == "team-delete" ? u(.teamDelete)
                : id == "team-add-people" ? u(.teamAddMember, .screen(.teamAddMember)) : has("team-person-") ? u(.more) : nil
        case .teamAddMember:
            // Picking whom to add; Add, in the bar, adds them.
            has("candidate-") ? unnamed : nil
        case .teamInvites:
            id == "invites-link" ? u(.inviteCreateLink) : id == "invites-email" || id == "invites-send" ? u(.inviteSendEmail)
                : id == "invites-share" ? u(.share) : has("invite-") ? u(.more) : nil
        case .settingsNotifications:
            id == "cloud-push-server" ? u(.settingNotifications) : id == "cloud-push-retry" ? u(.retry)
                : id == "cloud-push-device" ? u(.notificationsSystemSettings) : nil
        case .settingsProfile:
            id == "profile-name" ? u(.profileEditName) : id == "remove-photo" ? u(.profileEditPhoto) : nil
        case .settingsBilling:
            id == "billing-cap" ? u(.billingSpendCap) : id == "billing-retry" ? u(.retry) : nil
        case .settingsSecrets:
            id == "retry" ? u(.retry) : nil
        case .pluginConfigure:
            // Its Sign out is the plugin's, no account's.
            has("connect-") ? u(.pluginConfigure) : has("guide-") ? u(.learnMore) : id == "sign-out" ? unnamed : nil
        case .settingsBackup, .settingsAccount:
            id == "secret-key" ? u(.backupShowKey) : id == "copy-secret-key" ? u(.backupCopyKey) : id == "link-device" ? u(.phonePair)
                : id == "push-request" ? u(.notificationsSystemSettings) : nil
        case .settingsDataStorage:
            id == "clear-media" ? u(.dataClearCache) : nil
        default: Use??.none
        }
    }

    /// The control the row `id` is on any page, and where an `open` leads.
    static func control(_ id: String) -> Use? {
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
        case I.policies.id: open(.settingsPolicies)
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
        case I.highlightSubtasks.id, I.hideSubtasks.id: (.settingHighlightSubtasks, nil)
        case I.dictationOpensTask.id: (.settingDictationOpensTask, nil)
        case I.multilingualDictation.id: (.settingMultilingualDictation, nil)
        case I.chatPages.id: (.settingChatPages, nil)
        case I.subtleSend.id: (.settingSubtleSend, nil)
        case "server-sign-in": (.accountSignInAgain, nil)
        case "disconnect": (.phoneUnpair, nil)
        case "sign-out": (.accountSignOut, nil)
        default: nil
        }
    }

    /// `rows` with each one's use told as `screen`'s control, before what
    /// it does; `screen` is read as the row is used (search changes it).
    static func instrumented(_ rows: [[SettingsRow]], on screen: @escaping () -> AnalyticsEvent.Screen?) -> [[SettingsRow]] {
        rows.map { card in
            card.map { row in
                var row = row
                let id = row.id
                if let action = row.action {
                    row.action = {
                        if let screen = screen(), let use = control(id, on: screen) {
                            Analytics.shared.controlUsed(use.control, on: screen, target: use.target)
                        }
                        action()
                    }
                }
                if let toggled = row.toggled {
                    row.toggled = { on in
                        if let screen = screen(), let use = control(id, on: screen) {
                            Analytics.shared.controlUsed(use.control, on: screen, isOn: on)
                        }
                        toggled(on)
                    }
                }
                return row
            }
        }
    }
}
#endif
