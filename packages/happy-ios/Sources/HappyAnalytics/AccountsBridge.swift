import Foundation
import HappyCore
import HappyStore
#if canImport(UserNotifications) && os(iOS)
import UserNotifications
#endif

/// What analytics reads of the app's accounts. It reads which agent is
/// shown (the common properties, and which link `agent_connection_lost` follows),
/// who each event's account is (`AnalyticsIdentity`: its kind, and the ids
/// it is hashed from), each Happy account's `analyticsOptOut` as its
/// settings arrive, and the little `app_opened` carries. It never reads a
/// name, and no id leaves it but as the catalog's `identity` says.
@MainActor
final class AccountsBridge {
    private weak var account: AccountController?
    private var accounts: AccountsObservation?
    private var settings: StoreObservation?
    private var settingsSession: ObjectIdentifier?

    init(account: AccountController) {
        self.account = account
        Analytics.shared.agent = { [weak account] in
            switch account?.state {
            case .signedIn?: .init(location: .relay)
            case .agentConnection?: .init(location: .remote)
            case .signedOut?, nil: nil
            }
        }
        Analytics.shared.identity = { [weak account] in Self.identity($0, account) }
        Analytics.shared.hasOtherAccounts = { [weak account] in Self.hasOtherAccounts($0, account) }
        Analytics.shared.shownAccount = { [weak account] in account?.accounts.first(where: \.isActive)?.id }
        Analytics.shared.appConfig = { await Self.appConfig() }
        accounts = account.observeAccounts { [weak self] summaries in self?.accountsChanged(summaries) }
    }

    /// The accounts are restored: every signed-in account's stored setting
    /// is read, and only then may anything go.
    func restored() async {
        guard let account else { return }
        // A setting changed while the stores are read wins over what they said.
        let since = Analytics.shared.consent.revisions
        let optOuts = await account.analyticsOptOuts()
        Analytics.shared.consent.settle(optOuts, since: since)
    }

    private func accountsChanged(_ summaries: [AccountSummary]) {
        guard let account else { return }
        Analytics.shared.consent.keepAccounts(Set(summaries.filter { !$0.isAgentConnection }.map(\.id)))
        switch account.state {
        case .signedIn(let session):
            ConnectionWatch.shared.setActive(Analytics.watchID(session))
            follow(session)
        case .agentConnection(let connection):
            ConnectionWatch.shared.setActive("agent:\(connection.id)")
            follow(nil)
        case .signedOut:
            ConnectionWatch.shared.setActive(nil)
            follow(nil)
        }
    }

    /// The open Happy account's synced settings, for its `analyticsOptOut`.
    private func follow(_ session: AccountSession?) {
        let id = session.map(ObjectIdentifier.init)
        guard id != settingsSession else { return }
        settingsSession = id
        settings = nil
        guard let session else { return }
        let accountID = session.keys.anonID
        settings = session.store.observeSettings { snapshot in
            Analytics.shared.consent.setAccount(accountID, optedOut: AccountSettings(snapshot).analyticsOptOut)
        }
    }

    /// Who `event`'s account is. On screen: the open Happy relay account,
    /// server or computer; else none.
    static func identity(_ event: EventAccount, _ account: AccountController?) -> AnalyticsIdentity {
        guard let account else { return .none }
        switch event {
        case .none: return .none
        case .flow(let kind): return .flow(kind)
        case .connection(let id):
            return account.agentConnections.accounts.first { $0.id == id }.map { identity($0, account) } ?? .none
        case .shown:
            switch account.state {
            case .signedIn(let session): return .relay(anonId: session.keys.anonID)
            case .agentConnection(let connection): return identity(connection, account)
            case .signedOut: return .none
            }
        }
    }

    /// A server signed in to is Happy Cloud's or a team server; a pairing
    /// with no server is the person's own computer.
    private static func identity(_ connection: AgentConnection, _ account: AccountController) -> AnalyticsIdentity {
        guard let server = connection.server else { return .computer(agentId: connection.instanceId) }
        guard HappyCloud.serverName(server) != nil else { return .teamServer }
        return .cloud(serverId: connection.instanceId, userId: account.agentConnections.userId(for: connection.id),
                      owner: Analytics.shared.owners[connection.id])
    }

    /// Whether the phone has an account other than `event`'s: the open
    /// Happy account and every connection count, the event's own does not.
    static func hasOtherAccounts(_ event: EventAccount, _ account: AccountController?) -> Bool {
        guard let account else { return false }
        let own: String? = switch event {
        case .connection(let id): id
        case .shown: account.accounts.first(where: \.isActive)?.id
        case .flow, .none: nil
        }
        return account.accounts.contains { $0.id != own }
    }

    private static func appConfig() async -> AnalyticsEvent.AppConfig {
        #if canImport(UserNotifications) && os(iOS)
        let notifications: AnalyticsEvent.NotificationsState = switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .authorized, .provisional, .ephemeral: .granted
        case .denied: .denied
        case .notDetermined: .notAsked
        @unknown default: .notAsked
        }
        #else
        let notifications: AnalyticsEvent.NotificationsState? = nil
        #endif
        return AnalyticsEvent.AppConfig(notifications: notifications)
    }
}

extension Analytics {
    /// Follows the app's accounts, once, at launch: which agent is shown,
    /// each Happy account's `analyticsOptOut`, and what `app_opened` says.
    public func follow(_ account: AccountController) {
        accountsBridge = AccountsBridge(account: account)
    }

    /// The accounts are restored: once every signed-in account's stored
    /// setting is read, what waited may go.
    public func accountsRestored() async {
        await accountsBridge?.restored()
    }
}
