#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// What stands in the keyboard's place, on its material, holding the panel.
/// The system keeps an `inputView` at the height it first had there, so
/// another height is another one of these.
final class StickerPanelInput: UIInputView {
    let size: CGSize

    init(_ panel: StickerPanelView, size: CGSize) {
        self.size = size
        super.init(frame: CGRect(origin: .zero, size: size), inputViewStyle: .keyboard)
        autoresizingMask = [.flexibleWidth]
        panel.frame = bounds
        addSubview(panel)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
}

/// The composer's emoji and stickers, in the keyboard's place in its text
/// view's `inputView` (`StickerPanelLayout`): a strip of what the grid
/// holds, the grid, and the two tabs with the delete key. It offers and
/// sends; what stickers there are is Happy's to change.
final class StickerPanelView: UIView {
    let emoji = StickerGridView(style: .emoji)
    let stickers = StickerGridView(style: .stickers)
    let tabs = UISegmentedControl(items: [Strings.Stickers.emojiTab, Strings.Stickers.stickersTab])
    private let strip = StickerStripView()
    private let delete = UIButton(configuration: .plain())
    private let note = UILabel()
    private var shelf = StickerLibrary.State()
    private var chief = ""
    private var recentEmoji: [String] = []
    private var repeating: Timer?

    var onEmoji: ((String) -> Void)?
    var onSticker: ((Sticker) -> Void)?
    var onDelete: (() -> Void)?
    var onSearch: (() -> Void)?
    /// The line that says who makes stickers.
    var onAssistant: (() -> Void)?
    var onHold: ((Sticker?) -> Void)?
    var onTab: ((_ stickers: Bool) -> Void)?

    /// Off while a sticker can't be sent: emoji alone, and no tabs. The
    /// tab chosen is there again after.
    var offersStickers = true {
        didSet {
            guard offersStickers != oldValue else { return }
            tabs.isHidden = !offersStickers
            showTab()
        }
    }

    var showsStickers: Bool {
        get { offersStickers && tabs.selectedSegmentIndex == 1 }
        set {
            tabs.selectedSegmentIndex = newValue ? 1 : 0
            showTab()
        }
    }

    init(images: Images) {
        super.init(frame: .zero)
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        accessibilityIdentifier = "sticker-panel"
        for grid in [emoji, stickers] {
            grid.images = images
            grid.onSection = { [weak self, weak grid] section in
                guard let self, grid === shownGrid else { return }
                strip.light(section, animated: true)
            }
            addSubview(grid)
        }
        emoji.onPick = { [weak self] item in if case .emoji(let emoji) = item { self?.onEmoji?(emoji) } }
        stickers.onPick = { [weak self] item in if case .sticker(let sticker) = item { self?.onSticker?(sticker) } }
        stickers.onHold = { [weak self] sticker in self?.onHold?(sticker) }
        stickers.onSearch = { [weak self] in self?.onSearch?() }
        stickers.onFooter = { [weak self] in self?.onAssistant?() }
        strip.images = images
        strip.onPick = { [weak self] section in
            guard let self else { return }
            Haptics.play(.pick)
            strip.light(section, animated: true)
            shownGrid.scroll(to: section, animated: true)
        }
        addSubview(strip)
        tabs.selectedSegmentIndex = 0
        tabs.accessibilityIdentifier = "sticker-panel-tabs"
        tabs.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            Haptics.play(.pick)
            showTab()
            onTab?(showsStickers)
        }, for: .valueChanged)
        addSubview(tabs)
        delete.configuration?.image = .icon(.ionicons("backspace-outline"), size: 24)
        delete.configuration?.contentInsets = .zero
        delete.configuration?.baseForegroundColor = UIColor(Palette.textSecondary)
        delete.accessibilityLabel = Strings.Stickers.backspace
        delete.accessibilityIdentifier = "sticker-panel-delete"
        delete.addAction(UIAction { [weak self] _ in self?.startDeleting() }, for: .touchDown)
        for event in [UIControl.Event.touchUpInside, .touchUpOutside, .touchCancel] {
            delete.addAction(UIAction { [weak self] _ in self?.stopDeleting() }, for: event)
        }
        addSubview(delete)
        note.font = Fonts.ui(.regular, size: 14)
        note.textColor = UIColor(Palette.textSecondary)
        note.textAlignment = .center
        note.numberOfLines = 0
        note.text = Strings.Stickers.loadFailed
        note.isHidden = true
        addSubview(note)
        showTab()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private var shownGrid: StickerGridView { showsStickers ? stickers : emoji }

