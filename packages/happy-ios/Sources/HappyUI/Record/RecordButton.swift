#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// A view the microphone sits in that changes while it records: the
/// composer card fades its row as the bar stretches over it.
@MainActor
protocol RecordButtonHosting: AnyObject {
    func recordButton(_ button: RecordButton, isRecording: Bool)
}

/// The microphone, as Telegram's voice button: press and hold to talk,
/// let go to send what was said, slide left to throw it away, slide up (or
/// just tap) to keep talking hands-free, then send with the big circle or
/// stop with the pill to have the words as a draft. What was said is
/// written out on the phone (`Dictation`) and handed to the host as text.
///
/// One control for every place it sits, home's toolbar and the chat's
/// composer; only its resting look differs. The recording screen is
/// `RecordOverlay`, over the window; the press is read by `RecordGesture`.
///
/// Adapted from Telegram-iOS `TGModernConversationInputMicButton.m`
/// (`beginTrackingWithTouch`, `continueTrackingWithTouch`,
/// `endTrackingWithTouch`) and `ChatTextInputMediaRecordingButton.swift`.
@MainActor
final class RecordButton: UIControl {
    enum Style {
        /// A bar button: the toolbar draws the glass, this the glyph.
        case toolbar
        /// Over the composer's primary button: send's fill is that
        /// button's, this the glyph, so the two morph in place.
        case composer
    }

    var mode: RecordMode = .dictation {
        didSet { applyMode() }
    }
    enum Result: Equatable {
        /// Let go, the big circle, or the button again while locked: the
        /// words go now.
        case send(String)
        /// Stop while locked (or the app left mid-recording): the words,
        /// as a draft to finish before sending.
        case draft(String)
    }

    /// What was heard, when anything was.
    var onResult: ((Result) -> Void)?
    /// The words so far, while recording and until the result: those the
    /// recognizer has settled, then those it may still revise. Each call
    /// replaces the last.
    var onTranscript: ((_ finalized: String, _ volatile: String) -> Void)?
    /// Thrown away, or nothing was heard: what `onTranscript` showed goes.
    var onDiscard: (() -> Void)?
    /// Recording began (true) or ended (false), for the host to make room
    /// for the bar (home's toolbar morphs into it) or to fade what the bar
    /// covers. Heard once the recording screen is up, and as it goes.
    var onRecording: ((Bool) -> Void)?
    /// Where the clock goes while recording, in the window's space.
    var bar: (() -> RecordBar?)?
    /// What a cancel's bin stands in for while it plays (Telegram's
    /// attach button); nil plays it where the dot was. Asked a turn after
    /// the cancel, once the host is back at rest.
    var binSpot: (() -> RecordBinSpot?)?
    /// Whether a press may record now, asked as it would start: over Send or
    /// Stop, once it has been held long enough.
    var canRecord: () -> Bool = { true }
    /// Settings › Agents › Multilingual dictation, read at each press and
    /// each time the button appears.
    var multilingual: () -> Bool = { true }
    /// Settings › Agents › Dictation: the transcription service the next
    /// recording goes to, read at each press; nil keeps it on the phone.
    var service: () -> TranscriptionService? = { nil } { didSet { applyMode() } }
    /// A recording went to the service (true) and its words aren't back
    /// yet, or that wait ended (false), before the result or the discard.
    /// A tap on the button meanwhile cancels it.
    var onTranscribing: ((Bool) -> Void)?
    /// Whether a service's words go out on release; otherwise they come as
    /// a draft. The phone's words follow the gesture as before.
    var serviceSends: () -> Bool = { false } { didSet { applyMode() } }
    /// Whether the words go into a draft the host keeps as one however the
    /// recording ends, read at each press: the locked button then says so.
    var continuesDraft: () -> Bool = { false }
    /// Whether the chat this button belongs to is the one the person sees:
    /// not covered, not leaving. A service's words arrive only then.
    var isShown: () -> Bool = { true }
    /// The visible button under the microphone takes short taps. If it
    /// changes under a finger, that press must never send instead of stop.
    var tapAction: AgentInputPrimaryAction? {
        didSet {
            guard tapAction != oldValue else { return }
            dropPendingHold()
            isAccessibilityElement = !holdsFirst
            showGlyph()
        }
    }
    var holdsFirst: Bool { tapAction != nil }
    /// A tap while `holdsFirst`: the host's own button's.
    var onTap: (() -> Void)?
    /// A finger is down over the host's own button (true), until it lifts
    /// or its hold starts a recording (false): that button shows the press.
    var onPressed: ((Bool) -> Void)?
    static let holdDelay: TimeInterval = 0.35

