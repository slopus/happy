#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// What an automaton's chat screen adds to the chat (`ChatViewController`
/// opened with an automaton): the automaton as its library has it (its
/// name, face and pending reply), its canvas held while the screen is,
/// and the header's Chat/Canvas switch, no tabs. The switch wears a dot
/// while a widget waits on the person and the chat is shown; switching
/// to the canvas then glides to that widget.
@MainActor
final class AutomatonScreen {
    enum Mode { case chat, canvas }

    let automatonId: String
    private let session: Session
    private(set) var mode = Mode.chat
    private(set) var automaton: AutomataWire.Automaton?
    private(set) var canvasState = AutomatonCanvasFeed.State()
    private(set) var canvasView: AutomatonCanvasView?
    private var feed: AutomatonCanvasFeed?
    private var following: [Task<Void, Never>] = []
    /// The log lines the card shows, from the chat's snapshot.
    private var log: [AutomatonLogLine] = []
    /// Heard when the library's automaton changes: its name, face and pending reply.
    var onAutomaton: ((AutomataWire.Automaton) -> Void)?
    /// Asked to switch: the screen shows `mode`, animated or not.
    var onMode: ((Mode, Bool) -> Void)?
    /// The screen a file widget's preview is shown over.
    weak var presenter: UIViewController?

    private(set) lazy var toggleItem: UIBarButtonItem = {
        let item = UIBarButtonItem(image: Self.icon(for: .chat), primaryAction: UIAction { [weak self] _ in self?.toggle() })
        item.accessibilityIdentifier = "automaton-toggle"
        item.accessibilityLabel = Strings.Automata.showCanvas
        return item
    }()

    init(session: Session, automatonId: String) {
        self.session = session
        self.automatonId = automatonId
        automaton = nil
    }

    /// Follows the automaton and holds its canvas until `stop`.
    func start() {
        guard following.isEmpty else { return }
        let (library, id) = (session.engine.automata, automatonId)
        following.append(Task { [weak self] in
            for await state in await library.states() {
                guard let self, !Task.isCancelled else { return }
                guard let automaton = state.automaton(id), automaton != self.automaton else { continue }
                self.automaton = automaton
                onAutomaton?(automaton)
                showCard()
            }
        })
        following.append(Task { [weak self] in
            let feed = await library.canvas(id)
            await feed.hold()
            guard let self, !Task.isCancelled else { await feed.release(); return }
            self.feed = feed
            // Switched before the canvas was there: shown now.
            if mode == .canvas, canvasView == nil { onMode?(.canvas, false) }
            for await state in await feed.states() {
                guard !Task.isCancelled else { break }
                heard(state)
            }
        })
    }

    func stop() {
        following.forEach { $0.cancel() }
        following = []
        if let feed { Task { await feed.release() } }
        feed = nil
    }

    private func heard(_ state: AutomatonCanvasFeed.State) {
        let before = canvasState
        canvasState = state
        if state.canvas != before.canvas { canvasView?.show(state.canvas) }
        if state.needingInput.map(\.id) != before.needingInput.map(\.id) { showBadge() }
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

    /// The canvas, made the first time it is shown, in `host`.
    func canvas(in host: UIView, below sibling: UIView?) -> AutomatonCanvasView? {
        if let canvasView { return canvasView }
        guard let feed else { return nil }
        let context = AutomatonCanvasContext(automatonId: automatonId, feed: feed, bytes: AutomatonCanvasBytes(client: session.client, automatonId: automatonId),
                                             images: session.images, syntax: session.syntax)
        context.presenter = presenter
        let view = AutomatonCanvasView(context: context)
        view.isHidden = true
        if let sibling { host.insertSubview(view, belowSubview: sibling) } else { host.addSubview(view) }
        canvasView = view
        view.show(canvasState.canvas)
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

    /// Who signs its replies in the chat.
    var author: ChatAuthor? {
        automaton.map { ChatAuthor(name: $0.name, mark: SidebarRows.profileMark(SidebarRows.automatonRow($0), agentId: $0.agentId)) }
    }

    private func showCard() {
        guard let canvasView, let automaton else { return }
        canvasView.card.show(.init(name: automaton.name, mark: SidebarRows.profileMark(SidebarRows.automatonRow(automaton), agentId: automaton.agentId),
                                   status: automaton.status, log: log))
    }
}
#endif
