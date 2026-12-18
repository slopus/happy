#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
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
            if id.hasPrefix("cloud-chat-agent-") || id.hasPrefix("cloud-chat-user-") || id.hasPrefix("cloud-chat-theme-") {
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
        func name(_ what: String) -> String { frame += 1; return String(format: "%02d-%@", frame, what) }
        for (index, line) in lines.enumerated() where line.role == "user" {
            guard await settled(index - 1), let chat = chat() else { return say("auto stuck before \(index)") }
            // Its motion over: the message landed, its options in.
            try? await Task.sleep(for: .milliseconds(900))
            let asked = lines[index - 1]
            await shot(name(asked.step.map { "card-\($0)" } ?? (asked.asked?.kind == "theme" ? "themes" : "asked")))
            let before = rows(in: window)
            /// What was on screen keeps its size and its place among the rest:
            /// `shift` is how far any row moved against the others and `grew`
            /// how much any changed size (both 0 when nothing jumped);
            /// `scroll` is how far the transcript as a whole went up for what came in under it.
            func hold(_ what: String) {
                let after = rows(in: window)
                let moves = before.filter { !$0.key.hasPrefix("face-") }.compactMap { key, was in after[key].map { (key, $0.minY - was.minY, $0.height - was.height) } }
                let scroll = moves.map(\.1).sorted()[safe: moves.count / 2] ?? 0
                let shift = moves.map { abs($0.1 - scroll) }.max() ?? 0
                let grew = moves.map { abs($0.2) }.max() ?? 0
                say("HOLD \(what) \(index) shift=\(String(format: "%.1f", shift)) grew=\(String(format: "%.1f", grew)) scroll=\(String(format: "%.1f", scroll)) rows=\(moves.count)")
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
                chat.text.becomeFirstResponder()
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

private extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
#endif