    private let style: Style
    private let glyph: IconView
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var gesture = RecordGesture()
    /// Not private for the tests, which give it their own sound and service.
    let dictation = Dictation()
    private var overlay: RecordOverlay?
    private var origin: CGPoint = .zero
    private var lastSample: (point: CGPoint, time: TimeInterval)?
    private var velocity: CGPoint = .zero
    /// The press is still the finger's: its moves and its lift count.
    private var following = false
    private enum Phase { case idle, holding, locked, finishing }
    private var phase: Phase = .idle
    /// Which recording a late answer belongs to (`DictationDelivery`).
    private var delivery = DictationDelivery()
    private var ticket = 0
    /// Waiting on the service's words.
    private var transcribing = false
    /// The failure's question, while it is up.
    private weak var failureAlert: UIAlertController?
    /// A press over Send or Stop not yet held long enough: where and when the
    /// finger went down, and where it is now.
    private var pendingHold: (down: CGPoint, time: TimeInterval, point: CGPoint, timer: Timer)? {
        didSet {
            let pressed = pendingHold != nil
            if pressed != (oldValue != nil) { onPressed?(pressed) }
        }
    }

    init(style: Style) {
        self.style = style
        glyph = IconView(nil, size: style == .toolbar ? 22 : AgentInputCardLayout.Metrics.recordIconSize)
        super.init(frame: .zero)
        // The keyboard's language is heard from the first microphone on,
        // before any press: dictation starts in it.
        DictationLanguages.observeKeyboard()
        isExclusiveTouch = true
        isMultipleTouchEnabled = false
        addSubview(glyph)
        spinner.hidesWhenStopped = true
        spinner.isUserInteractionEnabled = false
        addSubview(spinner)
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityIdentifier = "record-button"
        applyMode()
        applyColors()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.applyColors() }
        dictation.onLevel = { [weak self] level in self?.overlay?.setLevel(level) }
        dictation.onAudioFailure = { [weak self] in self?.finish(.draft) }
        dictation.onTranscript = { [weak self] finalized, volatile in
            self?.onTranscript?(finalized, volatile)
        }
        NotificationCenter.default.addObserver(self, selector: #selector(resigned), name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    var isRecording: Bool { phase != .idle }
    /// The recording under way goes to a transcription service.
    var recordsForService: Bool { dictation.usesService }

    override var intrinsicContentSize: CGSize {
        switch style {
        case .toolbar:
            let side = RecordToolbarLayout.Metrics.button
            return CGSize(width: side, height: side)
        case .composer:
            return CGSize(width: 42, height: 42)
        }
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize { intrinsicContentSize }

    private func applyMode() {
        switch mode {
        case .dictation:
            glyph.icon = .ionicons(style == .toolbar ? "mic" : "mic-outline")
            accessibilityLabel = Strings.Record.dictate
            accessibilityHint = service() != nil && !serviceSends() ? Strings.DictationService.dictateToDraftHint : Strings.Record.dictateHint
        }
    }

    /// The service may be another now (`service`): the hint says which way
    /// the words come.
    func refreshHint() {
        if phase == .idle { applyMode() }
    }

    /// At rest the microphone shows, except over another action (`holdsFirst`).
    private func showGlyph() {
        guard phase == .idle else { return }
        let shows = !holdsFirst
        guard glyph.alpha != (shows ? 1 : 0) else { return }
        // Not on screen: nothing to fade, and a fade would show the
        // microphone over Send as the button comes back to be held.
        guard alpha > 0 else {
            glyph.layer.removeAllAnimations()
            glyph.alpha = shows ? 1 : 0
            return
        }
        // In step with the arrow it gives way to, or takes over from.
        AgentInputPrimaryGlyphMotion.fade(glyph, in: shows)
    }

    private func applyColors() {
        glyph.tintColor = UIColor(Palette.text)
        spinner.color = UIColor(Palette.text)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        glyph.frame = bounds
        spinner.center = CGPoint(x: bounds.midX, y: bounds.midY)
    }

    /// Telegram's: a little extra room either side.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        bounds.insetBy(dx: -10, dy: 0).contains(point)
    }

    // MARK: The press

    override func beginTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
        guard super.beginTracking(touch, with: event) else { return false }
        // Locked: pressing the button again sends, as Telegram's does.
        if phase == .locked {
            finish(.send)
            return false
        }
        // Waiting on the service: a tap stops it, and nothing arrives.
        if phase == .finishing, transcribing {
            stopTranscribing()
            return false
        }
        guard phase == .idle else { return false }
        return beginPress(at: touch.location(in: self), time: touch.timestamp)
    }

