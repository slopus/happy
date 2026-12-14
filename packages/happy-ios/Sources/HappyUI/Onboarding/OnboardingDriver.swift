#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import Foundation
import UIKit

/// Owned by the connection's Session, across switches and rebuilds of home.
@MainActor
final class OnboardingDriver {
    private let client: AgentClient
    private let id: String
    private let server: String?
    private(set) var flow: OnboardingFlow
    weak var presenter: OnboardingPresenter?

    /// A pairing's wait for its computer's setup (`SetupWait`), which this
    /// walk shows in onboarding's place: the connection's mark, what its
    /// computer says of it, and the way past it (Open anyway).
    struct Setup {
        var wait: @MainActor () -> SetupWait?
        var heard: @MainActor (SetupWait.Answer) -> SetupWait?
        var end: @MainActor () -> Void
    }
    private let setup: Setup?
    /// Still held, or still to be asked.
    var awaitsSetup: Bool { holds && setup?.wait() != nil }
    /// A locally paired computer's setup is separate from a Cloud grant.
    let holds: Bool
    /// The server's onboarding as it last answered, before the phone's own
    /// step is put in it.
    private var answered: Onboarding?
    private var stopped = false
    private enum GrantCheck { case reconcile, finishPair }
    private var checkingGrant: GrantCheck?
    /// The leave in progress ends a walk whose Complete is Desktop's (`leaveApproved`).
    private var desktopCompletes = false
    private var grantRevision = 0
    /// How often a waiting pairing's computer is asked while it is on screen.
    static var setupInterval: Duration = .seconds(3)
    private var following: Task<Void, Never>?
    /// How many times running a held pairing's computer gave no answer.
    private var silences = 0
    /// After this many, the wait gives way to home, which says what the
    /// link is doing; the mark stays, for when the computer answers.
    static let silencesBeforeHome = 2

    init(client: AgentClient, id: String, server: String?, setup: Setup? = nil) {
        self.client = client
        self.id = id
        self.server = server
        self.setup = setup
        // A server held by an older build (Set up AI on your computer):
        // its own walk now, with Continue on your computer in it.
        if server != nil, setup?.wait() != nil { setup?.end() }
        holds = setup != nil && server == nil
        flow = OnboardingFlow(onboarding: holds ? Onboarding.setup(setup?.wait()) : nil)
    }

    func stop() {
        stopped = true
        following?.cancel()
        presenter = nil
    }

    /// The initial read from this join can only precede a live response.
    func seed(_ onboarding: Onboarding) {
        if answered == nil { take(onboarding) }
    }

    private func take(_ onboarding: Onboarding) {
        guard !stopped, let server else { return }
        // A missing field during a rolling upgrade cannot release a wait.
        guard answered?.desktopHandoff == nil || onboarding.desktopHandoff != nil else { return }
        answered = onboarding
        let check = checkingGrant
        checkingGrant = nil
        let signedIn = onboarding.desktopHandoff == nil && OnboardingCache.computerSignedIn(server)
        send(.read(onboarding.computerStep(signedIn: signedIn, walking: flow.screen == .walking)))
        if onboarding.desktopHandoff?.waiting == true { followSetup() }
        if check == .finishPair, flow.plan?.skippable == true { leaveApproved() }
    }

    /// After this phone approved a computer (optional, `.pair`): with only
    /// the computer's own steps left open (compute, or AI deferred to it)
    /// and nothing else to act on, the walk ends here without the phone's
    /// Complete; Desktop owes it on a paired handoff. Otherwise, as before.
    private func leaveApproved() {
        desktopCompletes = Self.desktopCompletes(answered)
        defer { desktopCompletes = false }
        send(.leave(Onboarding.computerGate))
    }

    /// The walk's Complete is Desktop's: the server speaks the handoff
    /// contract, compute or AI is still open for it, and every other step
    /// anyone here could act on is done or skipped.
    static func desktopCompletes(_ onboarding: Onboarding?) -> Bool {
        guard let onboarding, onboarding.desktopHandoff != nil else { return false }
        let open = onboarding.gates.filter { $0.status == .open && $0.canComplete && $0.id != Onboarding.computerGate && $0.id != Onboarding.setupGate }
        let desktops = open.filter {
            switch $0.kind {
            case .computer, .inference: true
            default: false
            }
        }
        return !desktops.isEmpty && desktops.count == open.count
    }

    /// Recheck the requirement at approval, since pairing can take time
    /// and a provider can have been added or invalidated in the meantime.
    func approve(_ signIn: ComputerSignIn, request: ComputerSignIn.Request, bearer: ComputerSignIn.Bearer) async throws {
        try await read()
        guard let server, !stopped, flow.screen == .walking, flow.pinned == Onboarding.computerGate,
              let gate = flow.plan?.current else { throw ComputerSignIn.Failure.cancelled }
        let intent: ComputerSignIn.Intent = gate.blocking ? .inference : .pair
        let accepted: ComputerSignIn.Intent?
        do {
            accepted = try await signIn.approve(request, bearer: bearer, onboarding: intent) { [client] id in
                try? await client.cancelDesktopHandoff(id)
            }
        } catch {
            // The grant may have been issued despite a lost relay response.
            refreshGrant()
            throw error
        }
        guard !stopped else { return }
        if answered?.desktopHandoff == nil, accepted == nil {
            // Only a server without either part of the new contract uses
            // the old mark. It is ignored by every handoff-aware response.
            OnboardingCache.keepComputerSignedIn(server)
            if let answered { take(answered) }
            send(.leave(Onboarding.computerGate))
        } else if accepted == .inference, var pending = answered, pending.desktopHandoff?.state == .some(.none) {
            // The cluster has confirmed a pending handoff. Hold even if
            // the first GET is lost. Never regress a redeemed grant.
            pending.desktopHandoff?.state = .pending
            pending.desktopHandoff?.required = true
            take(pending)
        } else if (accepted ?? intent) == .pair {
            // No desktop work is required. A grant that changed modes
            // first needs the fresh gate to replace the blocking one.
            if flow.plan?.skippable == true { leaveApproved() }
            else { return refreshGrant(.finishPair) }
        }
        // The relay accepted a sealed grant. Only the server can say it was
        // redeemed or that the desktop has finished. Never leave inference.
        refreshGrant()
    }

