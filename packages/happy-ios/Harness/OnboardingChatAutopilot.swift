#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyLayout
import UIKit

/// `-chatAuto`: the person's side of a recorded onboarding chat, played
/// through the screen's own controls (an option's pill, the text bar, a
/// card's actions, the theme picker), as a finger would. It says `TOUR SHOT
/// <NN-name>` and holds still at each moment for a screenshot, and `TOUR
/// HOLD` with how far anything above moved when an answer was given or a
/// card changed phase (0 is none).
extension WaitlistHarness {
    private func views<V: UIView>(_ type: V.Type, in view: UIView?) -> [V] {
        guard let view, !view.isHidden, view.alpha > 0 else { return [] }
        return (view as? V).map { [$0] } ?? view.subviews.flatMap { views(type, in: $0) }
    }

    /// Where each bubble, card and face of the transcript is in the window, and how big.
    private func rows(in window: UIWindow) -> [String: CGRect] {
        var frames: [String: CGRect] = [:]
        var faces = 0
        func all(_ view: UIView) -> [UIView] { view.isHidden ? [] : [view] + view.subviews.flatMap(all) }
        for view in all(window) {
            guard let id = view.accessibilityIdentifier, view.window != nil else { continue }
            if id.hasPrefix("cloud-chat-agent-") || id.hasPrefix("cloud-chat-user-") || id.hasPrefix("cloud-chat-theme-") || id.hasPrefix("cloud-chat-option-") {
                frames[id] = view.convert(view.bounds, to: window)
            } else if let card = view as? SetupStepCardView, let item = card.card?.item {
                frames["card-" + item] = view.convert(view.bounds, to: window)
            } else if id == "cloud-chat-face" {
                faces += 1
                frames["face-\(faces)"] = view.convert(view.bounds, to: window)
            }
        }
        return frames
    }

    private func shot(_ name: String) async {
        try? await Task.sleep(for: .milliseconds(700))
        print("TOUR SHOT \(name)"); fflush(stdout)
        try? await Task.sleep(for: .milliseconds(1500))
    }

