/// One walk per connection. See docs/onboarding-flow.md and its shared traces.
public struct OnboardingFlow: Equatable, Sendable {
    public enum Top: String, Sendable { case home, walk, other }
    public enum Screen: Equatable, Sendable { case away, walking, finishing(Int), landing(String), leaving }
    public enum Event: Sendable {
        case opened(joined: Bool = false, profiled: Bool = false)
        case read(Onboarding), shown(Top), leave(String), back, exit
        case completed(Int, String?), landed, settled
    }
    public struct Complete: Sendable { public let ticket: Int }

    public private(set) var onboarding: Onboarding?
    public private(set) var screen = Screen.away
    public private(set) var passed: Set<String> = []
    public private(set) var pinned: String?
    public private(set) var top = Top.other
    public private(set) var covered = false
    private var later = false
    private var joined = false
    private var tickets = 0

    public init(onboarding: Onboarding? = nil) { self.onboarding = onboarding }
    public var plan: OnboardingPlan? { onboarding.map { OnboardingPlan($0, passed: passed, pinned: pinned) } }

    @discardableResult
    public mutating func step(_ event: Event) -> Complete? {
        switch event {
        case .opened(let join, let profiled):
            joined = joined || join
            if profiled { passed.insert("profile") }
            if screen == .leaving { screen = .away; pinned = nil }
            covered = joined || plan.map { $0.current != nil && (!later || $0.blocked) } == true
        case .read(let answer): onboarding = answer
        case .shown(let top): self.top = top
        case .leave(let gate):
            guard screen == .walking, pinned == gate else { return nil }
            passed.insert(gate)
            pinned = nil
            return settle(last: gate)
        case .back, .exit:
            guard screen == .walking else { return nil }
            if case .back = event, let previous = plan?.previous { pinned = previous }
            else if plan?.blocked == true { screen = .leaving }
            else { screen = .away; pinned = nil; later = true; joined = false; covered = false }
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
            if screen == .away && later && !plan.blocked { covered = false }
            else { screen = .walking; pinned = gate.id }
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
