#if (DEBUG || HAPPY_FIXTURES) && canImport(UIKit)
@testable import HappyUI
import UIKit

/// QA only (`-screen agentChat -qaScript keyboard`): the agents' chat lets
/// its keyboard go in each way a person does, with a finger made inside the
/// app (`SyntheticTouch`), so it runs where UI automation can't reach the
/// screen, such as an iPhone Duo's outer display.
///
/// Each round brings the keyboard up from the composer, then lets it go: a
/// slow drag to the bottom, a quick flick, a medium drag let go partway, a
/// drag held a third of the way that brings it back, and a tap away
/// (`endEditing`). Every tick goes to `Documents/qa/<run>-agent-keyboard.csv`:
/// the finger, the keyboard as drawn and as laid out, the card as drawn, its
/// shape and focus, and what the list's keyboard holds. Marks, the
/// keyboard's notifications among them, go to `<run>-agent-script.jsonl`
/// and to the console as `AGENT_KB`.
///
/// Once a keyboard has gone below the window, any later tick of that
/// gesture that draws it back inside is marked `reappeared`: the jump the
/// person sees as the keyboard closes.
@MainActor
final class AgentChatKeyboardScript: NSObject {
    private weak var chat: ChatViewController?
    private let marks: URL?
    private let frames: URL?
    private var rows: [String] = []
    private var timer: DispatchSourceTimer?
    private var finger: Finger?
    private var task: Task<Void, Never>?
    private var gesture = ""
    /// This gesture's keyboard has been drawn below the window.
    private var gone = false
    /// How many ticks of this gesture drew it back, and the highest top.
    private var reappeared = 0
    private var reappearedTop = CGFloat.greatestFiniteMagnitude

    private struct Finger {
        var x: CGFloat
        var from: CGFloat
        var to: CGFloat
        var speed: CGFloat
        var hold: Double
        var start: Double
        var down = false
        var lifted = false
        var y: CGFloat
        var done: CheckedContinuation<Void, Never>?
    }

