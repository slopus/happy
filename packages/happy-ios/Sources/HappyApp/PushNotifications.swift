#if canImport(UIKit)
import Foundation
import HappyAnalytics
import HappyCore
import HappyUI
import UIKit
import UserNotifications

/// Push notifications as happy-app has them on an iPhone: the active
/// account registers this device's Expo token when its session starts and
/// whenever the app becomes active, a push in the foreground normally only badges
/// and lists, and a tap opens its session. Switching accounts never
/// unregisters, so every signed-in account keeps notifying; sign-out
/// unregisters that account (`AccountController.signOut(accountID:)`).
/// A Happy Cloud server's or a Happy Agent daemon's push opens its
/// agent's chat instead, on the connection it was sent for
/// (`CloudPushNotification`).
@MainActor
final class PushNotifications: NSObject {
    static let shared = PushNotifications()

    /// Fed by AppDelegate's registration callbacks.
    let apns = APNsTokenSource {
        await MainActor.run { UIApplication.shared.registerForRemoteNotifications() }
    }
    private var context: AppContext?
    private weak var coordinator: AppCoordinator?
    private var accountsObservation: AccountsObservation?
    /// The active session and its registration, rebuilt on every account
    /// change so the token cache is that account's `LocalSettings`.
    private var active: (session: AccountSession, registration: TokenPushRegistration)?
    private var filter = NotificationResponseFilter()
    /// A tap delivered before the scene's coordinator exists.
    private var pendingTap: NotificationTap?

    /// This installation's id: the push exchange's `deviceId`, and the
    /// device this phone's environment reports name (`AgentConnections.environment`).
    nonisolated static let installationID = ExpoInstallationID(backend: SecurityKeychainBackend(), legacyDefaults: StandardDefaults(),
                                                               bundleIdentifier: Bundle.main.bundleIdentifier ?? "")

    private lazy var source: ExpoDevicePushTokenSource = {
        let bundle = Bundle.main
        let bundleID = bundle.bundleIdentifier ?? ""
        let profile = bundle.url(forResource: "embedded", withExtension: "mobileprovision").flatMap { try? Data(contentsOf: $0) }
        let apns = self.apns
        return ExpoDevicePushTokenSource(
            transport: URLSessionTransport(),
            installationID: Self.installationID,
            development: ProvisioningProfile.usesDevelopmentAPNs(profile),
            appId: bundleID,
            deviceToken: { try await apns.token() }
        )
    }()

    private lazy var sync = PushTokenSync(
        permissions: .init(current: { await Self.permission() }, request: { await Self.requestPermission() }),
        target: { [weak self] in await MainActor.run { self?.target } }
    )

    /// From `application(_:didFinishLaunchingWithOptions:)`: UIKit delivers
    /// the launching tap only to a delegate set before launch finishes.
    func install() {
        UNUserNotificationCenter.current().delegate = self
        SettingsHooks.cloudPush = cloudPush
        let cloudPush = self.cloudPush
        Task { await HappyCallsApp.voipTokens.onChange { await cloudPush.voipTokenChanged() } }
    }

    /// Servers' own push (`CloudPush`): the relay's token for this
    /// install's APNs token, registered on each server that takes it.
    private lazy var cloudPush: CloudPush = {
        let profile = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision").flatMap { try? Data(contentsOf: $0) }
        let apns = self.apns
        return CloudPush(source: .init(
            device: CloudPushDevice(appId: Bundle.main.bundleIdentifier ?? "", development: ProvisioningProfile.usesDevelopmentAPNs(profile),
                                    locale: Locale.preferredLanguages.first),
            ids: CloudPushIDs(store: UserDefaultsStore(suiteName: "happy-ios.cloud-push")),
            transport: URLSessionTransport(),
            permission: { await Self.permission() },
            requestPermission: { await Self.requestPermission() },
            apnsToken: { try await apns.token() },
            status: { await Self.status() },
            // Happy Calls ring through PushKit, on Happy Cloud servers that take its token.
            voipToken: { await HappyCallsApp.voipTokens.token() },
            leaving: KeychainCloudPushUnregisterStore(backend: SecurityKeychainBackend())
        ))
    }()