    /// What it offers. While it is up, only another set of packs changes
    /// it: what was just sent takes its place in the lists the next time
    /// it opens, so nothing moves under the finger.
    func show(_ state: StickerLibrary.State, chief: String) {
        guard state != shelf || chief != self.chief else { return }
        if window != nil, state.loaded == shelf.loaded, state.failed == shelf.failed, state.shelf.packs == shelf.shelf.packs, chief == self.chief { return }
        shelf = state
        self.chief = chief
        let sections = StickerSearch.sections(state.shelf, recent: Strings.Stickers.recent, server: Strings.Stickers.serverRecent)
        // Who makes them, below the packs of a member with none of their
        // own, and alone where there are no stickers at all.
        stickers.show(sections.map { StickerGridSection(title: $0.title, items: $0.stickers.map { .sticker($0) }) }, searches: !sections.isEmpty,
                      footer: state.loaded && !state.shelf.hasOwn ? Strings.Stickers.assistant(chief) : nil)
        showTab()
    }

    func show(recentEmoji: [String]) {
        guard window == nil || emoji.shown.isEmpty, recentEmoji != self.recentEmoji || emoji.shown.isEmpty else { return }
        self.recentEmoji = recentEmoji
        // The whole list is read once, off the main thread.
        Task { [weak self] in
            let groups = await Task.detached(priority: .userInitiated) { EmojiCatalog.shown(recent: recentEmoji) }.value
            guard let self, self.recentEmoji == recentEmoji else { return }
            groupKinds = groups.map(\.kind)
            emoji.show(groups.map { StickerGridSection(title: Strings.Stickers.group($0.kind), items: $0.emoji.map { .emoji($0) }) })
            if !showsStickers { showTab() }
        }
    }

    private var groupKinds: [EmojiCatalog.Group.Kind] = []

    func scrollToTop() {
        for grid in [emoji, stickers] { grid.scrollToTop() }
        strip.light(0, animated: false)
    }

    private func showTab() {
        let sticker = showsStickers
        emoji.isHidden = sticker
        stickers.isHidden = !sticker
        note.isHidden = !(sticker && shelf.failed && !shelf.loaded)
        if sticker {
            let sections = StickerSearch.sections(shelf.shelf, recent: Strings.Stickers.recent, server: Strings.Stickers.serverRecent)
            strip.show(sections.compactMap { section in
                switch section.kind {
                case .recent: StickerStripView.Item(face: .icon("time-outline"), label: section.title)
                case .server: StickerStripView.Item(face: .icon("people-outline"), label: section.title)
                case .pack, .found: section.stickers.first.map { StickerStripView.Item(face: .sticker($0), label: section.title) }
                }
            })
        } else {
            strip.show(groupKinds.map { StickerStripView.Item(face: .icon(Self.icon($0)), label: Strings.Stickers.group($0)) })
        }
        strip.light(shownGrid.layout.sections.isEmpty ? 0 : shownGrid.layout.section(at: shownGrid.collection.contentOffset.y), animated: false)
    }

