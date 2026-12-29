#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Drives a screen's `PageRetry`: its timer, whether the screen is in
/// front, and the link. The screen tells it how each try went and is told
/// when to try (`retry`) and when what it says may have changed
/// (`changed`). A read inside the screen (a picture) waits in `pause`
/// instead, and goes on with the next try.
@MainActor
final class PageRetrier {
    private(set) var state = PageRetry()
    /// Starts a try, in place of any still on its way.
    var retry: (() -> Void)?
    var changed: (() -> Void)?

    private var timer: Task<Void, Never>?
    private var words: Task<Void, Never>?
    private var watch: Task<Void, Never>?
    private var pauses: [UUID: CheckedContinuation<Void, any Error>] = [:]
    private var closed = false
    private var link: LinkState?
    private var linkWatch: Watch?
    private weak var scene: UIScene?

    #if DEBUG
    /// Tests: how much faster than people wait.
    static var pace = 1.0
    #else
    private static let pace = 1.0
    #endif

    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime * Self.pace }

    init(session: Session? = nil) {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(sceneForeground(_:)), name: UIScene.willEnterForegroundNotification, object: nil)
        center.addObserver(self, selector: #selector(sceneBackground(_:)), name: UIScene.didEnterBackgroundNotification, object: nil)
        linkWatch = session?.watchHeader { [weak self] in self?.linkChanged($0) }
    }

    // MARK: The tries

    /// The page waits for the next try, or has said it does.
    var isWaiting: Bool { state.phase == .waiting }
    var isTrying: Bool { state.phase == .trying }

    func start() {
        timer?.cancel()
        state.start(now: now)
        watchTry()
        update()
    }

    /// Starts a try over that hangs. A screen without tries of its own
    /// (its reads wait in `pause`) leaves its reads their own deadlines.
    private func watchTry() {
        watch?.cancel()
        guard retry != nil, !closed, let left = state.left(now: now) else { return }
        watch = Task { [weak self] in
            try? await Task.sleep(for: .seconds(left / Self.pace + 0.01))
            guard !Task.isCancelled, let self else { return }
            self.step(self.state.overdue(now: self.now))
        }
    }

    func failed() { step(state.failed(now: now)) }

    func arrived() {
        timer?.cancel()
        state.arrived()
        update()
    }

    func end() {
        timer?.cancel()
        state.end()
        update()
    }

    /// The screen is gone: nothing is tried or waited for any more.
    func close() {
        closed = true
        timer?.cancel(); words?.cancel(); watch?.cancel()
        linkWatch = nil
        let waiting = pauses.values
        pauses = [:]
        for pause in waiting { pause.resume(throwing: CancellationError()) }
    }

    /// A read failed in a way that may pass: returns when to try again.
    func pause() async throws {
        let id = UUID()
        try await withTaskCancellationHandler {
            try Task.checkCancellation()
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, any Error>) in
                guard !closed else { return continuation.resume(throwing: CancellationError()) }
                pauses[id] = continuation
                failed()
            }
        } onCancel: {
            Task { @MainActor in self.pauses.removeValue(forKey: id)?.resume(throwing: CancellationError()) }
        }
    }

    /// A read was answered, one way or the other: with none still waiting,
    /// nothing is in trouble.
    func answered() { if pauses.isEmpty, state.phase != .idle || state.failures > 0 { end() } }

    // MARK: What is around it

    /// From the screen's `viewDidAppear`.
    func appeared(in view: UIView) {
        scene = view.window?.windowScene
        if let scene { step(state.setForeground(scene.activationState != .background, now: now)) }
        step(state.setVisible(true, now: now))
    }

    /// From the screen's `viewDidDisappear`.
    func disappeared() { step(state.setVisible(false, now: now)) }

    @objc private func sceneForeground(_ notification: Notification) {
        guard let scene, notification.object as AnyObject? === scene else { return }
        step(state.setForeground(true, now: now))
    }

    @objc private func sceneBackground(_ notification: Notification) {
        guard let scene, notification.object as AnyObject? === scene else { return }
        step(state.setForeground(false, now: now))
    }

    func linkChanged(_ next: LinkState) {
        let before = link
        link = next
        if let before, before != next {
            let reached = !Self.isUp(before) && Self.isUp(next)
            // Up, up to date, or at least with a network again.
            if reached || next == .online || before.isNetworkProblem { step(state.linked(reached: reached, now: now)) }
        }
        update()
    }

    private static func isUp(_ link: LinkState) -> Bool { link == .online || link == .syncing }

    private func step(_ step: PageRetry.Step?) {
        guard !closed else { return }
        switch step {
        case .retry?: go()
        case .wait(let delay)?:
            timer?.cancel()
            timer = Task { [weak self] in
                try? await Task.sleep(for: .seconds(delay / Self.pace))
                guard !Task.isCancelled, let self else { return }
                self.step(self.state.due())
            }
        case .hold?: timer?.cancel()
        case nil: break
        }
        update()
    }

    private func go() {
        start()
        let waiting = pauses.values
        pauses = [:]
        for pause in waiting { pause.resume() }
        retry?()
    }

    // MARK: What it says

    /// What the page says while it waits, in the headers' own words; nil
    /// while it still looks like any load.
    var text: String? {
        guard state.says(now: now) else { return nil }
        if let link, link.isNetworkProblem || link == .restarting { return Strings.HeaderStatus.title(link) }
        return Strings.HeaderStatus.title(NetworkPath.shared.isSatisfied ? .connecting : .waitingForNetwork)
    }

    private func update() {
        words?.cancel()
        if !closed, let at = state.saysAt, at > now {
            let left = (at - now) / Self.pace
            words = Task { [weak self] in
                try? await Task.sleep(for: .seconds(left + 0.01))
                if !Task.isCancelled { self?.changed?() }
            }
        }
        changed?()
    }
}

