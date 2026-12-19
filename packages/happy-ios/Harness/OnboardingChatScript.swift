#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import UIKit

/// The onboarding chat's server side, played from a recorded conversation:
/// it answers `GET …/onboarding-chat` and `POST …/messages` with the
/// contract's own JSON (happy-cluster docs/onboarding-chat.md), so the app
/// reads it through the same decoder as the real one. Agent lines offer
/// options or a setup step's card; a step's result is written as the
/// person's item when the step host says its gate finished or was skipped.
///
/// `onboarding-chat-phone.json` is a real-model transcript (Sam, on an
/// iPhone): its agent words, taps, typed message and step results are
/// played exactly. `upTo` starts with that many lines already said, for a
/// screenshot of one moment; `holds` keeps the agent from going on.
actor OnboardingChatScript {
    struct Line: Decodable, Sendable {
        var role: String
        var text: String
        var kind: String
        var options: [String]?
        var step: String?
        var focus: String?
        var outcome: String?
        /// The agent's own call, as the recording kept it: its input's kind and placeholder are read from it.
        var raw: String?
        /// The look a played pick named.
        var optionId: String?

        /// The input the agent asked for, as its call said it.
        private var input: [String: Any]? {
            guard let raw, let calls = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [[String: Any]] else { return nil }
            return calls.first?["input"] as? [String: Any]
        }

        /// `theme`, or a text input's placeholder, as the agent asked.
        var asked: (kind: String, placeholder: String?)? {
            guard let input, let kind = input["kind"] as? String else { return nil }
            return (kind, input["placeholder"] as? String)
        }

        /// The agent's options take words too (`"text": {"placeholder"?}` in its input): the placeholder it gave, "" for none.
        var words: String? { (input?["text"] as? [String: Any]).map { $0["placeholder"] as? String ?? "" } }
    }
    private struct Recording: Decodable { var items: [Line] }

    /// The looks, as the server lists them.
    nonisolated(unsafe) static let looks: [[String: Any]] = [
        ["id": "system", "label": "System"], ["id": "light", "label": "Light"], ["id": "dark", "label": "Dark"],
    ]

    private var lines: [Line]
    /// How many lines are in the transcript.
    private var played: Int
    private let holds: Bool
    private let avatar: String
    private var waiters: [CheckedContinuation<Void, Never>] = []
    private var advancing: Task<Void, Never>?

    /// How long the agent takes to answer.
    private let pace: Double
    /// Every options input takes words too (`-chatTextOpen`), as a server may open any of them.
    private let wordsToo: Bool

    /// A server before the setup steps (`-chatOld`): it says neither `text_open` nor whose face the agent has.
    private let old: Bool

    init(lines: [Line], upTo: Int? = nil, holds: Bool = false, avatar: String = "founder", pace: Double = 1.4, wordsToo: Bool = false, old: Bool = false) {
        self.wordsToo = wordsToo
        self.old = old
        self.lines = lines
        self.pace = pace
        played = min(lines.count, max(0, (upTo ?? -1) + 1))
        self.holds = holds
        self.avatar = avatar
    }

    static func recording(_ name: String) -> [Line] {
        guard let url = Bundle.main.url(forResource: name, withExtension: "json"), let data = try? Data(contentsOf: url),
              let recording = try? JSONDecoder().decode(Recording.self, from: data) else { return [] }
        // The agent's credit call and its result are not the transcript's.
        return recording.items.filter { $0.kind != "tool" && $0.kind != "tool_result" }
    }

    /// One card in one phase, in a short conversation: the agent offers the
    /// step, and for a finished one the chat's item and the agent's next words follow.
    static func card(step: String, focus: String?, phase: String) -> [Line] {
        let offers = Line(role: "agent", text: Self.offer(step, focus), kind: "reply", step: step, focus: focus)
        var lines = [Line(role: "agent", text: "Hi Sam. I’m here to get Happy set up for you, one step at a time.", kind: "reply"),
                     Line(role: "user", text: "Sounds good", kind: "typed"), offers]
        switch phase {
        case "done":
            lines.append(Line(role: "user", text: Self.label(step, focus), kind: "step", step: step, outcome: "done"))
            lines.append(Line(role: "agent", text: "That’s connected. One more thing before you start.", kind: "reply", options: ["Go on", "Not now"]))
        case "skipped":
            lines.append(Line(role: "user", text: "Skipped", kind: "step", step: step, outcome: "skipped"))
            lines.append(Line(role: "agent", text: "Skipped. It’s in Settings whenever you want it.", kind: "reply", options: ["Go on", "Not now"]))
        case "continued":
            // Asked about in between: the step is offered again, and that card is the live one.
            lines.append(Line(role: "user", text: "Can I do this later?", kind: "typed"))
            lines.append(Line(role: "agent", text: "Yes, it stays in Settings. It is still here when you want it.", kind: "reply", step: step, focus: focus))
        default: break
        }
        return lines
    }

    private static func offer(_ step: String, _ focus: String?) -> String {
        switch (step, focus) {
        case ("computer", _): "Happy works best paired with your computer."
        case ("inference", _): "Agents need an AI account to run on. This step is required."
        case ("plugins", "gitlab"): "Connect GitLab here so agents can work with your projects."
        case ("plugins", _): "Connect GitHub here so agents can work with your repositories."
        case ("teammates", _): "You can bring your team in now, or later."
        default: "One more step."
        }
    }

    /// What a finished step came to, as the server labels it.
    static func label(_ step: String, _ focus: String?) -> String {
        switch (step, focus) {
        case ("computer", _): "Paired Sam’s MacBook Pro"
        case ("inference", _): "Signed in with ChatGPT Plus"
        case ("plugins", "gitlab"): "Connected GitLab as sam"
        case ("plugins", _): "Connected GitHub as sam"
        case ("teammates", _): "Invite link shared"
        default: "Done"
        }
    }

    // MARK: The contract

    private var last: Line? { played > 0 ? lines[played - 1] : nil }

    private func item(_ index: Int) -> [String: Any] {
        let line = lines[index]
        var item: [String: Any] = ["id": String(index), "role": line.role, "text": line.text,
                                   "created_at": String(format: "2026-12-18T17:%02d:%02dZ", 30 + index / 4, (index % 4) * 15)]
        if line.role == "user" {
            if let at = lines[..<index].lastIndex(where: { $0.role == "agent" }) {
                item["reply_to"] = String(at)
                if line.kind == "tap", let option = lines[at].options?.firstIndex(of: line.text) { item["option_id"] = "o\(option)" }
                if line.kind == "tap", lines[at].asked?.kind == "theme" { item["option_id"] = line.optionId ?? "dark" }
            }
            if line.kind == "step", let step = line.step { item["step"] = ["id": step, "outcome": line.outcome ?? "done"] }
        } else if let step = line.step {
            item["offers_step"] = step
            if let focus = line.focus { item["offers_focus"] = focus }
        }
        return item
    }

    private func encoded(_ body: [String: Any]) -> Data { (try? JSONSerialization.data(withJSONObject: body)) ?? Data("{}".utf8) }

    private func body(after seen: Int, server json: String) -> [String: Any] {
        let server = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) ?? [String: Any]()
        var status = "working"
        var input: [String: Any] = ["kind": "none"]
        var awaiting: Any = NSNull()
        if let last, last.role == "agent" {
            if last.kind == "complete" {
                status = "completable"
            } else {
                status = "waiting"
                if let options = last.options, !options.isEmpty {
                    input = ["kind": "options", "options": options.enumerated().map { ["id": "o\($0.offset)", "label": $0.element] }]
                    awaiting = String(played - 1)
                } else if let step = last.step {
                    input = ["kind": "step", "step": step]
                    if let focus = last.focus { input["focus"] = focus }
                    awaiting = String(played - 1)
                } else if last.asked?.kind == "theme" {
                    input = ["kind": "theme", "themes": Self.looks]
                    awaiting = String(played - 1)
                } else if last.asked?.kind == "text" {
                    input = ["kind": "text", "placeholder": last.asked?.placeholder ?? NSNull()]
                    awaiting = String(played - 1)
                }
            }
        }
        // Words are taken only where the agent's input offers them: a text input, or one the
        // recording's person typed an answer to (a question under a step's card).
        let typedNext = played < lines.count && lines[played].role == "user" && lines[played].kind == "typed"
        var open = status == "waiting" && !(awaiting is NSNull) && (input["kind"] as? String == "text" || typedNext)
        if status == "waiting", input["kind"] as? String == "options" {
            if let words = last?.words {
                // Options with a text box beside them, as the agent asked.
                input["text"] = words.isEmpty ? [String: Any]() : ["placeholder": words]
                open = true
            } else if wordsToo {
                input["text"] = ["placeholder": "Or say it in your own words"]
                open = true
            } else if open {
                input["text"] = [String: Any]()
            }
        }
        var body: [String: Any] = ["status": status, "items": (min(seen, played)..<played).map(item), "input": input, "awaiting": awaiting,
                                   "server": server, "cursor": String(played)]
        if !old {
            body["avatar"] = avatar
            body["text_open"] = open
        }
        return body
    }

    /// `GET …/onboarding-chat?after&wait`: at once when something is new, else after the wait (a second at most here).
    func read(after cursor: String?, wait: Int, server: String) async -> Data {
        if played == 0, advancing == nil, !holds { advance(after: 1.0) }
        let seen = cursor.flatMap(Int.init) ?? 0
        if seen >= played, wait > 0 {
            let waiter = Task { [weak self] in
                try? await Task.sleep(for: .seconds(1))
                await self?.wake()
            }
            await withCheckedContinuation { waiters.append($0) }
            waiter.cancel()
        }
        return encoded(body(after: seen, server: server))
    }

    /// `POST …/messages`: the person's words or pick. The recording's next
    /// line is theirs, said as they said it; words it didn't record are
    /// taken too, and answered plainly.
    func send(_ message: [String: String], server: String) -> Data {
        var text: String
        var look: String?
        if let option = message["option_id"], let at = lines[..<played].lastIndex(where: { $0.role == "agent" }), lines[at].asked?.kind == "theme" {
            // A look picked: the chat says which, as the server does.
            look = option
            let name = Self.looks.first { $0["id"] as? String == option }?["label"] as? String ?? option
            text = "Picked the \(name) theme"
        } else if let option = message["option_id"], let at = lines[..<played].lastIndex(where: { $0.role == "agent" }),
           let index = Int(option.dropFirst()), let label = lines[at].options?[safe: index] {
            text = label
        } else {
            text = message["text"] ?? ""
        }
        if played < lines.count, lines[played].role == "user", lines[played].kind != "step" {
            lines[played].text = text
            lines[played].optionId = look
        } else {
            let awaited = last
            lines.insert(Line(role: "user", text: text, kind: "typed"), at: played)
            lines.insert(Line(role: "agent", text: "That isn’t covered in what I have here. The step is still open below.", kind: "reply",
                              options: awaited?.options, step: awaited?.step, focus: awaited?.focus), at: played + 1)
        }
        played += 1
        wake()
        advance(after: pace)
        var answer = body(after: played - 1, server: server)
        answer["answer"] = ["reply_to": item(played - 1)["reply_to"] ?? NSNull(), "outcome": "accepted", "item": item(played - 1)] as [String: Any]
        return encoded(answer)
    }

    /// The step's gate finished or was skipped: the chat writes the person's item for them.
    func finish(step: String, focus: String?, skipped: Bool) {
        guard let last, last.role == "agent", last.step == step else { return }
        let text = skipped ? "Skipped" : (played < lines.count && lines[played].kind == "step" && lines[played].outcome != "skipped" ? lines[played].text : Self.label(step, focus))
        let line = Line(role: "user", text: text, kind: "step", step: step, outcome: skipped ? "skipped" : "done")
        if played < lines.count, lines[played].role == "user", lines[played].kind == "step", lines[played].step == step {
            lines[played] = line
        } else {
            lines.insert(line, at: played)
            if played + 1 >= lines.count || lines[played + 1].role != "agent" {
                lines.insert(Line(role: "agent", text: skipped ? "Skipped. It’s in Settings whenever you want it." : "That’s done.", kind: "reply", options: ["Go on"]), at: played + 1)
            }
        }
        played += 1
        wake()
        advance(after: pace)
    }

    /// The label the recording gives the awaited step, for the host to show while it waits on the chat.
    func label(step: String, focus: String?) -> String {
        played < lines.count && lines[played].kind == "step" && lines[played].step == step && lines[played].outcome != "skipped" ? lines[played].text : Self.label(step, focus)
    }

    /// The agent's next line, a moment after the person's.
    private func advance(after seconds: Double) {
        guard !holds else { return }
        advancing?.cancel()
        advancing = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled else { return }
            await self?.speak()
        }
    }

    private func speak() {
        guard played < lines.count, lines[played].role == "agent" else { return }
        played += 1
        wake()
    }

    private func wake() {
        let waiting = waiters
        waiters = []
        waiting.forEach { $0.resume() }
    }
}