    private static func icon(_ kind: EmojiCatalog.Group.Kind) -> String {
        switch kind {
        case .recent: "time-outline"
        case .people: "happy-outline"
        case .nature: "leaf-outline"
        case .food: "fast-food-outline"
        case .travel: "airplane-outline"
        case .activities: "football-outline"
        case .objects: "bulb-outline"
        case .symbols: "heart-outline"
        case .flags: "flag-outline"
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = StickerPanelLayout(size: bounds.size, safe: LayoutInsets(safeAreaInsets))
        strip.frame = layout.strip
        emoji.frame = layout.grid
        stickers.frame = layout.grid
        note.frame = layout.grid.insetBy(dx: 32, dy: 0)
        tabs.frame = layout.tabs
        delete.frame = layout.delete
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { stopDeleting() }
    }

    // MARK: Delete

    /// Once, then over and over while it is held, as the keyboard's does.
    private func startDeleting() {
        onDelete?()
        repeating?.invalidate()
        let timer = Timer(fire: Date(timeIntervalSinceNow: 0.5), interval: 0.1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.onDelete?() }
        }
        RunLoop.main.add(timer, forMode: .common)
        repeating = timer
    }

    private func stopDeleting() {
        repeating?.invalidate()
        repeating = nil
    }
}

/// The panel's strip: an icon for each section of its grid, the one at the
/// top lit and kept in view.
final class StickerStripView: UIScrollView {
    enum Face: Equatable {
        case icon(String)
        case sticker(Sticker)
    }
    struct Item: Equatable {
        var face: Face
        var label: String
    }

    var images: Images?
    var onPick: ((Int) -> Void)?
    private var items: [Item] = []
    private var buttons: [UIControl] = []
    private let lit = UIView()
    private(set) var section = 0
    private var layout = StickerStripLayout(count: 0)

    override init(frame: CGRect) {
        super.init(frame: frame)
        showsHorizontalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        scrollsToTop = false
        accessibilityIdentifier = "sticker-strip"
        lit.backgroundColor = UIColor(Palette.stickerPanelFill)
        lit.layer.cornerRadius = StickerMetrics.stripButton / 2
        lit.isUserInteractionEnabled = false
        lit.isHidden = true
        addSubview(lit)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ items: [Item]) {
        guard items != self.items else { return }
        self.items = items
        buttons.forEach { $0.removeFromSuperview() }
        layout = StickerStripLayout(count: items.count)
        contentSize = CGSize(width: layout.contentWidth, height: StickerMetrics.strip)
        buttons = items.enumerated().map { index, item in
            let button = UIControl(frame: layout.buttons[index])
            switch item.face {
            case .icon(let name):
                let icon = UIImageView(image: .icon(.ionicons(name), size: 22))
                icon.contentMode = .center
                icon.tintColor = UIColor(Palette.textSecondary)
                icon.frame = button.bounds
                button.addSubview(icon)
            case .sticker(let sticker):
                let still = StickerStillView()
                still.frame = StickerStripLayout.icon
                still.show(sticker, images: images)
                button.addSubview(still)
            }
            button.isAccessibilityElement = true
            button.accessibilityLabel = item.label
            button.accessibilityTraits = .button
            button.addAction(UIAction { [weak self] _ in self?.onPick?(index) }, for: .touchUpInside)
            addSubview(button)
            return button
        }
        lit.isHidden = items.isEmpty
        contentOffset = .zero
    }

    func light(_ index: Int, animated: Bool) {
        guard buttons.indices.contains(index) else { return }
        section = index
        for (at, button) in buttons.enumerated() { button.accessibilityTraits = at == index ? [.button, .selected] : .button }
        let offset = CGPoint(x: layout.offset(showing: index, width: bounds.width), y: 0)
        let move = { self.lit.frame = self.layout.buttons[index]; self.contentOffset = offset }
        if animated, window != nil, !UIAccessibility.isReduceMotionEnabled { UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction], animations: move) } else { move() }
    }
}

/// The stickers a draft of one emoji could be, over the composer.
final class StickerOfferView: UIVisualEffectView {
    var images: Images?
    var onPick: ((Sticker) -> Void)?
    private let scroll = UIScrollView()
    private var cells: [(control: UIControl, still: StickerStillView)] = []
    private(set) var stickers: [Sticker] = []

