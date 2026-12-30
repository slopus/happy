#if canImport(UIKit)
import HappyLayout
import UIKit

/// components/RoundButton.tsx: a filled pill or a text action, stretched to
/// the width it is given. `action` runs async and shows a spinner meanwhile;
/// `onTap` is the plain variant.
public final class RoundButton: UIControl {
    public var title: String {
        didSet { updateLabel(); onStateChange?() }
    }

    /// Every other title it takes where it stands: `pillWidth` keeps room
    /// for the longest, so a new one never resizes it.
    var titles: [String] = [] { didSet { if titles != oldValue { setNeedsLayout(); superview?.setNeedsLayout() } } }

    /// Its longest title on one line, at the person's text size.
    var wordsWidth: CGFloat {
        let style = label.renderedStyle
        return (titles + [title]).map { ceil(style.attributedString($0, color: .black, alignment: .natural, lineBreakMode: .byClipping).size().width) }.max() ?? 0
    }

    /// The width that keeps its longest title whole.
    var pillWidth: CGFloat { wordsWidth + 2 * RoundButtonMetrics.of(size).paddingHorizontal }

    /// Its title, shown, enabled or loading changed: for whoever shows it
    /// elsewhere (a step's Skip in the bar).
    var onStateChange: (() -> Void)?

    /// Shown beside the spinner while loading; without it the spinner
    /// replaces the title.
    public var loadingTitle: String? {
        didSet { updateLabel() }
    }

    public let size: RoundButtonSize
    public let display: RoundButtonDisplay
    public var onTap: (() -> Void)?
    public var action: (() async -> Void)?

    /// A native menu, made as it opens, in place of a tap.
    var menu: (() -> UIMenu)? {
        didSet {
            isContextMenuInteractionEnabled = menu != nil
            showsMenuAsPrimaryAction = menu != nil
        }
    }

