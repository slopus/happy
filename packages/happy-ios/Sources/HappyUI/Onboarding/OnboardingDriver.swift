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
    var previous: String?
    weak var presenter: OnboardingPresenter?

    /// A connection's wait for its computer's setup (`SetupWait`), which
    /// this walk shows in onboarding's place: the connection's mark, what
    /// its computer says of it, and the way past it (Open anyway; on a
    /// server, Continue on this phone).
    struct Setup {
        var wait: @MainActor () -> SetupWait?
        var heard: @MainActor (SetupWait.Answer) -> SetupWait?
        var end: @MainActor () -> Void
    }
    private let setup: Setup?
    /// Still held, or still to be asked.
    var awaitsSetup: Bool { setup?.wait() != nil }
    /// The walk is the wait's (`Onboarding.setup`), not a server's own: a
    /// pairing's always is; a server's only while its mark stands
    /// (`hold`), and its own again once that is cleared (`release`). While
    /// it is, nothing is completed or skipped on the server from here.
    private(set) var holds: Bool
    /// A held server's own onboarding as last read, for when it is let go.
    private var under: Onboarding?
    /// How long a server just approved from is given to say whether its
    /// setup is over before it opens anyway (`hold`).
    static var holdLimit: Duration = .seconds(3)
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
        let wait = setup?.wait()
        holds = setup != nil && (server == nil || wait != nil)
        flow = OnboardingFlow(onboarding: holds ? Onboarding.setup(wait) : server.flatMap(OnboardingCache.read))
    }

    func send(_ event: OnboardingFlow.Event) {
        let before = flow
        let effect = flow.step(event)
        if holds, let setup {
            // Setup is the computer's to complete, never the phone's.
            if let effect { flow.step(.completed(effect.ticket, nil)) }
            // Open anyway, or Continue on this phone: no longer held, now
            // or after a restart. A server's own steps follow, on the phone.
            if case .exit = event, before.screen == .walking {
                setup.end()
                if server != nil {
                    release()
                    Task { try? await read() }
                }
            }
        } else if let effect {
            complete(effect.ticket)
        }
        if flow != before { presenter?.render() }
    }

    /// Happy Desktop's sign-in to this server was approved from this phone
    /// a moment ago, and the connection marked for it: the walk is the
    /// wait's from here. The server is asked once whether its setup is
    /// over, for no longer than `limit` and not a moment longer than its
    /// answer takes; not said by then, it opens as it is and what it says
    /// arrives when it does. Only a read is sent.
    func hold() async {
        let limit = Self.holdLimit
        guard server != nil, setup?.wait() != nil else { return }
        if !holds {
            let top = flow.top
            holds = true
            silences = 0
            flow = OnboardingFlow(onboarding: Onboarding.setup(setup?.wait()))
            flow.step(.shown(top))
            presenter?.render()
        }
        _ = await SetupWait.first(within: limit, else: false) { @MainActor [weak self] in
            (try? await self?.read()) != nil
        }
        // What it said is known before its home shows: the wait comes up
        // over a covered home, never after a glimpse of it.
        send(.opened())
        presenter?.coverHome()
    }

    /// A held server's mark is gone (it said its setup is over, or the
    /// person chose the phone): the walk is its own onboarding again, as
    /// last read, from where a walk starts.
    private func release() {
        guard holds, server != nil else { return }
        let top = flow.top
        holds = false
        silences = 0
        flow = OnboardingFlow()
        flow.step(.shown(top))
        if let onboarding = under ?? server.flatMap(OnboardingCache.read), let effect = flow.step(.read(onboarding)) { complete(effect.ticket) }
        under = nil
    }

    /// Asks a waiting pairing's computer again and again, only while its
    /// home or its wait is on screen and the app is in front: nothing tells
    /// the phone that setup ended. Ends with the mark, or with home.
    func followSetup() {
        // A server says so itself: its events and its reconnects read it again (`Session.followCloud`).
        guard server == nil, awaitsSetup, following == nil else { return }
        following = Task { [weak self] in
            while !Task.isCancelled {
                guard let self, awaitsSetup, presenter != nil else { break }
                if flow.top != .other, UIApplication.shared.applicationState == .active { try? await read() }
                try? await Task.sleep(for: Self.setupInterval)
            }
            self?.following = nil
        }
    }

    /// Keep the deadline even if the transport is slow to acknowledge cancellation.
    private func complete(_ ticket: Int) {
        Task {
            let request = Task {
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
        if holds, let setup {
            // Asked only while marked; what it says moves the mark and the walk with it.
            var wait = setup.wait()
            if wait != nil {
                let answer: SetupWait.Answer
                if let server {
                    // A server says it in its onboarding, which is kept for when the wait is over.
                    let read = await client.serverSetup()
                    if let body = read.body { OnboardingCache.keep(body, for: server) }
                    if let onboarding = read.onboarding { under = onboarding }
                    answer = read.answer
                } else {
                    answer = await client.setupAnswer()
                }
                // Let go meanwhile (Continue on this phone): the walk is the server's own.
                guard holds else {
                    if let under { send(.read(under)) }
                    return
                }
                silences = answer == .unreachable ? silences + 1 : 0
                wait = setup.heard(answer)
                // Offline is home's to say, not this step's.
                if silences >= Self.silencesBeforeHome { wait = nil }
            }
            // A server's mark gone (it said so, or it was revoked): its own walk from here.
            if server != nil, setup.wait() == nil {
                release()
                presenter?.render()
                return
            }
            if let onboarding = Onboarding.setup(wait) { send(.read(onboarding)) }
            return
        }
        if let gate {
            guard flow.screen == .walking, flow.pinned == gate.id else { return }
            if flow.plan?.currentDone == false {
                send(.read(try await client.skipOnboardingGate(gate.id)))
                Analytics.shared.gateSkipped(gate, connection: id)
                Task { try? await read() }
            }
            send(.leave(gate.id))
        } else {
            let answer = try await client.onboardingAnswer()
            if let server { OnboardingCache.keep(answer.body, for: server) }
            // Held meanwhile (Happy Desktop's sign-in approved): kept for later, the wait's walk stands.
            guard !holds else { under = answer.onboarding; return }
            send(.read(answer.onboarding))
        }
    }
}
#endif