    private func refreshGrant(_ check: GrantCheck = .reconcile) {
        guard !stopped else { return }
        // An SSE-triggered read from before the grant cannot reconcile it.
        grantRevision += 1
        checkingGrant = check
        Task { try? await read() }
        followSetup()
    }

    /// Skip for now on Continue on your computer: made here, so only this
    /// walk passes it.
    func skipComputer() {
        guard checkingGrant == nil, flow.plan?.skippable == true else { return }
        send(.leave(Onboarding.computerGate))
    }

    func send(_ event: OnboardingFlow.Event) {
        guard !stopped else { return }
        let before = flow
        let effect = flow.step(event)
        if holds, let setup {
            // Setup is the computer's to complete, never the phone's.
            if let effect { flow.step(.completed(effect.ticket, nil)) }
            // Open anyway: no longer held, now or after a restart.
            if case .exit = event, before.screen == .walking { setup.end() }
        } else if let effect, desktopCompletes {
            // Desktop completes this walk; home, with nothing sent.
            flow.step(.completed(effect.ticket, nil))
        } else if let effect {
            complete(effect.ticket)
        }
        if flow != before { presenter?.render() }
    }

    private var needsFollow: Bool {
        awaitsSetup || (HappyCloud.isCloud(server) && (answered == nil || checkingGrant != nil || answered?.desktopHandoff?.waiting == true))
    }

    /// SSE is a hint. While waiting, a short fallback poll covers missed
    /// events and the grant deadline. Only the server declares expiry.
    func followSetup() {
        guard !stopped, needsFollow, following == nil, presenter != nil else { return }
        following = Task { [weak self] in
            defer { self?.following = nil }
            while let self, !Task.isCancelled, needsFollow, presenter != nil {
                if holds, flow.top != .other, UIApplication.shared.applicationState == .active { try? await read() }
                var interval = Self.setupInterval
                if let left = answered?.desktopHandoff?.expiry?.timeIntervalSinceNow, left > 0, left < 3 {
                    interval = min(interval, .seconds(left + 0.1))
                }
                do { try await Task.sleep(for: interval) } catch { return }
                if !holds, needsFollow, presenter != nil, flow.top != .other, UIApplication.shared.applicationState == .active {
                    try? await read()
                }
            }
        }
    }

    /// Keep the deadline even if the transport is slow to acknowledge cancellation.
    private func complete(_ ticket: Int) {
        Task {
            guard !stopped else { return }
            let request = Task {
                guard !stopped else { throw CancellationError() }
                let landing = try await client.completeOnboarding()
                try Task.checkCancellation()
                Analytics.shared.onboardingCompleted(connection: id, landing: landing)
                return landing
            }
            let timeout = Task {
                try await Task.sleep(for: .seconds(10))
                request.cancel()
                send(.completed(ticket, nil))
                try? await read()
            }
            let agent = try? await request.value
            guard !request.isCancelled else { return }
            timeout.cancel()
            send(.completed(ticket, agent))
            try? await read()
        }
    }

    /// Serialize GETs and skips. An earlier GET must never undo a skip.
    private var queue: [CheckedContinuation<Void, Never>] = []
    private var reading = false

    func read(skipping gate: OnboardingGate? = nil) async throws {
        if reading { await withCheckedContinuation { queue.append($0) } }
        reading = true
        defer {
            if queue.isEmpty { reading = false } else { queue.removeFirst().resume() }
        }
        try Task.checkCancellation()
        guard !stopped else { throw CancellationError() }
        if holds, let setup {
            // Asked only while marked; what it says moves the mark and the walk with it.
            var wait = setup.wait()
            if wait != nil {
                let answer = await client.setupAnswer()
                silences = answer == .unreachable ? silences + 1 : 0
                wait = setup.heard(answer)
                // Offline is home's to say, not this step's.
                if silences >= Self.silencesBeforeHome { wait = nil }
            }
            if let onboarding = Onboarding.setup(wait) { send(.read(onboarding)) }
            return
        }
        if let gate {
            guard flow.screen == .walking, flow.pinned == gate.id else { return }
            if flow.plan?.currentDone == false {
                take(try await client.skipOnboardingGate(gate.id))
                Analytics.shared.gateSkipped(gate, connection: id)
                Task { try? await read() }
            }
            send(.leave(gate.id))
        } else {
            let revision = grantRevision
            let answer = try await client.onboarding()
            try Task.checkCancellation()
            if revision == grantRevision { take(answer) }
        }
    }
}
#endif
