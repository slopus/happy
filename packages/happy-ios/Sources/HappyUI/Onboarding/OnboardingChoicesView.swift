#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// The options the agent waits on, as one block of the transcript under its
/// words (`OnboardingChatLayout.choices`): those with a picture as square
/// tiles on one ground of the chat's glass, each with its label under it,
/// as the theme picker shows its looks, the picture in the app's own tile
/// (`ChatMediaView`); the plain ones as pills. One pick goes at a tap
/// (`onPick`). Where several are taken (`multiple`), a tap ticks or unticks
/// one, and Continue sends those ticked in the options' order (`onConfirm`).
final class OnboardingChoicesView: UIView {
    let options: [OnboardingChatInput.Option]
    let multiple: Bool
    var onPick: ((OnboardingChatInput.Option) -> Void)?
    var onConfirm: (([OnboardingChatInput.Option]) -> Void)?
    /// The options ticked, by ID.
    private(set) var ticked: Set<String> = []

    private let ground = OnboardingChatSurface(radius: OnboardingChatLayout.Metrics.radius)
    private var tiles: [Tile] = []
    private(set) var pills: [(option: Int, button: OnboardingOptionPill)] = []
    let confirm: RoundButton?

    private struct Tile {
        let option: Int
        let control: UIControl
        let picture: ChatMediaView
        let name: StyledLabel
        let ring: UIView
        let tick: UIImageView
    }

    init(options: [OnboardingChatInput.Option], multiple: Bool, media: OnboardingChatMedia?) {
        self.options = options
        self.multiple = multiple
        confirm = multiple ? RoundButton(title: Strings.CloudOnboardingChat.continueAction, size: .normal, display: .filled) : nil
        super.init(frame: .zero)
        accessibilityIdentifier = "cloud-chat-options"
        addSubview(ground)
        for (index, option) in options.enumerated() {
            if let image = option.image, let media {
                let control = UIControl()
                let picture = ChatMediaView()
                picture.apply(media.media(image, label: option.label, covers: true))
                let name = StyledLabel(style: TextStyles.startSeparator, color: Palette.startText, lines: 1, alignment: .center)
                name.string = option.label
                name.lineBreakMode = .byTruncatingTail
                let ring = UIView()
                ring.layer.borderWidth = OnboardingChatLayout.Metrics.Theme.ring
                ring.layer.cornerCurve = .continuous
                ring.alpha = 0
                let tick = UIImageView(image: .icon(.ionicons("checkmark"), size: 14))
                tick.contentMode = .center
                tick.backgroundColor = UIColor(Palette.roundButtonFill)
                tick.tintColor = UIColor(Palette.roundButtonText)
                tick.alpha = 0
                for view in [ring, picture, tick, name] as [UIView] {
                    view.isUserInteractionEnabled = false
                    control.addSubview(view)
                }
                control.isAccessibilityElement = true
                control.accessibilityLabel = option.label
                control.accessibilityTraits = .button
                control.accessibilityIdentifier = "cloud-chat-option-\(index)"
                control.addAction(UIAction { [weak self] _ in
                    self?.tapped(index)
                }, for: .touchUpInside)
                addSubview(control)
                tiles.append(Tile(option: index, control: control, picture: picture, name: name, ring: ring, tick: tick))
            } else {
                let button = OnboardingOptionPill(option.label, ticks: multiple)
                button.accessibilityIdentifier = "cloud-chat-option-\(index)"
                button.addAction(UIAction { [weak self] _ in
                    self?.tapped(index)
                }, for: .touchUpInside)
                addSubview(button)
                pills.append((index, button))
            }
        }
        ground.isHidden = tiles.isEmpty
        if let confirm {
            confirm.accessibilityIdentifier = "cloud-chat-options-continue"
            confirm.onTap = { [weak self] in self?.confirmed() }
            addSubview(confirm)
        }
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.mark(animated: false) }
        mark(animated: false)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func tapped(_ index: Int) {
        let option = options[index]
        guard multiple else {
            onPick?(option)
            return
        }
        if ticked.remove(option.id) == nil { ticked.insert(option.id) }
        UISelectionFeedbackGenerator().selectionChanged()
        mark(animated: true)
    }

    private func confirmed() {
        let chosen = options.filter { ticked.contains($0.id) }
        guard !chosen.isEmpty else { return }
        onConfirm?(chosen)
    }

