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
    private weak var connections: AgentConnections?
    let revision: UUID?
    private var endedSession = false
    private var stopped: Bool {
        if endedSession { return true }
        guard let connections, server != nil else { return false }
        return connections.signInRevision(for: id) != revision || connections.server(for: id) != server || connections.signedOut(id)
    }
    private enum GrantCheck { case reconcile, finishPair }
    private var checkingGrant: GrantCheck?
    private var lostApproval: (handoff: UUID, recovered: @MainActor () -> Void)?
    private var readRevision = 0
    private var binding: String? { answered?.desktopHandoff?.sessionBinding }
    private var completion: Task<Void, Never>?
    private var deadline: Task<Void, Never>?
    private var retry: (ticket: Int, after: ContinuousClock.Instant, attempts: Int)?
    private var rechecking = false
    /// `GET /v0/payments` said payments are off (`Onboarding.paymentsOff`);
    /// nil until asked, which is only once a payment gate is open.
    private var paymentsOff: Bool?
    private var askingPayments: Task<Void, Never>?
    /// How often a waiting pairing's computer is asked while it is on screen.
    static var setupInterval: Duration = .seconds(3)
    static var completionTimeout: Duration = .seconds(10)
    static var chiefStartTimeout: Duration = .seconds(15)
    private var following: Task<Void, Never>?
    /// The Chief of Staff's introduction while it is owed: onboarding is
    /// finished and its first prompt not sent (`Onboarding.chiefIntroOwed`,
    /// or a completion that held it back). The walk's last page shows it
    /// until its Start (`startChiefOfStaff`).
    private(set) var chiefIntro: Onboarding.ChiefOfStaff?
    /// `chiefIntro` as the presenter last heard of it.
    private var renderedIntro: Onboarding.ChiefOfStaff?
    /// The phone's notification permission as last read; nil until then.
    private(set) var notifications: PushPermission.Status?
    /// Reads it; hosted tests put their own here.
    static var notificationPermission: @MainActor () async -> PushPermission.Status = {
        await AccountSettingsViewController.systemPermission().status
    }
    /// How many times running a held pairing's computer gave no answer.
    private var silences = 0
    /// After this many, the wait gives way to home, which says what the
    /// link is doing; the mark stays, for when the computer answers.
    static let silencesBeforeHome = 2

    init(client: AgentClient, id: String, server: String?, setup: Setup? = nil, connections: AgentConnections? = nil) {
        self.client = client
        self.id = id
        self.server = server
        self.setup = setup
        self.connections = connections
        revision = connections?.signInRevision(for: id)
        // A server held by an older build (Set up AI on your computer):
        // its own walk now, with Continue on your computer in it.
        if server != nil, setup?.wait() != nil { setup?.end() }
        holds = setup != nil && server == nil
        flow = OnboardingFlow(onboarding: holds ? Onboarding.setup(setup?.wait()) : nil)
        // Known before the first answer is drawn, where it can be.
        if server != nil {
            Task { [weak self] in
                let status = await Self.notificationPermission()
                self?.notifications = status
            }
        }
    }

    func stop() {
        endedSession = true
        lostApproval = nil
        cancelCompletion()
        following?.cancel()
        askingPayments?.cancel()
        presenter = nil
    }

    /// Whether the server takes payments now, asked once; then the last
    /// answer is shaped again. Refused or unreachable: as if on, so the
    /// step says what went wrong itself.
    private func askPayments() {
        guard askingPayments == nil else { return }
        let client = client
        askingPayments = Task { [weak self] in
            let enabled = (try? await client.payments())?.enabled ?? true
            guard let self, !Task.isCancelled else { return }
            paymentsOff = !enabled
            askingPayments = nil
            guard !enabled, !stopped, let shown = flow.onboarding else { return }
            send(.read(shown.paymentsOff(true)))
        }
    }

    /// The initial read from this join can only precede a live response.
    func seed(_ onboarding: Onboarding) {
        if answered == nil { try? take(onboarding) }
    }

    private func take(_ onboarding: Onboarding) throws {
        guard !stopped, server != nil else { return }
        // A missing field during a rolling upgrade cannot release a wait.
        guard answered?.desktopHandoff == nil || onboarding.desktopHandoff != nil,
              binding == nil || onboarding.desktopHandoff?.sessionBinding != nil else { throw AgentClientError.invalidResponse }
        if let binding, binding != onboarding.desktopHandoff?.sessionBinding {
            // Same person, new login. Nothing passed or queued under the
            // previous binding may carry over to this session.
            resetWalk()
        }
        if onboarding.desktopHandoff != nil, !onboarding.canFinishOnPhone, !onboarding.canStartChat,
           !(onboarding.chatFirst != nil && onboarding.desktopHandoff?.state == .complete) { cancelCompletion() }
        rechecking = false
        answered = onboarding
        if onboarding.chatFirst != nil { chiefIntro = nil }
        else if onboarding.finished, let chief = onboarding.chiefOfStaff { chiefIntro = chief.started ? nil : chief }
        let check = checkingGrant
        checkingGrant = nil
        let signedIn = onboarding.desktopHandoff == nil && OnboardingCache.computerSignedIn(for: id)
        let decided = notifications.map { $0 == .granted || $0 == .denied } ?? false
        send(.read(onboarding.notificationsDecided(decided).paymentsOff(paymentsOff ?? false)
            .computerStep(signedIn: signedIn, walking: flow.screen == .walking)))
        if paymentsOff == nil, onboarding.asksPayments { askPayments() }
        if let lostApproval, redeemed(lostApproval.handoff) {
            self.lostApproval = nil
            lostApproval.recovered()
        }
        if onboarding.desktopHandoff?.state == .complete { lostApproval = nil }
        if onboarding.desktopHandoff?.waiting == true { followSetup() }
        if check == .finishPair, flow.plan?.skippable == true { send(.leave(Onboarding.computerGate)) }
        if let retry, retry.after <= .now, onboarding.canFinishOnPhone {
            complete(retry.ticket, attempts: retry.attempts)
        }
    }

    /// Recheck the requirement at approval, since pairing can take time
    /// and a provider can have been added or invalidated in the meantime.
    func approve(_ signIn: ComputerSignIn, request: ComputerSignIn.Request, bearer: ComputerSignIn.Bearer,
                 recovered: @escaping @MainActor () -> Void = {}) async throws {
        lostApproval = nil
        let login = binding
        try await read()
        guard login == binding, server != nil, !stopped, flow.screen == .walking, flow.pinned == Onboarding.computerGate,
              let gate = flow.plan?.current else { throw ComputerSignIn.Failure.cancelled }
        let intent: ComputerSignIn.Intent = gate.blocking ? .inference : .pair
        let accepted: ComputerSignIn.Intent?
        do {
            accepted = try await signIn.approve(request, bearer: bearer, onboarding: intent) { [client] id in
                try? await client.cancelDesktopHandoff(id)
            }
        } catch {
            // The desktop can redeem before or after the lost relay reply.
            // An unrelated target or new login never confirms this scan.
            if let grant = await signIn.submittedHandoff, await bearer.isCurrent(), !stopped, binding == login {
                if redeemed(grant) { return }
                lostApproval = (grant, recovered)
            }
            refreshGrant()
            throw error
        }
        guard !stopped, login == binding else { throw ComputerSignIn.Failure.cancelled }
        if answered?.desktopHandoff == nil, accepted == nil {
            // Only a server without either part of the new contract uses
            // the old mark. It is ignored by every handoff-aware response.
            OnboardingCache.keepComputerSignedIn(for: id)
            if let answered { try take(answered) }
            send(.leave(Onboarding.computerGate))
        } else if accepted == .inference, var pending = answered, pending.desktopHandoff?.state == .some(.none) {
            // The cluster has confirmed a pending handoff. Hold even if
            // the first GET is lost. Never regress a redeemed grant.
            pending.desktopHandoff?.state = .pending
            pending.desktopHandoff?.required = true
            try take(pending)
        } else if (accepted ?? intent) == .pair {
            // No desktop work is required. A grant that changed modes
            // first needs the fresh gate to replace the blocking one.
            if flow.plan?.skippable == true { send(.leave(Onboarding.computerGate)) }
            else { return refreshGrant(.finishPair) }
        }
        // The relay accepted a sealed grant. Only the server can say it was
        // redeemed or that the desktop has finished. Never leave inference.
        refreshGrant()
    }

    private func redeemed(_ grant: UUID) -> Bool {
        guard let handoff = answered?.desktopHandoff, handoff.state == .waiting,
              let id = handoff.handoffId else { return false }
        return UUID(uuidString: id) == grant
    }

    private func refreshGrant(_ check: GrantCheck = .reconcile) {
        guard !stopped else { return }
        // An SSE-triggered read from before the grant cannot reconcile it.
        readRevision += 1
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
        } else if let effect {
            complete(effect.ticket)
        }
        // A Cloud walk is kept across launches, its Chief of Staff's page
        // too; a pairing's wait is its computer's.
        if server != nil, let walks = flow.walks { OnboardingCache.keepWalking(walks || chiefIntro != nil, for: id) }
        if flow != before || chiefIntro != renderedIntro {
            renderedIntro = chiefIntro
            presenter?.render()
        }
    }

    private var needsFollow: Bool {
        if awaitsSetup { return true }
        guard HappyCloud.isCloud(server) else { return false }
        return answered == nil || checkingGrant != nil || retry != nil || rechecking || answered?.desktopHandoff?.waiting == true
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

    private func resetWalk() {
        cancelCompletion()
        lostApproval = nil
        readRevision += 1
        checkingGrant = nil
        let top = flow.top
        flow = OnboardingFlow()
        flow.step(.opened())
        flow.step(.shown(top))
    }

    private func cancelCompletion() {
        deadline?.cancel(); deadline = nil
        completion?.cancel(); completion = nil
        retry = nil
    }

    /// A lost reply and a lost request look identical. Re-read before any
    /// retry, even on timeout. Only an idle, unblocked session may retry.
    private func complete(_ ticket: Int, attempts: Int = 0) {
        cancelCompletion()
        let binding = binding
        let chatFirst = answered?.chatFirst
        let request = Task { [weak self, client] in
            do {
                guard self?.stopped == false else { return }
                try Task.checkCancellation()
                let completion = try await client.completeOnboarding(sessionBinding: binding, chiefIntro: chatFirst == nil)
                guard !Task.isCancelled, let self, !stopped else { return }
                guard binding == self.binding else { return }
                if !completion.chiefStarted, chatFirst == nil, completion.chatFirst == nil {
                    var chief = answered?.chiefOfStaff ?? Onboarding.ChiefOfStaff(agentId: completion.landingAgentId)
                    chief.started = false
                    chiefIntro = chief
                }
                Analytics.shared.onboardingCompleted(connection: id, landing: completion.landingAgentId, chatFirst: completion.chatFirst)
                ended(ticket, agent: completion.landingAgentId)
            } catch {
                guard !Task.isCancelled, let self, !stopped else { return }
                let status = (error as? AgentClientError)?.status
                let retryable = !(error is OnboardingIncomplete) && (status.map { $0 == 429 || $0 >= 500 } ?? true)
                ended(ticket, attempts: retryable ? attempts + 1 : nil)
            }
        }
        completion = request
        deadline = Task { [weak self] in
            try? await Task.sleep(for: Self.completionTimeout)
            guard !Task.isCancelled, let self, !stopped else { return }
            request.cancel()
            ended(ticket, attempts: attempts + 1)
        }
    }

    private func ended(_ ticket: Int, agent: String? = nil, attempts: Int? = nil) {
        completion = nil
        deadline?.cancel(); deadline = nil
        if let attempts, attempts <= 2, let assignment = answered?.chatFirst, flow.screen == .finishing(ticket) {
            // Keep the ticket until a fresh read distinguishes a lost reply
            // from a lost request. A read never records a completion event.
            readRevision += 1
            let login = binding
            completion = Task { [weak self] in
                try? await Task.sleep(for: .seconds(attempts))
                guard !Task.isCancelled, let self, !stopped else { return }
                do { try await read() } catch {
                    if !Task.isCancelled, !stopped { ended(ticket, attempts: attempts + 1) }
                    return
                }
                guard !Task.isCancelled, !stopped, login == binding, flow.screen == .finishing(ticket) else { return }
                if let latest = answered, latest.chatFirst == assignment, latest.needsChat {
                    complete(ticket, attempts: attempts)
                } else {
                    let chief = answered?.chiefOfStaff
                    ended(ticket, agent: answered?.chatFirst == assignment && chief?.started == true ? chief?.agentId : nil)
                }
            }
            return
        }
        send(.completed(ticket, agent))
        // A read already in flight cannot establish that a write was lost.
        readRevision += 1
        if let attempts, attempts <= 2, answered?.chatFirst == nil, answered?.canFinishOnPhone == true {
            retry = (ticket, .now + .seconds(attempts), attempts)
        }
        Task { try? await read() }
        followSetup()
    }

    /// The Chief of Staff's page's Start: sends its first prompt (once; a
    /// repeat sends nothing) and answers the conversation to open. Refused
    /// while onboarding isn't finished, it reads again, so a step that
    /// blocks comes back.
    func startChiefOfStaff() async throws -> String {
        guard !stopped else { throw CancellationError() }
        do {
            // A server that never answers can't keep Start spinning: past
            // the deadline it fails like any error, and Start can be pressed
            // again (a repeat sends nothing twice).
            let agent = try await withThrowingTaskGroup(of: String.self) { [client, binding] group in
                group.addTask { try await client.startChiefOfStaff(sessionBinding: binding) }
                group.addTask {
                    try await Task.sleep(for: Self.chiefStartTimeout)
                    throw URLError(.timedOut)
                }
                defer { group.cancelAll() }
                return try await group.next()!
            }
            guard !stopped else { throw CancellationError() }
            chiefIntro = nil
            renderedIntro = nil
            if server != nil, flow.walks != true { OnboardingCache.keepWalking(false, for: id) }
            return agent
        } catch let refusal as OnboardingIncomplete {
            Task { try? await read() }
            throw refusal
        }
    }

    /// Serialize GETs and skips. An earlier GET must never undo a skip.
    private var queue: [CheckedContinuation<Void, Never>] = []
    private var reading = false

    func read(skipping gate: OnboardingGate? = nil) async throws {
        let requestedBinding = binding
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
            guard binding == requestedBinding else { throw CancellationError() }
            guard flow.screen == .walking, flow.pinned == gate.id else { return }
            if flow.plan?.currentDone == false {
                let login = binding
                do {
                    let skipped = try await client.skipOnboardingGate(gate.id, sessionBinding: login)
                    guard !stopped, binding == login else { throw CancellationError() }
                    try take(skipped)
                    guard binding == login else { throw CancellationError() }
                } catch {
                    // A lost skip reply can still mean the write committed. Reconcile
                    // under the same queue slot; never replay it on a replacement login.
                    guard !stopped, !Task.isCancelled else { throw error }
                    try await refresh()
                    guard binding == login, flow.pinned == gate.id,
                          flow.plan?.current?.status == .skipped else { throw error }
                }
                Analytics.shared.gateSkipped(gate, connection: id)
                Task { try? await read() }
            }
            send(.leave(gate.id))
        } else {
            try await refresh()
        }
    }

    /// Called inside the read queue, including when a skip lost its answer.
    private func refresh() async throws {
        let revision = readRevision
        do {
            notifications = await Self.notificationPermission()
            let answer = try await client.onboarding()
            try Task.checkCancellation()
            guard !stopped else { throw CancellationError() }
            if revision == readRevision { try take(answer) }
        } catch {
            if !stopped, !Task.isCancelled, revision == readRevision {
                rechecking = true
                followSetup()
            }
            throw error
        }
    }
}
#endif
