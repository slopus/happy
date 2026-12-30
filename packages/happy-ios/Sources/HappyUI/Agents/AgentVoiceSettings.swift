#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// What an agent connection's Settings say about voice, read and never
/// changed: this device's voice time (`CallAllowance`, read from its store:
/// the free 20 minutes, or the subscription's 2 hours this month) and what
/// is on offer, as the call's sheets have it (`Offers.offer`). Debug builds
/// can draw it from a
/// fixture for their screenshots (`HAPPY_VOICE_SETTINGS_FIXTURE`: `fresh`,
/// `some` or `used`).
struct AgentVoiceStatus: Equatable {
    /// Free seconds left in the rolling window.
    var remaining: Double
    /// When some free time is back, once it is all used, if that is known.
    var freeAgain: Date?
    var offer: CallOffer
    /// Whether the build can restore at all (it has RevenueCat's key).
    var canRestore = false

    var subscribed: Bool { offer == .subscribed }

    var minutesLeft: Int { remaining > 0 ? max(1, Int(remaining / 60)) : 0 }

    @MainActor
    static func current(now: Date = Date()) -> AgentVoiceStatus {
        #if DEBUG
        if let fixture = fixture(ProcessInfo.processInfo.environment["HAPPY_VOICE_SETTINGS_FIXTURE"], now: now) { return fixture }
        #endif
        let allowance = CallAllowance(period: { Offers.shared.month() })
        let time = now.timeIntervalSince1970
        let remaining = allowance.remaining(at: time)
        let freeAgain = remaining > 0 ? nil : allowance.freeAgain(after: time).flatMap { $0 > time ? Date(timeIntervalSince1970: $0) : nil }
        return AgentVoiceStatus(remaining: remaining, freeAgain: freeAgain, offer: Offers.shared.offer, canRestore: Offers.shared.canRestore)
    }

    #if DEBUG
    @MainActor
    static func fixture(_ name: String?, now: Date) -> AgentVoiceStatus? {
        let offer = Offers.shared.offer
        return switch name {
        case "fresh": AgentVoiceStatus(remaining: CallAllowance.freeSeconds, freeAgain: nil, offer: offer)
        case "some": AgentVoiceStatus(remaining: 12 * 60 + 20, freeAgain: nil, offer: offer)
        case "used": AgentVoiceStatus(remaining: 0, freeAgain: now.addingTimeInterval(5 * 86_400), offer: offer)
        default: nil
        }
    }
    #endif
}

/// Settings' Support Happy row: the boba on an orange tile, where the
/// other rows have their tiles, and the words beside it. It stays still here, the
/// pose it was drawn to rest in (`StateSceneView`'s `onDemand`, never
/// asked); it moves only on the page the row opens. It takes no touches
/// of its own: a tap anywhere on the row is the row's.
final class SupportBobaArt: UIView {
    /// The boba inside the tile, this far from its edge.
    static let inset: CGFloat = 3
    let scene = StateSceneView(scene: .boba, size: SettingsLayout.Metrics.art - 2 * inset, play: .onDemand, replayLabel: Strings.AgentVoice.supportSpoken)

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
        backgroundColor = UIColor(SettingsCardView.RowView.color(.orange))
        layer.cornerRadius = SettingsLayout.Metrics.tileRadius
        layer.cornerCurve = .continuous
        clipsToBounds = true
        addSubview(scene)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        scene.frame = bounds.insetBy(dx: Self.inset, dy: Self.inset)
    }
}

/// Cloud shows the server's voice catalog and the explicit legacy choice.
/// Paired computers and legacy calls use this device's original allowance.
final class AgentVoiceViewController: SettingsPageViewController {
    override var analyticsScreen: AnalyticsEvent.Screen? { .settingsVoice }

    private let session: Session?
    private let status: () -> AgentVoiceStatus
    private var observation: SubscriptionObservation?

