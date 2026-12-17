#if DEBUG
import Foundation

/// The onboarding chat's API, played on the phone for previews and
/// screenshots: no network. `talk` is a whole conversation (asks a name in
/// text, a team size in options, then offers Complete); the other scenes
/// hold one state for a screenshot.
public actor OnboardingChatFake: OnboardingChatAPI {
    public enum Scene: String, Sendable, CaseIterable {
        case talk
        /// The agent writing, after its first words.
        case working
        /// Waiting on typed words.
        case text
        /// Waiting on a pick.
        case options
        /// Waiting, with no input to give.
        case none
        /// Done: Complete.
        case completable
        /// A message that didn't go through, with Try again.
        case error
    }

    public let scene: Scene
    /// The temporary server, and its name once completed.
    public nonisolated let temporary = CloudServer(id: "fake-chat", name: "new-abcdefghijklmnopqrstuvwxyz", url: "", role: .owner, onboardingChatOpen: true)
    public let named: String
    private var items: [OnboardingChatItem] = []
    private var status: OnboardingChatStatus = .working
    private var input: OnboardingChatInput = .none
    private var keys: Set<UUID> = []
    private var failedOnce = false
    private var started = false
    /// Wakes a long-poll when something changes.
    private var waiters: [CheckedContinuation<Void, Never>] = []

    public init(scene: Scene, named: String = "acme") {
        self.scene = scene
        self.named = named
    }

    public func createOnboardingChat() async throws -> CloudServer {
        try await Task.sleep(for: .milliseconds(400))
        return temporary
    }

    public func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        if !started {
            started = true
            Task { await self.play() }
        }
        let after = cursor.flatMap(Int.init) ?? 0
        if items.count <= after, wait > 0 {
            await withTaskCancellationHandler {
                await withCheckedContinuation { waiters.append($0) }
            } onCancel: {
                Task { await self.wake() }
            }
            try Task.checkCancellation()
        }
        return read(after: after)
    }

    public func sendOnboardingChat(_ server: String, key: UUID, reply: OnboardingChatReply) async throws -> OnboardingChatRead {
        try await Task.sleep(for: .milliseconds(500))
        if scene == .error, !failedOnce {
            failedOnce = true
            throw CloudAccountError.invalidResponse
        }
        guard keys.insert(key).inserted else { return read(after: 0) }
        guard status == .waiting else { throw OnboardingChatError.notWaiting }
        switch reply {
        case .text(let text): say(.user, text)
        case .option(let option): say(.user, option.label, option: option.id)
        }
        status = .working
        input = .none
        Task { await self.answer(reply) }
        return read(after: 0)
    }

    public func completeOnboardingChat(_ server: String) async throws -> CloudServer {
        try await Task.sleep(for: .milliseconds(600))
        guard status == .completable || status == .completed else { throw OnboardingChatError.notCompletable }
        status = .completed
        return CloudServer(id: temporary.id, name: named, url: "", role: .owner, displayName: named.capitalized)
    }

    private func read(after: Int) -> OnboardingChatRead {
        OnboardingChatRead(status: status, items: Array(items.dropFirst(after)), input: status == .waiting ? input : .none,
                           server: temporary, cursor: String(items.count))
    }

    private func say(_ role: OnboardingChatItem.Role, _ text: String, option: String? = nil) {
        items.append(OnboardingChatItem(id: "m\(items.count)", role: role, text: text, optionId: option))
    }

    private func wake() {
        let waiting = waiters
        waiters = []
        waiting.forEach { $0.resume() }
    }

    private func set(_ status: OnboardingChatStatus, _ input: OnboardingChatInput = .none) {
        self.status = status
        self.input = input
        wake()
    }

    private static let greeting = "Hi, I’m **Happy**. I’ll set up your server with you: it takes about a minute.\n\nFirst, what’s your team or company called?"
    private static let sizes = OnboardingChatInput.options([
        .init(id: "solo", label: "Just me"), .init(id: "small", label: "2–10 people"), .init(id: "large", label: "More than 10"),
    ])

    private func play() async {
        try? await Task.sleep(for: .milliseconds(700))
        say(.agent, Self.greeting)
        switch scene {
        case .working:
            set(.working)
        case .text, .talk, .error:
            set(.waiting, .text(placeholder: "Your team’s name"))
        case .options:
            say(.user, "Acme")
            say(.agent, "Nice to meet *Acme*. How many people will use it?")
            set(.waiting, Self.sizes)
        case .none:
            say(.user, "Acme")
            say(.agent, "Thanks. Approve the request on your desktop to go on; I’ll wait here.")
            set(.waiting, .none)
        case .completable:
            say(.user, "Acme")
            say(.agent, "Nice to meet *Acme*. How many people will use it?")
            say(.user, "2–10 people", option: "small")
            say(.agent, Self.done(named))
            set(.completable)
        }
    }

    private static func done(_ name: String) -> String {
        "All set. Your server is **@\(name)**, with:\n\n- a shared feed for your team\n- agents that keep working with your laptop closed\n\nRead more in the [guide](https://happy.engineering/docs). Tap Complete to open it."
    }

    private func answer(_ reply: OnboardingChatReply) async {
        try? await Task.sleep(for: .milliseconds(1200))
        switch reply {
        case .text(let text):
            say(.agent, "Nice to meet *\(text)*. How many people will use it?")
            set(.waiting, Self.sizes)
        case .option:
            say(.agent, Self.done(named))
            set(.completable)
        }
    }
}
#endif
