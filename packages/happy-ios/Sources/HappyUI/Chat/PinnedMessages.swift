#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// A conversation's pinned messages on a screen (sidebar-folders-mentions-
/// presence 10): the bar under the navigation bar, Pin and Unpin on a
/// held message, and the list of them all. A tap on the bar opens the
/// pin it shows, with the window around it, and steps to the next older
/// one, as Telegram's pinned panel does. Only where health's messagePins
/// flag is on.
@MainActor
final class PinnedMessages {
    let bar = PinnedBarView()
    private let pins: ConversationPins
    private var following: Task<Void, Never>?
    private(set) var state = ConversationPins.State()
    /// The screen shows the message (`MessageFocusing.focus`).
    var open: ((String) -> Void)?
    /// The bar came or went, or changed its list button: lay out again.
    var changed: (() -> Void)?
    weak var host: UIViewController?

    init(session: Session, conversation: HappyLink.Message.Conversation) {
        pins = ConversationPins(routes: session.client, store: session.store, conversation: conversation)
        bar.alpha = 0
        bar.isHidden = true
        bar.onOpen = { [weak self] pin in self?.open?(pin.messageId) }
        bar.onList = { [weak self] in self?.showList() }
    }

    func start() {
        guard following == nil else { return }
        let pins = pins
        following = Task { [weak self] in
            for await state in pins.updates {
                guard let self else { return }
                self.apply(state)
            }
        }
        Task { await pins.start() }
    }

    func stop() {
        following?.cancel()
        following = nil
        let pins = pins
        Task { await pins.stop() }
    }

    var shown: Bool { !state.pins.isEmpty }

    /// What the transcript's top gives the bar.
    var room: CGFloat { shown ? PinnedBarLayout.Metrics.room : 0 }

    func layout(width: CGFloat, barFoot: CGFloat, maxWidth: CGFloat) {
        bar.place(PinnedBarLayout(width: width, barFoot: barFoot, maxWidth: maxWidth, lists: state.pins.count > 1))
    }

    private func apply(_ next: ConversationPins.State) {
        let was = shown
        let lists = state.pins.count > 1
        state = next
        bar.show(next.pins)
        if was != shown || lists != (next.pins.count > 1) { changed?() }
        let alpha: CGFloat = shown ? 1 : 0
        guard bar.alpha != alpha else { return }
        if shown { bar.isHidden = false }
        let bar = bar
        bar.transform = shown ? CGAffineTransform(translationX: 0, y: -12).scaledBy(x: 0.96, y: 0.96) : .identity
        UIView.animate(withDuration: bar.window == nil ? 0 : 0.3, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0,
                       options: [.beginFromCurrentState, .allowUserInteraction]) {
            bar.alpha = alpha
            bar.transform = alpha == 1 ? .identity : CGAffineTransform(translationX: 0, y: -12).scaledBy(x: 0.96, y: 0.96)
        } completion: { _ in
            if bar.alpha == 0 { bar.isHidden = true }
        }
    }

    /// Pin or Unpin, for a held message the server holds.
    func item(for messageId: String) -> MenuItem {
        if state.pinned(messageId) {
            return MenuItem(title: Strings.Pins.unpin, icon: SidebarRows.pinGlyphPrefix + "pin-off") { [weak self] in self?.change(messageId, pin: false) }
        }
        return MenuItem(title: Strings.Pins.pin, icon: SidebarRows.pinGlyphPrefix + "pin") { [weak self] in self?.change(messageId, pin: true) }
    }

    private func change(_ messageId: String, pin: Bool) {
        Haptics.play(.pick)
        let pins = pins
        Task { [weak self] in
            do {
                if pin { try await pins.pin(messageId) } else { try await pins.unpin(messageId) }
            } catch {
                guard let self, let host = self.host else { return }
                let full = (error as? AgentClientError).map { if case .status(409, "too_many_pins", _) = $0 { true } else { false } } ?? false
                Alerts.show(pin ? Strings.Chat.pinFailed : Strings.Chat.unpinFailed, full ? Strings.Chat.tooManyPins : Store.describe(error), on: host)
            }
        }
    }

    /// Every pin, newest first: a pick opens it.
    private func showList() {
        guard let host, !state.pins.isEmpty else { return }
        let sheet = UIAlertController(title: Strings.Chat.pinnedMessages(state.pins.count), message: nil, preferredStyle: .actionSheet)
        for pin in state.pins {
            sheet.addAction(UIAlertAction(title: PinnedBarView.line(pin.preview.text), style: .default) { [weak self] _ in
                self?.bar.showPin(pin.messageId)
                self?.open?(pin.messageId)
            })
        }
        sheet.addAction(UIAlertAction(title: Strings.cancel, style: .cancel))
        sheet.popoverPresentationController?.sourceView = bar
        sheet.popoverPresentationController?.sourceRect = bar.bounds
        host.present(sheet, animated: true)
    }
}

