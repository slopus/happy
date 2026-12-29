#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// A script that draws only what the test says.
private final class FakeProgram: WidgetProgram, @unchecked Sendable {
    let render: @Sendable (String, String?) -> Void
    let fail: @Sendable (String) -> Void
    private let lock = NSLock()
    private var said: [String] = []

    init(render: @escaping @Sendable (String, String?) -> Void, fail: @escaping @Sendable (String) -> Void) {
        self.render = render
        self.fail = fail
    }

    var log: [String] { lock.withLock { said } }
    func tap(_ handler: Int64) { lock.withLock { said.append("tap \(handler)") } }
    func setPaused(_ paused: Bool) { lock.withLock { said.append(paused ? "pause" : "resume") } }
    func close() { lock.withLock { said.append("close") } }
}

private final class FakeCore: @unchecked Sendable {
    private let lock = NSLock()
    private var made: [FakeProgram] = []
    var programs: [FakeProgram] { lock.withLock { made } }

    var start: WidgetProgramStart {
        { _, _, _, render, fail in
            let program = FakeProgram(render: render, fail: fail)
            self.lock.withLock { self.made.append(program) }
            return program
        }
    }
}

/// Widgets one above another in a scroll view, as the Widgets page has them.
private final class WidgetsScreen: UIViewController, WidgetActing, UIScrollViewDelegate {
    let scripts: WidgetScripts
    let scroll = UIScrollView()
    private(set) var blocks: [GenUIBlockView] = []
    private var widgets: [Widget] = []
    private var watch: Watch?
    var widgetSession: Session? { nil }
    var widgetScripts: WidgetScripts? { scripts }

    init(_ scripts: WidgetScripts) {
        self.scripts = scripts
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white
        scroll.frame = view.bounds
        scroll.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        scroll.contentSize = CGSize(width: 300, height: 4000)
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.delegate = self
        view.addSubview(scroll)
        watch = scripts.watch { [weak self] _ in self?.draw() }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) { scripts.look() }

    /// Each at its own top, 100 down and then 1500 apart unless `together`.
    func show(_ widgets: [Widget], together: Bool = false) {
        loadViewIfNeeded()
        self.widgets = widgets
        while blocks.count < widgets.count {
            let block = GenUIBlockView()
            block.frame.origin = CGPoint(x: 20, y: 100 + CGFloat(blocks.count) * (together ? 20 : 1500))
            blocks.append(block)
            scroll.addSubview(block)
        }
        draw()
    }

    private func draw() {
        for (block, widget) in zip(blocks, widgets) {
            let embed = WidgetEmbed(widget: scripts.showing(widget), width: 300, traits: GenUITraits(text: nil, displayScale: 3), plugins: false)
            block.frame.size = CGSize(width: 300, height: embed.height)
            block.apply(embed)
        }
    }
}

/// Widgets' scripts on real screens: when each runs, is held and ends, what
/// its cards and taps do, and (with the widget core built in) what a real
/// one costs.
@MainActor
final class HostedWidgetScriptsTests: XCTestCase {
    private func widget(_ id: String = "w", version: String = "1", code: String = "x", whole: Bool = true) throws -> Widget {
        var served: [String: JSONValue] = ["id": .string(id), "name": .string(id), "version": .string(version)]
        var script: [String: JSONValue] = ["code": .string(code)]
        if !whole {
            script["ui"] = .object(["type": .string("card")])
            served["render"] = try JSONDecoder().decode(JSONValue.self, from: Data(Self.card("server").utf8))
        }
        served["script"] = .object(script)
        return try XCTUnwrap(Widget.read(.object(served)))
    }