    func autoplay(_ lines: [OnboardingChatScript.Line], window: UIWindow, top: () -> UIViewController?) async {
        func chat() -> CloudOnboardingChatViewController? { top() as? CloudOnboardingChatViewController }
        /// Until the agent's line `index` is the newest and it waits on the person (or offers Complete).
        func settled(_ index: Int) async -> Bool {
            for _ in 0..<300 {
                if let state = chat()?.state, state.items.last?.id == String(index), state.sending == nil,
                   state.status == .waiting || state.status == .completable { return true }
                try? await Task.sleep(for: .milliseconds(100))
            }
            return false
        }
        var frame = 0
        var previous: [String: CGRect]?
        // The faces, the whole way: how far any was from its place beside its turn's first row (the agent's words,
        // its dots or a card) while it could be seen, as drawn at that moment. One that comes in where it belongs,
        // with a fade, and goes only where its row goes, is never anywhere else.
        let travel = Peak()
        let faces = Task { @MainActor [weak self] in
            func upper(_ view: UIView) -> CGFloat? {
                guard let shown = view.layer.presentation() else { return nil }
                return shown.position.y - shown.bounds.height / 2
            }
            while !Task.isCancelled, let self {
                let scroll = self.find("cloud-chat-transcript", in: window)
                let rows = (scroll?.subviews ?? []).filter { view in
                    guard !view.isHidden, (view.layer.presentation()?.opacity ?? 0) > 0.02 || view.alpha > 0 else { return false }
                    let id = view.accessibilityIdentifier ?? ""
                    return id.hasPrefix("cloud-chat-agent-") || id == "cloud-chat-typing" || view is SetupStepCardView
                }.compactMap(upper)
                for face in scroll?.subviews ?? [] where face.accessibilityIdentifier == "cloud-chat-face" {
                    guard let shown = face.layer.presentation(), shown.opacity > 0.02, let at = upper(face) else { continue }
                    // On the screen: where it was first seen is where it is for its first half second (`came`).
                    if let onto = window.layer.presentation() {
                        let y = shown.convert(CGPoint.zero, to: onto).y
                        let id = ObjectIdentifier(face)
                        let now = CACurrentMediaTime()
                        if let first = travel.first[id] {
                            if now - first.at < 0.5 { travel.came = max(travel.came, abs(y - first.y)) }
                        } else {
                            travel.first[id] = (y, now)
                        }
                    }
                    let off = rows.map { abs(at - $0 - OnboardingChatLayout.Metrics.faceTop) }.min() ?? 0
                    travel.value = max(travel.value, off, abs(shown.position.x - face.center.x))
                    travel.seen += 1
                }
                try? await Task.sleep(for: .milliseconds(12))
            }
        }
        defer { faces.cancel() }
        func name(_ what: String) -> String { frame += 1; return String(format: "%02d-%@", frame, what) }
        for (index, line) in lines.enumerated() where line.role == "user" {
            guard await settled(index - 1), let chat = chat() else { return say("auto stuck before \(index)") }
            // Its motion over: the message landed, its options in.
            try? await Task.sleep(for: .milliseconds(900))
            let asked = lines[index - 1]
            // What the agent's words and its next input took: how far what was there went up for them.
            if let previous {
                let now = rows(in: window)
                let moves = previous.filter { !$0.key.hasPrefix("face-") && !$0.key.hasPrefix("cloud-chat-option-") && !$0.key.hasPrefix("cloud-chat-theme-") }
                    .compactMap { key, was in now[key].map { $0.minY - was.minY } }.sorted()
                say("SAID \(index - 1) moved=\(String(format: "%.1f", moves[safe: moves.count / 2] ?? 0))")
            }
            // The lane: the options and the text bar, never one over the other.
            let pills = views(RoundButton.self, in: window).filter { ($0.accessibilityIdentifier ?? "").hasPrefix("cloud-chat-option-") || $0.accessibilityIdentifier == "cloud-chat-theme-pick" }
                .map { $0.convert($0.bounds, to: window) }
            let bar = (chat.text.superview?.alpha ?? 0) > 0.5
            let field = chat.text.convert(chat.text.bounds, to: window)
            let gap = bar ? pills.map(\.maxY).max().map { String(format: "%.1f", field.minY - $0) } : nil
            say("FACE \(index - 1) travel=\(String(format: "%.1f", travel.value)) came=\(String(format: "%.1f", travel.came))")
            travel.value = 0
            travel.came = 0
            say("LANE \(index - 1) options=\(pills.count) bar=\(bar ? 1 : 0) gap=\(gap ?? "-")")
            await shot(name(asked.step.map { "card-\($0)" } ?? (asked.asked?.kind == "theme" ? "themes" : "asked")))
            let before = rows(in: window)
            previous = before
            // The furthest any row was from where it stood, at any moment since: a row that went and came back counts.
            let peak = Peak()
            let watching = Task { @MainActor [weak self] in
                while !Task.isCancelled, let self {
                    let now = self.rows(in: window)
                    for (key, was) in before where !key.hasPrefix("face-") {
                        if let frame = now[key] { peak.value = max(peak.value, abs(frame.minY - was.minY), abs(frame.height - was.height)) }
                    }
                    try? await Task.sleep(for: .milliseconds(25))
                }
            }
            defer { watching.cancel() }
            /// What was on screen keeps its size and its place:
            /// `moved` is how far the transcript as a whole went (0: nothing
            /// moved), `shift` how far any row moved against the others,
            /// `grew` how much any changed size, and `peak` the furthest any
            /// row was from its place at any moment on the way. `dots` says
            /// the agent's dots were in by then, so their coming is counted.
            func hold(_ what: String) {
                let after = rows(in: window)
                let moves = before.filter { !$0.key.hasPrefix("face-") }.compactMap { key, was in after[key].map { (key, $0.minY - was.minY, $0.height - was.height) } }
                let scroll = moves.map(\.1).sorted()[safe: moves.count / 2] ?? 0
                let shift = moves.map { abs($0.1 - scroll) }.max() ?? 0
                let grew = moves.map { abs($0.2) }.max() ?? 0
                func pt(_ value: CGFloat) -> String { String(format: "%.1f", value) }
                // Typing raises the keyboard on the way, which carries the screen: its peak says nothing.
                let most = what == "typed" && !ProcessInfo.processInfo.arguments.contains("-chatNoKeys") ? "-" : pt(peak.value)
                // A typed message is a new row: the transcript rises by that row (a turn's gap and its bubble), and `beyond` is anything more.
                var row = ""
                if what == "typed", let sent = after.first(where: { $0.key.hasPrefix("cloud-chat-user-") && before[$0.key] == nil })?.value {
                    let own = OnboardingChatLayout.Metrics.turnGap + sent.height
                    row = " row=\(pt(own)) beyond=\(pt(abs(scroll) - own))"
                }
                say("HOLD \(what) \(index) moved=\(pt(scroll)) shift=\(pt(shift)) grew=\(pt(grew)) peak=\(most) dots=\(chat.state.typing ? 1 : 0) rows=\(moves.count)\(row) face=\(pt(travel.value)) came=\(pt(travel.came))")
                travel.value = 0
                travel.came = 0
            }
            switch line.kind {
            case "tap" where asked.asked?.kind == "theme":
                guard let picker = views(OnboardingThemePicker.self, in: window).first else { return say("auto: no theme picker") }
                // Two looks tried, the app following each, then the second picked.
                for (id, what) in [("light", "theme-tried"), ("dark", "theme-tried")] {
                    (find("cloud-chat-theme-" + id, in: picker) as? UIControl)?.sendActions(for: .touchUpInside)
                    try? await Task.sleep(for: .milliseconds(700))
                    hold("theme-\(id)")
                    await shot(name(what + "-" + id))
                }
                picker.pick.onTap?()
            case "tap":
                guard let button = views(RoundButton.self, in: window).first(where: { $0.title == line.text }) else { return say("auto: no option \(line.text)") }
                button.onTap?()
            case "typed":
                // `-chatNoKeys`: sent with the keyboard down, so only the chat itself moves anything and every measure counts.
                let keys = !ProcessInfo.processInfo.arguments.contains("-chatNoKeys")
                if keys { chat.text.becomeFirstResponder() }
                try? await Task.sleep(for: .milliseconds(800))
                chat.text.text = line.text
                chat.text.sendActions(for: .editingChanged)
                await shot(name("typed"))
                _ = chat.textFieldShouldReturn(chat.text)
                try? await Task.sleep(for: .milliseconds(300))
                chat.view.endEditing(true)
            case "step":
                guard let card = views(SetupStepCardView.self, in: window).last(where: { $0.card?.step == line.step && $0.card?.open == true }), let offered = card.card else {
                    return say("auto: no open card \(line.step ?? "")")
                }
                if line.outcome == "skipped" {
                    card.onAction?(offered, .skip)
                    try? await Task.sleep(for: .milliseconds(900))
                    hold("skipped")
                    await shot(name("skipped-\(offered.step)"))
                } else {
                    card.onAction?(offered, .primary)
                    try? await Task.sleep(for: .milliseconds(500))
                    hold("working")
                    await shot(name("working-\(offered.step)"))
                    if offered.kind == .computer {
                        for _ in 0..<100 where card.card?.phase != .waiting { try? await Task.sleep(for: .milliseconds(50)) }
                        hold("waiting")
                        print("TOUR SHOT \(name("waiting-\(offered.step)"))"); fflush(stdout)
                    }
                    for _ in 0..<100 where card.card?.open != false { try? await Task.sleep(for: .milliseconds(50)) }
                    try? await Task.sleep(for: .milliseconds(500))
                    hold("done")
                    await shot(name("done-\(offered.step)"))
                }
                continue
            default: continue
            }
            try? await Task.sleep(for: .milliseconds(1100))
            hold(line.kind)
            await shot(name("answered"))
        }
        guard await settled(lines.count - 1) else { return say("auto stuck at the end") }
        try? await Task.sleep(for: .milliseconds(900))
        say("FACE travel=\(String(format: "%.1f", travel.value)) samples=\(travel.seen)")
        await shot(name("complete-offered"))
        (find("cloud-chat-complete", in: window) as? RoundButton)?.onTap?()
        try? await Task.sleep(for: .milliseconds(120))
        print("TOUR SHOT \(name("completing"))"); fflush(stdout)
        for _ in 0..<100 where top() is CloudOnboardingChatViewController || top() is CloudConnectingViewController { try? await Task.sleep(for: .milliseconds(100)) }
        for second in 0..<6 {
            try? await Task.sleep(for: .seconds(1))
            say("LANDED t=\(second) top=\(String(describing: type(of: top() ?? UIViewController())))")
        }
        await shot(name("landed"))
        say("done")
    }

    func find(_ identifier: String, in view: UIView?) -> UIView? {
        guard let view else { return nil }
        if view.accessibilityIdentifier == identifier { return view }
        return view.subviews.lazy.compactMap { self.find(identifier, in: $0) }.first
    }
}

@MainActor private final class Peak {
    var value: CGFloat = 0
    var seen = 0
    var came: CGFloat = 0
    var first: [ObjectIdentifier: (y: CGFloat, at: CFTimeInterval)] = [:]
}

private extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
#endif
