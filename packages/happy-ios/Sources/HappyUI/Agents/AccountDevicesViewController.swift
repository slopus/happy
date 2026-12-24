#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Settings › Devices on a Happy Cloud server whose health says
/// `accountDevices`, as desktop's: one card of every device signed in to
/// the person's Happy account, the most recently used first, as the
/// server orders them. Each row is a settings row: a tile of the device's
/// kind (phone, tablet, laptop, globe; a key when unknown), its name, a
/// line of model, platform and version, Happy's version and the servers
/// it's on (or Account), and on the right "This device" in green or when
/// it last used the account, which the server keeps to 15 minutes, so
/// anything newer is "Active now". Read-only: nothing is signed out from
/// here. A server that can't list them says so in place of the card.
///
/// Read from `GET /v0/me/devices` when it shows and every 30 seconds
/// while it does. A failed read keeps a list read before.
final class AccountDevicesViewController: SettingsPageViewController {
    private let source: any AccountDevicesSource
    private let now: @MainActor () -> Date
    private(set) var read: AccountDevicesRead?
    private var polling: Task<Void, Never>?
    private var reading = false

    init(source: any AccountDevicesSource, now: @escaping @MainActor () -> Date = { Date() }) {
        self.source = source
        self.now = now
        super.init(title: Strings.Devices.title)
    }

    convenience init(session: Session) {
        self.init(source: LiveAccountDevices(client: session.client))
    }

    deinit { polling?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "devices"
        NotificationCenter.default.addObserver(self, selector: #selector(stopPolling), name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(resumePolling), name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        startPolling()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        stopPolling()
    }

    private func startPolling() {
        load()
        guard polling == nil else { return }
        polling = Task { [weak self] in
            while (try? await Task.sleep(for: .seconds(30))) != nil { self?.load() }
        }
    }

    @objc private func stopPolling() {
        polling?.cancel()
        polling = nil
    }

    /// Back in the foreground with the page on screen.
    @objc private func resumePolling() {
        guard viewIfLoaded?.window != nil else { return }
        startPolling()
    }

    /// One read at a time; a tick while one is out is skipped.
    func load() {
        guard !reading else { return }
        reading = true
        let source = source
        Task { [weak self] in
            let read = await source.read()
            guard let self else { return }
            reading = false
            if read == .failed, case .loaded = self.read { return reload() }
            self.read = read
            reload()
        }
    }

    override func makeRows() -> [[SettingsRow]] {
        func line(_ id: String, _ text: String, dimmed: Bool = false) -> [[SettingsRow]] {
            var row = SettingsRow(id: id, title: text, accessory: .none)
            row.dimmed = dimmed
            if read == nil { row.valueView = DirectoryPageViewController.spinner() }
            return [[row]]
        }
        switch read {
        case nil: return line("devices-loading", Strings.Devices.loading)
        case .unavailable: return line("devices-failed", Strings.Devices.unavailable)
        case .unsupported: return line("devices-failed", Strings.Devices.unsupported)
        case .failed: return line("devices-failed", Strings.Devices.failed)
        case .loaded(let devices) where devices.isEmpty: return line("devices-empty", Strings.Devices.empty, dimmed: true)
        case .loaded(let devices):
            let now = now()
            var card = devices.map { row($0, now: now) }
            card[card.count - 1].footer = Strings.Devices.footer
            return [card]
        }
    }

    private func row(_ device: AccountDevice, now: Date) -> SettingsRow {
        var row = SettingsRow(id: "device-\(device.id)", title: Self.title(device), icon: (Self.glyph(device.kind), .gray), accessory: .none)
        row.subtitle = Self.subtitle(device)
        row.subtitleLines = 2
        if device.current {
            let label = UILabel()
            label.font = SettingsCardView.RowView.valueFont
            label.textColor = UIColor(Palette.success)
            label.text = Strings.Devices.thisDevice
            label.sizeToFit()
            row.valueView = label
        } else {
            row.value = device.lastUsedAt.map { Self.lastUsed($0, now: now) }
        }
        return row
    }

    // MARK: Words

    /// Name, else model, else what kind it is, else "Unknown device".
    static func title(_ device: AccountDevice) -> String {
        if let name = device.name ?? device.model { return name }
        switch device.kind {
        case .phone: return Strings.Devices.phone
        case .tablet: return Strings.Devices.tablet
        case .desktop: return Strings.Devices.computer
        case .web: return Strings.Devices.browser
        case nil: return Strings.Devices.unknown
        }
    }

    /// "MacBook Pro · macOS 15.2 · Happy 1.4.0 · acme, beta": what of it there is.
    static func subtitle(_ device: AccountDevice) -> String? {
        let system = [device.platform.map { AccountDevice.platformName($0) ?? $0 }, device.osVersion].compactMap { $0 }.joined(separator: " ")
        let servers = device.servers.joined(separator: ", ")
        let parts = [
            device.model.flatMap { device.name != nil && $0 != device.name ? $0 : nil },
            system.isEmpty ? nil : system,
            device.appVersion.map(Strings.Devices.appVersion),
            servers.isEmpty ? (device.account ? Strings.Devices.account : nil) : servers,
        ].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    static func glyph(_ kind: AccountDevice.Kind?) -> String {
        switch kind {
        case .phone: "phone-portrait-outline"
        case .tablet: "tablet-portrait-outline"
        case .desktop: "laptop-outline"
        case .web: "globe-outline"
        case nil: "key-outline"
        }
    }

    /// Active now inside the server's 15 minutes, then minutes, hours,
    /// Yesterday, days within a week, then a short date.
    static func lastUsed(_ date: Date, now: Date) -> String {
        let seconds = now.timeIntervalSince(date)
        let minutes = Int(seconds / 60), hours = minutes / 60, days = hours / 24
        if seconds < AccountDevice.precision { return Strings.Devices.activeNow }
        if minutes < 60 { return Strings.Devices.minutesAgo(minutes) }
        if hours < 24 { return Strings.Devices.hoursAgo(hours) }
        if days < 2 { return Strings.Devices.yesterday }
        if days < 7 { return Strings.Devices.daysAgo(days) }
        return date.formatted(.dateTime.month(.abbreviated).day().locale(AppLocalization.locale))
    }
}
#endif