    /// A card of `lines` lines with a button for `handler`.
    private static func card(_ words: String, lines: Int = 1, handler: Int = 1, tool: String = "widget.tap") -> String {
        let texts = (0..<lines).map { #""t\#($0)":{"type":"text","props":{"spans":[{"text":"\#(words)"}]}}"# }
        let children = (0..<lines).map { #""t\#($0)""# } + [#""b""#]
        return #"{"genuiRender":1,"root":"c","elements":{"c":{"type":"box","props":{"role":"card","gap":"blocks"},"children":[\#(children.joined(separator: ","))]},"b":{"type":"button","props":{"label":"Go","action":{"type":"tool","name":"\#(tool)","input":{"handler":\#(handler)}}}},\#(texts.joined(separator: ","))}}"#
    }

    private func host(_ page: UIViewController) async throws -> UIWindow {
        LegacyFonts.registerBundledFonts()
        let scene = try await hostedActiveScene()
        let previous = scene.keyWindow
        let window = hostedKeyWindow(in: scene, root: page)
        addTeardownBlock { @MainActor in
            window.isHidden = true
            window.rootViewController = nil
            previous?.makeKey()
        }
        window.layoutIfNeeded()
        return window
    }

    private func until(_ what: String, seconds: Double = 5, _ met: () -> Bool) async throws {
        let end = ContinuousClock.now + .seconds(seconds)
        while !met() {
            guard ContinuousClock.now < end else { return XCTFail("never: \(what)") }
            try await Task.sleep(for: .milliseconds(2))
        }
    }

    // MARK: When one runs

    func testAScriptStartsWhenSeenIsHeldOutOfSightAndIsOneForEveryPlace() async throws {
        let core = FakeCore(), scripts = WidgetScripts(start: core.start), screen = WidgetsScreen(scripts)
        _ = try await host(screen)
        let one = try widget("one"), two = try widget("two")
        screen.show([one, two, one])
        try await until("the first starts") { core.programs.count == 1 }
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(scripts.running.keys.sorted(), ["one"], "what was never seen has no script")

        screen.scroll.contentOffset.y = 1500
        try await until("the second starts") { core.programs.count == 2 }
        try await until("the first is held") { core.programs[0].log == ["pause"] }

        screen.scroll.contentOffset.y = 3000
        try await until("the first again, where it also shows") { core.programs[0].log == ["pause", "resume"] }
        XCTAssertEqual(core.programs[1].log, ["pause"])
        XCTAssertEqual(core.programs.count, 2, "one for both places")

        NotificationCenter.default.post(name: UIApplication.didEnterBackgroundNotification, object: nil)
        XCTAssertEqual(core.programs[0].log.last, "pause", "held before the app can be suspended")
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        XCTAssertEqual(core.programs[0].log.last, "resume")
    }

    func testAScriptEndsWithANewVersionADeletionAndItsSession() async throws {
        let core = FakeCore(), scripts = WidgetScripts(start: core.start), screen = WidgetsScreen(scripts)
        _ = try await host(screen)
        let first = try widget(version: "1"), next = try widget(version: "2")
        screen.show([first])
        try await until("it starts") { core.programs.count == 1 }
        scripts.follow(.init(loaded: true, widgets: [first]))
        XCTAssertEqual(core.programs[0].log, [])

        scripts.follow(.init(loaded: true, widgets: [next]))
        XCTAssertEqual(core.programs[0].log, ["close"])
        screen.show([next])
        try await until("the new version starts") { core.programs.count == 2 }
        core.programs[0].render(Self.card("late"), nil)
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertNil(scripts.showing(next).live?.document, "what the old one still says goes nowhere")

        scripts.follow(.init(loaded: true, widgets: []))
        XCTAssertEqual(core.programs[1].log, ["close"])
        screen.show([try widget(version: "3")])
        try await until("another") { core.programs.count == 3 }
        scripts.stop()
        XCTAssertEqual(core.programs[2].log, ["close"])
        XCTAssertTrue(scripts.running.isEmpty)
    }

    // MARK: Its cards and taps

    func testACardIsMeasuredAnewAndAnErrorKeepsTheLast() async throws {
        let core = FakeCore(), scripts = WidgetScripts(start: core.start), screen = WidgetsScreen(scripts)
        _ = try await host(screen)
        screen.show([try widget()])
        try await until("it starts") { core.programs.count == 1 }
        let block = screen.blocks[0]
        core.programs[0].render(Self.card("one"), nil)
        try await until("it is drawn") { block.built?.plan.root.flattened().isEmpty == false && block.runs?.scriptTaps == true }
        let short = block.frame.height
        core.programs[0].render(Self.card("three", lines: 3), nil)
        try await until("it is taller") { block.frame.height > short }
        let tall = block.frame.height
        try await until("the nodes follow") { block.built?.plan.size.height == tall }
        let nodes = try XCTUnwrap(block.built?.root)
        core.programs[0].render(Self.card("again", lines: 3), nil)
        try await until("the same shape says something else") { block.built.map { $0.plan.root.flattened().contains { "\($0.placed.mark)".contains("again") } } == true }
        XCTAssertTrue(block.built?.root === nodes, "in the nodes on screen, so VoiceOver keeps its place")
        core.programs[0].fail("a tap went wrong")
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(block.frame.height, tall)
        XCTAssertEqual(scripts.running.count, 1, "a later tap may still work")
    }

    func testAScriptThatNeverDrewSaysSoAndASnapshotStays() async throws {
        let core = FakeCore(), scripts = WidgetScripts(start: core.start), screen = WidgetsScreen(scripts)
        _ = try await host(screen)
        let code = try widget("code"), both = try widget("both", whole: false)
        screen.show([code, both], together: true)
        try await until("both start") { core.programs.count == 2 }
        for program in core.programs { program.fail("no main()") }
        try await until("both are told") { scripts.running.isEmpty }
        XCTAssertEqual(scripts.showing(code).document(in: nil).fallback, Strings.GenUI.unavailable)
        XCTAssertEqual(scripts.showing(both).document(in: nil), both.document)
        XCTAssertEqual(core.programs.map(\.log), [["close"], ["close"]])
    }

    func testWithoutACoreASnapshotIsDrawnAndCodeOnlySaysSo() throws {
        let scripts = WidgetScripts(start: nil)
        let code = try widget("code"), both = try widget("both", whole: false)
        XCTAssertEqual(scripts.showing(code).document(in: nil).fallback, Strings.GenUI.unavailable)
        XCTAssertEqual(scripts.showing(both).document(in: nil), both.document)
    }

    func testAFingersTapReachesItsHandlerEvenAsAnotherCardComes() async throws {
        try XCTSkipUnless(HostedFinger.available)
        let core = FakeCore(), scripts = WidgetScripts(start: core.start), screen = WidgetsScreen(scripts)
        let window = try await host(screen)
        screen.show([try widget()])
        try await until("it starts") { core.programs.count == 1 }
        let program = core.programs[0], block = screen.blocks[0]
        program.render(Self.card("one", handler: 7), nil)
        try await until("its button may be tapped") { block.runs?.scriptTaps == true && block.built?.plan.size.height == block.frame.height }
        try await Task.sleep(for: .milliseconds(200))
        let foot = block.convert(CGPoint(x: 40, y: block.bounds.height - 34), to: window)
        // As a timer's card would, while the finger is down.
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(20))
            program.render(Self.card("two", handler: 7), nil)
        }
        try await HostedFinger.tap(at: foot, in: window)
        try await until("the tap") { program.log == ["tap 7"] }
        let widget = try widget()
        try await until("then the card that waited") {
            guard case .object(let first)? = scripts.showing(widget).live?.document?.elements["t0"] else { return false }
            return "\(first)".contains("two") && block.showsWhole && block.built?.plan.root.flattened().contains { "\($0.placed.mark)".contains("two") } == true
        }
    }