    init() {
        super.init(effect: nil)
        effect = UIGlassEffect(style: .regular)
        cornerConfiguration = .uniformCorners(radius: .fixed(StickerMetrics.offerRadius))
        accessibilityIdentifier = "sticker-offer"
        accessibilityLabel = Strings.Stickers.offers
        scroll.showsHorizontalScrollIndicator = false
        scroll.layer.cornerRadius = StickerMetrics.offerRadius
        scroll.layer.cornerCurve = .continuous
        scroll.clipsToBounds = true
        contentView.addSubview(scroll)
        isHidden = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Whether what it shows changed.
    func show(_ stickers: [Sticker]) -> Bool {
        guard stickers != self.stickers else { return false }
        self.stickers = stickers
        while cells.count < stickers.count {
            let (control, still) = (UIControl(), StickerStillView())
            control.addSubview(still)
            control.isAccessibilityElement = true
            control.accessibilityTraits = .button
            control.accessibilityIdentifier = "sticker-offered"
            let index = cells.count
            control.addAction(UIAction { [weak self] _ in
                guard let self, self.stickers.indices.contains(index) else { return }
                onPick?(self.stickers[index])
            }, for: .touchUpInside)
            scroll.addSubview(control)
            cells.append((control, still))
        }
        for (index, cell) in cells.enumerated() {
            let sticker = stickers.indices.contains(index) ? stickers[index] : nil
            cell.control.isHidden = sticker == nil
            cell.control.accessibilityLabel = sticker.map { Strings.Stickers.label($0.description) }
            cell.still.show(sticker, images: images)
        }
        scroll.contentOffset = .zero
        isHidden = stickers.isEmpty
        return true
    }

    func place(card: CGRect, top: CGFloat) {
        guard !stickers.isEmpty else { return }
        let layout = StickerOfferLayout(card: card, count: stickers.count, top: top)
        isHidden = layout.frame.height <= 0
        guard !isHidden else { return }
        setLayoutFrame(layout.frame)
        scroll.frame = CGRect(origin: .zero, size: layout.frame.size)
        scroll.contentSize = CGSize(width: layout.contentWidth, height: layout.frame.height)
        for (cell, frame) in zip(cells, layout.cells) {
            cell.control.frame = frame
            cell.still.frame = CGRect(origin: .zero, size: frame.size)
        }
    }
}

/// A held sticker, large over the conversation, playing until it is let go.
final class StickerPreviewView: UIView {
    private let sticker = StickerView()
    private let emoji = UILabel()
    private var shown: Sticker?
    private let images: Images
    /// How much of its foot something else covers: the panel and the
    /// composer, or nothing.
    var covered: CGFloat = 0 {
        didSet { if covered != oldValue { setNeedsLayout() } }
    }

    init(images: Images) {
        self.images = images
        super.init(frame: .zero)
        backgroundColor = UIColor(Palette.stickerPreviewGround)
        isUserInteractionEnabled = false
        accessibilityIdentifier = "sticker-preview"
        sticker.plays = .always
        emoji.font = .systemFont(ofSize: StickerMetrics.previewEmoji)
        emoji.textAlignment = .center
        addSubview(sticker)
        addSubview(emoji)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ one: Sticker) {
        shown = one
        emoji.text = one.emoji.prefix(5).joined(separator: " ")
        sticker.read = { [images] in await one.bytes(from: images) }
        sticker.apply(ChatSticker(id: "preview#\(one.id)", media: "", art: StickerArt(one)))
        setNeedsLayout()
        layoutIfNeeded()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let shown else { return }
        let layout = StickerLayout.preview(width: shown.image.width, height: shown.image.height, in: bounds.inset(by: UIEdgeInsets(top: safeAreaInsets.top, left: 0, bottom: covered, right: 0)))
        sticker.frame = StickerLayout.drawing(layout.picture)
        emoji.frame = layout.emoji
    }
}
#endif