    init(session: Session? = nil, status: @escaping () -> AgentVoiceStatus = { AgentVoiceStatus.current() }) {
        self.session = session?.isCloud == true ? session : nil
        self.status = status
        super.init(title: Strings.AgentVoice.title)
        if let session = self.session {
            NotificationCenter.default.addObserver(self, selector: #selector(voiceChanged), name: Session.agentCallsChanged, object: session)
        }
        // Bought, restored, or another account: the page says so at once.
        observation = Offers.shared.observe { [weak self] in self?.reload() }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        if let session { Task { await session.engine.calls.refreshOffers() } }
        // Back from a call: the time left is read again.
        reload()
    }

    @objc private func voiceChanged() { reload() }

    override func makeRows() -> [[SettingsRow]] {
        guard let session else { return legacyRows() }
        typealias Text = Strings.AgentVoicePlugin
        var plugins = session.voicePlugins
        if let offer = session.agentOffer, !plugins.contains(where: { $0.pluginId == offer.pluginId }) { plugins.append(offer) }
        var rows = [SettingsRow(id: "voice-route", title: Text.route, value: session.voiceRoute, accessory: .none)]
        for plugin in plugins {
            var row = SettingsRow(id: "voice-plugin-" + plugin.pluginId, title: plugin.name, value: plugin.enabled ? Text.enabled : Text.disabled,
                                  action: { [weak self] in
                self?.navigationController?.pushViewController(PluginsViewController(session: session), animated: true)
            })
            row.subtitle = plugin.provider + " · " + plugin.formattedUSD(locale: AppLocalization.locale) + "/min"
            rows.append(row)
        }
        let legacy = SettingsRow(id: "voice-legacy", title: Text.legacy, accessory: .toggle, isOn: session.legacyVoice,
                                 toggled: session.voicePreference == nil ? nil : { session.setLegacyVoice($0) },
                                 footer: Text.switchDetail, dimmed: session.voicePreference == nil)
        // The credit terms only apply when the server route is selected.
        if session.legacyVoice { return [rows, [legacy]] + legacyRows() }
        return [rows.withFooter(session.agentOffer.map(Text.cost) ?? Text.noOffer), [legacy]]
    }

    private func legacyRows() -> [[SettingsRow]] {
        typealias Row = SettingsRow
        typealias Text = Strings.AgentVoice
        let status = status()
        var allowance = [
            Row(id: "voice-plan", title: Text.plan, icon: ("mic-outline", .orange), value: status.subscribed ? Strings.Offer.subscribed : Text.free, accessory: .none),
            status.subscribed
                ? Row(id: "voice-free", title: Strings.Offer.includedVoice, icon: ("time-outline", .blue), value: Strings.Offer.includedValue, accessory: .none)
                : Row(id: "voice-free", title: Text.freeTime, icon: ("time-outline", .blue), value: Text.freeTimeValue, accessory: .none),
            Row(id: "voice-left", title: Text.left, icon: ("hourglass-outline", .green), value: status.minutesLeft > 0 ? Text.minutes(status.minutesLeft) : Text.usedUp, accessory: .none),
        ]
        if status.minutesLeft == 0, let back = status.freeAgain {
            allowance.append(Row(id: "voice-back", title: Text.back, icon: ("calendar-outline", .gray), value: back.formatted(.dateTime.month(.abbreviated).day().hour().minute().locale(AppLocalization.locale)), accessory: .none))
        }
        if status.subscribed { return [allowance.withFooter(Text.about), [Row(id: "voice-thanks", title: Strings.SupportUs.thankYou, icon: ("heart", .red), accessory: .none)]] }
        let subscribe: Row
        let footer: String
        if let price = status.offer.price {
            subscribe = Row(id: "voice-subscribe", title: Text.subscribe, icon: ("heart", .red), value: Text.perMonth(price), action: { [weak self] in self?.buy() })
            footer = if case .preview = status.offer { Text.previewFooter } else { Strings.Offer.voiceFooter }
        } else {
            subscribe = Row(id: "voice-subscribe", title: Text.subscribe, icon: ("heart", .red), value: Text.notYet, accessory: .none, dimmed: true, hint: Text.notYetHint)
            footer = Text.comingFooter
        }
        let restore = status.canRestore
            ? Row(id: "voice-restore", title: Strings.SupportUs.restore, icon: ("refresh-outline", .gray), action: { [weak self] in self?.restore() })
            : Row(id: "voice-restore", title: Strings.SupportUs.restore, icon: ("refresh-outline", .gray), value: Strings.SupportUs.notAvailable, accessory: .none, dimmed: true, hint: Text.restoreHint)
        return [
            allowance.withFooter(Text.about),
            [subscribe, restore].withFooter(footer),
        ]
    }

    /// The store's own sheet, which confirms the purchase.
    private func buy() {
        Task { await Offers.shared.subscribe(from: self) }
    }

    private func restore() {
        Task { await Offers.shared.restore(from: self) }
    }
}
#endif