    public override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configurationForMenuAtLocation location: CGPoint) -> UIContextMenuConfiguration? {
        guard isEnabled, !isLoading, let menu else { return nil }
        return UIContextMenuConfiguration(actionProvider: { _ in menu() })
    }

    public override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
                                                highlightPreviewForItemWithIdentifier identifier: any NSCopying) -> UITargetedPreview? { pillPreview() }

    public override func contextMenuInteraction(_ interaction: UIContextMenuInteraction, configuration: UIContextMenuConfiguration,
                                                dismissalPreviewForItemWithIdentifier identifier: any NSCopying) -> UITargetedPreview? { pillPreview() }

    /// The menu grows out of the pill's own shape, not a square around it.
    private func pillPreview() -> UITargetedPreview? {
        guard window != nil else { return nil }
        let parameters = UIPreviewParameters()
        parameters.backgroundColor = .clear
        parameters.visiblePath = UIBezierPath(roundedRect: background.frame, cornerRadius: background.layer.cornerRadius)
        return UITargetedPreview(view: self, parameters: parameters)
    }

    /// Set from outside (a screen-level busy state) or by `action`.
    public var isLoading = false {
        didSet { updateLabel(); updateSpinner(); onStateChange?() }
    }

    /// The label's size, measured off the main thread for the width the
    /// button is laid out at (`labelText`), so laying it out measures
    /// nothing. Nil: the label is measured here, as it is drawn. It is the
    /// title's size, so it is only for a button whose title stays and that
    /// never shows `loadingTitle`.
    var measuredLabelSize: CGSize? {
        didSet { if measuredLabelSize != oldValue { setNeedsLayout() } }
    }

    /// The label's style, lines and alignment for a button of `size` and
    /// `display`, for whoever measures it elsewhere.
    nonisolated static func labelText(_ size: RoundButtonSize, display: RoundButtonDisplay) -> (style: TextStyle, lines: Int, alignment: NSTextAlignment) {
        // Filled pills keep one line; text actions may wrap.
        (TextStyles.roundButton(size, display: display), display == .filled ? 1 : 0, .center)
    }

    /// Its one line keeps every word where they are a little too long: into
    /// the pill's padding first, then a little smaller.
    var keepsWords = false { didSet { setNeedsLayout() } }
    private static let tightPadding: CGFloat = 12

    /// The room at each side of its words where its place sets its own; nil: its size's.
    var paddingHorizontal: CGFloat? { didSet { setNeedsLayout() } }

    /// Liquid glass instead of the fill: prominent, tinted the fill's
    /// colour, for the main action; regular for the others.
    public enum Glass: Sendable {
        case prominent
        case regular
    }

    public var glass: Glass? {
        didSet { if glass != oldValue { applyGlass() } }
    }

    /// Only an outline, no fill or glass: an answer already given.
    public var isOutlined = false {
        didSet { if isOutlined != oldValue { applyGlass() } }
    }

    /// A glyph before the title, in the title's colour, the pair centred
    /// together (a check before "Connected"); hidden while loading.
    public var icon: UIImage? {
        didSet {
            iconView.image = icon?.withRenderingMode(.alwaysTemplate)
            setNeedsLayout()
        }
    }

    /// A filled pill's own colours, on either theme, for one on a ground
    /// of its own (the plugins step's GitHub card); nil: the theme's.
    public struct Colors: Equatable, Sendable {
        public var fill: ColorToken
        public var pressed: ColorToken
        public var text: ColorToken

        public init(fill: ColorToken, pressed: ColorToken, text: ColorToken) {
            self.fill = fill
            self.pressed = pressed
            self.text = text
        }
    }

    public var colors: Colors? {
        didSet {
            guard colors != oldValue, display == .filled else { return }
            label.color = colors?.text ?? Palette.roundButtonText
            spinner.color = UIColor(label.color)
            updateBackground()
            setNeedsLayout()
        }
    }

    /// A filled pill in Happy Desktop's drifting rainbow (`RainbowFill`)
    /// with its white, shadowed label, on either theme: the steps that send
    /// a person to desktop's own rainbow button.
    var rainbow = false {
        didSet {
            guard rainbow != oldValue, display == .filled else { return }
            rainbowFill?.removeFromSuperview()
            rainbowFill = nil
            if rainbow {
                let fill = RainbowFill()
                insertSubview(fill, aboveSubview: background)
                rainbowFill = fill
            }
            label.color = rainbow ? Self.rainbowText : colors?.text ?? Palette.roundButtonText
            spinner.color = UIColor(label.color)
            // CSS's `text-shadow: 0 1px 2px rgb(0 0 0 / 0.45)`.
            label.layer.shadowColor = UIColor.black.cgColor
            label.layer.shadowOpacity = rainbow ? 0.45 : 0
            label.layer.shadowOffset = CGSize(width: 0, height: 1)
            label.layer.shadowRadius = 1
            updateBackground()
            setNeedsLayout()
        }
    }
    private static let rainbowText = ColorToken(light: .white, dark: .white)
    private var rainbowFill: RainbowFill?

    let background = UIView()
    private var glassView: UIVisualEffectView?
    let label: StyledLabel
    private let iconView = UIImageView()
    let spinner = UIActivityIndicatorView(style: .medium)

    public init(title: String, size: RoundButtonSize = .large, display: RoundButtonDisplay = .filled) {
        self.title = title
        self.size = size
        self.display = display
        let text = Self.labelText(size, display: display)
        label = StyledLabel(
            style: text.style,
            color: display == .filled ? Palette.roundButtonText : Palette.textSecondary,
            lines: text.lines,
            alignment: text.alignment
        )
        super.init(frame: .zero)
        background.isUserInteractionEnabled = false
        label.isUserInteractionEnabled = false
        spinner.color = UIColor(display == .filled ? Palette.roundButtonText : Palette.textSecondary)
        spinner.hidesWhenStopped = true
        iconView.isUserInteractionEnabled = false
        addSubview(background)
        addSubview(label)
        addSubview(iconView)
        addSubview(spinner)
        updateBackground()
        updateLabel()
        isAccessibilityElement = true
        accessibilityTraits = .button
        addTarget(self, action: #selector(tapped), for: .touchUpInside)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.updateBackground() }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private var inline: Bool {
        isLoading && loadingTitle != nil
    }

    public func layout(width: CGFloat) -> RoundButtonLayout {
        let spinnerSize = spinner.intrinsicContentSize
        let loading: RoundButtonLayout.Loading = !isLoading ? .none
            : inline ? .inline(spinner: spinnerSize)
            : .overlay(spinner: spinnerSize)
        let label = measuredLabelSize.map(Measurable.fixed) ?? label.measurable
        return RoundButtonLayout(.init(width: width, size: size, display: display, label: label, loading: loading, icon: icon?.size, paddingHorizontal: paddingHorizontal))
    }

    public override func sizeThatFits(_ size: CGSize) -> CGSize {
        layout(width: size.width).size
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        background.setLayoutFrame(CGRect(origin: .zero, size: layout.size))
        background.layer.cornerRadius = layout.cornerRadius
        if let rainbowFill {
            rainbowFill.frame = background.frame
            rainbowFill.layer.cornerRadius = layout.cornerRadius
        }
        if let glassView {
            glassView.frame = background.frame
            glassView.cornerConfiguration = .corners(radius: .fixed(Double(layout.cornerRadius)))
        }
        placeLabel(layout.label)
        iconView.isHidden = layout.icon == nil
        if let frame = layout.icon {
            iconView.tintColor = UIColor(label.color)
            iconView.setLayoutFrame(frame)
        }
        if let frame = layout.spinner { spinner.setLayoutFrame(frame) }
    }

    /// At a larger text size a pill's one line shrinks to the room it has
    /// rather than losing words.
    private func placeLabel(_ frame: CGRect) {
        label.transform = .identity
        label.setLayoutFrame(frame)
        guard label.numberOfLines == 1, keepsWords || label.renderedStyle.size > label.style.size, frame.width > 0 else { return }
        let whole = label.intrinsicContentSize.width
        guard whole > frame.width else { return }
        let room = keepsWords && !isLoading ? max(frame.width, bounds.width - 2 * Self.tightPadding) : frame.width
        let scale = min(1, room / whole)
        label.bounds.size.width = whole
        label.center = CGPoint(x: frame.midX, y: frame.midY)
        label.transform = CGAffineTransform(scaleX: scale, y: scale)
    }

    public override var isHighlighted: Bool {
        didSet { updateBackground() }
    }

    public override var isEnabled: Bool {
        didSet { updateBackground(); setNeedsLayout(); onStateChange?() }
    }

    /// The theme's filled pill greys out when disabled, opaque so what
    /// scrolls under a pinned action never shows through; the rest fade.
    private var greysWhenDisabled: Bool {
        display == .filled && glass == nil && !isOutlined && colors == nil
    }

    public override var isHidden: Bool {
        didSet { if isHidden != oldValue { onStateChange?() } }
    }

    /// Small buttons answer a little outside their frame, like hitSlop.
    public override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        let slop = RoundButtonMetrics.of(size).hitSlop
        return bounds.insetBy(dx: -slop, dy: -slop).contains(point)
    }

    private func applyGlass() {
        glassView?.removeFromSuperview()
        glassView = nil
        let prominent = !isOutlined && (glass == .prominent || (glass == nil && display == .filled))
        label.color = prominent ? Palette.roundButtonText : glass == .regular || isOutlined ? Palette.text : Palette.textSecondary
        spinner.color = UIColor(label.color)
        if let glass, !isOutlined {
            let effect = UIGlassEffect(style: .regular)
            if glass == .prominent { effect.tintColor = UIColor(Palette.roundButtonFill) }
            let view = UIVisualEffectView(effect: effect)
            view.isUserInteractionEnabled = false
            insertSubview(view, aboveSubview: background)
            glassView = view
        }
        updateBackground()
        setNeedsLayout()
    }

    /// The dim last given for being disabled. The alpha is set only when
    /// that changes: a screen that hides the button by its alpha (the
    /// onboarding chat's Complete) keeps it hidden through a press, a
    /// theme change or the light/dark snapshots iOS takes on backgrounding.
    private var dimmed: CGFloat = 1

    private func updateBackground() {
        let dim: CGFloat = isEnabled || greysWhenDisabled ? 1 : 0.5
        if dim != dimmed {
            dimmed = dim
            alpha = dim
        }
        background.layer.borderWidth = isOutlined ? 1.5 : 0
        if isOutlined {
            background.layer.borderColor = UIColor(Palette.text).resolvedColor(with: traitCollection).cgColor
            background.backgroundColor = isHighlighted ? UIColor(Palette.surfacePressedOverlay) : .clear
            return
        }
        if let glassView {
            background.backgroundColor = .clear
            glassView.alpha = isHighlighted ? 0.7 : 1
            return
        }
        if let rainbowFill {
            background.backgroundColor = .clear
            rainbowFill.alpha = isHighlighted ? 0.85 : 1
            return
        }
        switch display {
        case .filled where !isEnabled && greysWhenDisabled:
            background.backgroundColor = UIColor(Palette.roundButtonFillDisabled)
            label.color = Palette.roundButtonTextDisabled
        case .filled:
            background.backgroundColor = UIColor(isHighlighted ? colors?.pressed ?? Palette.roundButtonFillPressed : colors?.fill ?? Palette.roundButtonFill)
            label.color = colors?.text ?? Palette.roundButtonText
        case .inverted:
            background.backgroundColor = isHighlighted ? UIColor(Palette.surfacePressedOverlay) : .clear
        }
    }

    private func updateLabel() {
        label.string = inline ? (loadingTitle ?? title) : title
        // The overlay spinner hides the title but keeps its space.
        label.alpha = isLoading && !inline ? 0 : 1
        accessibilityLabel = label.string
        accessibilityValue = isLoading ? "busy" : nil
        setNeedsLayout()
    }

    private func updateSpinner() {
        if isLoading {
            // Placed as it starts: laid out first in a push that begins at once, it would slide in from the pill's corner.
            if let frame = layout(width: bounds.width).spinner { UIView.performWithoutAnimation { spinner.setLayoutFrame(frame) } }
            spinner.startAnimating()
        } else {
            spinner.stopAnimating()
        }
        setNeedsLayout()
    }

    /// A tap: `onTap`, or `action` with the spinner shown until it ends.
    @objc func tapped() {
        guard !isLoading else { return }
        if let onTap {
            onTap()
            return
        }
        guard let action else { return }
        isLoading = true
        Task { @MainActor [weak self] in
            await action()
            self?.isLoading = false
        }
    }
}
#endif