    /// Each tick where it is, and Continue only with one.
    private func mark(animated: Bool) {
        let ink = UIColor(Palette.startText).resolvedColor(with: traitCollection).cgColor
        let change = {
            for tile in self.tiles {
                let on = self.ticked.contains(self.options[tile.option].id)
                tile.ring.layer.borderColor = ink
                tile.ring.alpha = on ? 1 : 0
                tile.tick.alpha = on ? 1 : 0
                tile.control.accessibilityTraits = on ? [.button, .selected] : .button
            }
        }
        for (index, button) in pills where multiple { button.isTicked = ticked.contains(options[index].id) }
        confirm?.isEnabled = !ticked.isEmpty
        // RoundButton's traits are its own, so VoiceOver hears it dimmed only when told.
        confirm?.accessibilityTraits = ticked.isEmpty ? [.button, .notEnabled] : .button
        guard animated else { return change() }
        OnboardingChatMotion.change(change)
    }

    private func placed(width: CGFloat) -> (size: CGSize, ground: CGRect?, cells: [CGRect], pictures: [CGRect], names: [CGRect], pills: [CGRect], confirm: CGRect?) {
        let words = OnboardingChatLayout.optionWidth(width)
        return OnboardingChatLayout.choices(tiles: tiles.count, pills: pills.map { $0.button.content(width: words) },
                                            confirm: confirm?.label.intrinsicContentSize.width, width: width)
    }

    func size(width: CGFloat) -> CGSize { placed(width: width).size }

    override func layoutSubviews() {
        super.layoutSubviews()
        let placed = placed(width: bounds.width)
        if let frame = placed.ground { ground.setLayoutFrame(frame) }
        for (index, tile) in tiles.enumerated() {
            let cell = placed.cells[index]
            tile.control.setLayoutFrame(cell)
            let picture = placed.pictures[index].offsetBy(dx: -cell.minX, dy: -cell.minY)
            tile.picture.setLayoutFrame(picture)
            let ring = picture.insetBy(dx: -4, dy: -4)
            tile.ring.setLayoutFrame(ring)
            tile.ring.layer.cornerRadius = ChatMediaView.radius + 4
            let tick = OnboardingChatLayout.tick(in: picture)
            tile.tick.setLayoutFrame(tick)
            tile.tick.layer.cornerRadius = tick.width / 2
            tile.name.setLayoutFrame(placed.names[index].offsetBy(dx: -cell.minX, dy: -cell.minY))
        }
        for (pill, frame) in zip(pills, placed.pills) { pill.button.setLayoutFrame(frame) }
        if let confirm, let frame = placed.confirm { confirm.setLayoutFrame(frame) }
    }
}

/// One plain option: a pill of the chat's surface, as wide as its words, which
/// wrap inside it where they are longer than the agent's side. Where several
/// are taken its tick stands before them.
final class OnboardingOptionPill: UIControl {
    private static let tick: CGFloat = 18
    private let surface = OnboardingChatSurface(radius: OnboardingChatLayout.Metrics.optionHeight / 2)
    let label: StyledLabel
    private let glyph: UIImageView?
    var isTicked = false { didSet { mark() } }

    init(_ words: String, ticks: Bool) {
        label = StyledLabel(style: TextStyles.roundButton(.normal, display: .inverted), color: Palette.startText)
        glyph = ticks ? UIImageView() : nil
        super.init(frame: .zero)
        label.string = words
        for view in [surface, label, glyph].compactMap({ $0 as UIView? }) {
            view.isUserInteractionEnabled = false
            addSubview(view)
        }
        glyph?.tintColor = UIColor(Palette.startText)
        isAccessibilityElement = true
        accessibilityLabel = words
        mark()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private var ticked: CGFloat { glyph == nil ? 0 : Self.tick + RoundButtonMetrics.iconSpacing }

    /// Its tick and words, the words wrapping to keep the two within `width`.
    func content(width: CGFloat) -> CGSize {
        let words = label.measurable.size(fitting: max(0, width - ticked))
        return CGSize(width: ceil(words.width) + ticked, height: ceil(words.height))
    }

    private func mark() {
        accessibilityTraits = isTicked ? [.button, .selected] : .button
        glyph?.image = .icon(.ionicons(isTicked ? "checkmark-circle" : "ellipse-outline"), size: Self.tick)
    }

    override var isHighlighted: Bool {
        didSet {
            guard isHighlighted != oldValue else { return }
            OnboardingChatMotion.change { self.surface.alpha = self.isHighlighted ? 0.6 : 1 }
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        surface.frame = bounds
        let inside = content(width: OnboardingChatLayout.optionWidth(bounds.width))
        let start = OnboardingChatLayout.Metrics.optionPadding
        glyph?.setLayoutFrame(CGRect(x: start, y: ((bounds.height - Self.tick) / 2).rounded(), width: Self.tick, height: Self.tick))
        label.setLayoutFrame(CGRect(x: start + ticked, y: ((bounds.height - inside.height) / 2).rounded(), width: inside.width - ticked, height: inside.height))
    }
}
#endif