    func beginPress(at point: CGPoint, time: TimeInterval) -> Bool {
        // One press at a time: a second would leave the first one's timer
        // running and cut its own hold short.
        guard phase == .idle, pendingHold == nil else { return false }
        guard holdsFirst else { return press(at: point, time: time) }
        let timer = Timer(timeInterval: Self.holdDelay, repeats: false) { [weak self] _ in
            MainActor.assumeIsolated { self?.held() }
        }
        RunLoop.main.add(timer, forMode: .common)
        pendingHold = (point, time, point, timer)
        return true
    }

    /// Held long enough over Send or Stop: the recording starts as a press would
    /// have, timed from when the finger went down. Refused (`canRecord`), the
    /// hold is over all the same: lifting the finger neither sends nor stops.
    private func held() {
        guard let hold = pendingHold else { return }
        pendingHold = nil
        DictationLog.note("composer hold over=\(tapAction?.rawValue ?? "none")")
        guard press(at: hold.down, time: hold.time) else { return }
        // Where the finger is by now counts already, and a flick is timed
        // from here and now, not from the touch-down: the finger has been
        // there since its last move.
        lastSample = (hold.point, ProcessInfo.processInfo.systemUptime)
        let outcome = gesture.move(CGPoint(x: hold.point.x - origin.x, y: hold.point.y - origin.y))
        overlay?.update(gesture)
        if outcome == .cancel { following = false; finish(.cancel) } else if outcome == .lock { following = false; lock() }
    }

    /// A press that may record: true once it does.
    private func press(at point: CGPoint, time: TimeInterval) -> Bool {
        guard phase == .idle, gesture.accepts(at: time), canRecord() else { return false }
        // A voice call has the microphone.
        if CallController.shared.holdsMicrophone {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            return false
        }
        let service = service()
        let access = dictation.access(service: service != nil)
        DictationLog.note("press service=\(service != nil) access=\(access)")
        switch access {
        case .granted:
            break
        case .needsAsking:
            // The system asks; the next press records.
            let multilingual = multilingual()
            let asksService = service != nil
            Task { _ = await Dictation.ask(multilingual: multilingual, service: asksService) }
            return false
        case .microphoneDenied:
            refuse(Strings.Record.microphoneTitle, Strings.Record.microphoneMessage, settings: true)
            return false
        case .speechDenied:
            refuse(Strings.Record.speechTitle, Strings.Record.speechMessage, settings: true)
            return false
        case .unavailable:
            refuse(Strings.Record.unavailableTitle, Strings.Record.unavailableMessage, settings: false)
            return false
        }
        do {
            dictation.multilingual = multilingual()
            try dictation.start(service: service)
            ticket = delivery.begin()
        } catch {
            refuse(Strings.Record.unavailableTitle, Strings.Record.unavailableMessage, settings: false)
            return false
        }
        origin = point
        lastSample = (origin, time)
        velocity = .zero
        gesture.begin(at: time)
        following = true
        phase = .holding
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        presentOverlay()
        return true
    }

    override func continueTracking(_ touch: UITouch, with event: UIEvent?) -> Bool {
        if pendingHold != nil {
            pendingHold?.point = touch.location(in: self)
            return super.continueTracking(touch, with: event)
        }
        guard super.continueTracking(touch, with: event), following, phase == .holding else { return false }
        let point = touch.location(in: self)
        sample(point, at: touch.timestamp)
        let outcome = gesture.move(CGPoint(x: point.x - origin.x, y: point.y - origin.y))
        overlay?.update(gesture)
        switch outcome {
        case .cancel?:
            following = false
            finish(.cancel)
            return false
        case .lock?:
            following = false
            lock()
            return false
        case .send?, nil:
            return true
        }
    }

