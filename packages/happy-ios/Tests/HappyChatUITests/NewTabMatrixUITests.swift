import XCTest

/// The New Tab page in one orientation, as a checklist: keyboard down and
/// up; Thread, Channel with the finder focused, and DM; scrolled to the
/// end and back; and turned to the next orientation with the keyboard up
/// and down. Each step writes a screenshot and a line of checks to
/// `NEWTAB_MATRIX_OUT` (`TEST_RUNNER_NEWTAB_MATRIX_OUT`); `NEWTAB_MATRIX`
/// names the orientation (`portrait`, `left`, `right`). Unset, it is
/// skipped: a tool, not part of the suite.
@MainActor
final class NewTabMatrixUITests: XCTestCase {
    private var app: XCUIApplication!
    private var out: URL!
    private var cell = ""
    private var lines: [String] = []

    func testMatrixCell() throws {
        let env = ProcessInfo.processInfo.environment
        guard let orientation = env["NEWTAB_MATRIX"], let dir = env["NEWTAB_MATRIX_OUT"] else { throw XCTSkip("no NEWTAB_MATRIX") }
        out = URL(fileURLWithPath: dir)
        try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
        cell = (env["NEWTAB_MATRIX_DEVICE"] ?? "device") + "-" + orientation
        defer { try? lines.joined(separator: "\n").appending("\n").write(to: out.appendingPathComponent(cell + ".txt"), atomically: true, encoding: .utf8) }
        let turns: [String: UIDeviceOrientation] = ["portrait": .portrait, "left": .landscapeLeft, "right": .landscapeRight]
        let device = turns[orientation] ?? .portrait
        let next: UIDeviceOrientation = device == .portrait ? .landscapeLeft : .portrait
        XCUIDevice.shared.orientation = device
        app = XCUIApplication()
        app.launchArguments = ["-screen", "cluster", "-botkinds", "-spaces", "-widgets", "-messaging", "-open", "newwork", "-newtab", "thread", "-nokeyboard"]
        app.launch()
        Thread.sleep(forTimeInterval: 6)
        XCUIDevice.shared.orientation = device
        Thread.sleep(forTimeInterval: 1.5)

        // Keyboard down: each Start, then the list scrolled to its end and back.
        let downStarts = startFrames()
        check("down-thread", kind: .thread)
        let threadAt = startFrames()
        tap("new-tab-channel"); Thread.sleep(forTimeInterval: 0.6)
        check("down-channel", kind: .finder)
        let channelAt = startFrames()
        tap("new-tab-dm"); Thread.sleep(forTimeInterval: 0.6)
        check("down-dm", kind: .finder)
        let dmAt = startFrames()
        record("down-switch-moves-nothing", threadAt == channelAt && channelAt == dmAt, "\(threadAt) \(channelAt) \(dmAt)")
        tap("new-tab-thread"); Thread.sleep(forTimeInterval: 0.6)
        scrollCheck("down-thread")
        // Turned with the keyboard down, and back.
        XCUIDevice.shared.orientation = next; Thread.sleep(forTimeInterval: 1.5)
        check("down-turned", kind: .thread)
        XCUIDevice.shared.orientation = device; Thread.sleep(forTimeInterval: 1.5)
        check("down-turned-back", kind: .thread)
        record("down-turned-back-same", startFrames() == downStarts, "\(startFrames()) vs \(downStarts)")

        // Keyboard up from the composer.
        tapAt(app.textViews.firstMatch.exists ? app.textViews.firstMatch.frame : .null)
        // Long enough for the keyboard and the accessibility frames after it.
        Thread.sleep(forTimeInterval: 3.5)
        check("up-thread", kind: .thread)
        let upThread = startFrames()
        scrollCheck("up-thread")
        Thread.sleep(forTimeInterval: 0.8)
        tap("new-tab-dm"); Thread.sleep(forTimeInterval: 0.6)
        shot("up-dm-tapped")
        check("up-dm", kind: .finder)
        record("up-switch-moves-nothing", startFrames() == upThread, "\(startFrames()) vs \(upThread)")
        // Channel with its finder taking the keyboard.
        tap("new-tab-channel"); Thread.sleep(forTimeInterval: 0.6)
        check("up-channel", kind: .finder)
        // Short of room the field is further down: scrolled to, as a finger would.
        let area = frame("new-tab-area")
        for _ in 0..<8 where !shows("new-tab-find", in: area) { drag(in: area, up: true) }
        tapAt(frame("new-tab-find").intersection(area))
        Thread.sleep(forTimeInterval: 2)
        check("up-channel-finding", kind: .finding)
        // Turned with the finder's keyboard up, and back.
        XCUIDevice.shared.orientation = next; Thread.sleep(forTimeInterval: 2)
        check("up-finding-turned", kind: .finding)
        XCUIDevice.shared.orientation = device; Thread.sleep(forTimeInterval: 2)
        check("up-finding-turned-back", kind: .finding)
        // Back to Thread, the composer's keyboard, turned and back.
        tap("new-tab-thread"); Thread.sleep(forTimeInterval: 0.6)
        tapAt(app.textViews.firstMatch.exists ? app.textViews.firstMatch.frame : .null); Thread.sleep(forTimeInterval: 1.5)
        XCUIDevice.shared.orientation = next; Thread.sleep(forTimeInterval: 2)
        check("up-turned", kind: .thread)
        XCUIDevice.shared.orientation = device; Thread.sleep(forTimeInterval: 2)
        check("up-turned-back", kind: .thread)
        XCUIDevice.shared.orientation = .portrait
    }

