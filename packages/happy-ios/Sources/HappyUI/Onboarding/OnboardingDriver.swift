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
    /// The walk is the wait's (`Onboarding.setup`): a pairing's always is,
    /// and nothing is completed or skipped there from here. A server's
    /// never is: its setup is no longer handed to the computer, it signs
    /// the computer in from its own walk (Continue on your computer,
    /// `Onboarding.computerStep`).
    let holds: Bool
    /// The server's onboarding as it last answered, before the phone's own
    /// step is put in it.
    private var answered: Onboarding?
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
        answered = server.flatMap(OnboardingCache.read)
        flow = OnboardingFlow(onboarding: holds ? Onboarding.setup(setup?.wait()) : nil)
        if !holds { flow = OnboardingFlow(onboarding: shaped(answered)) }
    }

    /// The server's answer as the walk reads it: with Continue on your
    /// computer after its AI and Tools steps.
    private func shaped(_ onboarding: Onboarding?) -> Onboarding? {
        guard let onboarding, let server else { return onboarding }
        return onboarding.computerStep(signedIn: OnboardingCache.computerSignedIn(server))
    }

    /// A server's answer, kept as it came, read into the walk.
    private func take(_ onboarding: Onboarding) {
        answered = onboarding
        send(.read(shaped(onboarding) ?? onboarding))
    }

    /// Continue on your computer signed a computer in: kept, so the step
    /// stays done, and AI, when nothing was linked, is the computer's to
    /// set up; the walk goes on from it.
    func computerSignedIn() {
        guard let server else { return }
        OnboardingCache.keepComputerSignedIn(server)
        if let answered { send(.read(shaped(answered) ?? answered)) }
        send(.leave(Onboarding.computerGate))
        Task { try? await read() }
    }

    /// Skip for now on Continue on your computer: made here, so only this
    /// walk passes it.
    func skipComputer() {
        send(.leave(Onboarding.computerGate))
    }

    func send(_ event: OnboardingFlow.Event) {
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
        if flow != before { presenter?.render() }
    }

    /// Asks a waiting pairing's computer again and again, only while its
    /// home or its wait is on screen and the app is in front: nothing tells
    /// the phone that setup ended. Ends with the mark, or with home.
    func followSetup() {
        guard awaitsSetup, following == nil else { return }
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
            let answer = try await client.onboardingAnswer()
            if let server { OnboardingCache.keep(answer.body, for: server) }
            take(answer.onboarding)
        }
    }
}
#endif