    func testOnlyARunningScriptsOwnTapIsTaken() throws {
        let tap = GenUIAction.tool(name: "widget.tap", input: .object(["handler": .number(1)]))
        let other = GenUIAction.tool(name: "deploy", input: .object(["handler": .number(1)]))
        var widget = try widget(whole: false)
        func runs() -> GenUIRuns { WidgetEmbed(widget: widget, width: 300, traits: GenUITraits(text: nil, displayScale: 3), plugins: false).runs }
        XCTAssertFalse(runs()(tap), "the server's card, no script yet")
        widget.live = .init(serial: 1, document: widget.document, running: true)
        XCTAssertTrue(runs()(tap))
        XCTAssertFalse(runs()(other))
        widget.live?.running = false
        XCTAssertFalse(runs()(tap))
        XCTAssertFalse(GenUIRuns(host: GenUIHost(server: .cluster, origin: true, secretActions: true, plugins: true), sends: true, forms: true)(tap), "never a message's card")
    }

    // MARK: A real one

    private static let counter = """
    count = 0
    value = Stat(label="Taps", value="0")

    def add() -> None:
        global count
        count += 1
        value.value = str(count)

    def main() -> Component:
        ui.every(0.5, tick)
        return Card(title="Counter", children=[value, Button(label="Add", on_tap=add)])

    def tick() -> None:
        pass
    """

