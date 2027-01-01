#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The onboarding chat's theme picker, in the options' place in the
/// transcript, under the agent's words: the looks in a row on one ground of the chat's glass (an
/// agent bubble's, and its radius), each a swatch with its name, radio-like. Touching one tries it, and the whole app
/// takes it at once (`onTry`); the pill under them picks the one tried
/// (`onPick`), which answers the agent as an option does. It is one size
/// whatever is tried (`OnboardingChatLayout.themes`).
final class OnboardingThemePicker: UIView {
    let looks: [OnboardingChatInput.Look]
    private(set) var tried: Int
    var onTry: ((OnboardingChatInput.Look) -> Void)?
    var onPick: ((OnboardingChatInput.Look) -> Void)?

    private let ground = OnboardingChatSurface(radius: OnboardingChatLayout.Metrics.radius)
    private let cells: [UIControl]
    private let swatches: [ThemeSwatch]
    private let names: [StyledLabel]
    let pick = RoundButton(title: "", size: .normal, display: .filled)

    /// `current`: what the app shows now; its look is tried from the start.
    init(looks: [OnboardingChatInput.Look], current: ThemeChoice) {
        self.looks = looks
        tried = looks.firstIndex { $0.choice == current } ?? 0
        cells = looks.map { _ in UIControl() }
        swatches = looks.map { ThemeSwatch($0) }
        names = looks.map { look in
            let label = StyledLabel(style: TextStyles.startSeparator, color: Palette.startText, lines: 1, alignment: .center)
            label.string = look.label
            label.lineBreakMode = .byTruncatingTail
            return label
        }
        super.init(frame: .zero)
        accessibilityIdentifier = "cloud-chat-themes"
        addSubview(ground)
        for (index, cell) in cells.enumerated() {
            cell.addSubview(swatches[index])
            cell.addSubview(names[index])
            swatches[index].isUserInteractionEnabled = false
            names[index].isUserInteractionEnabled = false
            cell.isAccessibilityElement = true
            cell.accessibilityLabel = looks[index].label
            cell.accessibilityIdentifier = "cloud-chat-theme-\(looks[index].id)"
            cell.addAction(UIAction { [weak self] _ in self?.touched(index) }, for: .touchUpInside)
            addSubview(cell)
        }
        pick.accessibilityIdentifier = "cloud-chat-theme-pick"
        pick.onTap = { [weak self] in
            guard let self, looks.indices.contains(tried) else { return }
            onPick?(looks[tried])
        }
        addSubview(pick)
        mark(animated: false)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func touched(_ index: Int) {
        guard index != tried else { return }
        tried = index
        UISelectionFeedbackGenerator().selectionChanged()
        mark(animated: true)
        onTry?(looks[index])
    }

    /// The ring moves to the one tried; the pill names it.
    private func mark(animated: Bool) {
        guard looks.indices.contains(tried) else { return }
        pick.title = Strings.CloudOnboardingChat.useTheme(looks[tried].label)
        let change = {
            for (index, swatch) in self.swatches.enumerated() { swatch.isChosen = index == self.tried }
            for (index, cell) in self.cells.enumerated() { cell.accessibilityTraits = index == self.tried ? [.button, .selected] : .button }
        }
        guard animated else { return change() }
        OnboardingChatMotion.change(change)
    }

    private func placed(width: CGFloat) -> (height: CGFloat, ground: CGRect, cells: [CGRect], swatches: [CGRect], names: [CGRect], pick: CGRect) {
        // The pill's words at their widest, whichever look is tried.
        let font = pick.label.renderedStyle.font
        let widest = looks.map { ceil((Strings.CloudOnboardingChat.useTheme($0.label) as NSString).size(withAttributes: [.font: font]).width) }.max() ?? 0
        return OnboardingChatLayout.inlineThemes(count: looks.count, width: width, pick: widest)
    }

    func size(width: CGFloat) -> CGSize { CGSize(width: width, height: placed(width: width).height) }

    /// The picker is a block of the transcript, under the agent's words on
    /// its side, `width` wide (`OnboardingChatLayout.inlineThemes`).
    func layout(width: CGFloat) {
        let placed = placed(width: width)
        ground.setLayoutFrame(placed.ground)
        for (index, cell) in cells.enumerated() {
            let frame = placed.cells[index]
            cell.setLayoutFrame(frame)
            swatches[index].setLayoutFrame(placed.swatches[index].offsetBy(dx: -frame.minX, dy: -frame.minY))
            names[index].setLayoutFrame(placed.names[index].offsetBy(dx: -frame.minX, dy: -frame.minY))
        }
        pick.setLayoutFrame(placed.pick)
    }
}

/// One look, as a disc: its ground with its ink's and the accent's dots,
/// or, for the system's, light and dark halves. Chosen, a ring in the
/// chat's ink stands off it.
private final class ThemeSwatch: UIView {
    private let disc = UIView()
    private let half = UIView()
    private let ink = UIView()
    private let accent = UIView()
    private let ring = UIView()
    var isChosen = false {
        didSet {
            ring.alpha = isChosen ? 1 : 0
            disc.transform = isChosen ? CGAffineTransform(scaleX: 0.8, y: 0.8) : .identity
        }
    }

    init(_ look: OnboardingChatInput.Look) {
        super.init(frame: .zero)
        // The app's own light and dark; the system's is both, side by side.
        let light = (ground: UIColor(red: 0.98, green: 0.98, blue: 1, alpha: 1), ink: UIColor(red: 0.08, green: 0.07, blue: 0.18, alpha: 1))
        let dark = (ground: UIColor(red: 0.07, green: 0.07, blue: 0.11, alpha: 1), ink: UIColor.white)
        let base = look.choice == .dark ? dark : light
        disc.backgroundColor = base.ground
        ink.backgroundColor = base.ink
        accent.backgroundColor = UIColor(red: 0.49, green: 0.23, blue: 0.93, alpha: 1)
        half.backgroundColor = dark.ground
        half.isHidden = look.choice != .system
        disc.clipsToBounds = true
        disc.layer.borderWidth = 1
        disc.layer.borderColor = UIColor(white: 0.5, alpha: 0.35).cgColor
        ring.layer.borderWidth = OnboardingChatLayout.Metrics.Theme.ring
        ring.alpha = 0
        addSubview(ring)
        addSubview(disc)
        for view in [half, ink, accent] { disc.addSubview(view) }
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.setNeedsLayout() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        let transform = disc.transform
        disc.transform = .identity
        ring.frame = bounds
        disc.frame = bounds
        disc.transform = transform
        ring.layer.cornerRadius = bounds.width / 2
        disc.layer.cornerRadius = bounds.width / 2
        ring.layer.borderColor = UIColor(Palette.startText).resolvedColor(with: traitCollection).cgColor
        half.frame = CGRect(x: bounds.midX, y: 0, width: bounds.width / 2, height: bounds.height)
        let dot = (bounds.width * 0.26).rounded()
        ink.frame = CGRect(x: bounds.midX - dot - 2, y: bounds.midY - dot / 2, width: dot, height: dot)
        accent.frame = CGRect(x: bounds.midX + 2, y: bounds.midY - dot / 2, width: dot, height: dot)
        ink.layer.cornerRadius = dot / 2
        accent.layer.cornerRadius = dot / 2
    }
}
#endif
