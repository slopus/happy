#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// What a chat screen has once its conversation is an automation's
/// (`ConversationKind`): the automaton as home has it (its name, face and
/// owed reply), its canvas held while the screen is, and the header's
/// Chat/Canvas switch. The switch wears a dot while a widget waits on the
/// person and the chat is shown; switching to the canvas then glides to it.
@MainActor
final class AutomatonScreen {
    enum Mode { case chat, canvas }

    private(set) var automaton: Automaton
    private let session: Session
    private(set) var mode = Mode.chat
    private(set) var canvasState = AutomatonCanvasFeed.State()
    private(set) var canvasView: AutomatonCanvasView?
    private var feed: AutomatonCanvasFeed?
    private var following: Task<Void, Never>?
    /// The log lines the card shows, from the chat's snapshot.
    private var log: [AutomatonLogLine] = []
    /// Its owed reply, from the send until the server says it came.
    private var wait = ReplyWait()
    private var waitLimit: Task<Void, Never>?
    /// Hears since when a reply is awaited, nil for none.
    var onWait: ((Double?) -> Void)?
    /// Asked to switch: the screen shows `mode`, animated or not.
    var onMode: ((Mode, Bool) -> Void)?
    /// `hasCanvas` changed: the header shows its switch or doesn't.
    var onCanvas: (() -> Void)?
    /// The screen a file widget's preview is shown over.
    weak var presenter: UIViewController?

    private(set) lazy var toggleItem: UIBarButtonItem = {
        let item = UIBarButtonItem(image: Self.icon(for: .chat), primaryAction: UIAction { [weak self] _ in self?.toggle() })
        item.accessibilityIdentifier = "automaton-toggle"
        item.accessibilityLabel = Strings.Automata.showCanvas
        return item
    }()

    init(session: Session, automaton: Automaton) {
        self.session = session
        self.automaton = automaton
        wait.hear(automaton.replyPendingSince)
    }

    /// The server keeps canvases, or hasn't said it doesn't.
    var hasCanvas: Bool { !automaton.id.isEmpty && canvasState.available }
    var awaitedSince: Double? { wait.since }

    /// Holds its canvas until `stop`.
    func start() {
        // Known by its transcript alone: its canvas waits for its ID.
        guard following == nil, !automaton.id.isEmpty else { return }
        let (engine, id) = (session.engine, automaton.id)
        following = Task { [weak self] in
            let feed = await engine.canvas(of: id)
            await feed.hold()
            // Let go of by whoever held it, however the screen ends.
            defer { Task { await feed.release() } }
            guard let self, !Task.isCancelled else { return }
            self.feed = feed
            // Switched before the canvas was there: shown now.
            if mode == .canvas, canvasView == nil { onMode?(.canvas, false) }
            for await state in await feed.states() {
                guard !Task.isCancelled else { break }
                heard(state)
            }
        }
    }

    func stop() {
        following?.cancel()
        following = nil
        waitLimit?.cancel()
        feed = nil
    }

    /// The automaton as home has it now.
    func update(_ automaton: Automaton) {
        guard automaton != self.automaton else { return }
        self.automaton = automaton
        let before = wait.since
        wait.hear(automaton.replyPendingSince)
        if wait.since != before { onWait?(wait.since) }
        showCard()
        if following == nil, !automaton.id.isEmpty { start(); onCanvas?() }
    }

    /// The person sent it something: a reply is owed from now on, shown at
    /// once and until the server says so itself.
    func asked() {
        let before = wait.since
        wait.ask(at: (Date().timeIntervalSince1970 * 1000).rounded())
        guard wait.since != before else { return }
        onWait?(wait.since)
        waitLimit?.cancel()
        waitLimit = Task { [weak self] in
            try? await Task.sleep(for: ReplyWait.patience)
            guard !Task.isCancelled else { return }
            self?.unasked()
        }
    }

    /// What was sent never went, or the server owes nothing for it.
    func unasked() {
        let before = wait.since
        wait.giveUp()
        if wait.since != before { onWait?(wait.since) }
    }

    private func heard(_ state: AutomatonCanvasFeed.State) {
        let before = canvasState
        canvasState = state
        if state != before { canvasView?.show(state) }
        if state.needingInput.map(\.id) != before.needingInput.map(\.id) { showBadge() }
        if state.available != before.available { onCanvas?() }
    }

    // MARK: Switching

    func toggle() {
        show(mode == .chat ? .canvas : .chat, animated: true)
    }

    func show(_ mode: Mode, animated: Bool) {
        guard mode != self.mode else { return }
        self.mode = mode
        toggleItem.setSymbolImage(Self.icon(for: mode), contentTransition: .replace.downUp)
        toggleItem.accessibilityLabel = mode == .chat ? Strings.Automata.showCanvas : Strings.Automata.showChat
        showBadge()
        onMode?(mode, animated)
        // To the first form waiting, else where the canvas was.
        if mode == .canvas, let waiting = canvasState.needingInput.first { canvasView?.focus(waiting.id, animated: animated) }
    }

    /// The switch's glyph: the way it goes from here.
    private static func icon(for mode: Mode) -> UIImage {
        UIImage(systemName: mode == .chat ? "square.grid.2x2" : "bubble.left.and.text.bubble.right")!
    }

    /// A dot on the switch while the chat is shown and a form waits.
    private func showBadge() {
        let waits = mode == .chat && !canvasState.needingInput.isEmpty
        toggleItem.accessibilityValue = waits ? Strings.Automata.needsInput : nil
        if #available(iOS 26.0, *) {
            toggleItem.badge = waits ? .indicator() : nil
        } else {
            toggleItem.image = waits ? Self.dotted(Self.icon(for: mode)) : Self.icon(for: mode)
        }
    }

    /// The glyph with the accent's dot at its top trailing corner, for a
    /// system without bar badges.
    private static func dotted(_ glyph: UIImage) -> UIImage {
        let size = CGSize(width: glyph.size.width + 4, height: glyph.size.height + 4)
        return UIGraphicsImageRenderer(size: size).image { _ in
            glyph.withTintColor(.label, renderingMode: .alwaysOriginal).draw(at: CGPoint(x: 0, y: 4))
            UIColor(GenUITone.accent.ink).setFill()
            UIBezierPath(ovalIn: CGRect(x: size.width - 8, y: 0, width: 8, height: 8)).fill()
        }
    }

    // MARK: Canvas

    /// The canvas, made the first time it is shown, over everything in `host`.
    func canvas(in host: UIView) -> AutomatonCanvasView? {
        if let canvasView { return canvasView }
        guard let feed else { return nil }
        let context = AutomatonCanvasContext(automatonId: automaton.id, feed: feed, bytes: AutomatonCanvasBytes(client: session.client, automatonId: automaton.id),
                                             images: session.images, syntax: session.syntax)
        context.presenter = presenter
        context.mayWrite = { [weak session] in session?.gate.allows(.contentWrite) == true }
        context.onAnswered = { [weak self] in self?.asked() }
        let view = AutomatonCanvasView(context: context)
        view.isHidden = true
        host.addSubview(view)
        canvasView = view
        view.show(canvasState)
        showCard()
        return view
    }

    /// The chat's log lines, for the card.
    func showLog(_ lines: [AutomatonLogLine]) {
        let tail = AutomatonTranscript.tail(lines)
        guard tail != log else { return }
        log = tail
        showCard()
    }

    private func showCard() {
        canvasView?.card.show(.init(name: automaton.name, mark: AutomationListItems.face(automaton), restricted: automaton.restricted, status: automaton.status, log: log))
    }
}
#endif
