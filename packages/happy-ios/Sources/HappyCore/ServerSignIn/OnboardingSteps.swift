import Foundation

// The onboarding chat's setup steps (happy-cluster docs/onboarding-chat.md,
// "Setup steps"): an agent item may offer one onboarding gate's card. The
// card stays with that item for good and turns into its finished state
// where it is; the chat's own item saying what the step came to is never a
// bubble of its own.

/// One setup step's card under the agent item that offered it.
public struct SetupStepCard: Equatable, Sendable, Identifiable {
    public enum Kind: Equatable, Sendable {
        case computer, inference, github, gitlab, plugins, teammates
        /// A gate this build has no card for: named, and skippable.
        case other(String)
    }

    /// Where the step stands. Every phase draws in the same frame.
    public enum Phase: Equatable, Sendable {
        case pending
        /// The person started it: the browser is open, the link is being made.
        case working
        /// The person did their part (approved the computer's sign-in): the
        /// step is done when the server sees the rest.
        case waiting
        /// Finished, with what it came to (`Connected GitHub (sam)`).
        case done(String)
        case skipped
    }

    /// The agent item it belongs to.
    public var item: String
    /// The gate's ID, as `/v0/onboarding` names it.
    public var step: String
    public var focus: String?
    public var phase: Phase
    /// A required step has no Skip.
    public var required: Bool
    /// Something here can do the step; false, its actions show dimmed.
    public var acts = true
    public var id: String { item }

    public init(item: String, step: String, focus: String? = nil, phase: Phase = .pending, required: Bool = false, acts: Bool = true) {
        self.item = item; self.step = step; self.focus = focus; self.phase = phase; self.required = required; self.acts = acts
    }

    public var kind: Kind {
        switch (step, focus) {
        case ("computer", _): .computer
        case ("inference", _): .inference
        case ("plugins", "github"): .github
        case ("plugins", "gitlab"): .gitlab
        case ("plugins", _): .plugins
        case ("teammates", _): .teammates
        default: .other(step)
        }
    }

    /// Still the person's to do or skip.
    public var open: Bool { phase == .pending || phase == .working || phase == .waiting }
}

/// A step as the server the person is setting up observes it now, between
/// the chat's reads: what the phone itself started, and what another device
/// finished before the chat said so.
public struct SetupStepLive: Equatable, Sendable {
    public var phase: SetupStepCard.Phase
    public var required: Bool
    public init(phase: SetupStepCard.Phase = .pending, required: Bool = false) { self.phase = phase; self.required = required }
}

extension OnboardingChatState {
    /// The cards of the transcript, by the agent item each belongs to.
    ///
    /// A card's phase is its step's, not its message's: the chat's own item
    /// for the step (`step`, after the card) settles it, and until then
    /// `live` says what the server observes. So a step offered twice (the
    /// person asked something in between) shows the same on both cards, and
    /// neither changes size.
    public func setupCards(live: [String: SetupStepLive] = [:], acts: Bool = true) -> [String: SetupStepCard] {
        var cards: [String: SetupStepCard] = [:]
        for (index, item) in items.enumerated() where item.role == .agent {
            guard let step = item.offersStep else { continue }
            // A card narrowed to one plugin follows that plugin, else its gate.
            let known = item.offersFocus.flatMap { live[step + ":" + $0] } ?? live[step]
            var card = SetupStepCard(item: item.id, step: step, focus: item.offersFocus, phase: known?.phase ?? .pending, required: known?.required ?? false, acts: acts)
            if let result = items[(index + 1)...].first(where: { $0.role == .user && $0.step?.id == step }), let outcome = result.step?.outcome {
                card.phase = outcome == .skipped ? .skipped : .done(result.text)
            }
            cards[item.id] = card
        }
        return cards
    }

    /// The step the agent waits on now, if its input is a step's card.
    public var awaitedStep: (id: String, focus: String?)? {
        guard status == .waiting, case .step(let id, let focus) = input else { return nil }
        return (id, focus)
    }
}

/// What a card's controls ask for.
public enum SetupStepAction: Equatable, Sendable {
    /// The step's own action: scan, sign in, connect, share.
    case primary
    /// The other ways to do it (the AI step's other providers).
    case more
    case skip
    /// Stop what `primary` started.
    case cancel
}

extension Onboarding {
    /// Each gate as a setup step stands now: done or skipped as the server
    /// says, working where the person started it on this phone (`started`,
    /// by gate ID), else pending. A `plugins` gate also says each of its
    /// plugins, as `plugins:<id>`, done once that plugin is active.
    public func setupLive(started: Set<String> = [], waiting: Set<String> = []) -> [String: SetupStepLive] {
        var live: [String: SetupStepLive] = [:]
        for gate in gates {
            let required = gate.requirement == .required
            let open: SetupStepCard.Phase = waiting.contains(gate.id) ? .waiting : started.contains(gate.id) ? .working : .pending
            let phase: SetupStepCard.Phase = switch gate.status {
            case .done: .done("")
            case .skipped: .skipped
            default: open
            }
            live[gate.id] = SetupStepLive(phase: phase, required: required)
            if case .plugins(let plugins) = gate.kind {
                for plugin in plugins.plugins {
                    let key = gate.id + ":" + plugin.id
                    let one: SetupStepCard.Phase = plugin.active ? .done("") : gate.status == .skipped ? .skipped : started.contains(key) ? .working : .pending
                    live[key] = SetupStepLive(phase: one, required: required)
                }
            }
        }
        return live
    }
}
