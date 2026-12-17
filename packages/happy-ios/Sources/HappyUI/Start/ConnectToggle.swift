#if canImport(UIKit)
import HappyLayout
import UIKit

/// The first screen's toggle (Connect's too): Self Hosted or Happy Cloud.
/// A tap on a half only chooses it, sliding the thumb there and telling
/// the screen (`onChange`), which changes Start's words; nothing moves on
/// until Start. The track is a sign-in pill's (`cloudPill` and its line),
/// the thumb the gradient's ink with the chosen words in the pill's
/// colour, as the "Last used" badge is. A half may have a tag (Happy
/// Cloud's Beta), a badge astride the track's top edge, read out after its
/// words. Each half reads out as a button, the chosen one selected.
/// `ConnectToggleLayout` places it.
final class ConnectToggle: UIView {
    private let track = UIView()
    private let thumb = UIView()
    private let segments: [Segment]
    /// Each half's tag; nil for a half without one.
    private let tags: [CloudBadgeView?]
    private(set) var selected: Int
    var onChange: ((Int) -> Void)?

    /// `tags` are each half's tag, nil for none.
    init(titles: [String], identifiers: [String], tags: [String?] = [], selected: Int = 0) {
        segments = zip(titles, identifiers).enumerated().map { number, half in
            let tag = tags.indices.contains(number) ? tags[number] : nil
            return Segment(title: half.0, tag: tag, identifier: half.1)
        }
        self.tags = segments.indices.map { number in
            guard tags.indices.contains(number), let tag = tags[number] else { return nil }
            let badge = CloudBadgeView(tag, fill: Palette.connectToggleTag, ink: Palette.connectToggleTagInk)
            // Its half reads it out.
            badge.isAccessibilityElement = false
            return badge
        }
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
        self.tags.compactMap { $0 }.forEach(addSubview)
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

    private var titles: [Measurable] { segments.map { $0.label.measurable } }

    var preferredWidth: CGFloat { ConnectToggleLayout.preferredWidth(labels: titles) }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        CGSize(width: size.width, height: layout(width: size.width).height)
    }

    private func layout(width: CGFloat) -> ConnectToggleLayout {
        ConnectToggleLayout(width: width, labels: titles, tags: tags.map { $0?.sizeThatFits(.zero) ?? .zero })
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        track.setLayoutFrame(bounds)
        track.layer.cornerRadius = ConnectToggleLayout.Metrics.trackRadius
        for (number, segment) in segments.enumerated() {
            segment.setLayoutFrame(layout.segments[number])
            segment.label.setLayoutFrame(layout.labels[number])
            tags[number]?.setLayoutFrame(layout.tags[number])
        }
        layoutThumb(layout)
    }

    private func layoutThumb(_ measured: ConnectToggleLayout? = nil) {
        let layout = measured ?? layout(width: bounds.width)
        guard layout.segments.indices.contains(selected) else { return }
        thumb.setLayoutFrame(layout.segments[selected])
        thumb.layer.cornerRadius = ConnectToggleLayout.Metrics.thumbRadius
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
        let label = StyledLabel(style: TextStyles.secondaryAction, color: Palette.startText, alignment: .center)

        var isChosen = false {
            didSet {
                label.color = isChosen ? Palette.cloudBadgeInk : Palette.startText
                accessibilityTraits = isChosen ? [.button, .selected] : .button
            }
        }

        init(title: String, tag: String?, identifier: String) {
            super.init(frame: .zero)
            label.string = title
            label.isUserInteractionEnabled = false
            addSubview(label)
            isAccessibilityElement = true
            accessibilityLabel = [title, tag].compactMap { $0 }.joined(separator: ", ")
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