/// The bar itself: one pin at a time on the header's glass, which slides
/// to the next as it changes.
final class PinnedBarView: UIControl {
    var onOpen: ((MessagePin) -> Void)?
    var onList: (() -> Void)?
    private let glass = HeaderGlassView()
    private let accent = UIView()
    private let words = UIView()
    private let title = UILabel()
    private let preview = UILabel()
    private let list = UIButton(type: .system)
    private var pins: [MessagePin] = []
    private var index = 0
    private var layout: PinnedBarLayout?

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "pinned-bar"
        tintColor = UIColor(Palette.unreadText)
        glass.isUserInteractionEnabled = false
        addSubview(glass)
        accent.backgroundColor = tintColor
        accent.layer.cornerRadius = PinnedBarLayout.Metrics.accentWidth / 2
        accent.isUserInteractionEnabled = false
        addSubview(accent)
        words.clipsToBounds = true
        words.isUserInteractionEnabled = false
        addSubview(words)
        title.font = .systemFont(ofSize: 14, weight: .semibold)
        title.textColor = tintColor
        preview.font = .systemFont(ofSize: 15)
        preview.textColor = .label
        preview.lineBreakMode = .byTruncatingTail
        words.addSubview(title)
        words.addSubview(preview)
        list.setImage(Glyphs.image("list", size: 22).withRenderingMode(.alwaysTemplate), for: .normal)
        list.tintColor = .secondaryLabel
        list.accessibilityLabel = Strings.Chat.allPinnedMessages
        list.accessibilityIdentifier = "pinned-list"
        list.addAction(UIAction { [weak self] _ in self?.onList?() }, for: .touchUpInside)
        addSubview(list)
        isAccessibilityElement = true
        accessibilityTraits = .button
        addAction(UIAction { [weak self] _ in self?.tapped() }, for: .touchUpInside)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func tintColorDidChange() {
        super.tintColorDidChange()
        accent.backgroundColor = tintColor
        title.textColor = tintColor
    }

    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? 0.7 : 1 }
    }

    override var accessibilityElements: [Any]? {
        get { list.isHidden ? nil : [list] }
        set {}
    }

    func place(_ layout: PinnedBarLayout) {
        self.layout = layout
        frame = layout.bar
        glass.frame = bounds
        accent.frame = layout.accent
        let text = layout.title.union(layout.preview)
        words.frame = text
        title.frame = layout.title.offsetBy(dx: -text.minX, dy: -text.minY)
        preview.frame = layout.preview.offsetBy(dx: -text.minX, dy: -text.minY)
        list.isHidden = layout.list == nil
        if let frame = layout.list { list.frame = frame }
    }

    func show(_ next: [MessagePin]) {
        let current = pins.indices.contains(index) ? pins[index].messageId : nil
        pins = next
        index = current.flatMap { id in next.firstIndex { $0.messageId == id } } ?? 0
        fill()
    }

    func showPin(_ messageId: String) {
        guard let at = pins.firstIndex(where: { $0.messageId == messageId }), at != index else { return }
        index = at
        slide()
    }

    private func tapped() {
        guard pins.indices.contains(index) else { return }
        onOpen?(pins[index])
        guard pins.count > 1 else { return }
        index = PinnedBarLayout.next(after: index, count: pins.count)
        slide()
    }

    /// The words go up and the next pin's come from below, on transforms.
    private func slide() {
        guard window != nil, !UIAccessibility.isReduceMotionEnabled else { return fill() }
        let old = words.snapshotView(afterScreenUpdates: false)
        if let old {
            old.frame = words.frame
            insertSubview(old, aboveSubview: words)
        }
        fill()
        let lift = words.bounds.height / 2
        words.transform = CGAffineTransform(translationX: 0, y: lift)
        words.alpha = 0
        UIView.animate(withDuration: 0.25, delay: 0, options: [.curveEaseOut, .beginFromCurrentState]) {
            self.words.transform = .identity
            self.words.alpha = 1
            old?.transform = CGAffineTransform(translationX: 0, y: -lift)
            old?.alpha = 0
        } completion: { _ in
            old?.removeFromSuperview()
        }
    }

    private func fill() {
        guard pins.indices.contains(index) else {
            title.text = nil
            preview.text = nil
            return
        }
        let pin = pins[index]
        title.text = pins.count > 1 ? Strings.Chat.pinnedOf(index + 1, pins.count) : Strings.Chat.pinnedMessage
        preview.text = Self.line(pin.preview.text)
        accessibilityLabel = [title.text, preview.text].compactMap { $0 }.joined(separator: ", ")
    }

    /// A pin's words on one line.
    static func line(_ text: String) -> String {
        let line = text.split(whereSeparator: \.isNewline).first.map(String.init) ?? ""
        return line.trimmingCharacters(in: .whitespaces).isEmpty ? Strings.Chat.pinnedAttachment : line
    }
}
#endif