    override func endTracking(_ touch: UITouch?, with event: UIEvent?) {
        super.endTracking(touch, with: event)
        // A short press belongs to the visible action.
        if let hold = pendingHold {
            hold.timer.invalidate()
            pendingHold = nil
            // By the touch's own clock: a hold whose timer a busy main
            // thread kept waiting is still no tap.
            if touch.map({ $0.timestamp - hold.time < Self.holdDelay && point(inside: $0.location(in: self), with: event) }) ?? true {
                DictationLog.note("composer tap over=\(tapAction?.rawValue ?? "none")")
                onTap?()
            }
            return
        }
        guard following, phase == .holding else { return }
        following = false
        let point = touch?.location(in: self) ?? origin
        let time = touch?.timestamp ?? ProcessInfo.processInfo.systemUptime
        if let touch { sample(point, at: touch.timestamp) }
        switch gesture.end(CGPoint(x: point.x - origin.x, y: point.y - origin.y), velocity: velocity, at: time) {
        case .send: finish(.send)
        case .cancel: finish(.cancel)
        case .lock: lock()
        }
    }

    /// The system took the touch (a call, a gesture above): the words are
    /// kept, hands-free, as Telegram locks.
    override func cancelTracking(with event: UIEvent?) {
        super.cancelTracking(with: event)
        if let hold = pendingHold {
            hold.timer.invalidate()
            pendingHold = nil
            return
        }
        guard following, phase == .holding else { return }
        following = false
        lock()
    }

    private func sample(_ point: CGPoint, at time: TimeInterval) {
        if let last = lastSample, time > last.time {
            let dt = time - last.time
            velocity = CGPoint(x: (point.x - last.point.x) / dt, y: (point.y - last.point.y) / dt)
        }
        lastSample = (point, time)
    }

    // MARK: Recording

    private func presentOverlay() {
        guard let window, let scene = window.windowScene else { return }
        let overlay = self.overlay ?? RecordOverlay(scene: scene)
        self.overlay = overlay
        overlay.onSend = { [weak self] in self?.finish(.send) }
        // Words that come as a draft, a service's or those that go on with
        // one: the locked button says so.
        overlay.sendsAsDraft(continuesDraft() || dictation.usesService && !serviceSends())
        overlay.onStop = { [weak self] in self?.finish(.draft) }
        overlay.onCancel = { [weak self] in self?.finish(.cancel) }
        let frame = convert(bounds, to: nil)
        let bar = bar?() ?? RecordBar(frame: RecordOverlayLayout.capsule(button: frame, leading: 16), cornerRadius: frame.height / 2)
        overlay.present(button: frame, bar: bar, mode: mode)
        overlay.update(gesture)
        onRecording?(true)
        hosting?.recordButton(self, isRecording: true)
        UIView.animate(withDuration: RecordMotion.Metrics.appearFade) {
            self.glyph.alpha = 0
        }
    }

    private func lock() {
        guard phase == .holding else { return }
        phase = .locked
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        overlay?.lock()
        UIAccessibility.post(notification: .layoutChanged, argument: nil)
    }

    private enum Ending { case send, draft, cancel }

    private func finish(_ ending: Ending) {
        guard phase == .holding || phase == .locked else { return }
        phase = .finishing
        following = false
        overlay?.dismiss(cancelled: ending == .cancel, bin: ending == .cancel ? binSpot : nil)
        onRecording?(false)
        hosting?.recordButton(self, isRecording: false)
        UIView.animate(withDuration: RecordMotion.Metrics.disappearDuration) {
            self.glyph.alpha = self.holdsFirst ? 0 : 1
        }
        if ending == .cancel {
            delivery.revoke()
            dictation.cancel()
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
            phase = .idle
            onDiscard?()
            return
        }
        glyph.isHidden = true
        spinner.startAnimating()
        let ticket = ticket
        if dictation.usesService {
            transcribing = true
            accessibilityLabel = Strings.DictationService.cancelTranscribing
            accessibilityValue = Strings.DictationService.transcribing
            accessibilityHint = Strings.DictationService.cancelTranscribingHint
            onTranscribing?(true)
        }
        Task { [weak self] in
            guard let self else { return }
            let outcome = await dictation.finish()
            let sends = ending == .send && !dictation.interrupted
            settle(outcome, ending: sends ? .send : .draft, ticket: ticket, retried: false)
        }
    }