    /// From the scene, once its coordinator has started.
    func attach(context: AppContext, coordinator: AppCoordinator) {
        self.context = context
        self.coordinator = coordinator
        // Signed out of a server, or its computer unpaired: its notifications stop now.
        let cloudPush = self.cloudPush
        context.account.agentConnections.cloudFarewell = { id, credentials, client in
            // The app left right after the tap still gets to tell the computer.
            let hold = await FarewellHold()
            try? await cloudPush.unregister(connection: id, client: client, credentials: credentials)
            Task {
                await cloudPush.waitUntilSettled(limit: .seconds(20))
                await hold.end()
            }
        }
        // Written in a chat, here or on another device: its notifications go.
        context.account.agentConnections.clearDeliveredPushes = { clear in
            Task { await Self.remove(clear) }
        }
        // Computers an earlier launch could not tell are asked again.
        Task { await cloudPush.resume() }
        accountsObservation = context.account.observeAccounts { [weak self] _ in
            self?.accountsChanged()
        }
        if let tap = pendingTap {
            pendingTap = nil
            open(tap, on: coordinator)
        }
    }

    /// sync.ts: every app-became-active invalidates `pushTokenSync`.
    func appBecameActive() {
        refreshCloudPush()
        let sync = self.sync
        Task { await sync.invalidate() }
    }

    /// Returning from Settings need not reconnect the event stream. Use the
    /// quiet cloud path, which checks permission even during the renewal window.
    private func refreshCloudPush() {
        guard let connections = context?.account.agentConnections, let id = connections.activeID,
              !connections.signedOut(id), HappyCloud.isCloud(connections.server(for: id)),
              let client = connections.agentClient(for: id) else { return }
        let push = cloudPush
        Task { _ = try? await push.register(connection: id, client: client, ask: false, cloud: true) }
    }

    func didRegister(_ deviceToken: Data) {
        let apns = self.apns
        Task { await apns.didRegister(deviceToken) }
    }

    func didFail(_ error: any Error) {
        let apns = self.apns
        Task { await apns.didFail(error) }
    }

    /// A response from the delegate or from the scene's launch options;
    /// the filter drops the second delivery of the same notification.
    func handle(_ response: UNNotificationResponse) {
        let tap = Self.tap(response)
        route(tap)
    }

    private func route(_ tap: Tap) {
        guard filter.shouldRoute(requestIdentifier: tap.identifier, delivered: tap.delivered, isDefaultAction: tap.isDefaultAction),
              tap.opens != .nothing else { return }
        if let coordinator {
            open(tap.opens, on: coordinator)
        } else {
            pendingTap = tap.opens
        }
    }

    private func open(_ tap: NotificationTap, on coordinator: AppCoordinator) {
        switch tap {
        case .session(let sessionId): coordinator.openSession(fromNotification: sessionId)
        case .agent(let push): coordinator.openAgent(fromNotification: push)
        case .channel(let target): coordinator.openChannel(fromNotification: target)
        // Through the app's own link handling, which waits for the stored accounts.
        case .link(let url): coordinator.open(url)
        case .nothing: break
        }
    }

    /// The account's session started: a sign-in, a restore, a switch, or
    /// the next account taking over after a sign-out. Profile updates of
    /// the same session change nothing.
    private func accountsChanged() {
        let session = context?.account.session
        guard session !== active?.session else { return }
        if let context, let session {
            active = (session, TokenPushRegistration(source: source, cache: context.account.localSettings))
        } else {
            active = nil
        }
        SettingsHooks.pushRegistration = active?.registration
        if active != nil {
            let sync = self.sync
            Task { await sync.invalidate() }
        }
    }

    private var target: PushTokenSync.Target? {
        active.map { PushTokenSync.Target(registration: $0.registration, api: $0.session.api) }
    }

    // MARK: Clearing

    /// A server's clear in a push's `userInfo` (`content-available`, so
    /// the app is woken for it): nil for anything else, and for a clear
    /// this app can't read, which clears nothing.
    nonisolated static func clear(in userInfo: [AnyHashable: Any]) -> CloudPushClear? {
        NotificationRouting.clear(fromData: NotificationRouting.data(userInfo: userInfo, isRemote: true))
    }

    /// Every delivered notification `clear` names leaves the list.
    nonisolated static func remove(_ clear: CloudPushClear) async {
        let center = UNUserNotificationCenter.current()
        let gone = await center.deliveredNotifications().filter { notification in
            let request = notification.request
            let data = NotificationRouting.data(userInfo: request.content.userInfo, isRemote: request.trigger is UNPushNotificationTrigger)
            return NotificationRouting.cloudPush(fromData: data).map(clear.removes) ?? false
        }
        guard !gone.isEmpty else { return }
        center.removeDeliveredNotifications(withIdentifiers: gone.map(\.request.identifier))
    }