    private enum Kind { case thread, finder, finding }
    private static let places = ["spaces", "plugins", "automations", "widgets", "artifacts", "activity", "handbook", "memory", "files"].map { "new-tab-go-" + $0 }

    private func element(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    /// Its frame, or null when it isn't there: a failed check, not a stop.
    private func frame(_ id: String) -> CGRect {
        let found = element(id)
        return found.exists ? found.frame : .null
    }

    private func startFrames() -> [CGRect] {
        ["new-tab-thread", "new-tab-channel", "new-tab-dm"].map { frame($0).integral }
    }

    private var header: [(String, CGRect)] {
        var parts: [(String, CGRect)] = []
        let bar = app.navigationBars.firstMatch
        if bar.exists {
            for button in bar.buttons.allElementsBoundByIndex where button.exists && !button.frame.isEmpty { parts.append(("bar-button", button.frame)) }
        }
        let back = app.buttons["BackButton"].firstMatch
        if back.exists, !back.frame.isEmpty { parts.append(("back", back.frame)) }
        let mode = element("new-work-mode")
        if mode.exists, !mode.frame.isEmpty { parts.append(("pill", mode.frame)) }
        return parts
    }

    /// The checks of one cell, and its screenshot.
    private func check(_ step: String, kind: Kind) {
        let area = frame("new-tab-area")
        let window = app.windows.firstMatch.frame
        let ids = ["new-tab-thread", "new-tab-channel", "new-tab-dm"]
            + (kind == .thread ? Self.places : ["new-tab-find"])
        let parts = ids.map { ($0, frame($0)) }
        // What shows of each: its frame in the scroll view.
        let shown = parts.map { ($0.0, $0.1.intersection(area)) }.filter { !$0.1.isNull && !$0.1.isEmpty && $0.1.width > 1 && $0.1.height > 1 }
        let over = shown.flatMap { part in header.filter { $0.1.intersects(part.1) }.map { "\(part.0)×\($0.0)" } }
        record("\(step) header-clear", over.isEmpty, over.joined(separator: ","))
        record("\(step) in-window", area.minY >= window.minY - 0.5 && area.maxY <= window.maxY + 0.5, "area \(area.integral) window \(window.integral)")
        let composer = app.textViews.firstMatch.exists ? app.textViews.firstMatch.frame : .null
        let target = element("new-tab-target")
        var floor = composer.minY
        if kind != .thread, target.exists, !target.frame.isEmpty { floor = min(floor, target.frame.minY) }
        record("\(step) row-and-composer-clear", area.maxY <= floor + 0.5, "area.maxY \(area.maxY) floor \(floor)")
        record("\(step) area-not-empty", area.height >= 1, "area \(area.integral)")
        // From the top, full width rows of one height, none over another.
        let rows = parts.filter { $0.0 != "new-tab-find" && !$0.1.isNull && !$0.1.isEmpty }.map(\.1)
        let stacked = zip(rows, rows.dropFirst()).allSatisfy { abs($0.maxY - $1.minY) < 0.5 && $0.minX == $1.minX && $0.width == $1.width }
        record("\(step) one-list", stacked && rows.allSatisfy { $0.height >= 56 }, "\(rows.map(\.integral))")
        if kind == .finding {
            let field = frame("new-tab-find")
            record("\(step) field-shows", area.contains(field.insetBy(dx: 0.5, dy: 0.5)), "field \(field.integral) area \(area.integral)")
        }
        shot(step)
    }

    /// Scrolled to its end, the last row shows whole and the Starts moved
    /// with it; scrolled back, the Starts are at the top again. A short
    /// area takes a few drags each way, as it would a finger.
    private func scrollCheck(_ step: String) {
        let area = frame("new-tab-area")
        let thread0 = frame("new-tab-thread"), last0 = frame("new-tab-go-files")
        // Written in, Go to has given way: the Starts alone, and nothing to scroll.
        if last0.isNull, thread0.minY >= area.minY - 0.5, frame("new-tab-dm").maxY <= area.maxY + 0.5 {
            record("\(step) starts-alone-fit", true, "no scroll needed")
            return
        }
        guard last0.isNull || last0.maxY > area.maxY + 0.5 || thread0.minY < area.minY - 0.5 else {
            record("\(step) all-fits", true, "no scroll needed")
            return
        }
        for _ in 0..<8 where !shows("new-tab-go-files", in: area) { drag(in: area, up: true) }
        let thread1 = frame("new-tab-thread"), last1 = frame("new-tab-go-files")
        shot(step + "-scrolled-end")
        // At the end its foot shows, and all of it unless it is taller than the area.
        let end = !last1.isNull && abs(last1.maxY - (area.maxY - 8)) < 1 && last1.minY >= area.minY - max(0, last1.height - area.height + 8) - 0.5
        record("\(step) end-reachable", shows("new-tab-go-files", in: area) || end, "last \(last1.integral) area \(area.integral)")
        // As one: the Starts and the last row as far apart, as laid out.
        let apart = { (starts: CGRect, last: CGRect) in last.minY - starts.minY }
        let together = thread0.isNull || last0.isNull || thread1.isNull || last1.isNull ? thread1.minY < thread0.minY || thread1.isNull : abs(apart(thread1, last1) - apart(thread0, last0)) < 0.5
        record("\(step) scrolls-as-one", together, "starts \(thread0.minY)→\(thread1.minY) last \(last0.minY)→\(last1.minY)")
        for _ in 0..<14 where frame("new-tab-thread").isNull || frame("new-tab-thread").minY < area.minY + 0.5 { drag(in: area, up: false) }
        let thread2 = frame("new-tab-thread")
        record("\(step) back-to-top", abs(thread2.minY - thread0.minY) < 0.5, "\(thread2.integral) vs \(thread0.integral)")
    }

    /// It shows whole in the area.
    private func shows(_ id: String, in area: CGRect) -> Bool {
        let found = frame(id)
        return !found.isNull && found.minY >= area.minY - 0.5 && found.maxY <= area.maxY + 0.5
    }

    /// A point in the app's window as the portrait screen's, which is
    /// where synthesized touches land: the app turns with the device
    /// (the iPhone Duo's doesn't).
    private func screen(_ point: CGPoint) -> CGPoint {
        let window = app.windows.firstMatch.frame
        guard window.width > window.height else { return point }
        switch XCUIDevice.shared.orientation {
        case .landscapeLeft: return CGPoint(x: window.height - point.y, y: point.x)
        case .landscapeRight: return CGPoint(x: point.y, y: window.width - point.x)
        default: return point
        }
    }

    /// A row, scrolled back into view first if it is out of it.
    private func tap(_ id: String) {
        let area = frame("new-tab-area")
        if frame(id).minY < area.minY - 0.5 { drag(in: area, up: false); Thread.sleep(forTimeInterval: 0.7) }
        tapAt(frame(id).intersection(area))
    }

    private func tapAt(_ frame: CGRect) {
        guard !frame.isNull, !frame.isEmpty else { return }
        let path = Pointer.path(at: screen(CGPoint(x: frame.midX, y: frame.midY)))
        Pointer.lift(path, at: 0.05)
        try? Pointer.synthesize(path)
    }

    /// A slow finger the area's height, up or down, then a rest.
    private func drag(in area: CGRect, up: Bool) {
        for _ in 0..<2 {
            // Clear of the back button.
            let x = max(area.minX + 20, area.midX - 150)
            // Clear of the screen's top edge, which is the system's.
            let top = max(area.minY + 8, 24), bottom = area.maxY - 8
            let (from, to) = up ? (bottom, top) : (max(top, area.minY + area.height * 0.4), bottom)
            let path = Pointer.path(at: screen(CGPoint(x: x, y: from)))
            let steps = 40
            for step in 1...steps {
                Pointer.move(path, to: screen(CGPoint(x: x, y: from + (to - from) * CGFloat(step) / CGFloat(steps))), at: 0.8 * Double(step) / Double(steps))
            }
            Pointer.move(path, to: screen(CGPoint(x: x, y: to)), at: 1.0)
            Pointer.lift(path, at: 1.05)
            try? Pointer.synthesize(path)
            Thread.sleep(forTimeInterval: 0.8)
        }
    }

    private func record(_ check: String, _ passed: Bool, _ detail: String) {
        lines.append("\(passed ? "PASS" : "FAIL")\t\(cell)\t\(check)\t\(detail)")
    }

    private func shot(_ step: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: out.appendingPathComponent("\(cell)-\(step).png"))
    }
}
