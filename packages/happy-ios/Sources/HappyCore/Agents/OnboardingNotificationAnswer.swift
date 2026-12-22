import Foundation

extension AgentClient {
    /// Deliver the phone's actual decision, from this phone or a desktop's
    /// request. Each attempt verifies the user's shared consent and the same
    /// live card. Losing an acknowledgement cannot answer a later offer.
    /// Returns what the server took from here; nil when it took nothing.
    @discardableResult
    public func deliverNotificationAnswer(_ status: PushPermission.Status,
                                          active: @Sendable () async -> Bool,
                                          delay: @Sendable (Int) -> Duration = { .seconds(OnboardingChat.backoff($0)) }) async -> OnboardingStepAnswer? {
        let outcome: OnboardingStepAnswer
        switch status {
        case .granted: outcome = .installed
        case .denied: outcome = .skipped
        case .unsupported, .undetermined: return nil
        }
        var item: String?
        var failures = 0
        while !Task.isCancelled, await active() {
            do {
                guard try await notificationConsent() == .granted,
                      let card = try await awaitedOnboardingStep(), card.step == "notifications",
                      item == nil || card.item == item, !Task.isCancelled, await active() else { return nil }
                item = card.item
                try await answerOnboardingStep(replyTo: card.item, step: card.step, outcome: outcome)
                return outcome
            } catch {
                var wait = delay(failures)
                switch error {
                case AgentClientError.retryAfter(_, let until): wait = max(wait, .seconds(until.timeIntervalSinceNow))
                case AgentClientError.status(let code, _, _) where code >= 500 || code == 408 || code == 429: break
                case is AgentClientError, is CancellationError, is EncodingError, is DecodingError: return nil
                default: break // transport failure
                }
                failures += 1
                guard (try? await Task.sleep(for: wait)) != nil else { return nil }
            }
        }
        return nil
    }
}
