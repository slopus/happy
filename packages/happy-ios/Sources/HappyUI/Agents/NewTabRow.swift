#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A row of the New Tab page: its animated emoji, its name over one line of
/// what it does, with no chevron and no line between rows (Steve). The
/// emoji (`AnimatedSceneView`, pre-rendered from its Lottie) plays once as
/// the page appears and again on a tap, holding its still frame otherwise
/// and, with Reduce Motion, only that; it draws in its own fixed square, so
/// nothing about the row moves while it plays. Full colour, untinted.
final class NewTabRow: UIControl {
    private let icon: AnimatedSceneView
    /// Holds the emoji out of touches and VoiceOver: both are the row's.
    private let iconBox = UIView()
    private let name = UILabel()
    private let detail = UILabel()
    private let words: String
    private let countView = NewTabCountView()

    /// Room at the row's end for a count, held whether there is one or not,
    /// so the words never move.
    var holdsCount = false { didSet { if holdsCount != oldValue { setNeedsLayout() } } }
    /// What is unread there, as the drawer's row says it; nil for none.
    var count: Int? {
        didSet {
            guard count != oldValue else { return }
            countView.count = count
            accessibilityValue = [count.map(Strings.Feed.unreadCount), words].compactMap { $0 }.joined(separator: ", ")
        }
    }

    init(name text: String, detail words: String, scene: StateScene) {
        self.words = words
        icon = AnimatedSceneView(scene: scene, size: NewTabLayout.Metrics.icon, play: .onAppear, replayLabel: text, immediate: true)
        super.init(frame: .zero)
        iconBox.accessibilityElementsHidden = true
        iconBox.addSubview(icon)
        name.text = text
        name.textColor = UIColor(Palette.text)
        name.lineBreakMode = .byTruncatingTail
        detail.text = words
        detail.textColor = UIColor(Palette.textSecondary)
        detail.lineBreakMode = .byTruncatingTail
        for view in [iconBox, name, detail, countView] {
            view.isUserInteractionEnabled = false
            addSubview(view)
        }
        isAccessibilityElement = true
        accessibilityLabel = text
        accessibilityValue = words
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.setNeedsLayout() }
        showState()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    static func nameFont(at scale: TextScale) -> UIFont { Fonts.ui(.medium, size: 16 * scale.multiplier) }
    static func detailFont(at scale: TextScale) -> UIFont { Fonts.ui(.regular, size: 13 * scale.multiplier) }
    static func sectionFont(at scale: TextScale) -> UIFont { Fonts.ui(.semiBold, size: 13 * scale.multiplier) }

    static func height(at scale: TextScale) -> CGFloat {
        NewTabLayout.rowHeight(name: nameFont(at: scale).lineHeight, detail: detailFont(at: scale).lineHeight)
    }

    /// A picker row's (`MessagingPickerViewController`).
    static func makeChevron() -> UIImageView {
        let view = UIImageView(image: Glyphs.image("chevron-right", size: NewTabLayout.Metrics.chevron).withRenderingMode(.alwaysTemplate))
        view.contentMode = .center
        view.tintColor = UIColor(Palette.groupedChevron)
        return view
    }

    /// Once more, from its start; nothing with Reduce Motion.
    func play() {
        icon.replay()
    }

    private var appeared = false

    /// A scene that rests on its first frame (the magic wand) plays only
    /// when asked: asked once here, as the page appears, as the others
    /// play by themselves.
    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil, !appeared else { return }
        appeared = true
        if icon.scene.restsOnFirstFrame { icon.replay() }
    }

    override var isEnabled: Bool { didSet { showState() } }
    override var isHighlighted: Bool { didSet { showState() } }

    private func showState() {
        backgroundColor = isHighlighted ? UIColor(Palette.surfacePressedOverlay) : .clear
        alpha = isEnabled ? 1 : 0.4
        accessibilityTraits = isEnabled ? .button : [.button, .notEnabled]
        accessibilityHint = isEnabled ? nil : Strings.NewTab.notAvailable
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let text = TextEnvironment(traitCollection)
        (name.font, detail.font) = (Self.nameFont(at: text.scale), Self.detailFont(at: text.scale))
        let parts = NewTabLayout.row(size: bounds.size, name: name.font.lineHeight, detail: detail.font.lineHeight, hasAccessory: false,
                                     countWidth: holdsCount ? SidebarLineChanges.width(count: 1000, textScale: text.scale.multiplier) : 0, pixel: 1 / text.displayScale)
        iconBox.frame = parts.icon
        icon.frame = iconBox.bounds
        name.frame = parts.name
        detail.frame = parts.detail
        countView.textScale = text.scale.multiplier
        countView.frame = parts.count
    }
}

/// The row's count, in the figures and grey of the drawer's.
private final class NewTabCountView: UIView {
    var count: Int? { didSet { if count != oldValue { setNeedsDisplay() } } }
    var textScale: CGFloat = 1 { didSet { if textScale != oldValue { setNeedsDisplay() } } }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        contentMode = .redraw
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (view: Self, _) in view.setNeedsDisplay() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func draw(_ rect: CGRect) {
        guard let count else { return }
        SidebarLineChanges.draw(count: count, alone: bounds, textScale: textScale, scale: traitCollection.displayScale)
    }
}
#endif
