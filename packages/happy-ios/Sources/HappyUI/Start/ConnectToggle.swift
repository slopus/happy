#if canImport(UIKit)
import HappyLayout
import UIKit

/// The first screen's toggle (Connect's too): Happy Cloud or the computer.
/// A tap on a half only chooses it, sliding the thumb there and telling
/// the screen (`onChange`), which changes its slides and Start's words;
/// nothing moves on until Start. The track is a sign-in pill's (`cloudPill`
/// and its line), the thumb the gradient's ink with the chosen words in
/// the pill's colour, as the "Last used" badge is. Each half reads out as a
/// button, the chosen one selected. `ConnectToggleLayout` places it.
final class ConnectToggle: UIView {
    private let track = UIView()
    private let thumb = UIView()
    private let segments: [Segment]
    private(set) var selected: Int
    var onChange: ((Int) -> Void)?

    init(titles: [String], identifiers: [String], selected: Int = 0) {
        segments = zip(titles, identifiers).map { Segment(title: $0, identifier: $1) }
        self.selected = selected
        super.init(frame: .zero)
        track.layer.borderWidth = 1
        track.layer.cornerCurve = .continuous
        track.isUserInteractionEnabled = false
        thumb.layer.cornerCurve = .continuous
        thumb.isUserInteractionEnabled = false
        addSubview(track)
        addSubview(thumb)
        for (number, segment) in segments.enumerated() {
            segment.addAction(UIAction { [weak self] _ in self?.choose(number, animated: true) }, for: .touchUpInside)
            addSubview(segment)
        }
        applyColors()
        update()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.applyColors() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Chooses half `number` as a tap does, telling `onChange` when it changes.
    func choose(_ number: Int, animated: Bool) {
        guard segments.indices.contains(number), number != selected else { return }
        selected = number
        UISelectionFeedbackGenerator().selectionChanged()
        let animated = animated && !UIAccessibility.isReduceMotionEnabled
        UIView.animate(withDuration: animated ? 0.28 : 0, delay: 0, usingSpringWithDamping: 0.86, initialSpringVelocity: 0, options: [.allowUserInteraction, .beginFromCurrentState]) {
            self.update()
            self.layoutThumb()
        }
        onChange?(number)
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        CGSize(width: size.width, height: ConnectToggleLayout.Metrics.height)
    }

    private var layout: ConnectToggleLayout {
        ConnectToggleLayout(width: bounds.width, labels: segments.map { $0.label.measurable.size(fitting: .greatestFiniteMagnitude) })
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout
        track.setLayoutFrame(bounds)
        track.layer.cornerRadius = bounds.height / 2
        for (number, segment) in segments.enumerated() {
            segment.setLayoutFrame(layout.segments[number])
            segment.label.setLayoutFrame(layout.labels[number])
        }
        layoutThumb()
    }

    private func layoutThumb() {
        let layout = layout
        guard layout.segments.indices.contains(selected) else { return }
        thumb.setLayoutFrame(layout.segments[selected])
        thumb.layer.cornerRadius = layout.segments[selected].height / 2
    }

    private func update() {
        for (number, segment) in segments.enumerated() {
            segment.isChosen = number == selected
        }
    }

    private func applyColors() {
        track.backgroundColor = UIColor(Palette.cloudPill)
        track.layer.borderColor = UIColor(Palette.cloudPillLine).resolvedColor(with: traitCollection).cgColor
        thumb.backgroundColor = UIColor(Palette.cloudBadge)
    }

    /// One half: its words, in the gradient's ink, or the pill's colour on
    /// the thumb.
    private final class Segment: UIControl {
        let label = StyledLabel(style: TextStyles.secondaryAction, color: Palette.startText, lines: 1, alignment: .center)

        var isChosen = false {
            didSet {
                label.color = isChosen ? Palette.cloudBadgeInk : Palette.startText
                accessibilityTraits = isChosen ? [.button, .selected] : .button
            }
        }

        init(title: String, identifier: String) {
            super.init(frame: .zero)
            label.string = title
            label.isUserInteractionEnabled = false
            addSubview(label)
            isAccessibilityElement = true
            accessibilityLabel = title
            accessibilityTraits = .button
            accessibilityIdentifier = identifier
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override var isHighlighted: Bool {
            didSet { label.alpha = isHighlighted && !isChosen ? 0.6 : 1 }
        }
    }
}
#endif
