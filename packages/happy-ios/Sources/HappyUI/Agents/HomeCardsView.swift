#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The server's home cards over new work's composer (`HomeCardsLayout`), in
/// the kind's picture and note's place: a greeting over a stack, the first
/// card in front and the next ones peeking out under it. A tap on the
/// stack opens every card whole in a list that runs on under the composer,
/// each with its action's button; the close button folds it back.
///
/// It covers the screen it is laid out in, but only the stack (folded) or
/// the list (open) takes touches: a drag anywhere else is the transcript's.
final class HomeCardsView: UIView {
    var cards: [HomeCard] = [] {
        didSet {
            guard cards != oldValue else { return }
            show()
        }
    }

    private(set) var isExpanded = false
    /// The connection's pictures, for cards whose icon is one.
    var images: Images? {
        didSet { pillIcon.images = images }
    }
    /// The stack opened or the list closed.
    var onExpand: ((Bool) -> Void)?
    /// A card's action tapped.
    var onStart: ((HomeCard) -> Void)?
    /// The card being started: its button spins, and no other starts.
    var starting: String? {
        didSet {
            for view in cardViews { view.setStarting(view.card.id == starting, locked: starting != nil) }
        }
    }

    /// The greeting and the stack, where the layout puts them.
    private let block = UIView()
    private let greeting = UILabel()
    private let stack = UIControl()
    private let behind = (0..<HomeCardsLayout.Metrics.maxBehind).map { _ in UIView() }
    private let pill = UIView()
    private let pillIcon = HomeCardIconView(size: HomeCardsLayout.Metrics.pillIcon)
    private let pillTitle = UILabel()
    private let pillText = UILabel()
    private let list = UIScrollView()
    private let close = UIButton(type: .system)
    private var cardViews: [HomeCardView] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "home-cards"
        greeting.attributedText = Self.greetingText
        greeting.numberOfLines = 0
        greeting.accessibilityIdentifier = "home-cards-greeting"
        stack.accessibilityIdentifier = "home-cards-stack"
        stack.isAccessibilityElement = true
        stack.accessibilityTraits = .button
        stack.accessibilityHint = Strings.HomeCards.showAll
        stack.addTarget(self, action: #selector(expand), for: .touchUpInside)
        stack.addTarget(self, action: #selector(pressed), for: [.touchDown, .touchDragEnter])
        stack.addTarget(self, action: #selector(released), for: [.touchUpInside, .touchUpOutside, .touchCancel, .touchDragExit])
        for (index, view) in behind.enumerated().reversed() {
            HomeCardView.styleSurface(view)
            // Each further back a little fainter.
            view.alpha = index == 0 ? 0.85 : 0.6
            view.isUserInteractionEnabled = false
            stack.addSubview(view)
        }
        HomeCardView.styleSurface(pill)
        pill.isUserInteractionEnabled = false
        pillTitle.font = Self.pillTitleFont
        pillTitle.textColor = UIColor(Palette.text)
        pillText.font = Self.pillTextFont
        pillText.textColor = UIColor(Palette.textSecondary)
        for label in [pillTitle, pillText] { label.lineBreakMode = .byTruncatingTail }
        for view in [pillIcon, pillTitle, pillText] { pill.addSubview(view) }
        stack.addSubview(pill)
        list.alwaysBounceVertical = true
        list.showsVerticalScrollIndicator = false
        list.contentInsetAdjustmentBehavior = .never
        list.keyboardDismissMode = .onDrag
        list.accessibilityIdentifier = "home-cards-list"
        var configuration = UIButton.Configuration.gray()
        configuration.image = UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold))
        configuration.cornerStyle = .capsule
        configuration.baseForegroundColor = UIColor(Palette.text)
        close.configuration = configuration
        close.accessibilityLabel = Strings.HomeCards.close
        close.accessibilityIdentifier = "home-cards-close"
        close.addTarget(self, action: #selector(collapse), for: .touchUpInside)
        list.addSubview(close)
        list.alpha = 0
        list.isHidden = true
        block.addSubview(greeting)
        block.addSubview(stack)
        for view in [block, list] { addSubview(view) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private static let pillTitleFont = Fonts.ui(.semiBold, size: 16)
    private static let pillTextFont = Fonts.ui(.regular, size: 14)

    /// "Hello again 👋" over "What can I help with?", centred.
    private static var greetingText: NSAttributedString {
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = .center
        paragraph.paragraphSpacing = 2
        let text = NSMutableAttributedString(string: Strings.HomeCards.greeting + "\n", attributes: [
            .font: Fonts.ui(.semiBold, size: 24),
            .foregroundColor: UIColor(Palette.text),
            .paragraphStyle: paragraph,
        ])
        text.append(NSAttributedString(string: Strings.HomeCards.ask, attributes: [
            .font: Fonts.ui(.regular, size: 24),
            .foregroundColor: UIColor(Palette.textSecondary),
            .paragraphStyle: paragraph,
        ]))
        return text
    }

    private func show() {
        for view in cardViews { view.removeFromSuperview() }
        cardViews = cards.map { card in
            let view = HomeCardView(card: card, images: images)
            view.onStart = { [weak self] in self?.onStart?(card) }
            list.addSubview(view)
            return view
        }
        guard let first = cards.first else {
            if isExpanded { setExpanded(false, animated: false) }
            return
        }
        pillIcon.icon = first.icon
        pillTitle.text = first.title
        pillText.text = first.text
        pillText.isHidden = first.text.isEmpty
        stack.accessibilityLabel = [first.title, first.text].filter { !$0.isEmpty }.joined(separator: ", ")
        setNeedsLayout()
    }

    /// The room it has: `top` is the bar's foot and `bottom` the composer's
    /// top, in its own bounds.
    var room: (top: CGFloat, bottom: CGFloat, sides: LayoutInsets) = (0, 0, .zero) {
        didSet { setNeedsLayout() }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard !cards.isEmpty else { return }
        let width = bounds.width
        let collapsed = HomeCardsLayout.collapsed(
            width: width, sides: room.sides, top: room.top, bottom: room.bottom,
            greeting: Self.measured(greeting), titleHeight: ceil(Self.pillTitleFont.lineHeight), textHeight: ceil(Self.pillTextFont.lineHeight),
            hasText: !pillText.isHidden, count: cards.count
        )
        block.frame = collapsed.block
        // What has no room fades where it stood.
        greeting.alpha = collapsed.greeting == nil ? 0 : 1
        if let frame = collapsed.greeting { greeting.frame = frame }
        stack.alpha = collapsed.stack == nil ? 0 : 1
        if let frame = collapsed.stack {
            // Bounds and centre, not frame: the stack scales as it is pressed.
            stack.bounds = CGRect(origin: .zero, size: frame.size)
            stack.center = CGPoint(x: frame.midX, y: frame.midY)
        }
        pill.frame = collapsed.pill
        for (index, view) in behind.enumerated() {
            view.isHidden = index >= collapsed.behind.count
            if index < collapsed.behind.count { view.frame = collapsed.behind[index] }
        }
        pillIcon.frame = collapsed.inside.icon
        pillTitle.frame = collapsed.inside.title
        pillText.frame = collapsed.inside.text

        let expanded = HomeCardsLayout.expanded(
            width: width, height: bounds.height, sides: room.sides, top: room.top, bottom: room.bottom,
            cards: cardViews.map { ($0.titleMeasure, $0.textMeasure) }
        )
        if list.frame != expanded.list { list.frame = expanded.list }
        let insets = UIEdgeInsets(top: expanded.insetTop, left: 0, bottom: expanded.insetBottom, right: 0)
        if list.contentInset != insets {
            let atTop = list.contentOffset.y <= -list.contentInset.top
            list.contentInset = insets
            list.verticalScrollIndicatorInsets = insets
            if atTop { list.contentOffset.y = -insets.top }
        }
        list.contentSize = CGSize(width: width, height: expanded.contentHeight)
        close.frame = expanded.close
        for (view, (frame, inside)) in zip(cardViews, zip(expanded.cards, expanded.insides)) {
            view.frame = frame
            view.place(inside)
        }
    }

    private static func measured(_ label: UILabel) -> Measurable {
        Measurable { width in
            let size = label.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
            return CGSize(width: ceil(size.width), height: ceil(size.height))
        }
    }

    @objc private func expand() {
        Haptics.play(.fold)
        setExpanded(true, animated: true)
    }

    @objc private func collapse() {
        Haptics.play(.fold)
        setExpanded(false, animated: true)
    }

    @objc private func pressed() {
        UIView.animate(withDuration: 0.12, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.stack.transform = CGAffineTransform(scaleX: 0.98, y: 0.98)
        }
    }

    @objc private func released() {
        UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.stack.transform = .identity
        }
    }

    /// Open: the greeting and the stack give way to the list, from its top.
    func setExpanded(_ expanded: Bool, animated: Bool) {
        guard expanded != isExpanded else { return }
        isExpanded = expanded
        layoutIfNeeded()
        if expanded {
            list.contentOffset.y = -list.contentInset.top
            list.isHidden = false
        } else {
            block.isHidden = false
        }
        let change = {
            self.list.alpha = expanded ? 1 : 0
            self.block.alpha = expanded ? 0 : 1
            self.list.transform = expanded ? .identity : CGAffineTransform(translationX: 0, y: 24)
        }
        if !expanded || !animated { list.transform = .identity }
        else { list.transform = CGAffineTransform(translationX: 0, y: 24) }
        let done = { (_: Bool) in
            guard self.isExpanded == expanded else { return }
            self.list.isHidden = !expanded
            self.block.isHidden = expanded
        }
        if animated {
            UIView.animate(withDuration: 0.3, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0, options: [.beginFromCurrentState], animations: change, completion: done)
        } else {
            change()
            done(true)
        }
        onExpand?(expanded)
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        guard !cards.isEmpty else { return false }
        if isExpanded { return list.frame.contains(point) }
        return !block.isHidden && stack.alpha > 0.01 && stack.bounds.contains(convert(point, to: stack))
    }
}

/// One card whole: its icon and title, its text, and its action's button.
final class HomeCardView: UIView {
    let card: HomeCard
    var onStart: (() -> Void)?
    private let icon = HomeCardIconView(size: HomeCardsLayout.Metrics.cardIcon)
    private let title = UILabel()
    private let text = UILabel()
    let button = UIButton(type: .system)

    init(card: HomeCard, images: Images?) {
        self.card = card
        super.init(frame: .zero)
        Self.styleSurface(self)
        accessibilityIdentifier = "home-card-\(card.id)"
        icon.images = images
        icon.icon = card.icon
        title.text = card.title
        title.font = Fonts.ui(.semiBold, size: 17)
        title.textColor = UIColor(Palette.text)
        title.numberOfLines = 0
        text.text = card.text
        text.font = Fonts.ui(.regular, size: 15)
        text.textColor = UIColor(Palette.textSecondary)
        text.numberOfLines = 0
        text.isHidden = card.text.isEmpty
        var configuration = UIButton.Configuration.plain()
        configuration.title = card.actionLabel
        configuration.baseForegroundColor = UIColor(Palette.text)
        configuration.cornerStyle = .capsule
        configuration.titleLineBreakMode = .byTruncatingTail
        configuration.background.strokeColor = UIColor(Palette.textSecondary).withAlphaComponent(0.5)
        configuration.background.strokeWidth = 1
        configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = Fonts.ui(.semiBold, size: 15)
            return attributes
        }
        button.configuration = configuration
        button.accessibilityIdentifier = "home-card-action-\(card.id)"
        button.addTarget(self, action: #selector(start), for: .touchUpInside)
        for view in [icon, title, text, button] { addSubview(view) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The pill's and the cards' ground: a raised surface, rounded, with a
    /// faint edge.
    static func styleSurface(_ view: UIView) {
        view.backgroundColor = UIColor(Palette.surfaceHigh)
        view.layer.cornerRadius = HomeCardsLayout.Metrics.radius
        view.layer.cornerCurve = .continuous
        view.layer.borderWidth = 1
        view.layer.borderColor = UIColor(Palette.itemDivider).cgColor
        view.registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (view: UIView, _) in
            view.layer.borderColor = UIColor(Palette.itemDivider).resolvedColor(with: view.traitCollection).cgColor
        }
    }

    var titleMeasure: Measurable { Self.measured(title) }
    var textMeasure: Measurable? { text.isHidden ? nil : Self.measured(text) }

    private static func measured(_ label: UILabel) -> Measurable {
        Measurable { width in
            let size = label.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
            return CGSize(width: ceil(size.width), height: ceil(size.height))
        }
    }

    func place(_ layout: HomeCardsLayout.Card) {
        icon.frame = layout.icon
        title.frame = layout.title
        text.frame = layout.text
        button.frame = layout.button
    }

    func setStarting(_ on: Bool, locked: Bool) {
        button.configuration?.showsActivityIndicator = on
        button.isEnabled = !locked
    }

    @objc private func start() {
        Haptics.play(.newWork)
        onStart?()
    }
}

/// A card's icon: an emoji drawn large, or the server's picture over its
/// ThumbHash (transparency kept), read through the connection's `Images`
/// as avatars are (`MarkPicture`); nothing for none.
final class HomeCardIconView: UIView {
    private let size: CGFloat
    private let emoji = UILabel()
    private let picture = UIImageView()
    private let mark = MarkPicture()
    /// The connection's pictures, which reads them with its credentials.
    weak var images: Images?

    init(size: CGFloat) {
        self.size = size
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        emoji.font = .systemFont(ofSize: (size * 0.72).rounded())
        emoji.textAlignment = .center
        emoji.adjustsFontSizeToFitWidth = true
        emoji.minimumScaleFactor = 0.5
        picture.contentMode = .scaleAspectFit
        picture.clipsToBounds = true
        picture.layer.cornerRadius = size * 0.25
        picture.layer.cornerCurve = .continuous
        addSubview(emoji)
        addSubview(picture)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    var icon: HomeCard.Icon? {
        didSet {
            guard icon != oldValue else { return }
            mark.cancel()
            switch icon {
            case .emoji(let text):
                emoji.text = text
                emoji.isHidden = false
                picture.isHidden = true
                picture.image = nil
            case .image(let image):
                emoji.isHidden = true
                picture.isHidden = false
                // Its path names its digest, so a changed picture is read afresh.
                mark.load(image.path, thumbhash: image.thumbhash, pixels: Int(size * 3), images: images, into: picture)
            case nil:
                emoji.isHidden = true
                picture.isHidden = true
                picture.image = nil
            }
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        emoji.frame = bounds
        picture.frame = bounds
    }
}
#endif