    private func handler(_ document: GenUIRenderDocument?) -> Int64? {
        document?.elements.values.lazy.compactMap { GenUIAction($0["props"]?["action"]).flatMap(WidgetScript.tap) }.first
    }

    /// Start to its first card, tap to the next, both as the main thread has them and as they are on screen.
    func testARealScriptsTimes() async throws {
        try XCTSkipIf(WidgetCore.start == nil, "built without the widget core")
        var starts: [Double] = [], shown: [Double] = [], taps: [Double] = [], drawn: [Double] = []
        for round in 0..<20 {
            let scripts = WidgetScripts(), screen = WidgetsScreen(scripts)
            let window = try await host(screen)
            let widget = try widget("r\(round)", code: Self.counter)
            // When the main thread was told of the last card, not when this test next looked.
            var told: CFTimeInterval = 0
            let watch = scripts.watch { _ in told = CACurrentMediaTime() }
            let began = CACurrentMediaTime()
            screen.show([widget])
            try await until("its first card") { scripts.showing(widget).live?.document != nil }
            starts.append(told - began)
            let block = screen.blocks[0]
            try await until("it on screen") { block.runs?.scriptTaps == true && block.showsWhole }
            try await Task.sleep(for: .milliseconds(80))
            shown.append(block.committedAt - began)
            for _ in 0..<5 {
                let live = scripts.showing(widget).live
                let handler = try XCTUnwrap(handler(live?.document)), applied = block.applied
                let at = CACurrentMediaTime()
                scripts.tap(handler, of: widget)
                try await until("the next card") { scripts.showing(widget).live != live }
                taps.append(told - at)
                try await until("it on screen") { block.applied > applied && block.committedAt > at && block.showsWhole }
                // The words are drawn off the main thread and come in commits of their own: the last counts.
                try await Task.sleep(for: .milliseconds(80))
                drawn.append(block.committedAt - at)
            }
            watch.invalidate()
            scripts.stop()
            window.isHidden = true
            window.rootViewController = nil
        }
        func say(_ name: String, _ times: [Double]) {
            let sorted = times.sorted().map { $0 * 1000 }
            print(String(format: "WIDGET-TIMES %@: median %.1f ms, p95 %.1f, first %.1f, worst %.1f (%d)", name, sorted[sorted.count / 2], sorted[Int(Double(sorted.count) * 0.95)], times[0] * 1000, sorted.last ?? 0, times.count))
        }
        say("start to first card", starts); say("start to on screen", shown); say("tap to card", taps); say("tap to on screen", drawn)
    }

    func testClosedScriptsGiveBackTheirThreadsAndMemory() async throws {
        try XCTSkipIf(WidgetCore.start == nil, "built without the widget core")
        /// `count` scripts at once, each drawn once, then closed.
        func round(_ count: Int) async throws -> (threads: Int, footprint: Double) {
            let scripts = WidgetScripts(), screen = WidgetsScreen(scripts)
            let window = try await host(screen)
            let widgets = try (0..<count).map { try widget("m\($0)", code: Self.counter) }
            screen.show(widgets, together: true)
            try await until("every one draws") { widgets.allSatisfy { scripts.showing($0).live?.document != nil } }
            let load = (ProcessLoad.threads(named: "happy-widget"), ProcessLoad.footprint())
            scripts.stop()
            window.isHidden = true
            window.rootViewController = nil
            try await until("their threads end") { ProcessLoad.threads(named: "happy-widget") == 0 }
            try await Task.sleep(for: .milliseconds(500))
            return load
        }
        // Once first, for what the app keeps after any card (fonts, planners).
        _ = try await round(20)
        let before = ProcessLoad.footprint(), threads = ProcessLoad.threads()
        var peak = (threads: 0, footprint: 0.0)
        for index in 0..<10 {
            peak = try await round(20)
            print(String(format: "WIDGET-LOAD round %d: open %d scripts %.1f MB, closed %.1f MB, %d threads", index, peak.threads, peak.footprint, ProcessLoad.footprint(), ProcessLoad.threads()))
        }
        XCTAssertEqual(peak.threads, 20)
        print(String(format: "WIDGET-LOAD before %.1f MB %d threads, after %.1f MB %d threads", before, threads, ProcessLoad.footprint(), ProcessLoad.threads()))
        XCTAssertLessThan(ProcessLoad.footprint() - before, 20, "200 scripts came and went")
    }
}
#endif
