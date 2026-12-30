#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The call going on in a channel, on a card under its header: the
/// recording badge for messaging calls, where the call
/// stands or how long it has run, a note, and its buttons. Frames are
/// `HappyCallStripLayout`'s; this view measures and applies them.
@MainActor
final class HappyCallStripView: UIView {
    enum Action { case mute, leave, accept, decline, join, settings }

    var onButton: ((Action) -> Void)?
    /// Its content changed in a way that changes its height.
    private(set) var needsMeasure = false

    private let card = UIView()
    private let badge = UIView()
    private let dot = UIView()
    private let badgeLabel = UILabel()
    private let status = UILabel()
    private let note = UILabel()
    private var buttons: [(button: UIButton, action: Action, shape: HappyCallStripLayout.Button)] = []
    private var shownButtons: [Action] = []
    private var lastNoteShown = false
    private var lastStatus = ""
    private var lastNote: String?

    override init(frame: CGRect) {
        super.init(frame: frame)
        card.backgroundColor = UIColor(Palette.callCard)
        card.layer.cornerRadius = HappyCallMetrics.stripRadius
        card.layer.cornerCurve = .continuous
        card.layer.shadowColor = UIColor.black.cgColor
        card.layer.shadowOpacity = 0.08
        card.layer.shadowRadius = 6
        card.layer.shadowOffset = CGSize(width: 0, height: 1)
        addSubview(card)
        badge.backgroundColor = UIColor(Palette.callRecordingWash)
        badge.layer.cornerRadius = HappyCallMetrics.badgeHeight / 2
        dot.backgroundColor = UIColor(Palette.callRecording)
        dot.layer.cornerRadius = HappyCallMetrics.badgeDot / 2
        badgeLabel.text = Strings.HappyCalls.recording
        badgeLabel.font = .systemFont(ofSize: 12, weight: .semibold)
        badgeLabel.textColor = UIColor(Palette.callRecording)
        badge.addSubview(dot)
        badge.addSubview(badgeLabel)
        badge.isAccessibilityElement = true
        badge.accessibilityLabel = Strings.HappyCalls.recording
        badge.accessibilityIdentifier = "call-recording"
        card.addSubview(badge)
        status.font = .monospacedDigitSystemFont(ofSize: 15, weight: .semibold)
        status.textColor = UIColor(Palette.text)
        status.lineBreakMode = .byTruncatingTail
        status.accessibilityIdentifier = "call-status"
        card.addSubview(status)
        note.font = .systemFont(ofSize: 13)
        note.textColor = UIColor(Palette.textSecondary)
        note.numberOfLines = 2
        note.accessibilityIdentifier = "call-note"
        card.addSubview(note)
        accessibilityIdentifier = "call-strip"
        isHidden = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// What it shows for the channel's call; `busy`: the phone is in a call
    /// elsewhere, which answering or joining ends.
    func show(_ strip: HappyCallChannel.Strip, busy: Bool, now: Double) {
        typealias S = Strings.HappyCalls
        var statusText = ""
        var noteText: String?
        var actions: [Action] = []
        badge.isHidden = false
        switch strip {
        case .none:
            break
        case .active(let active):
            let agent = active.destination.isAgent
            badge.isHidden = agent
            statusText = switch active.phase {
            case .starting: S.joining
            case .connecting: active.outgoing && active.call?.status == .ringing ? S.ringing : S.connecting
            case .reconnecting: S.reconnecting
            case .live: active.call?.status == .ringing ? S.ringing : S.clock(milliseconds: now - (active.since ?? now))
            }
            if case .unavailable(let reason) = active.microphone {
                noteText = reason + " " + S.stillHear
                actions = [.mute, .leave]
            } else {
                noteText = agent ? (active.call?.destination.agentTitle ?? active.destination.agentTitle ?? Strings.Call.title) : S.playbackNotice
                actions = [.mute, .leave]
            }
            let muted: Bool = if case .unavailable = active.microphone { true } else { active.muted }
            muteState = (muted, { if case .unavailable = active.microphone { true } else { false } }())
            leaveConnecting = active.phase != .live
        case .ringing:
            statusText = S.callingYou
            noteText = busy ? S.answeringEnds : S.playbackNotice
            actions = [.decline, .accept]
        case .live(let call):
            let people = Set(call.participants.filter { $0.leftAt == nil }.map(\.userId)).count
            // A phone's line holds the clock; who is in it goes on the note.
            statusText = S.inProgress + " · " + S.clock(milliseconds: now - call.startedAt)
            noteText = S.people(people) + " · " + (busy ? S.joiningEnds : S.playbackNotice)
            actions = [.join]
        }
        if status.text != statusText { status.text = statusText }
        status.accessibilityLabel = statusText
        if note.text != noteText { note.text = noteText }
        note.isHidden = noteText == nil
        if actions != shownButtons { buttonsMake(actions) } else { buttonsRefresh() }
        needsMeasure = statusText.count != lastStatus.count || noteText != lastNote || actions != shownButtons
        lastStatus = statusText
        lastNote = noteText
        shownButtons = actions
        setNeedsLayout()
    }

    private var muteState: (muted: Bool, unavailable: Bool) = (false, false)
    private var leaveConnecting = false

    private func buttonsMake(_ actions: [Action]) {
        for (button, _, _) in buttons { button.removeFromSuperview() }
        buttons = actions.map { action in
            let button = UIButton(type: .system)
            let shape: HappyCallStripLayout.Button
            switch action {
            case .accept, .join:
                let title = action == .accept ? Strings.HappyCalls.accept : Strings.HappyCalls.join
                button.setTitle(title, for: .normal)
                button.titleLabel?.font = .systemFont(ofSize: 15, weight: .semibold)
                button.setTitleColor(.white, for: .normal)
                button.backgroundColor = UIColor(Palette.callLive)
                shape = .labelled(button.titleLabel?.intrinsicContentSize ?? .zero)
            default:
                shape = .round
            }
            button.layer.cornerRadius = HappyCallMetrics.stripButton / 2
            button.addAction(UIAction { [weak self] _ in self?.onButton?(action) }, for: .touchUpInside)
            card.addSubview(button)
            return (button, action, shape)
        }
        buttonsRefresh()
    }

    private func buttonsRefresh() {
        typealias S = Strings.HappyCalls
        for (button, action, _) in buttons {
            switch action {
            case .mute:
                let name = muteState.muted ? "mic.slash.fill" : "mic.fill"
                button.setImage(UIImage(systemName: name), for: .normal)
                button.tintColor = UIColor(muteState.unavailable ? Palette.callFailed : Palette.text)
                button.backgroundColor = UIColor(Palette.callEndedWash)
                button.accessibilityLabel = muteState.unavailable ? S.microphoneRetry : muteState.muted ? S.unmute : S.mute
                button.accessibilityIdentifier = "call-mute"
            case .leave, .decline:
                button.setImage(UIImage(systemName: "phone.down.fill"), for: .normal)
                button.tintColor = .white
                button.backgroundColor = UIColor(Palette.callHangUp)
                button.accessibilityLabel = action == .decline ? S.decline : leaveConnecting ? S.cancelCall : S.leaveCall
                button.accessibilityIdentifier = action == .decline ? "call-decline" : "call-leave"
            case .accept, .join:
                button.accessibilityIdentifier = action == .accept ? "call-accept" : "call-join"
            case .settings:
                button.setImage(UIImage(systemName: "gearshape"), for: .normal)
            }
        }
    }

    /// The strip's height at `width`, its card starting at `top`.
    func layout(width: CGFloat, maxWidth: CGFloat, top: CGFloat) -> HappyCallStripLayout {
        let shapes = buttons.map(\.shape)
        let badgeSize = badge.isHidden ? CGSize.zero : badgeLabel.intrinsicContentSize
        let widths = HappyCallStripLayout.textWidth(width: width, maxWidth: maxWidth, badgeLabel: badgeSize, buttons: shapes)
        let statusSize = status.sizeThatFits(CGSize(width: widths.status, height: .greatestFiniteMagnitude))
        let noteSize = note.isHidden ? nil : note.sizeThatFits(CGSize(width: widths.note, height: .greatestFiniteMagnitude))
        return HappyCallStripLayout(width: width, maxWidth: maxWidth, top: top, badgeLabel: badgeSize, status: statusSize, note: noteSize, buttons: shapes)
    }

    /// Applies `layout`, this view covering the strip's whole height from 0.
    func apply(_ layout: HappyCallStripLayout) {
        needsMeasure = false
        card.setLayoutFrame(layout.card)
        let origin = layout.card.origin
        func local(_ rect: CGRect) -> CGRect { rect.offsetBy(dx: -origin.x, dy: -origin.y) }
        badge.setLayoutFrame(local(layout.badge))
        dot.setLayoutFrame(layout.badgeDot.offsetBy(dx: -layout.badge.minX, dy: -layout.badge.minY))
        badgeLabel.setLayoutFrame(layout.badgeLabel.offsetBy(dx: -layout.badge.minX, dy: -layout.badge.minY))
        status.setLayoutFrame(local(layout.status))
        if let frame = layout.note { note.setLayoutFrame(local(frame)) }
        for (index, entry) in buttons.enumerated() where index < layout.buttons.count {
            entry.button.setLayoutFrame(local(layout.buttons[index]))
        }
        hitAreas = layout.hits.map(local)
    }

    private var hitAreas: [CGRect] = []

    /// A button's whole hit area answers, beyond its drawn shape.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard !isHidden, alpha > 0.01 else { return nil }
        let inCard = convert(point, to: card)
        for (index, area) in hitAreas.enumerated() where index < buttons.count && area.contains(inCard) {
            return buttons[index].button
        }
        let hit = super.hitTest(point, with: event)
        return hit === self ? nil : hit
    }
}
#endif
