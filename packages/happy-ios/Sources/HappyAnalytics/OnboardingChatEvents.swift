import Foundation
import HappyCore

// Happy Cloud's onboarding chat, step by step: what it asked, how the
// person answered, what didn't go through, and Complete. The chat's screen
// tells the report what it shows; the report says each thing once.

/// One opening of the onboarding chat: which prompts it showed and when,
/// when the person tapped, and which failures are on screen. In memory
/// only, only while analytics is on, and gone with the screen. It reads the
/// chat's own state and sends closed words and counts of it, never a word
/// the agent or the person wrote.
@MainActor
public final class OnboardingChatReport {
    private struct Prompt {
        var words: AnalyticsEvent.ChatPromptWords
        var options: [String]
        var index: Int
        var shown: Date
    }

    private let analytics: Analytics
    private var generation: Int
    /// By the agent item that asked.
    private var prompts: [String: Prompt] = [:]
    /// The person's latest answer to each item, as they tapped it, and when each card's step was seen finished.
    private var taps: [String: Date] = [:]
    private var finishes: [String: Date] = [:]
    /// The chat's first request, for the first prompt's wait.
    private var asked: Date?
    /// When the person gave the last answer the server took: their tap, not the server's word.
    private var accepted: Date?
    private var takenNumber = 0
    private var arrived: Date?
    private var failing: Set<AnalyticsEvent.ChatAction> = []
    private var completed = false
    private var avatar: InterviewAvatar?
    /// Read once per opening: the phone connects to the chat's server
    /// partway, which must not turn a first launch into one more account.
    private var openedSurface: AnalyticsEvent.OnboardingSurface?

    public init(analytics: Analytics = .shared) {
        self.analytics = analytics
        generation = analytics.generation
    }

    /// Recording now; what was kept before an opt-out is dropped.
    private func records() -> Bool {
        if generation != analytics.generation {
            generation = analytics.generation
            prompts = [:]; taps = [:]; finishes = [:]; asked = nil; accepted = nil; arrived = nil; failing = []; openedSurface = nil
        }
        return analytics.isRecording
    }

    /// The chat is read for the first time.
    public func opened() {
        guard records(), asked == nil, prompts.isEmpty else { return }
        asked = analytics.now()
        _ = surface
    }

    /// The chat's first page came: `onboarding_step_viewed`, `interview`.
    public func arrived(on screen: AnyObject, avatar: InterviewAvatar?) {
        self.avatar = avatar
        analytics.onboardingStepViewed(.interview, on: screen, avatar: avatar)
        guard records() else { return }
        arrived = analytics.now()
    }

    /// The person answered `item` now: when, for its answer once the server takes it.
    public func tapped(_ item: String?) {
        guard records(), let item else { return }
        taps[item] = analytics.now()
    }

    /// The step on `item`'s card was seen finished here: when, the first time.
    public func finished(_ item: String) {
        guard records(), finishes[item] == nil else { return }
        finishes[item] = analytics.now()
    }

    /// The chat as it stands. `inFront`: on screen with nothing over it, so
    /// a new prompt or failure was seen now. `finishedHere`: whether the
    /// step on an item's card was finished on this phone. `connecting`: the
    /// sign-in the cards need failed, until it goes through, and why.
    /// `stalled`: the app says the agent has kept them waiting.
    /// `asksComplete`: the Complete button is the person's to press.
    public func follow(_ state: OnboardingChatState, inFront: Bool, asksComplete: Bool, finishedHere: (String) -> Bool,
                       connecting: AnalyticsEvent.ErrorCode?, stalled: Bool) {
        if let face = state.avatar { avatar = face }
        answered(state, finishedHere: finishedHere)
        guard records() else { return }
        if inFront {
            analytics.returned(to: .interview)
            shown(state, asksComplete: asksComplete)
        }
        failed(state, inFront: inFront, connecting: connecting, stalled: stalled)
    }

    // MARK: Prompts

    private func shown(_ state: OnboardingChatState, asksComplete: Bool) {
        let item: String, words: AnalyticsEvent.ChatPromptWords
        if state.completable {
            guard asksComplete, let last = state.items.last(where: { $0.role == .agent })?.id else { return }
            (item, words) = ("complete:" + last, .init(.complete))
        } else {
            guard state.shownInput != .none, let awaiting = state.awaiting, let asks = Self.words(state) else { return }
            (item, words) = (awaiting, asks)
        }
        guard prompts[item] == nil else { return }
        let now = analytics.now()
        let since = accepted ?? (prompts.isEmpty ? asked : nil)
        let options: [String] = if case .options(let list, _, _) = state.input { list.map(\.id) } else { [] }
        let prompt = Prompt(words: words, options: options, index: prompts.count + 1, shown: now)
        prompts[item] = prompt
        send(.onboardingChatPromptShown(.init(words, index: prompt.index, wait: since.map { Self.bucket(from: $0, to: now) }, surface: surface, avatar: avatar)))
    }

    /// What the chat asks now, whether or not its input shows; nil when it asks nothing.
    private static func words(_ state: OnboardingChatState) -> AnalyticsEvent.ChatPromptWords? {
        if state.completable { return .init(.complete) }
        guard state.status == .waiting, state.awaiting != nil else { return nil }
        let topic = state.topic.map(AnalyticsEvent.ChatTopic.init(wire:))
        switch state.input {
        case .none: return nil
        case .text: return .init(.text, topic: topic)
        case .options(let options, _, let multiple):
            return .init(.options, topic: topic, optionCount: options.count, isMultiple: multiple, hasText: state.textOpen)
        case .step(let id, let focus):
            return .init(.step, step: .init(id: id), focus: focus.flatMap(AnalyticsEvent.ChatFocus.init(rawValue:)))
        case .theme: return .init(.theme, topic: topic)
        }
    }