    private enum Delivery { case send, draft }

    /// The words, a failure, or nothing, for the recording `ticket` was
    /// given to: only while it is still the latest one here and, for a
    /// service, while this button is still on screen in its chat.
    private func settle(_ outcome: Dictation.Outcome, ending: Delivery, ticket: Int, retried: Bool) {
        // A later recording owns the button now: it decides what stays.
        guard delivery.accepts(ticket) else { return }
        guard !transcribing || (window?.windowScene?.isOnScreen == true && isShown()) else {
            dictation.discardPending()
            rest()
            onDiscard?()
            return
        }
        let viaService = transcribing
        switch outcome {
        case .text(let text):
            rest()
            guard !text.isEmpty else {
                onDiscard?()
                UINotificationFeedbackGenerator().notificationOccurred(.error)
                accessibilityValue = Strings.Record.nothingHeard
                return
            }
            let sends = DictationSettings.sends(gestureSends: ending == .send, viaService: viaService, serviceSends: serviceSends())
            onResult?(sends ? .send(text) : .draft(text))
        case .failed(.cancelled):
            rest()
            onDiscard?()
        case .failed(let failure):
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            offerRetry(failure, ending: ending, ticket: ticket, retried: retried)
        case .deviceUnavailable:
            dictation.discardPending()
            rest()
            onDiscard?()
            refuse(Strings.Record.unavailableTitle, Strings.Record.unavailableMessage, settings: false)
        case .recordingFailed:
            rest()
            onDiscard?()
            refuse(Strings.DictationService.failedTitle, Strings.DictationService.recordingFailed, settings: false)
        case .speechDenied:
            dictation.discardPending()
            rest()
            onDiscard?()
            refuse(Strings.Record.speechTitle, Strings.Record.speechMessage, settings: true)
        }
    }

    /// Back at rest: the glyph again, and the host told the wait is over
    /// before it hears the result.
    private func rest() {
        spinner.stopAnimating()
        glyph.isHidden = false
        phase = .idle
        showGlyph()
        applyMode()
        accessibilityValue = nil
        if transcribing {
            transcribing = false
            onTranscribing?(false)
        }
    }

    /// The service failed: say why, and offer the service again or the
    /// phone, only as choices. The service's second try ends as the
    /// recording did; the phone's words come as a draft, to read before
    /// sending.
    private func offerRetry(_ failure: TranscriptionFailure, ending: Delivery, ticket: Int, retried: Bool) {
        guard var top = window?.rootViewController else {
            dictation.discardPending()
            rest()
            onDiscard?()
            return
        }
        while let presented = top.presentedViewController, !presented.isBeingDismissed { top = presented }
        let alert = UIAlertController(title: Strings.DictationService.failedTitle, message: Strings.DictationService.failure(failure), preferredStyle: .alert)
        let keepsAudio = dictation.pendingAudio != nil
        // Once the alert is gone: until then it covers the chat, and an
        // answer at once (Speech Recognition denied) would be dropped, its
        // own alert with nowhere to go.
        func afterAlert(_ alert: UIAlertController?, _ retry: @escaping () -> Void) {
            if let coordinator = alert?.transitionCoordinator {
                coordinator.animate(alongsideTransition: nil) { _ in retry() }
            } else {
                retry()
            }
        }
        if keepsAudio {
            alert.addAction(UIAlertAction(title: Strings.DictationService.retryService, style: .default) { [weak self, weak alert] _ in
                guard let self, delivery.accepts(ticket) else { return }
                afterAlert(alert) { [weak self] in
                    guard let self, delivery.accepts(ticket) else { return }
                    Task { [weak self] in
                        guard let self else { return }
                        let outcome = await dictation.retryService()
                        settle(outcome, ending: ending, ticket: ticket, retried: retried)
                    }
                }
            })
        }
        if keepsAudio, !retried {
            alert.addAction(UIAlertAction(title: Strings.DictationService.retryOnDevice, style: .default) { [weak self, weak alert] _ in
                guard let self, delivery.accepts(ticket) else { return }
                afterAlert(alert) { [weak self] in
                    guard let self, delivery.accepts(ticket) else { return }
                    Task { [weak self] in
                        guard let self else { return }
                        let outcome = await dictation.retryOnDevice()
                        settle(outcome, ending: .draft, ticket: ticket, retried: true)
                    }
                }
            })
        }
        alert.addAction(UIAlertAction(title: Strings.DictationService.discard, style: .cancel) { [weak self] _ in
            guard let self else { return }
            dictation.discardPending()
            guard delivery.accepts(ticket) else { return }
            rest()
            onDiscard?()
        })
        failureAlert = alert
        top.present(alert, animated: true)
    }

