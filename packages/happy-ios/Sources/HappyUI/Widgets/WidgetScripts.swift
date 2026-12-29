#if canImport(UIKit)
import HappyCore
import os
import UIKit

/// The scripts of one server's widgets: one for each widget version, however
/// many places show it, each on a thread of its own (`WidgetCore`). It
/// starts when its widget is first seen, is held while the widget can't be
/// seen or the app is in the background, and ends when the widget has a new
/// version, is deleted, or its session stops. What it draws takes the place
/// of the server's card in every widget handed through `showing`.
@MainActor
final class WidgetScripts {
    @MainActor private final class Run {
        let version: String
        var program: (any WidgetProgram)?
        var live: Widget.Live
        var paused = false

        init(version: String, live: Widget.Live) {
            self.version = version
            self.live = live
        }
    }

    /// What a script drew: the whole card, and the sidebar's own where it differs.
    private struct Card: Sendable {
        var whole: GenUIRenderDocument
        var sidebar: GenUIRenderDocument?
    }

    /// What a script said last, on its way to the main thread: a card that
    /// comes before the one ahead of it was taken stands in for it.
    private final class Mailbox: @unchecked Sendable {
        private let lock = NSLock()
        private var card: Card?
        private var failed = false
        private var sent = false

        /// Whether the main thread is to be told there is something.
        func put(_ next: Card?) -> Bool {
            lock.withLock {
                if let next { card = next } else { failed = true }
                defer { sent = true }
                return !sent
            }
        }

        func take() -> (card: Card?, failed: Bool) {
            lock.withLock {
                defer { card = nil; failed = false; sent = false }
                return (card, failed)
            }
        }
    }

    private nonisolated static let log = Logger(subsystem: "com.slopus.happy", category: "widget-scripts")
    private static var serial = 0
    private let start: WidgetProgramStart?
    private var runs: [String: Run] = [:]
    private var watchers: [UUID: (String) -> Void] = [:]
    private let seats = NSHashTable<WidgetSeat>.weakObjects()
    private var looking = false
    private var background = UIApplication.shared.applicationState == .background
    private var stopped = false
    private var observers: [any NSObjectProtocol] = []