    // MARK: Permission

    /// expo-notifications `getPermissionsAsync`, normalized as
    /// pushRegistration.ts does.
    nonisolated private static func permission() async -> PushPermission {
        PushPermission(system: await status().authorization)
    }

    nonisolated private static func status() async -> CloudPushStatus {
        let settings = await UNUserNotificationCenter.current().notificationSettings()
        let authorization: PushPermission.SystemStatus = switch settings.authorizationStatus {
        case .denied: .denied
        case .authorized: .authorized
        case .provisional: .provisional
        case .ephemeral: .ephemeral
        case .notDetermined: .notDetermined
        @unknown default: .unknown
        }
        let sensitive: CloudPushStatus.TimeSensitive = switch settings.timeSensitiveSetting {
        case .enabled: .enabled
        case .disabled: .disabled
        case .notSupported: .unsupported
        @unknown default: .unknown
        }
        return CloudPushStatus(authorization: authorization, timeSensitive: sensitive)
    }

    /// `requestPermissionsAsync()` with expo's default options.
    nonisolated private static func requestPermission() async -> PushPermission {
        await NotificationPrompt.request()
        return await permission()
    }

    // MARK: Responses

    /// What routing needs from a response, read where it arrives.
    struct Tap: Sendable {
        var identifier: String
        /// When the system delivered the notification.
        var delivered: Date
        var isDefaultAction: Bool
        var opens: NotificationTap
    }

    nonisolated static func tap(_ response: UNNotificationResponse) -> Tap {
        let request = response.notification.request
        let info = request.content.userInfo
        return Tap(
            identifier: request.identifier,
            delivered: response.notification.date,
            isDefaultAction: response.actionIdentifier == UNNotificationDefaultActionIdentifier,
            opens: NotificationRouting.tap(userInfo: info, isRemote: request.trigger is UNPushNotificationTrigger)
        )
    }

    nonisolated static func options(_ presentation: NotificationPresentation) -> UNNotificationPresentationOptions {
        var options: UNNotificationPresentationOptions = []
        if presentation.banner { options.insert(.banner) }
        if presentation.list { options.insert(.list) }
        if presentation.sound { options.insert(.sound) }
        if presentation.badge { options.insert(.badge) }
        return options
    }
}

extension PushNotifications: UNUserNotificationCenterDelegate {
    /// iOS reads `aps.interruption-level` and applies Focus and the person's
    /// settings. Allow a foreground banner too, keeping the same sound rules.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        // A clear is sent silent; one that arrives as an alert still never shows.
        let request = notification.request
        if request.trigger is UNPushNotificationTrigger,
           NotificationRouting.isClear(NotificationRouting.data(userInfo: request.content.userInfo, isRemote: true)) {
            if let clear = Self.clear(in: request.content.userInfo) { await Self.remove(clear) }
            return []
        }
        let active = await MainActor.run { UIApplication.shared.applicationState == .active }
        let sensitive = request.trigger is UNPushNotificationTrigger && request.content.interruptionLevel == .timeSensitive
        return Self.options(NotificationPresentation.forApp(active: active, timeSensitive: sensitive))
    }

    /// `addNotificationResponseReceivedListener`, and on a cold launch the
    /// response `getLastNotificationResponseAsync` returns. The completion
    /// handler is called on the main thread: UIKit updates the app's
    /// snapshot inside it and stops the app when it is called anywhere
    /// else, which is where this method's `async` form returns.
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping @Sendable () -> Void
    ) {
        let tap = Self.tap(response)
        Task { @MainActor in
            self.route(tap)
            completionHandler()
        }
    }
}

/// `UserDefaults.standard`, where older Expo builds kept the installation id.
private struct StandardDefaults: KeyValueStore {
    func string(forKey key: String) -> String? {
        UserDefaults.standard.string(forKey: key)
    }

    func set(_ value: String?, forKey key: String) {
        if let value {
            UserDefaults.standard.set(value, forKey: key)
        } else {
            UserDefaults.standard.removeObject(forKey: key)
        }
    }
}

/// Background time for telling a computer it is unpaired, when the app is
/// left as that starts. iOS ending the time first ends it here.
@MainActor
private final class FarewellHold {
    private var task: UIBackgroundTaskIdentifier = .invalid

    init() {
        task = UIApplication.shared.beginBackgroundTask(withName: "happy.farewell") { [weak self] in self?.end() }
    }

    func end() {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
}
#endif