    /// A tap while the service works, or the chat went: the upload stops,
    /// the recording is deleted and nothing arrives.
    private func stopTranscribing() {
        delivery.revoke()
        dictation.cancel()
        rest()
        onDiscard?()
    }

    /// The host is going (another chat, a screen over it, the full-screen
    /// editor): a recording for a service, or its wait, ends here with
    /// nothing delivered. On the phone the words still go as a draft, as
    /// before.
    func hostWillDisappear() {
        dropPendingHold()
        if let alert = failureAlert {
            // The question goes with the host: as Discard.
            failureAlert = nil
            alert.presentingViewController?.dismiss(animated: false)
            delivery.revoke()
            dictation.discardPending()
            rest()
            onDiscard?()
            return
        }
        if transcribing { return stopTranscribing() }
        if dictation.usesService, phase == .holding || phase == .locked { finish(.cancel) }
    }

    private var hosting: RecordButtonHosting? {
        sequence(first: superview, next: { $0?.superview }).lazy.compactMap { $0 as? RecordButtonHosting }.first
    }

    /// Off the screen mid-recording: on the phone the words are kept, as a
    /// draft. A recording for a service, or its wait, ends: nothing is
    /// uploaded that the person didn't stop, nothing arrives unseen.
    /// A press over Send or Stop that hasn't recorded yet ends with nothing.
    private func dropPendingHold() {
        pendingHold?.timer.invalidate()
        pendingHold = nil
    }

    @objc private func resigned() {
        dropPendingHold()
        if transcribing || dictation.usesService { return hostWillDisappear() }
        if phase == .holding || phase == .locked { finish(.draft) }
    }

    /// Taken off the screen while recording (the host went): it stops
    /// and its words go to the host as a draft.
    /// A recording for a service is thrown away instead: its words would
    /// come back to a chat no longer shown.
    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { dropPendingHold() }
        if window == nil, transcribing || failureAlert != nil { hostWillDisappear() }
        if window == nil, phase == .holding || phase == .locked { finish(dictation.usesService ? .cancel : .draft) }
        if window != nil {
            Dictation.prefetch(multilingual: multilingual())
            // The hint follows Settings › Agents › Dictation.
            if phase == .idle { applyMode() }
        }
    }

    private func refuse(_ title: String, _ message: String, settings: Bool) {
        UINotificationFeedbackGenerator().notificationOccurred(.error)
        guard var top = window?.rootViewController else { return }
        while let presented = top.presentedViewController, !presented.isBeingDismissed { top = presented }
        let alert = UIAlertController(title: title, message: message, preferredStyle: .alert)
        if settings, let url = URL(string: UIApplication.openSettingsURLString) {
            alert.addAction(UIAlertAction(title: Strings.Record.openSettings, style: .default) { _ in UIApplication.shared.open(url) })
        }
        alert.addAction(UIAlertAction(title: Strings.Common.ok, style: settings ? .cancel : .default))
        top.present(alert, animated: true)
    }
}

extension UIWindowScene {
    /// In the foreground: active, or only overlaid for a moment (Control
    /// Center, a banner pulled down) and still what the person sees.
    var isOnScreen: Bool { activationState == .foregroundActive || activationState == .foregroundInactive }
}
#endif
