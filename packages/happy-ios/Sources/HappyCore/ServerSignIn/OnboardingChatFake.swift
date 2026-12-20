#if DEBUG
import Foundation

/// The onboarding chat's API, played on the phone for previews, screenshots
/// and recordings: no network. `talk` is a whole conversation (asks a name
/// in text, a team size in options, then offers Complete); the other scenes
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
        /// An answer that doesn't reach the server for a while: sending,
        /// then the reconnecting hint, then taken.
        case reconnecting
        /// An answer refused for good (`422 invalid_answer`).
        case invalid
        /// The first answer is committed but answered 503, as a server
        /// whose reply was lost: the next read shows the item.
        case commitFails = "commitfails"
        /// The agent fails after its first words (`fallback`): Something
        /// went wrong, with Continue manually.
        case fallback
    }

    public let scene: Scene
    /// The temporary server, and its name once completed.
    public nonisolated let temporary = CloudServer(id: "fake-chat", name: "new-abcdefghijklmnopqrstuvwxyz", url: "", role: .owner, onboardingChatOpen: true)
    public let named: String
    private var items: [OnboardingChatItem] = []
    private var status: OnboardingChatStatus = .working
    private var input: OnboardingChatInput = .none
    private var awaiting: String?
    /// Each answer taken, by the item it answered.
    private var answered: [String: OnboardingChatItem] = [:]
    private var failures = 0
    private var started = false
    private var fallback: OnboardingChatFallback?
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

    public func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead {
        try await Task.sleep(for: .milliseconds(450))
        if scene == .reconnecting, failures < 4 {
            failures += 1
            throw URLError(.notConnectedToInternet)
        }
        if scene == .invalid { throw OnboardingChatError.invalidAnswer("Use letters and numbers only.") }
        let lost = scene == .commitFails && failures == 0 && answered[replyTo] == nil
        if let item = answered[replyTo] { return read(after: 0, answer: .init(replyTo: replyTo, outcome: .accepted, item: item)) }
        guard status == .waiting, replyTo == awaiting else { return read(after: 0, answer: .init(replyTo: replyTo, outcome: .superseded)) }
        let item: OnboardingChatItem
        switch reply {
        case .text(let text): item = say(.user, text, replyTo: replyTo)
        case .option(let option): item = say(.user, option.label, option: option.id, replyTo: replyTo)
        }
        answered[replyTo] = item
        set(.working)
        Task { await self.answer(reply) }
        if lost {
            failures += 1
            throw CloudAccountError.refused(status: 503, code: nil, message: nil)
        }
        return read(after: 0, answer: .init(replyTo: replyTo, outcome: .accepted, item: item))
    }

    public func completeOnboardingChat(_ server: String) async throws -> CloudServer {
        try await Task.sleep(for: .milliseconds(600))
        guard status == .completable || status == .completed else { throw OnboardingChatError.notCompletable }
        status = .completed
        return CloudServer(id: temporary.id, name: named, url: "", role: .owner, displayName: named.capitalized)
    }

    public func continueOnboardingChatManually(_ server: String) async throws -> CloudServer {
        try await Task.sleep(for: .milliseconds(600))
        status = .completed
        return CloudServer(id: temporary.id, name: named, url: "", role: .owner, displayName: named.capitalized)
    }

    private func read(after: Int, answer: OnboardingChatAnswer? = nil) -> OnboardingChatRead {
        OnboardingChatRead(status: status, items: Array(items.dropFirst(after)), input: status == .waiting ? input : .none,
                           awaiting: status == .waiting ? awaiting : nil, server: temporary, cursor: String(items.count), answer: answer,
                           fallback: fallback)
    }

    @discardableResult
    private func say(_ role: OnboardingChatItem.Role, _ text: String, option: String? = nil, replyTo: String? = nil) -> OnboardingChatItem {
        let item = OnboardingChatItem(id: "m\(items.count)", role: role, text: text, optionId: option, replyTo: replyTo)
        items.append(item)
        return item
    }

    private func wake() {
        let waiting = waiters
        waiters = []
        waiting.forEach { $0.resume() }
    }

    /// The agent waits on its last item, with `input`.
    private func set(_ status: OnboardingChatStatus, _ input: OnboardingChatInput = .none) {
        self.status = status
        self.input = input
        awaiting = status == .waiting ? items.last(where: { $0.role == .agent })?.id : nil
        wake()
    }

    private static let greeting = "Hi, I’m **Happy**. I’ll set up your server with you: it takes about a minute.\n\nFirst, what’s your team or company called?"
    private static let sizes = OnboardingChatInput.options([
        .init(id: "solo", label: "Just me"), .init(id: "small", label: "2–10 people"), .init(id: "large", label: "More than 10"),
    ])
    private static let ask = OnboardingChatInput.text(placeholder: "Your team’s name")

    private func play() async {
        try? await Task.sleep(for: .milliseconds(scene == .talk ? 1800 : 700))
        say(.agent, Self.greeting)
        switch scene {
        case .working:
            set(.working)
        case .fallback:
            say(.user, "Acme")
            set(.working)
            try? await Task.sleep(for: .milliseconds(900))
            fallback = OnboardingChatFallback(reason: .agentFailed)
            wake()
        case .text, .talk, .reconnecting, .invalid, .commitFails:
            set(.waiting, Self.ask)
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
        try? await Task.sleep(for: .milliseconds(1800))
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