    init(chat: ChatViewController, run: String) {
        self.chat = chat
        let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?.appendingPathComponent("qa")
        if let directory { try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true) }
        marks = directory?.appendingPathComponent("\(run)-agent-script.jsonl")
        frames = directory?.appendingPathComponent("\(run)-agent-keyboard.csv")
        if let marks { try? Data().write(to: marks) }
        if let frames { try? Data().write(to: frames) }
        super.init()
        rows = ["t,gesture,phase,fingerY,keyboardTop,keyboardModelTop,cardTop,cardHeight,compact,focused,driving,listKeyboard"]
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(deadline: .now(), repeating: .nanoseconds(8_333_333), leeway: .nanoseconds(0))
        timer.setEventHandler { [weak self] in MainActor.assumeIsolated { self?.tick() } }
        timer.resume()
        self.timer = timer
        for name in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardWillHideNotification,
                     UIResponder.keyboardDidHideNotification, UIResponder.keyboardWillShowNotification,
                     UIResponder.keyboardDidShowNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(keyboardNotified(_:)), name: name, object: nil)
        }
        task = Task { [weak self] in await self?.run() }
    }

    @objc private func keyboardNotified(_ notification: Notification) {
        let info = notification.userInfo ?? [:]
        let begin = (info[UIResponder.keyboardFrameBeginUserInfoKey] as? CGRect)?.minY ?? .nan
        let end = (info[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect)?.minY ?? .nan
        let duration = info[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? .nan
        let name = notification.name.rawValue.replacingOccurrences(of: "UIKeyboard", with: "").replacingOccurrences(of: "Notification", with: "")
        mark(String(format: "kb-%@ %@ from=%.1f to=%.1f duration=%.3f", name, gesture, begin, end, duration))
    }

    private func mark(_ event: String) {
        print(String(format: "AGENT_KB %.6f %@", CACurrentMediaTime(), event))
        guard let marks, let handle = try? FileHandle(forWritingTo: marks) else { return }
        _ = try? handle.seekToEnd()
        let line = (try? JSONSerialization.data(withJSONObject: ["t": CACurrentMediaTime(), "event": event])) ?? Data()
        try? handle.write(contentsOf: line + Data("\n".utf8))
        try? handle.close()
    }

    private func sleep(_ seconds: Double) async { try? await Task.sleep(for: .milliseconds(Int(seconds * 1000))) }

    private func run() async {
        await sleep(4)
        guard let chat, let window = chat.view.window else { return mark("no-chat") }
        mark("ready " + SyntheticTouch.diagnostics)
        let height = window.bounds.height
        mark(String(format: "window %.0fx%.0f safe-bottom %.0f", window.bounds.width, height, window.safeAreaInsets.bottom))
        for round in 1...3 {
            for (name, speed, travel, hold) in [("slow", 250.0, nil, 0.3), ("flick", 1500.0, 100.0, 0.0),
                                                ("medium", 800.0, 150.0, 0.0), ("return", 300.0, 80.0, 0.4),
                                                ("tapaway", 0.0, 0.0, 0.0)] as [(String, CGFloat, CGFloat?, Double)] {
                chat.card.focus()
                await sleep(1.5)
                guard let keyboard = HarnessKeyboard.frame(in: window)?.presented, keyboard.minY < height - 100 else { mark("no-keyboard"); continue }
                let cardTop = chat.view.convert(chat.card.frame, to: window).minY
                begin("\(name)\(round)")
                if name == "tapaway" {
                    mark("\(gesture)-endEditing")
                    chat.view.endEditing(true)
                } else {
                    // On the list above the card; under UltraView's controller
                    // the finger takes the keyboard as it reaches the card's top.
                    let start = max(chat.view.safeAreaInsets.top + 60, cardTop - 110)
                    let end = cardTop + (travel ?? (height - 4 - cardTop))
                    let touched = window.hitTest(CGPoint(x: window.bounds.midX, y: start), with: nil).map { NSStringFromClass(type(of: $0)) } ?? "nil"
                    mark(String(format: "%@-down y=%.1f card=%.1f keyboard=%.1f on=%@", gesture, start, cardTop, keyboard.minY, touched))
                    await drag(x: window.bounds.midX, from: start, to: end, speed: speed, hold: hold)
                    mark("\(gesture)-up")
                }
                await sleep(1.4)
                finish()
            }
        }
        chat.view.endEditing(true)
        await sleep(1)
        mark("done")
        flush()
        timer?.cancel()
        timer = nil
    }

    private func begin(_ name: String) {
        gesture = name; gone = false; reappeared = 0; reappearedTop = .greatestFiniteMagnitude
    }

    private func finish() {
        if reappeared > 0 {
            mark(String(format: "%@-reappeared ticks=%d highest=%.1f", gesture, reappeared, reappearedTop))
        } else {
            mark("\(gesture)-clean")
        }
        gesture = ""
        flush()
    }

    private func drag(x: CGFloat, from: CGFloat, to: CGFloat, speed: CGFloat, hold: Double) async {
        await withCheckedContinuation { continuation in
            finger = Finger(x: x, from: from, to: to, speed: speed, hold: hold, start: CACurrentMediaTime(), y: from, done: continuation)
        }
    }

    private func tick() {
        let now = CACurrentMediaTime()
        let window = chat?.view.window
        if var finger {
            if !finger.down { finger.start = now }
            let travel = abs(finger.to - finger.from), moving = travel / finger.speed
            let elapsed = now - finger.start
            let progress = min(1, CGFloat(elapsed) / max(moving, 0.001))
            finger.y = finger.from + (finger.to - finger.from) * progress
            if !finger.down {
                finger.down = true
                SyntheticTouch.send(.began, at: CGPoint(x: finger.x, y: finger.y), in: window)
            } else if elapsed < Double(moving) + finger.hold {
                SyntheticTouch.send(.moved, at: CGPoint(x: finger.x, y: finger.y), in: window)
            } else {
                finger.lifted = true
                SyntheticTouch.send(.ended, at: CGPoint(x: finger.x, y: finger.y), in: window)
            }
            self.finger = finger.lifted ? nil : finger
            if finger.lifted { finger.done?.resume() }
            record(now, phase: finger.lifted ? "up" : "down", fingerY: finger.y)
        } else if !gesture.isEmpty {
            record(now, phase: "after", fingerY: .nan)
        }
    }

    private func record(_ time: Double, phase: String, fingerY: CGFloat) {
        guard let chat, let window = chat.view.window else { return }
        let keyboard = HarnessKeyboard.frame(in: window)
        let bottom = window.bounds.maxY
        if let top = keyboard?.presented.minY {
            if top >= bottom - 1 { gone = true }
            // Drawn back inside the window once it had gone.
            else if gone, top < bottom - 20 {
                reappeared += 1
                reappearedTop = min(reappearedTop, top)
            }
        } else if keyboard == nil, !gesture.isEmpty {
            gone = true
        }
        let shown = chat.card.layer.presentation()?.frame ?? chat.card.frame
        let card = chat.view.convert(shown, to: window)
        let ultra = chat.ultraKeyboard
        rows.append(String(format: "%.6f,%@,%@,%.2f,%.2f,%.2f,%.2f,%.2f,%d,%d,%d,%.2f", time, gesture, phase, fingerY,
                           keyboard?.presented.minY ?? .nan, keyboard?.model.minY ?? .nan, card.minY, card.height,
                           chat.card.configuration.compact ? 1 : 0, chat.card.isTextFocused ? 1 : 0,
                           ultra?.isDriving == true ? 1 : 0, ultra?.height ?? .nan))
        if rows.count >= 600 { flush() }
    }

    private func flush() {
        guard let frames, !rows.isEmpty else { return }
        let text = rows.joined(separator: "\n") + "\n"
        rows.removeAll()
        if let handle = try? FileHandle(forWritingTo: frames) {
            _ = try? handle.seekToEnd()
            try? handle.write(contentsOf: Data(text.utf8))
            try? handle.close()
        }
    }
}
#endif
