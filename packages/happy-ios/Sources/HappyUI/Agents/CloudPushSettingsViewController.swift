#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import UIKit

/// A server's Notifications, Android's `CloudPushPanel`: its switch for
/// every notification it sends this person (`/v0/cloud/push/settings`),
/// then this phone's permission, and where it is not given, a row that
/// asks for it (iOS's prompt while iOS still shows it, else the Settings
/// app) and registers this phone with the server (`CloudPush`). Read
/// every time the page shows, and the permission again whenever the app
/// comes back, as from the Settings app.
final class CloudPushSettingsViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .settingsNotifications }

    private enum Load: Equatable {
        case loading
        case failed
        case loaded(CloudPushSettings, saving: Bool)
    }

    private let session: Session
    private var load = Load.loading
    private var permission: PushPermission?
    private var asking = false
    /// Sent to the Settings app to allow notifications: back with them
    /// allowed, the phone registers.
    private var awaitingSettings = false
    nonisolated(unsafe) private var activeObserver: NSObjectProtocol?

    init(session: Session) {
        self.session = session
        super.init(title: Strings.CloudPush.title)
    }

    deinit {
        if let activeObserver { NotificationCenter.default.removeObserver(activeObserver) }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-push-settings"
        activeObserver = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.cameBack() }
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        read()
        readPermission()
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Row = SettingsRow
        typealias Text = Strings.CloudPush
        let server: Row
        switch load {
        case .loading:
            server = Row(id: "cloud-push-server", title: Text.server, value: Text.loading, accessory: .none, dimmed: true)
        case .failed:
            server = Row(id: "cloud-push-retry", title: Text.loadFailed, value: Text.tryAgain, accessory: .none, action: { [weak self] in self?.read() })
        case .loaded(let settings, let saving):
            server = Row(id: "cloud-push-server", title: Text.server, accessory: .toggle, isOn: settings.enabled, toggled: { [weak self] on in
                self?.save(on)
            }, footer: Text.footer, dimmed: saving)
        }
        var device = [Row(id: "cloud-push-permission", title: Text.permission, value: PushPermissionText.label(permission), accessory: .none)]
        if let permission, !permission.granted, permission.status != .unsupported {
            device.append(Row(id: "cloud-push-device", title: Text.device, accessory: .none, action: { [weak self] in self?.enable() }, dimmed: asking))
        }
        device[device.count - 1].footer = PushPermissionText.subtitle(permission)
        let sound = Row(id: "message-sound", title: Text.messageSound, accessory: .toggle, isOn: MessageSound.isOn, toggled: { [weak self] on in
            MessageSound.isOn = on
            self?.reload()
        }, footer: Text.messageSoundFooter)
        return [[server], device, [sound]]
    }

    private func read() {
        if case .loaded(_, saving: true) = load { return }
        if case .failed = load { load = .loading; reload() }
        let client = session.client
        Task { [weak self] in
            let settings = try? await client.cloudPushSettings()
            guard let self else { return }
            // A switch flipped meanwhile is newer than what was read.
            if case .loaded(_, saving: true) = load { return }
            load = settings.map { .loaded($0, saving: false) } ?? (load == .loading ? .failed : load)
            reload()
        }
    }

    private func save(_ enabled: Bool) {
        guard case .loaded(let before, saving: false) = load else { return reload() }
        load = .loaded(CloudPushSettings(enabled: enabled), saving: true)
        reload()
        let client = session.client
        Task { [weak self] in
            let saved = try? await SettingsAnalytics.change(enabled ? .notificationEnable : .notificationDisable, on: .settingsNotifications) {
                try await client.saveCloudPushSettings(CloudPushSettings(enabled: enabled))
            }
            guard let self else { return }
            load = .loaded(saved ?? before, saving: false)
            reload()
            if saved == nil { Alerts.show(Strings.Common.error, Strings.CloudPush.saveFailed, on: self) }
        }
    }

    private func readPermission() {
        Task { [weak self] in
            let permission = await AccountSettingsViewController.systemPermission()
            self?.permission = permission
            self?.reload()
        }
    }

    /// The prompt while iOS still shows it, which registers this phone on
    /// a yes; the Settings app once it doesn't.
    private func enable() {
        guard !asking, let permission else { return }
        guard permission.canAskAgain else {
            guard let url = URL(string: UIApplication.openNotificationSettingsURLString) else { return }
            awaitingSettings = true
            UIApplication.shared.open(url)
            return
        }
        asking = true
        reload()
        Task { [weak self] in
            await self?.register()
            guard let self else { return }
            asking = false
            readPermission()
        }
    }

    /// Registers this phone with the server, asking iOS first where it
    /// still would; what it answers shows in the permission row.
    private func register() async {
        guard let push = SettingsHooks.cloudPush else { return }
        let attempt = Analytics.shared.configStarted(.notificationEnable, on: .settingsNotifications)
        do {
            switch try await push.register(connection: session.accountID, client: session.client, ask: true, cloud: session.isCloud) {
            case .registered, .current: attempt.succeeded()
            case .denied: attempt.failed(.systemDenied)
            case .unsupported, .unserved: attempt.failed(.unsupported)
            case .leaving: attempt.cancelled()
            }
        } catch { attempt.ended(error) }
    }

    private func cameBack() {
        guard viewIfLoaded?.window != nil else { return }
        readPermission()
        guard awaitingSettings else { return }
        awaitingSettings = false
        Task { [weak self] in
            guard await AccountSettingsViewController.systemPermission().granted else { return }
            await self?.register()
        }
    }
}
#endif
