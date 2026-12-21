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
    var onPick: ((OnboardingChatInput.Option, UIView) -> Void)?
    var onConfirm: (([OnboardingChatInput.Option], UIView) -> Void)?
    /// The options ticked, by ID.
    private(set) var ticked: Set<String> = []

    private let ground = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    private var tiles: [Tile] = []
    private(set) var pills: [(option: Int, button: RoundButton)] = []
    let confirm: RoundButton?
    private static let pillIcon: CGFloat = 18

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
        ground.isUserInteractionEnabled = false
        ground.clipsToBounds = true
        ground.layer.cornerRadius = OnboardingChatLayout.Metrics.radius
        ground.layer.cornerCurve = .continuous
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
                control.addAction(UIAction { [weak self, weak control] _ in
                    guard let self, let control else { return }
                    tapped(index, from: control)
                }, for: .touchUpInside)
                addSubview(control)
                tiles.append(Tile(option: index, control: control, picture: picture, name: name, ring: ring, tick: tick))
            } else {
                let button = RoundButton(title: option.label, size: .normal, display: .inverted)
                button.glass = .regular
                button.label.color = Palette.startText
                button.accessibilityIdentifier = "cloud-chat-option-\(index)"
                button.onTap = { [weak self, weak button] in
                    guard let self, let button else { return }
                    tapped(index, from: button)
                }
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

    private func tapped(_ index: Int, from view: UIView) {
        let option = options[index]
        guard multiple else {
            onPick?(option, view)
            return
        }
        if ticked.remove(option.id) == nil { ticked.insert(option.id) }
        UISelectionFeedbackGenerator().selectionChanged()
        mark(animated: true)
    }

    private func confirmed() {
        let chosen = options.filter { ticked.contains($0.id) }
        guard !chosen.isEmpty, let confirm else { return }
        onConfirm?(chosen, confirm)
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
                tile.picture.transform = on ? CGAffineTransform(scaleX: 0.92, y: 0.92) : .identity
                tile.control.accessibilityTraits = on ? [.button, .selected] : .button
            }
        }
        for (index, button) in pills where multiple {
            let on = ticked.contains(options[index].id)
            button.icon = .icon(.ionicons(on ? "checkmark-circle" : "ellipse-outline"), size: Self.pillIcon)
            button.accessibilityTraits = on ? [.button, .selected] : .button
        }
        confirm?.isEnabled = !ticked.isEmpty
        // RoundButton's traits are its own, so VoiceOver hears it dimmed only when told.
        confirm?.accessibilityTraits = ticked.isEmpty ? [.button, .notEnabled] : .button
        guard animated, !UIAccessibility.isReduceMotionEnabled else { return change() }
        UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.7, initialSpringVelocity: 0, options: [.allowUserInteraction, .beginFromCurrentState], animations: change)
    }

    private func placed(width: CGFloat) -> (size: CGSize, ground: CGRect?, cells: [CGRect], pictures: [CGRect], names: [CGRect], pills: [CGRect], confirm: CGRect?) {
        // A ticked pill's glyph sits before its label.
        let glyph = multiple ? Self.pillIcon + RoundButtonMetrics.iconSpacing : 0
        let labels = pills.map { pill in
            let size = pill.button.label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: 50))
            return CGSize(width: size.width + glyph, height: size.height)
        }
        return OnboardingChatLayout.choices(tiles: tiles.count, pills: labels, multiple: multiple, width: width)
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
            let transform = tile.picture.transform
            tile.picture.transform = .identity
            tile.picture.setLayoutFrame(picture)
            tile.picture.transform = transform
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
#endif
