#if canImport(UIKit)
import AVFoundation
import HappyCore
import HappyLayout
import UIKit

/// An outgoing Happy Call that follows the person around the server. The
/// channel strip also fits above the stack, without a channel underneath it.
@MainActor
final class AgentCallPresentation {
    private weak var shell: ShellViewController?
    private weak var source: Session?
    private var store: HappyCallsStore?
    private var server: String?
    private var active: HappyCallsStore.Active?
    private var observing: Task<Void, Never>?
    private var clock: Timer?
    private weak var confirmation: UIAlertController?
    #if DEBUG || HAPPY_FIXTURES
    static var microphoneFixture: Bool?
    #endif
    private let strip = HappyCallStripView()

    init(_ shell: ShellViewController) {
        self.shell = shell
        strip.onButton = { [weak self] action in self?.tap(action) }
    }

    func start(_ session: Session, agentId: String?, title: String) {
        guard let shell, session.offersAgentCalls, session.gate.allows(.contentWrite), store == nil,
              let quote = session.agentOffer, let member = session.home.userId, shell.presentedViewController == nil else { return }
        let sheet = UIAlertController(title: Strings.AgentVoicePlugin.confirm,
                                      message: quote.name + "\n" + Strings.AgentVoicePlugin.cost(quote), preferredStyle: .alert)
        confirmation = sheet
        server = session.accountID
        sheet.addAction(UIAlertAction(title: Strings.HappyCalls.cancel, style: .cancel))
        sheet.addAction(UIAlertAction(title: Strings.HappyCalls.startCall, style: .default) { [weak self, weak session] _ in
            guard let self, let session, self.server == session.accountID, session.home.userId == member else { return }
            self.confirmed(session, agentId: agentId, title: title, quote: quote, member: member)
        })
        shell.present(sheet, animated: true)
    }

    private func microphoneAllowed() async -> Bool {
        #if DEBUG || HAPPY_FIXTURES
        if let result = Self.microphoneFixture { return result }
        #endif
        return await AVAudioApplication.requestRecordPermission()
    }

    private func confirmed(_ session: Session, agentId: String?, title: String, quote: AgentVoiceOffer, member: String) {
        guard let shell, store == nil else { return }
        let calls = session.engine.calls
        let layout = session.home.arrangement
        let space = layout?.loaded == true ? layout?.spaceId : nil
        server = session.accountID
        source = session
        store = calls
        observing = Task { [weak self] in
            guard !Task.isCancelled, let self, self.store === calls else { return }
            guard session.offersAgentCalls, session.agentOffer == quote else {
                self.finish(message: Strings.AgentVoicePlugin.changed)
                return
            }
            let allowed = await self.microphoneAllowed()
            let current = await calls.current
            guard !Task.isCancelled, self.store === calls else { return }
            guard allowed else {
                self.finish(message: Strings.AgentVoicePlugin.microphoneDenied, microphoneDenied: true)
                return
            }
            guard session.offersAgentCalls, session.home.userId == member, session.gate.allows(.contentWrite), current.agentOffer == quote else {
                self.finish(message: Strings.AgentVoicePlugin.changed)
                return
            }
            guard current.active == nil else {
                self.finish(message: Strings.HappyCalls.inProgress)
                return
            }
            await calls.failureDismiss()
            let states = await calls.states()
            guard !Task.isCancelled, self.store === calls else { return }
            HappyCallKit.shared.startAgent(agentId, title: title, sidebarSpaceId: space, quote: quote, store: calls)
            var started = false
            for await state in states {
                guard !Task.isCancelled, self.store === calls else { return }
                if let call = state.active, call.destination.isAgent {
                    started = true
                    self.show(call)
                } else if started, state.resolvingAgentEnd != nil {
                    self.hideStrip()
                } else if started || state.failure != nil {
                    self.finish(message: state.failure)
                    return
                }
            }
            if self.store === calls { self.finish() }
        }
        if strip.superview == nil { shell.view.addSubview(strip) }
    }

    func connectionChanged(_ id: String?) {
        guard server != id else { return }
        confirmation?.dismiss(animated: false)
        guard let store else { server = nil; return }
        HappyCallKit.shared.hangUp(store: store)
        finish()
    }

    /// A committed navigation only. Going to the lock screen or away from
    /// Happy must never be mistaken for the user returning to Home.
    func topDidChange() {
        guard let shell, let source, let store, let callId = active?.callId, source.accountID == server,
              shell.viewIfLoaded?.window?.windowScene?.activationState == .foregroundActive,
              let top = shell.topViewController else { return }
        let agent = (top as? ChatViewController)?.voiceFocus(in: source)
        let layout = source.home.arrangement
        let space = layout?.loaded == true ? layout?.spaceId : nil
        Task { await store.focusUpdate(callId: callId, agentId: agent, sidebarSpaceId: space) }
    }

    private func tap(_ action: HappyCallStripView.Action) {
        guard let store, let active else { return }
        switch action {
        case .leave: HappyCallKit.shared.hangUp(store: store)
        case .mute:
            if case .unavailable = active.microphone { Task { await store.microphoneRetry() } }
            else { HappyCallKit.shared.mutedUpdate(!active.muted, store: store) }
        default: break
        }
    }

    private func show(_ call: HappyCallsStore.Active) {
        let changed = active == nil
        active = call
        strip.isHidden = false
        if changed {
            shell?.view.bringSubviewToFront(strip)
            clock = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.redraw() }
            }
        }
        redraw()
        if changed { shell?.view.setNeedsLayout() }
    }

    private func redraw() {
        guard let active else { return }
        strip.show(.active(active), busy: false, now: Date().timeIntervalSince1970 * 1000)
        if strip.needsMeasure { shell?.view.setNeedsLayout() }
    }

    func layout(_ bounds: CGRect, safeTop: CGFloat) -> CGFloat {
        guard active != nil else { return 0 }
        let layout = strip.layout(width: bounds.width, maxWidth: 600, top: safeTop)
        strip.setLayoutFrame(CGRect(origin: .zero, size: layout.size))
        strip.apply(layout)
        return CallBarLayout.contentTopInset(barHeight: layout.size.height, safeTop: safeTop)
    }

    private func hideStrip() {
        clock?.invalidate()
        clock = nil
        strip.isHidden = true
        active = nil
        shell?.view.setNeedsLayout()
    }

    private func finish(message: String? = nil, microphoneDenied: Bool = false) {
        observing?.cancel()
        observing = nil
        hideStrip()
        source = nil
        server = nil
        if let store, message != nil { Task { await store.failureDismiss() } }
        store = nil
        guard let message, let shell else { return }
        // A local refusal (already denied microphone permission, changed
        // terms) can arrive before UIKit finishes dismissing the prompt.
        if let confirmation, shell.presentedViewController === confirmation {
            confirmation.dismiss(animated: true) { [weak self] in self?.showFailure(message, microphoneDenied: microphoneDenied) }
        } else { showFailure(message, microphoneDenied: microphoneDenied) }
    }

    private func showFailure(_ message: String, microphoneDenied: Bool) {
        guard let shell, shell.presentedViewController == nil else { return }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        if microphoneDenied {
            alert.addAction(UIAlertAction(title: Strings.HappyCalls.cancel, style: .cancel))
            alert.addAction(UIAlertAction(title: Strings.HappyCalls.openSettings, style: .default) { _ in
                if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            })
        } else {
            alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
        }
        shell.present(alert, animated: true)
    }
}
#endif
