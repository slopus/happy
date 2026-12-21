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
        /// v2: options ticked several at a time, with words beside them.
        case multi
        /// v2: a picture, a recording and a link under the agent's words.
        case attachments
        /// v2: the Chief of Staff's face to pick, as pictures on tiles.
        case avatar
        /// v2: done, the terms of use over Complete.
        case terms
        /// v2: a YouTube video in YouTube's own player, under the agent's words.
        case youtube
        /// v2: a YouTube video that isn't there: its player errs, a link row instead.
        case youtubeGone = "youtubegone"
        /// The setup steps' cards, one under each message: the computer, AI, Add a card, Add credit.
        case steps

        var v2: Bool { [.multi, .attachments, .avatar, .terms, .youtube, .youtubeGone].contains(self) }
    }

    /// The pictures the v2 scenes show by digest, and what each is, for
    /// the harness to draw (`media`).
    public static let pictures: [String: String] = [
        String(repeating: "a1", count: 32): "calm", String(repeating: "b2", count: 32): "bold",
        String(repeating: "c3", count: 32): "warm", String(repeating: "d4", count: 32): "tour",
    ]
    private static func picture(_ name: String) -> OnboardingChatImage {
        let digest = pictures.first { $0.value == name }?.key ?? ""
        return OnboardingChatImage(.media(digest), mime: "image/png", width: name == "tour" ? 1600 : 1024, height: name == "tour" ? 1000 : 1024)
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
    /// Wakes a long-poll when something changes.
    private var waiters: [CheckedContinuation<Void, Never>] = []

    /// The chat's media by digest, as the harness draws it (HappyCore draws no pictures).
    private let media: @Sendable (String) async -> Data?
    /// The tour's recording, where the harness has one on the phone; else the web's.
    private let video: URL?

    public init(scene: Scene, named: String = "acme", media: @escaping @Sendable (String) async -> Data? = { _ in nil }, video: URL? = nil) {
        self.scene = scene
        self.named = named
        self.media = media
        self.video = video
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
        case .options(let options): item = say(.user, reply.text, options: options.map(\.id), replyTo: replyTo)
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

    public func onboardingChatMedia(_ server: String, digest: String) async throws -> Data {
        guard let data = await media(digest) else { throw CloudAccountError.refused(status: 404, code: nil, message: nil) }
        return data
    }

    private func read(after: Int, answer: OnboardingChatAnswer? = nil) -> OnboardingChatRead {
        OnboardingChatRead(status: status, items: Array(items.dropFirst(after)), input: status == .waiting ? input : .none,
                           awaiting: status == .waiting ? awaiting : nil, server: temporary, cursor: String(items.count), answer: answer,
                           textOpen: scene.v2 ? scene == .multi || scene == .avatar : nil, avatar: scene.v2 ? .happy : nil)
    }

    @discardableResult
    private func say(_ role: OnboardingChatItem.Role, _ text: String, option: String? = nil, options: [String]? = nil, replyTo: String? = nil,
                     attachments: [OnboardingChatAttachment] = [], offers: String? = nil) -> OnboardingChatItem {
        let item = OnboardingChatItem(id: "m\(items.count)", role: role, text: text, optionId: option, optionIds: options, replyTo: replyTo,
                                      offersStep: offers, attachments: attachments)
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
        case .multi:
            say(.user, "Acme")
            say(.agent, "Nice to meet *Acme*. What will your team use Happy for? Pick all that fit.")
            set(.waiting, .options([
                .init(id: "code", label: "Writing code"), .init(id: "research", label: "Research"), .init(id: "support", label: "Customer support"),
                .init(id: "ops", label: "Ops and on-call"), .init(id: "writing", label: "Docs and writing"),
            ], placeholder: "Or tell me in your words", multiple: true))
        case .attachments:
            say(.user, "What can it do?")
            say(.agent, "Here’s your Chief of Staff at work: it keeps the team’s threads moving, even with your laptop closed. The tour shows a day with it.",
                attachments: [.image(Self.picture("tour")), .video(video ?? URL(string: Self.tour)!, title: "A day with Happy"),
                              .link(URL(string: "https://happy.engineering/docs")!, title: "How Happy works")])
            set(.waiting, .options([.init(id: "next", label: "Got it")]))
        case .youtube:
            say(.user, "Show me something")
            say(.agent, "Here’s a short film made with open tools, played by YouTube right here.",
                attachments: [.recording(URL(string: "https://www.youtube.com/watch?v=aqz-KE-bpKQ")!, title: "Big Buck Bunny"),
                              .link(URL(string: "https://happy.engineering/docs")!, title: "How Happy works")])
            set(.waiting, .options([.init(id: "next", label: "Got it")]))
        case .steps:
            say(.user, "Acme")
            say(.agent, "First, your computer.", offers: "computer")
            say(.agent, "Then AI for your agents.", offers: "inference")
            say(.agent, "Add a card to claim your free credit.", offers: "paymentMethod")
            say(.agent, "Or add credit now.", offers: "payment")
            set(.waiting, .step(id: "payment", focus: nil))
        case .youtubeGone:
            say(.user, "Show me something")
            say(.agent, "This one has been taken down.", attachments: [.recording(URL(string: "https://youtu.be/zzzzzzzzzz0")!, title: "Gone")])
            set(.waiting, .options([.init(id: "next", label: "Got it")]))
        case .avatar:
            say(.user, "Acme")
            say(.agent, "What should we call your Chief of Staff?")
            say(.user, "Juno", replyTo: "m2")
            say(.agent, "Here are three faces for **Juno**. Pick one, or ask me for more.")
            set(.waiting, .options([
                .init(id: "calm", label: "Calm", image: Self.picture("calm")), .init(id: "bold", label: "Bold", image: Self.picture("bold")),
                .init(id: "warm", label: "Warm", image: Self.picture("warm")), .init(id: "again", label: "Try again"),
            ], placeholder: "Or describe one"))
        case .terms:
            say(.user, "Acme")
            say(.agent, "Nice to meet *Acme*. How many people will use it?")
            say(.user, "2–10 people", option: "small")
            say(.agent, Self.done(named), attachments: Self.terms)
            set(.completable)
        case .completable:
            say(.user, "Acme")
            say(.agent, "Nice to meet *Acme*. How many people will use it?")
            say(.user, "2–10 people", option: "small")
            say(.agent, Self.done(named))
            set(.completable)
        }
    }

    /// A recording on the web, for the tour (any https address will do).
    private static let tour = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4"
    private static let terms: [OnboardingChatAttachment] = [.link(URL(string: "https://happy.engineering/terms")!, title: "Terms of use")]

    private static func done(_ name: String) -> String {
        "All set. Your server is **@\(name)**, with:\n\n- a shared feed for your team\n- agents that keep working with your laptop closed\n\nRead more in the [guide](https://happy.engineering/docs). Tap Complete to open it."
    }

    private func answer(_ reply: OnboardingChatReply) async {
        try? await Task.sleep(for: .milliseconds(1800))
        switch reply {
        case .text(let text):
            say(.agent, "Nice to meet *\(text)*. How many people will use it?")
            set(.waiting, Self.sizes)
        case .option, .options:
            say(.agent, Self.done(named), attachments: scene.v2 ? Self.terms : [])
            set(.completable)
        }
    }
}
#endif