    // MARK: Answers

    private func answered(_ state: OnboardingChatState, finishedHere: (String) -> Bool) {
        guard let taken = state.taken, taken.number != takenNumber else { return }
        takenNumber = taken.number
        guard records() else { return }
        let item = taken.answer.replyTo
        if let given = taken.answer.reply.isInstalled ? finishes[item] : taps[item] { accepted = given }
        // One kept from before the app quit answers a prompt this opening never showed: nothing of it is known.
        guard let prompt = prompts[item] else { return }
        let reply: AnalyticsEvent.ChatReply, at: Date?
        switch taken.answer.reply {
        case .text: (reply, at) = (.text, taps[item])
        case .options(let picked): (reply, at) = (.options(picked: picked.count), taps[item])
        case .installed:
            // A step finished on another device is settled by this app all the same: not the person's answer here.
            guard finishedHere(item) else { return }
            (reply, at) = (.stepDone, finishes[item])
        case .option(let option):
            at = taps[item]
            reply = switch prompt.words.prompt {
            case .step: .stepSkipped
            case .theme: .theme(.init(rawValue: option.id))
            default: .option(.init(option: option.id), index: prompt.options.firstIndex(of: option.id).map { $0 + 1 })
            }
        }
        guard let at else { return }
        answered(prompt, reply, at: at)
    }

    /// The phone's own answer to the notifications card, once iOS has
    /// decided and the server took it (`AgentClient.deliverNotificationAnswer`).
    public func notificationsAnswered(_ answer: OnboardingStepAnswer, at: Date) {
        guard records() else { return }
        accepted = at
        guard let prompt = prompts.values.filter({ $0.words.step == .notifications }).max(by: { $0.index < $1.index }) else { return }
        answered(prompt, answer == .installed ? .stepDone : .stepSkipped, at: at)
    }

    private func answered(_ prompt: Prompt, _ reply: AnalyticsEvent.ChatReply, at: Date) {
        send(.onboardingChatPromptAnswered(.init(prompt.words, reply: reply, index: prompt.index, duration: Self.bucket(from: prompt.shown, to: at),
                                                 surface: surface, avatar: avatar)))
    }

    // MARK: Failures and Complete

    private func failed(_ state: OnboardingChatState, inFront: Bool, connecting: AnalyticsEvent.ErrorCode?, stalled: Bool) {
        var now: [AnalyticsEvent.ChatAction: AnalyticsEvent.ErrorCode?] = [:]
        if let failure = state.failure {
            let action: AnalyticsEvent.ChatAction = switch failure.action {
            case .read: .read
            case .answer: .answer
            case .complete: .complete
            }
            now[action] = .some(.init(failure.cause))
        }
        if let connecting { now[.connect] = .some(connecting) }
        if stalled { now[.agentStalled] = .some(nil) }
        failing.formIntersection(now.keys)
        guard inFront else { return }
        let words = Self.words(state)
        for (action, code) in now where failing.insert(action).inserted {
            send(.onboardingChatFailed(.init(action, code: code, prompt: words?.prompt, step: words?.step, surface: surface, avatar: avatar)))
        }
    }

    /// The server completed the chat after Complete was pressed here
    /// (`here`: or its instructions finished it here). Either way the person
    /// went on: nothing after is leaving the chat.
    public func completed(here: Bool) {
        if here, records(), !completed, let arrived {
            completed = true
            send(.onboardingChatCompleted(duration: Self.bucket(from: arrived, to: analytics.now()), prompts: prompts.count, surface: surface, avatar: avatar))
        }
        analytics.onboardingStepFinished(.interview)
    }

    // MARK: Sending

    private var surface: AnalyticsEvent.OnboardingSurface {
        if let openedSurface { return openedSurface }
        // The step's own once it arrived: never an earlier opening's.
        let read = (arrived == nil ? nil : analytics.stepSurfaces[.interview]) ?? analytics.cloudFlowSurface ?? analytics.surface(.cloudAccount)
        openedSurface = read
        return read
    }

    private func send(_ event: AnalyticsEvent) { analytics.log(event, in: analytics.stepAccounts[.interview] ?? .cloudAccount) }

    private static func bucket(from start: Date, to end: Date) -> AnalyticsEvent.DurationBucket {
        .init(seconds: max(0, end.timeIntervalSince(start)))
    }
}

extension Analytics {
    /// A control on the onboarding chat, or on `card`, one of its setup
    /// cards; `provider`: the vendor it names.
    public func chatControlUsed(_ control: AnalyticsEvent.Control, card: AnalyticsEvent.ChatStep? = nil, target: AnalyticsEvent.Place? = nil,
                                provider: AnalyticsEvent.ProviderKind? = nil) {
        controlUsed(control, on: .step(.interview), target: target, provider: provider, card: card)
    }

    /// A sheet over `step` closed: the step, which never left, is on top
    /// again for the next arrival's `previous_screen`. No new arrival.
    func returned(to step: AnalyticsEvent.OnboardingStep) {
        guard isRecording, stepArrivedAt[step] != nil, shownPlace != .step(step) else { return }
        shownPlace = .step(step)
    }
}

extension AnalyticsEvent.ErrorCode {
    /// Why the chat's server didn't connect, by its error's type and status alone.
    public init(chat error: any Error) { self.init(OnboardingChat.cause(error)) }
}

private extension OnboardingChatReply {
    var isInstalled: Bool { if case .installed = self { true } else { false } }
}
