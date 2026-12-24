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
        case profile, mobileApp, notifications, paymentMethod, payment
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
        /// Offered again further down before it came to anything: this card
        /// is the earlier one, and says so. It never turns into a result.
        case continued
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
    /// What a step under way says it waits on now, in its foot
    /// (`Waiting for Sam's MacBook`, then `Connecting Sam's MacBook`); nil: the step's own words.
    public var note: String?
    /// The computer approved here for the step, by name; nil: not known.
    public var subject: String?
    /// The AI step's sign-ins found on the person's computers, each a tap
    /// from imported. Only ever added to while the card shows: one
    /// imported stays, saying so, so the card never shrinks.
    public var found: [FoundSignIn] = []
    /// What the step's one tap pays (Add credit's top-up); nil: nothing.
    public var price: Money?
    /// The agent's own words for it (`offers_copy`), each over the app's own.
    public var custom: StepCopy?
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
        case ("profile", _): .profile
        case ("mobileApp", _): .mobileApp
        case ("notifications", _): .notifications
        case ("paymentMethod", _): .paymentMethod
        case ("payment", _): .payment
        default: .other(step)
        }
    }

    /// The AI provider the person named (`offers_focus` `claude` or
    /// `chatgpt`), as its found sign-ins name the service; nil for no
    /// focus, one this build doesn't know, or another step.
    public var focusService: String? {
        guard step == "inference" else { return nil }
        return switch focus {
        case "claude": "Claude"
        case "chatgpt": "ChatGPT"
        default: nil
        }
    }

    /// The find the AI step's primary action imports: the first of the
    /// named provider's (`focusService`), as Desktop puts it first. Nil:
    /// the primary signs in.
    public var lead: FoundSignIn? {
        guard let service = focusService else { return nil }
        return found.first { $0.found.service == service }
    }

    /// The finds listed a row each: all but the primary's own.
    public var listed: [FoundSignIn] {
        guard let lead else { return found }
        return found.filter { $0.id != lead.id }
    }

    /// Still the person's to do or skip.
    public var open: Bool { phase == .pending || phase == .working || phase == .waiting }

    /// The step's instructions are written in the agent's own message: no
    /// card under it, only its actions. None is now: the computer's step is
    /// a card handing off to the computer, its steps on the screen it opens.
    public var instructsInMessage: Bool { false }
}

/// An AI sign-in or key found on one of the person's computers, on the AI
/// step's card, and how importing it goes.
public struct FoundSignIn: Equatable, Sendable, Identifiable {
    public enum State: Equatable, Sendable {
        case available
        /// Asked for; the computer is importing it.
        case importing
        case imported
        /// The computer couldn't import it, or it didn't pass its check: tap to try again.
        case failed
    }

    public var found: OnboardingGate.Found
    public var state: State
    public var id: String { found.id }

    public init(_ found: OnboardingGate.Found, state: State = .available) { self.found = found; self.state = state }

    /// The rows a card shows now: those it showed (`kept`), in their order,
    /// then what the server lists now (`now`) that is new; each as its
    /// import goes (`imports`, by `id`), else available. A row the server
    /// no longer lists stays, as it was: imported, or imported elsewhere.
    public static func merge(kept: [FoundSignIn], now: [OnboardingGate.Found], imports: [String: State]) -> [FoundSignIn] {
        var rows = kept
        for found in now where !rows.contains(where: { $0.id == found.id }) { rows.append(FoundSignIn(found)) }
        for index in rows.indices { rows[index].state = imports[rows[index].id] ?? rows[index].state }
        return rows
    }
}

/// A step as the server the person is setting up observes it now, between
/// the chat's reads: what the phone itself started, and what another device
/// finished before the chat said so.
public struct SetupStepLive: Equatable, Sendable {
    public var phase: SetupStepCard.Phase
    public var required: Bool
    /// What it waits on now, said in its card's foot (`SetupStepCard.note`).
    public var note: String?
    /// The computer approved for it here, by name (`SetupStepCard.subject`).
    public var subject: String?
    /// The AI step's finds (`SetupStepCard.found`).
    public var found: [FoundSignIn] = []
    /// What the step's tap pays (`SetupStepCard.price`).
    public var price: Money?
    public init(phase: SetupStepCard.Phase = .pending, required: Bool = false, note: String? = nil, found: [FoundSignIn] = [], price: Money? = nil) {
        self.phase = phase; self.required = required; self.note = note; self.found = found; self.price = price
    }
}

/// Which setup gates the server has settled (done or skipped), as the phone
/// last saw them on its connection to that server. The chat's server works
/// the steps out only when a read starts and on each send, so a gate that
/// settles while a read waits has the chat read again (`OnboardingChat.readAgain`):
/// once for each change, on no timer.
public struct SettledGates: Equatable, Sendable {
    /// By gate (or `plugins:<id>`): true where it was skipped. Nil until the server was first heard.
    private var known: [String: Bool]?