/// A real step host, with the played chat told what the gates did: the
/// real chat's server reads the same gates and needs no telling.
@MainActor
final class BridgedStepHost: SetupStepHost {
    private let inner: any SetupStepHost
    private let script: OnboardingChatScript
    private var told: Set<String> = []
    var live: [String: SetupStepLive] { inner.live }
    var changed: (() -> Void)?

    init(_ inner: any SetupStepHost, script: OnboardingChatScript) {
        self.inner = inner
        self.script = script
        inner.changed = { [weak self] in self?.heard() }
    }

    private func heard() {
        changed?()
        for (key, step) in inner.live where !told.contains(key) {
            let skipped: Bool
            switch step.phase {
            case .done: skipped = false
            case .skipped: skipped = true
            default: continue
            }
            told.insert(key)
            let parts = key.split(separator: ":").map(String.init)
            Task { await script.finish(step: parts[0], focus: parts.count > 1 ? parts[1] : nil, skipped: skipped) }
        }
    }

    func perform(_ action: SetupStepAction, on card: SetupStepCard, from screen: UIViewController) { inner.perform(action, on: card, from: screen) }
}

private extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}

/// The setup steps of a played conversation: a tap works for a moment, as
/// the browser or the scanner would, then the step's gate is done and the
/// chat says so. Nothing leaves the phone.
@MainActor
final class ScriptStepHost: SetupStepHost {
    private(set) var live: [String: SetupStepLive]
    var changed: (() -> Void)?
    private let script: OnboardingChatScript
    /// Stays working, for a screenshot of that phase.
    private let holds: Bool
    private var working: [String: Task<Void, Never>] = [:]