    /// `start`: what runs a script; nil runs none.
    init(start: WidgetProgramStart? = WidgetCore.start) {
        self.start = start
        guard start != nil else { return }
        observers = [(UIApplication.didEnterBackgroundNotification, true), (UIApplication.willEnterForegroundNotification, false)].map { name, away in
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.background = away
                    // Now: the app may be suspended before the next turn.
                    self?.settle()
                }
            }
        }
    }

    /// The scripts there are, held ones too, by widget.
    var running: [String: (version: String, paused: Bool)] { runs.filter { $0.value.program != nil }.mapValues { ($0.version, $0.paused) } }

    /// Told a widget's ID each time its script draws another card, or fails before its first.
    func watch(_ watch: @escaping (String) -> Void) -> Watch {
        let id = UUID()
        watchers[id] = watch
        return Watch { [weak self] in self?.watchers.removeValue(forKey: id) }
    }

    /// `widget` with what its script draws now.
    func showing(_ widget: Widget) -> Widget {
        guard widget.script != nil else { return widget }
        var widget = widget
        if let run = runs[widget.id], run.version == widget.version {
            widget.live = run.live
        } else {
            widget.live = start == nil ? Widget.Live(serial: 0, document: nil, running: false, failed: true) : nil
        }
        return widget
    }

    func showing(_ shown: WidgetShown) -> WidgetShown {
        if case .live(let widget) = shown { return .live(showing(widget)) }
        return shown
    }

    /// Runs what a tapped script button names; nothing where that version's script isn't running.
    func tap(_ handler: Int64, of widget: Widget) {
        guard let run = runs[widget.id], run.version == widget.version, run.live.running else { return }
        run.program?.tap(handler)
    }

    /// The server's widgets now: a deleted one's script ends, and an older version's.
    func follow(_ state: WidgetLibrary.State?) {
        guard !runs.isEmpty, state?.loaded != false else { return }
        for (id, run) in runs where state?.widget(id).map({ $0.version <= run.version }) != true { end(id) }
    }

    /// The session is over: every script ends and none starts again.
    func stop() {
        stopped = true
        for id in runs.keys { end(id) }
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers = []
    }

    // MARK: What is on screen

    fileprivate func sit(_ seat: WidgetSeat) { seats.add(seat) }

    /// Something that shows a widget may have come, gone or moved: looked
    /// at once, after this turn's layout.
    func look() {
        guard !looking, !stopped, start != nil, seats.anyObject != nil else { return }
        looking = true
        DispatchQueue.main.async { [weak self] in
            self?.looking = false
            self?.settle()
        }
    }

    private func settle() {
        guard !stopped else { return }
        var seen: [String: Widget] = [:]
        if !background {
            for seat in seats.allObjects where seat.scripts === self {
                guard let widget = seat.widget, seat.isSeen else { continue }
                // While places catch up with a new version, the newest is the widget.
                if let other = seen[widget.id], other.version >= widget.version { continue }
                seen[widget.id] = widget
            }
        }
        for (id, widget) in seen where (runs[id]?.version ?? "") < widget.version { begin(widget) }
        for (id, run) in runs {
            let paused = seen[id] == nil
            guard run.paused != paused else { continue }
            run.paused = paused
            run.program?.setPaused(paused)
        }
    }

    // MARK: Runs

    private func begin(_ widget: Widget) {
        guard let start, let script = widget.script else { return }
        end(widget.id)
        let id = widget.id
        let run = Run(version: widget.version, live: Widget.Live(serial: Self.next(), document: nil, running: true))
        runs[id] = run
        let mailbox = Mailbox()
        let pictures = Set(widget.pictures.keys)
        // On the script's thread: its card is read there, never on the main one.
        let tell: @Sendable (Card?) -> Void = { [weak self, weak run] card in
            guard mailbox.put(card) else { return }
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    let (card, failed) = mailbox.take()
                    guard let self, let run, self.runs[id] === run else { return }
                    self.drew(card, failed: failed, run, id)
                }
            }
        }
        run.program = start(script.code, script.ui, script.images, { render, sidebar in
            tell(WidgetScript.card(render, pictures: pictures).map { whole in
                Card(whole: whole, sidebar: sidebar.flatMap { WidgetScript.card($0, pictures: pictures) })
            })
        }, { message in
            // The author's words, never anyone's data beyond this phone.
            Self.log.error("a widget's script failed: \(message, privacy: .private)")
            tell(nil)
        })
    }

    /// The last card stays through an error; with none yet, the widget says it is unavailable.
    private func drew(_ card: Card?, failed: Bool, _ run: Run, _ id: String) {
        if let card {
            run.live = Widget.Live(serial: Self.next(), document: card.whole, sidebar: card.sidebar, running: true)
        } else if failed, run.live.document == nil {
            run.live = Widget.Live(serial: Self.next(), document: nil, running: false, failed: true)
            run.program?.close()
            run.program = nil
        } else {
            return
        }
        for watcher in watchers.values { watcher(id) }
        // A place can slide away without a word: a script that keeps drawing
        // is found unseen, and paused, at its next card.
        look()
    }

    private func end(_ id: String) {
        runs.removeValue(forKey: id)?.program?.close()
    }

    private static func next() -> Int {
        serial += 1
        return serial
    }
}

/// A place a widget with a script is shown: a block's, for as long as it
/// shows one. Its scripts are its screen's (`WidgetActing`).
@MainActor
final class WidgetSeat {
    private weak var block: GenUIBlockView?
    private(set) weak var scripts: WidgetScripts?
    var widget: Widget?

    init(block: GenUIBlockView) { self.block = block }

    /// The block came to a window or left it, moved, or shows another widget.
    func moved() {
        if let found = block?.widgetActing?.widgetScripts, found !== scripts {
            scripts = found
            found.sit(self)
        }
        scripts?.look()
    }

    /// The block shows something else now.
    func leave() {
        widget = nil
        scripts?.look()
    }

    /// Whether any of it is on screen: in a window, in view of everything it scrolls in.
    var isSeen: Bool {
        guard let block, let window = block.window else { return false }
        var view: UIView = block
        var rect = block.bounds
        while view !== window {
            guard !view.isHidden, let above = view.superview else { return false }
            rect = view.convert(rect, to: above)
            if above.clipsToBounds || above === window { rect = rect.intersection(above.bounds) }
            guard !rect.isNull, rect.width > 0, rect.height > 0 else { return false }
            view = above
        }
        return true
    }
}
#endif
