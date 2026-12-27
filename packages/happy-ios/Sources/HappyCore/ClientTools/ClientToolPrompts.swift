import Foundation

/// The prompts of every server's calls, shown one at a time in the order
/// they came.
@MainActor
public final class ClientToolPrompts {
    /// Puts `prompt` on screen; nil takes the one there away.
    public var show: ((ClientToolPrompt?) -> Void)?
    public private(set) var shown: ClientToolPrompt?

    private var waiting: [(prompt: ClientToolPrompt, answer: CheckedContinuation<ClientToolAnswer?, Never>)] = []

    public init() {}

    /// The person's answer; nil once the asking task is cancelled.
    public func ask(_ prompt: ClientToolPrompt) async -> ClientToolAnswer? {
        await withTaskCancellationHandler {
            await withCheckedContinuation { answer in
                guard !Task.isCancelled else { return answer.resume(returning: nil) }
                waiting.append((prompt, answer))
                advance()
            }
        } onCancel: {
            Task { @MainActor in self.settle(prompt.callId, nil) }
        }
    }

    /// The person answered the prompt for `callId`. Always allow answers
    /// the ones waiting behind it that it covers.
    public func answer(_ callId: String, _ answer: ClientToolAnswer) {
        guard let prompt = waiting.first(where: { $0.prompt.callId == callId })?.prompt else { return }
        if case .alwaysAllow = answer, prompt.attended {
            for other in waiting.map(\.prompt) where other.attended && other.tool == prompt.tool && other.connection == prompt.connection && other.callId != callId {
                resolve(other.callId, .allowOnce)
            }
        }
        settle(callId, answer)
    }

    /// That server's screens are gone: its prompts go, answered by nobody.
    public func withdraw(connection: String) {
        for prompt in waiting.map(\.prompt) where prompt.connection == connection { resolve(prompt.callId, nil) }
        advance()
    }

    private func settle(_ callId: String, _ answer: ClientToolAnswer?) {
        resolve(callId, answer)
        advance()
    }

    private func resolve(_ callId: String, _ answer: ClientToolAnswer?) {
        guard let index = waiting.firstIndex(where: { $0.prompt.callId == callId }) else { return }
        waiting.remove(at: index).answer.resume(returning: answer)
    }

    private func advance() {
        let next = waiting.first?.prompt
        guard next != shown else { return }
        shown = next
        show?(next)
    }
}