    /// `working`: that step's card starts out working, or, with `waits`, waiting on the computer.
    init(script: OnboardingChatScript, working: String? = nil, waits: Bool = false, holds: Bool = false) {
        self.script = script
        self.holds = holds
        live = ["inference": SetupStepLive(required: true)]
        if let working { live[working, default: SetupStepLive()].phase = waits ? .waiting : .working }
    }

    func perform(_ action: SetupStepAction, on card: SetupStepCard, from screen: UIViewController) {
        switch action {
        case .primary: start(card)
        case .more:
            // The other ways to connect AI, as the provider sheet lists them.
            let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
            for way in ["Claude", "An API key", "Happy Inference"] {
                sheet.addAction(UIAlertAction(title: way, style: .default) { [weak self] _ in self?.start(card) })
            }
            sheet.addAction(UIAlertAction(title: Strings.SetupSteps.cancel, style: .cancel))
            screen.present(sheet, animated: true)
        case .skip:
            live[card.step, default: SetupStepLive()].phase = .skipped
            changed?()
            Task { await script.finish(step: card.step, focus: card.focus, skipped: true) }
        case .cancel:
            working[card.step]?.cancel()
            working[card.step] = nil
            live[card.step, default: SetupStepLive()].phase = .pending
            changed?()
        }
    }

    private func start(_ card: SetupStepCard) {
        live[card.step, default: SetupStepLive()].phase = .working
        changed?()
        guard !holds else { return }
        working[card.step] = Task { [weak self, script] in
            try? await Task.sleep(for: .seconds(1.8))
            guard !Task.isCancelled, let self else { return }
            // The computer's sign-in approved on the phone: the card waits for the computer itself.
            if card.kind == .computer {
                live[card.step, default: SetupStepLive()].phase = .waiting
                changed?()
                try? await Task.sleep(for: .seconds(2.6))
                guard !Task.isCancelled else { return }
            }
            let label = await script.label(step: card.step, focus: card.focus)
            live[card.step, default: SetupStepLive()].phase = .done(label)
            changed?()
            await script.finish(step: card.step, focus: card.focus, skipped: false)
        }
    }
}
#endif
