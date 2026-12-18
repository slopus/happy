/// One walk per connection. See docs/onboarding-flow.md and its shared traces.
public struct OnboardingFlow: Equatable, Sendable {
    public enum Top: String, Sendable { case home, walk, other }
    public enum Screen: Equatable, Sendable { case away, walking, finishing(Int), landing(String) }
    public enum Event: Sendable {
        /// `resumed`: this phone left a walk under way here (`OnboardingCache.walking`),
        /// so home is covered before the gates are read.
        case opened(joined: Bool = false, profiled: Bool = false, resumed: Bool = false, setup: ChatSetup? = nil)
        case read(Onboarding), shown(Top), leave(String), exit
        case completed(Int, String?), landed, settled
    }
    public struct Complete: Sendable { public let ticket: Int }

    public private(set) var onboarding: Onboarding?
    public private(set) var screen = Screen.away
    public private(set) var passed: Set<String> = []
    public private(set) var pinned: String?
    public private(set) var top = Top.other
    public private(set) var covered = false
    /// Closed with ✕ while a step blocks: home stays until the server is opened again.
    public private(set) var closed = false
    private var later = false
    private var joined = false
    public private(set) var connectChatGPT = false
    private var suggested: ChatSetup?
    private var tickets = 0

    public init(onboarding: Onboarding? = nil) { self.onboarding = onboarding }
    public var plan: OnboardingPlan? { onboarding.map { OnboardingPlan($0, passed: passed, pinned: pinned) } }

    /// Whether a walk is under way, for the next launch to cover home:
    /// true while a step or its completion shows, false once it has landed
    /// or the gates read leave nothing to walk, nil while that isn't known.
    public var walks: Bool? {
        switch screen {
        case .walking, .finishing: return true
        case .landing: return false
        case .away: return onboarding != nil && plan?.current == nil ? false : nil
        }
    }

    @discardableResult
    public mutating func step(_ event: Event) -> Complete? {
        switch event {
        case .opened(let join, let profiled, let resumed, let setup):
            if let setup { suggested = setup }
            joined = joined || join
            if profiled { passed.insert("profile") }
            closed = false
            covered = joined || plan.map { $0.current != nil && (!later || $0.blocked) } ?? resumed
        case .read(let answer):
            onboarding = answer
            if let handoff = answer.desktopHandoff, handoff.state != .none { suggested = nil }
            // A handoff can end or be revoked while the wait is visible.
            // The synthetic gate was never a server step to leave or skip.
            if answer.desktopHandoff?.waiting == true { passed.remove(Onboarding.computerGate) }
            if answer.desktopHandoff != nil, !answer.canFinishOnPhone, case .finishing = screen {
                // Another session finished or took over while a POST was
                // in flight. Its late landing no longer belongs here.
                screen = .away; pinned = nil; covered = false; joined = false
            }
        case .shown(let top): self.top = top
        case .leave(let gate):
            guard screen == .walking, pinned == gate else { return nil }
            if let handoff = onboarding?.desktopHandoff {
                guard handoff.state == .none, gate != Onboarding.computerGate || !handoff.required else { return nil }
            }
            connectChatGPT = false
            passed.insert(gate)
            pinned = nil
            return settle(last: gate)
        case .exit:
            guard screen == .walking else { return nil }
            closed = plan?.blocked == true
            screen = .away; pinned = nil; later = true; joined = false; covered = false
            return nil
        case .completed(let ticket, let agent):
            guard screen == .finishing(ticket) else { return nil }
            screen = agent.map(Screen.landing) ?? .away
            joined = false
            pinned = nil
            covered = covered && agent != nil
        case .landed:
            if case .landing = screen { screen = .away }
            return nil
        case .settled:
            if case .finishing = screen, pinned == nil { return nil }
            covered = false
            return nil
        }
        return settle(last: pinned)
    }

    private mutating func settle(last: String?) -> Complete? {
        guard screen == .walking || (screen == .away && top != .other), let plan else { return nil }
        if let gate = plan.current {
            if screen == .away && (closed || later && !plan.blocked) { covered = false }
            else {
                // The first pin alone can change. Leaving it returns to the original gate order.
                let early = suggested?.gate
                let target = plan.gates.first { $0.id == early && !passed.contains($0.id) && $0.canComplete && $0.status == .open }
                let mayChoose = pinned == nil && gate.kind != .profile && onboarding?.desktopHandoff?.waiting != true
                if pinned == nil { connectChatGPT = mayChoose && suggested == .chatgpt && target != nil }
                screen = .walking
                pinned = (mayChoose ? target : nil)?.id ?? gate.id
                if gate.kind != .profile { suggested = nil }
            }
            return nil
        }
        suggested = nil
        connectChatGPT = false
        if onboarding?.recoverPair == true {
            screen = .away; pinned = nil; covered = false; joined = false
            guard tickets == 0 else { return nil }
            tickets += 1
            return Complete(ticket: tickets)
        }
        if let onboarding, onboarding.desktopHandoff != nil,
           !onboarding.canFinishOnPhone || (onboarding.finished && screen == .away) {
            // A server-owned completion must never produce a phone POST,
            // even on a join, after Open anyway, or on a repeated read.
            screen = .away; pinned = nil; covered = false; joined = false
            return nil
        }
        if !plan.legacy && (joined || screen == .walking) {
            screen = .finishing(tickets + 1)
            pinned = last
        } else {
            screen = .away
            pinned = nil
            covered = false
            joined = false
            // Only off-platform steps left. Complete quietly once, even on refusal.
            guard !plan.legacy, tickets == 0, onboarding?.finished == false else { return nil }
        }
        tickets += 1
        return Complete(ticket: tickets)
    }
}
