#if canImport(UIKit)
import HappyCore
import UIKit

/// Settings › Privacy › Location, on a server that keeps where people are
/// (`UserLocation.capability`): this device's own switch
/// (`DeviceLocationSharing`), and whether teammates see the person's place
/// on their profile, which the server keeps. Both are off until turned on.
final class LocationSettingsViewController: SettingsPageViewController {
    private enum Load: Equatable {
        case loading
        case failed
        case loaded(shown: Bool, saving: Bool)
    }

    private let session: Session
    private let sharing: DeviceLocationSharing?
    private var load = Load.loading
    private var asking = false
    private var reading: Task<Void, Never>?
    private var following: Task<Void, Never>?
    // Safe: set once in `init` and read again only in `deinit`.
    private nonisolated(unsafe) var observer: NSObjectProtocol?

    init(session: Session, sharing: DeviceLocationSharing?) {
        self.session = session
        self.sharing = sharing
        super.init(title: Strings.UserLocation.title)
        observer = NotificationCenter.default.addObserver(forName: DeviceLocationSharing.changed, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.reload() }
        }
    }

    deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        reading?.cancel()
        following?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "location-settings"
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        read()
        guard following == nil else { return }
        let news = session.engine.environmentNews
        following = Task { [weak self] in
            for await one in news.watch() where one == .mine {
                guard let self, !Task.isCancelled else { return }
                read()
            }
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        following?.cancel()
        following = nil
    }

    override func makeRows() -> [[SettingsRow]] {
        typealias Row = SettingsRow
        typealias Text = Strings.UserLocation
        let id = session.accountID
        let device = sharing.map { sharing in
            [Row(id: "location-share", title: Text.share, accessory: .toggle, isOn: asking || sharing.isOn(id), toggled: { [weak self] on in
                self?.share(on)
            }, footer: Text.shareFooter, dimmed: asking)]
        }
        let profile = switch load {
        case .loading:
            Row(id: "location-profile", title: Text.onProfile, value: Strings.CloudPush.loading, accessory: .none, footer: Text.onProfileFooter, dimmed: true)
        case .failed:
            Row(id: "location-retry", title: Text.loadFailed, value: Strings.CloudPush.tryAgain, accessory: .none, action: { [weak self] in
                self?.load = .loading
                self?.read()
            }, footer: Text.onProfileFooter)
        case .loaded(let shown, let saving):
            Row(id: "location-profile", title: Text.onProfile, accessory: .toggle, isOn: shown, toggled: { [weak self] on in
                self?.show(on)
            }, footer: Text.onProfileFooter, dimmed: saving)
        }
        return [device ?? [], [profile]]
    }

    private func share(_ on: Bool) {
        guard let sharing, !asking else { return }
        let id = session.accountID
        guard on else { return sharing.turnOff(id) }
        asking = true
        Task { [weak self] in
            let permission = await sharing.turnOn(id)
            guard let self else { return }
            asking = false
            reload()
            await refused(permission)
        }
    }

    private func refused(_ permission: DeviceLocationPermission) async {
        typealias Text = Strings.UserLocation
        guard viewIfLoaded?.window != nil, presentedViewController == nil else { return }
        switch permission {
        // Closed without an answer: nothing was refused.
        case .granted, .undetermined: return
        case .restricted: Alerts.show(Text.deniedTitle, Text.restricted, on: self)
        case .denied:
            guard await Alerts.confirm(Text.deniedTitle, Text.denied, confirmTitle: Text.openSettings, on: self),
                  let url = URL(string: UIApplication.openSettingsURLString) else { return }
            await UIApplication.shared.open(url)
        }
    }

    private func read() {
        if case .loaded(_, saving: true) = load { return }
        reading?.cancel()
        let client = session.client
        reading = Task { [weak self] in
            let mine = try? await client.myEnvironment()
            guard let self, !Task.isCancelled else { return }
            // A switch flipped meanwhile is newer than what was read.
            if case .loaded(_, saving: true) = load { return }
            if let mine { load = .loaded(shown: mine.profileLocation, saving: false) } else if load == .loading { load = .failed }
            reload()
        }
    }

    private func show(_ on: Bool) {
        guard case .loaded(let before, saving: false) = load else { return }
        load = .loaded(shown: on, saving: true)
        let client = session.client
        Task { [weak self] in
            let saved = try? await client.setProfileLocation(on)
            guard let self else { return }
            load = .loaded(shown: saved?.profileLocation ?? before, saving: false)
            reload()
            if saved == nil, viewIfLoaded?.window != nil { Alerts.show(Strings.Common.error, Strings.UserLocation.saveFailed, on: self) }
        }
    }
}
#endif
