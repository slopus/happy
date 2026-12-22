#if canImport(UIKit)
import HappyCore
import UIKit

/// One Billing visit on one connection. The list and its pushed detail share
/// the same snapshot. No labels, notices or pending changes go to disk.
@MainActor
final class BillingSubscriptions {
    enum State: Equatable {
        case loading, unsupported, failed, refused, ready([ServerSubscription])
    }
    enum Feedback { case queued, changed, failed }

    private let client: AgentClient
    private let connected: () -> Bool
    private var operation: Task<Void, Never>?
    private var readAgain = false
    private(set) var state = State.loading
    private(set) var pending: String?
    private(set) var feedback: (id: String, result: Feedback)?
    var onUpdate: (() -> Void)?
    var onChange: (() -> Void)?

    init(client: AgentClient, connected: @escaping () -> Bool) {
        self.client = client
        self.connected = connected
    }

    deinit { operation?.cancel() }

    func item(_ id: String) -> ServerSubscription? {
        guard case .ready(let items) = state else { return nil }
        return items.first { $0.id == id }
    }

    var busy: Bool { operation != nil }

    func refuse() {
        operation?.cancel()
        operation = nil
        pending = nil
        feedback = nil
        state = .refused
        onUpdate?()
    }

    /// A payments event during a write is covered by its mandatory reread.
    /// During a read, coalesce any number of events into one further read.
    func refresh() {
        guard connected() else { return refuse() }
        guard operation == nil else { readAgain = pending == nil; return }
        feedback = nil
        read()
    }

    private func read() {
        readAgain = false
        if state == .failed { state = .loading }
        operation = Task { [weak self, client] in
            let result: State
            do {
                result = try await client.serverSubscriptions().map(State.ready) ?? .unsupported
            } catch {
                result = Self.denied(error) ? .refused : .failed
            }
            guard let self, !Task.isCancelled else { return }
            guard connected(), result != .refused else { return refuse() }
            operation = nil
            state = result
            if readAgain { read() } else { onUpdate?() }
        }
        onUpdate?()
    }

    func confirm(_ change: ServerSubscription.Change, for offer: ServerSubscription) {
        guard connected() else { return refuse() }
        guard pending == nil, offer.changes.contains(change) else { return }
        guard !busy, item(offer.id) == offer else {
            feedback = (offer.id, .changed)
            onUpdate?()
            return
        }
        pending = offer.id
        feedback = nil
        operation = Task { [weak self, client] in
            do {
                let updated = try await client.changeSubscription(offer, change)
                guard let self, !Task.isCancelled, case .ready(let items) = state else { return }
                state = .ready(items.map { $0.id == updated.id ? updated : $0 })
                if change == .retry { feedback = (offer.id, .queued) }
            } catch {
                guard let self, !Task.isCancelled else { return }
                if Self.denied(error) { return refuse() }
                let status = (error as? AgentClientError)?.status
                feedback = (offer.id, status == 409 || status == 404 ? .changed : .failed)
            }
            guard let self else { return }
            operation = nil
            pending = nil
            guard connected() else { return refuse() }
            read()
            onChange?()
        }
        onUpdate?()
    }

    private static func denied(_ error: any Error) -> Bool {
        guard let clientError = error as? AgentClientError else { return false }
        return clientError == .revoked || clientError.status == 403
    }
}
#endif