    public init() {}

    /// Takes what the server says now (`live`). True when a gate settled,
    /// or one that was settled no longer is, since the last time: the chat
    /// reads again. What the phone itself is doing (working, waiting) is no
    /// change of a gate. What it first says is where the watch starts: a
    /// change only if the step the chat waits on (`awaited`, by gate and by
    /// `gate:focus`) is settled already, which the chat's read, begun
    /// before the phone was connected, may have missed.
    public mutating func take(_ live: [String: SetupStepLive], awaited: [String] = []) -> Bool {
        var settled: [String: Bool] = [:]
        for (key, step) in live {
            switch step.phase {
            case .done: settled[key] = false
            case .skipped: settled[key] = true
            default: break
            }
        }
        defer { known = settled }
        guard let known else { return awaited.contains { settled[$0] != nil } }
        return known != settled
    }
}

extension OnboardingChatState {
    /// The cards of the transcript, by the agent item each belongs to.
    ///
    /// A card follows what comes after it for its step: the chat's own
    /// item for the step (`step`) settles it with what the step came to.
    /// The step offered again before that (the person asked something in
    /// between) leaves the earlier card `continued`, for good: one card of
    /// a step is live at a time, the newest, and only it follows `live`
    /// (what the server observes) and shows the result. No card changes
    /// size for any of it.
    public func setupCards(live: [String: SetupStepLive] = [:], acts: Bool = true) -> [String: SetupStepCard] {
        var cards: [String: SetupStepCard] = [:]
        for (index, item) in items.enumerated() where item.role == .agent {
            guard let step = item.offersStep else { continue }
            // A card narrowed to one plugin follows that plugin, else its gate.
            let known = (step == "plugins" ? item.offersFocus.flatMap { live[step + ":" + $0] } : nil) ?? live[step]
            var phase = known?.phase ?? .pending
            // The step offered again after it was skipped (the AI step, notifications): the server opens its gate
            // again as it serves this card, so a skip still heard belongs to the earlier card, not this one.
            if phase == .skipped, item.id == awaiting, items[..<index].contains(where: { $0.role == .agent && $0.offersStep == step }) { phase = .pending }
            var card = SetupStepCard(item: item.id, step: step, focus: item.offersFocus, phase: phase, required: known?.required ?? false, acts: acts)
            card.note = known?.note
            card.subject = known?.subject
            card.found = known?.found ?? []
            card.price = known?.price
            card.custom = item.offersCopy
            // What comes first after it: the step's result, or the step offered again.
            let next = items[(index + 1)...].first { ($0.role == .user && $0.step?.id == step) || ($0.role == .agent && $0.offersStep == step) }
            if let next, next.role == .agent {
                card.phase = .continued
            } else if let outcome = next?.step?.outcome {
                card.phase = outcome == .skipped ? .skipped : .done(next?.text ?? "")
            }
            // Only one card or form is live, the one the agent waits on: a later one of any step or kind
            // supersedes this, which goes on below (Steve, 2026-12-21).
            if card.phase == .pending || card.phase == .working, let awaiting, awaiting != item.id,
               items[(index + 1)...].contains(where: { $0.id == awaiting }) {
                card.phase = .continued
            }
            cards[item.id] = card
        }
        return cards
    }

    /// The server answers presence itself. Notification consent alone
    /// cannot answer its card: the phone must hear from iOS first.
    public func installedCard(live: [String: SetupStepLive]) -> SetupStepCard? {
        guard sending == nil, problem == nil, !signedOut, let awaiting, let step = awaitedStep,
              let card = setupCards(live: live)[awaiting], card.step == step.id,
              case .done = card.phase else { return nil }
        switch card.kind {
        case .computer, .mobileApp, .notifications: return nil
        default: return card
        }
    }

    /// Arm the stall recovery timer only while the person has no usable
    /// input. A read error already has its own retry action.
    public var waitingWithoutAction: Bool {
        guard sending == nil, problem == nil, !signedOut else { return false }
        guard status == .waiting else { return typing }
        guard !textShown else { return false }
        switch shownInput {
        case .none: return true
        case .step(let id, let focus):
            if case .other = SetupStepCard(item: "", step: id, focus: focus).kind { return true }
            return false
        default: return false
        }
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
    /// Import the AI step's find with this ID (`FoundSignIn.id`).
    case use(String)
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
            switch gate.kind {
            case .inference(let inference): live[gate.id]?.found = inference.found.map { FoundSignIn($0) }
            case .payment(let payment): live[gate.id]?.price = Money(minor: payment.initial, currency: payment.currency)
            default: break
            }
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