extension Session {
    /// Whether opening a page on this server may still work after `error`
    /// (`PageAnswer`), the screen not having given up itself. A request
    /// let go under it (its connection closed or replaced) is made again,
    /// but for one to a server that signed the person out: it is closed
    /// for good.
    func mayPass(_ error: any Error) -> Bool {
        guard error is CancellationError else { return PageAnswer.passes(error) }
        return context?.account.agentConnections.accounts.first { $0.id == accountID }?.revoked == false
    }
}

/// What a page shows while it waits for its connection: a spinner and a
/// few calm words over the page's own surface, never an error.
final class ConnectionWaitView: UIView {
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let label: StyledLabel

    /// `dark`: over an app's page, black whatever the theme.
    init(dark: Bool = false) {
        label = StyledLabel(style: TextStyles.browserFailureMessage, color: dark ? Palette.playGlyph : Palette.textSecondary, alignment: .center)
        super.init(frame: .zero)
        backgroundColor = dark ? .black : UIColor(Palette.surface)
        accessibilityIdentifier = "connection-wait"
        if dark { spinner.color = .white; label.alpha = 0.7 }
        spinner.isAccessibilityElement = false
        label.accessibilityIdentifier = "connection-wait-text"
        label.accessibilityTraits = .updatesFrequently
        addSubview(spinner)
        addSubview(label)
        isHidden = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    var text: String { label.string }

    /// Shows `text`, or goes with nil.
    func show(_ text: String?) {
        guard let text else {
            guard !isHidden else { return }
            isHidden = true
            spinner.stopAnimating()
            return
        }
        if label.string != text {
            label.string = text
            setNeedsLayout()
        }
        guard isHidden else { return }
        isHidden = false
        spinner.startAnimating()
        UIAccessibility.post(notification: .announcement, argument: text)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = ConnectionWaitLayout(size: bounds.size, insets: LayoutInsets(safeAreaInsets), text: label.measurable)
        spinner.setLayoutFrame(layout.spinner)
        label.setLayoutFrame(layout.text)
    }
}
#endif
