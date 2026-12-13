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

    /// A pairing's wait for its computer's setup (`SetupWait`), which this
    /// walk shows in onboarding's place: the connection's mark, what its
    /// computer says of it, and Open anyway.
    struct Setup {
        var wait: @MainActor () -> SetupWait?
        var heard: @MainActor (SetupWait.Answer) -> SetupWait?
        var end: @MainActor () -> Void
    }
    private let setup: Setup?
    /// Still held, or still to be asked.
    var awaitsSetup: Bool { setup?.wait() != nil }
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
        flow = OnboardingFlow(onboarding: setup.map { Onboarding.setup($0.wait()) } ?? server.flatMap(OnboardingCache.read))
    }

    func send(_ event: OnboardingFlow.Event) {
        let before = flow
        let effect = flow.step(event)
        if let setup {
            // Open anyway, or ✕: no longer held, now or after a restart.
            if case .exit = event, before.screen == .walking { setup.end() }
            // Setup is the computer's to complete, never the phone's.
            if let effect { flow.step(.completed(effect.ticket, nil)) }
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
        if let setup {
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
                send(.read(try await client.skipOnboardingGate(gate.id)))
                Analytics.shared.gateSkipped(gate, connection: id)
                Task { try? await read() }
            }
            send(.leave(gate.id))
        } else {
            let answer = try await client.onboardingAnswer()
            if let server { OnboardingCache.keep(answer.body, for: server) }
            send(.read(answer.onboarding))
        }
    }
}
#endif
