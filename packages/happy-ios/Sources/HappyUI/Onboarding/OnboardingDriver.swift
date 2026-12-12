#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import Foundation

/// Owned by the connection's Session, across switches and rebuilds of home.
@MainActor
final class OnboardingDriver {
    private let client: AgentClient
    private let id: String
    private let server: String?
    private(set) var flow: OnboardingFlow
    var previous: String?
    weak var presenter: OnboardingPresenter?

    init(client: AgentClient, id: String, server: String?) {
        self.client = client
        self.id = id
        self.server = server
        flow = OnboardingFlow(onboarding: server.flatMap(OnboardingCache.read))
    }

    func send(_ event: OnboardingFlow.Event) {
        let before = flow
        if let effect = flow.step(event) { complete(effect.ticket) }
        if flow != before { presenter?.render() }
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
