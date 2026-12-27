#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// One thing a held row's menu does.
struct MenuItem {
    var title: String
    var icon: String
    /// The picture it wears in place of `icon`: a folder's.
    var picture: (mark: Row.Mark, images: Images?)? = nil
    var destructive = false
    /// Shown greyed and not picked: the person may not do it here.
    var disabled = false
    /// A submenu (Share's): picked, the menu shows these in its place,
    /// under a row back to it.
    var children: [MenuItem] = []
    var run: () -> Void = {}
}

/// A conversation a hold shows or opens: where its rows show, and word
/// once they do, so nothing is shown empty.
@MainActor
protocol HoldConversation: UIViewController {
    /// Where its rows show, in its view.
    var holdRows: CGRect { get }
    /// `shown` runs once its rows are laid out, at once if they are.
    func holdWhenShown(_ shown: @escaping () -> Void)
}

/// A preview the reader moves in, as a conversation scrolled: a tap that
/// only stops it moving doesn't open it, and the row opens on what it
/// showed.
@MainActor
protocol HoldPreview: HoldConversation {
    /// Whether it is being dragged or still gliding.
    var holdPreviewMoving: Bool { get }
    /// The card was tapped: the row opens next. True: it opens with the
    /// row the preview shows at its top there too; false: on its newest.
    func holdPreviewWillOpen() -> Bool
}

/// What a hold on a sidebar row shows, as Telegram's chat list shows a held
/// chat (`ContextControllerImpl`, `ContextControllerExtractedPresentationNode`):
/// the screen blurred and dimmed, the row's conversation in a rounded card
/// grown out of the row, and the menu under it. A row without a preview is
/// lifted where it is with its menu beside it. The card scrolls as the
/// conversation does; a tap on it opens the row; a tap on an item does it
/// once the overlay has gone; a tap anywhere else puts it away.
final class HoldOverlay: UIView, UIGestureRecognizerDelegate {
    /// The card was tapped: the row opens under the overlay, which grows
    /// into it; given the conversation it opened.
    var onOpen: (() -> UIViewController?)?
    /// Going, however it goes: from here a new hold may open.
    var onLeave: (() -> Void)?
    /// Gone.
    var onClose: (() -> Void)?

    /// The screen as it was, under the blur once the row opens under it,
    /// so what the blur shows doesn't change.
    private let frozen: UIView?
    private let backdrop = UIVisualEffectView(effect: nil)
    private let dim = HoldDim()
    private let card = UIView()
    private let menuView: HoldMenuView
    private let preview: UIViewController?
    private weak var host: UIViewController?
    private let source: CGRect
    private var closing = false
    private var finished = false
    private var presented = false
    /// The opened conversation, drawn whole, growing out of the card.
    private let opening = UIView()
    /// What runs once it is gone (a picked item).
    private var after: (() -> Void)?

    /// `source` is the row's frame in the window; `snapshot` the row drawn
    /// as it is, shown in its place when there is no preview. The overlay
    /// goes over the window's root controller, which holds the preview.
    init(window: UIWindow, items: [[MenuItem]], preview: UIViewController?, source: CGRect, snapshot: UIView?) {
        self.preview = preview
        let host = window.rootViewController
        self.host = host
        self.source = source
        menuView = HoldMenuView(items: items)
        frozen = preview == nil ? nil : (host?.view ?? window).snapshotView(afterScreenUpdates: false)
        super.init(frame: window.bounds)
        menuView.onPick = { [weak self] item in self?.close(animated: true) { item.run() } }
        menuView.onResize = { [weak self] in self?.setNeedsLayout() }
        autoresizingMask = [.flexibleWidth, .flexibleHeight]
        accessibilityViewIsModal = true
        backdrop.frame = bounds
        backdrop.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        if let frozen {
            frozen.frame = bounds
            frozen.isHidden = true
            addSubview(frozen)
        }
        dim.frame = bounds
        dim.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        dim.backgroundColor = UIColor(Palette.holdDim)
        dim.isAccessibilityElement = true
        dim.accessibilityLabel = Strings.closeMenu
        dim.accessibilityTraits = .button
        dim.accessibilityIdentifier = "hold-dismiss"
        addSubview(backdrop)
        addSubview(dim)
        dim.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tappedAway)))
        // VoiceOver's tap would land on the card in front of it.
        dim.activate = { [weak self] in self?.tappedAway() }

        let insets = window.safeAreaInsets
        let cardSize = preview?.preferredContentSize
        let layout = HoldLayout(screen: window.bounds.size, top: insets.top, bottom: insets.bottom, sides: ChatScreenLayout.sides(size: window.bounds.size, safeArea: LayoutInsets(insets)), source: source, card: cardSize, menu: items.isEmpty ? .zero : menuView.layout.size)
        card.frame = layout.card
        card.layer.cornerCurve = .continuous
        card.clipsToBounds = true
        if let preview {
            card.layer.cornerRadius = HoldLayout.Metrics.cardCorner
            card.accessibilityIdentifier = "preview-card"
            host?.addChild(preview)
            preview.view.frame = card.bounds
            preview.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            card.addSubview(preview.view)
            let tap = UITapGestureRecognizer(target: self, action: #selector(tappedCard))
            tap.delegate = self
            card.addGestureRecognizer(tap)
            card.isAccessibilityElement = false
            card.accessibilityElements = [preview.view as Any]
        } else if let snapshot {
            card.layer.cornerRadius = Metrics.cornerRadius
            card.backgroundColor = UIColor(Palette.background)
            snapshot.frame = card.bounds
            card.addSubview(snapshot)
            card.isUserInteractionEnabled = false
        }
        menuView.frame = layout.menu
        // A preview with nothing to offer shows alone.
        menuView.isHidden = items.isEmpty
        addSubview(card)
        addSubview(menuView)
        let container = host?.view ?? window
        frame = container.convert(window.bounds, from: window)
        container.addSubview(self)
        if let host { preview?.didMove(toParent: host) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // MARK: Motion

    /// Telegram's context spring (`makeSpringBounceAnimation`: mass 5,
    /// stiffness 900, damping 104), run to its settling time.
    private static func spring(_ keyPath: String, from: Any, to: Any, additive: Bool) -> CASpringAnimation {
        let animation = CASpringAnimation(keyPath: keyPath)
        animation.mass = 5
        animation.stiffness = 900
        animation.damping = 104
        animation.fromValue = from
        animation.toValue = to
        animation.isAdditive = additive
        animation.duration = animation.settlingDuration
        animation.timingFunction = CAMediaTimingFunction(name: .linear)
        return animation
    }

    private static func fade(_ layer: CALayer, from: Float, to: Float, duration: TimeInterval, delay: TimeInterval = 0, keep: Bool = false) {
        let animation = CABasicAnimation(keyPath: "opacity")
        animation.fromValue = from
        animation.toValue = to
        animation.duration = duration
        animation.beginTime = delay > 0 ? CACurrentMediaTime() + delay : 0
        animation.fillMode = .both
        animation.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        if keep { animation.isRemovedOnCompletion = false }
        layer.add(animation, forKey: "fade")
        layer.opacity = keep ? from : to
    }

    /// How far the card's centre is below the row's: what it grows out of.
    private var distance: CGFloat { preview == nil ? 0 : card.frame.midY - source.midY }

    /// The menu grows from its edge nearest the card.
    private var menuFrom: CGPoint {
        let direction: CGFloat = card.frame.minY < menuView.frame.minY ? -1 : 1
        return CGPoint(x: 0, y: -distance + direction * menuView.bounds.height / 2 - HoldLayout.Metrics.spacing)
    }

    /// Shown once the preview's rows are, as Telegram waits for its
    /// preview to be ready, so the card never grows out empty; a preview
    /// slower than `wait` grows out as it is.
    func present(wait: TimeInterval = 0.8) {
        guard let preview = preview as? HoldConversation else { return show() }
        alpha = 0
        preview.holdWhenShown { [weak self] in self?.show() }
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in self?.show() }
    }

    private func show() {
        guard !presented, !closing else { return }
        presented = true
        alpha = 1
        Haptics.play(.hold)
        // The blur and dim in over 0.2 s; the card from the row and the menu
        // from the card, on Telegram's spring.
        backdrop.effect = UIBlurEffect(style: traitCollection.userInterfaceStyle == .dark ? .dark : .light)
        Self.fade(backdrop.layer, from: 0, to: 1, duration: 0.2)
        Self.fade(dim.layer, from: 0, to: 1, duration: 0.2)
        if preview != nil {
            Self.fade(card.layer, from: 0, to: 1, duration: 0.15)
            card.layer.add(Self.spring("position.y", from: -distance, to: 0, additive: true), forKey: "in-y")
            card.layer.add(Self.spring("transform.scale", from: 0.01, to: 1, additive: false), forKey: "in-scale")
        }
        Self.fade(menuView.layer, from: 0, to: 1, duration: 0.05)
        menuView.layer.add(Self.spring("transform.scale", from: 0.01, to: 1, additive: false), forKey: "in-scale")
        menuView.layer.add(Self.spring("position", from: NSValue(cgPoint: menuFrom), to: NSValue(cgPoint: .zero), additive: true), forKey: "in-position")
        UIAccessibility.post(notification: .screenChanged, argument: menuView)
    }

    /// Back into the row over 0.2 s, as Telegram's put away; `then` runs
    /// once gone. Asked again without animation while going, it goes at once.
    /// It keeps the touches it is given until gone, so none reach the list.
    func close(animated: Bool, duration: TimeInterval = 0.2, then: (() -> Void)? = nil) {
        guard !closing else {
            if !animated { finish() }
            return
        }
        closing = true
        after = then
        onLeave?()
        guard animated, presented else { return finish() }
        // From wherever the way in has got to.
        func now<T>(_ layer: CALayer, _ keyPath: String, _ model: T) -> T {
            layer.presentation()?.value(forKeyPath: keyPath) as? T ?? model
        }
        let cardScale: CGFloat = now(card.layer, "transform.scale", 1)
        let cardY = now(card.layer, "position.y", card.layer.position.y) - card.layer.position.y
        let menuScale: CGFloat = now(menuView.layer, "transform.scale", 1)
        let menuAt: CGPoint = now(menuView.layer, "position", menuView.layer.position)
        let menuOffset = CGPoint(x: menuAt.x - menuView.layer.position.x, y: menuAt.y - menuView.layer.position.y)
        for layer in [card.layer, menuView.layer] {
            for key in ["in-y", "in-scale", "in-position"] { layer.removeAnimation(forKey: key) }
        }
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak self] in self?.finish() }
        let ease = CAMediaTimingFunction(name: .easeInEaseOut)
        func move(_ layer: CALayer, _ keyPath: String, from: Any, to: Any, additive: Bool) {
            let animation = CABasicAnimation(keyPath: keyPath)
            animation.fromValue = from
            animation.toValue = to
            animation.isAdditive = additive
            animation.duration = duration
            animation.timingFunction = ease
            animation.fillMode = .forwards
            animation.isRemovedOnCompletion = false
            layer.add(animation, forKey: "out-\(keyPath)")
        }
        func fadeOut(_ layer: CALayer, _ duration: TimeInterval) {
            Self.fade(layer, from: now(layer, "opacity", layer.opacity), to: 0, duration: duration, keep: true)
        }
        fadeOut(backdrop.layer, duration)
        fadeOut(dim.layer, duration)
        if preview != nil {
            fadeOut(card.layer, duration * 0.8)
            move(card.layer, "position.y", from: cardY, to: -distance, additive: true)
            move(card.layer, "transform.scale", from: cardScale, to: 0.01, additive: false)
        } else {
            fadeOut(card.layer, duration)
        }
        fadeOut(menuView.layer, duration)
        move(menuView.layer, "transform.scale", from: menuScale, to: 0.01, additive: false)
        move(menuView.layer, "position", from: NSValue(cgPoint: menuOffset), to: NSValue(cgPoint: menuFrom), additive: true)
        CATransaction.commit()
    }

    private func finish() {
        guard !finished else { return }
        finished = true
        if let preview {
            preview.willMove(toParent: nil)
            preview.view.removeFromSuperview()
            preview.removeFromParent()
        }
        removeFromSuperview()
        onClose?()
        after?()
        after = nil
    }

    @objc private func tappedAway() { close(animated: true) }

    /// The row opens under the overlay; once its conversation shows, it
    /// grows out of the card to fill its place, as Telegram carries a
    /// previewed chat into the navigation, and the overlay goes.
    @objc private func tappedCard() {
        guard !closing else { return }
        closing = true
        onLeave?()
        let top = (preview as? HoldPreview)?.holdPreviewWillOpen() ?? false
        frozen?.isHidden = false
        guard let opened = onOpen?() as? HoldConversation else { return fadeAway() }
        opened.holdWhenShown { [weak self, weak opened] in
            guard let self, let opened else { return }
            grow(into: opened, top: top)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self, weak opened] in
            guard let self, let opened else { return }
            grow(into: opened, top: top)
        }
    }

    private func grow(into opened: HoldConversation, top: Bool) {
        guard opening.superview == nil, !finished else { return }
        // Its navigation, bar and all; its own view without one.
        let screen: UIView = opened.navigationController?.view ?? opened.view
        screen.layoutIfNeeded()
        guard let picture = screen.snapshotView(afterScreenUpdates: true) else { return fadeAway() }
        let target = screen.convert(screen.bounds, to: self)
        let from = card.layer.presentation()?.frame ?? card.frame
        let cardRows = (preview as? HoldConversation)?.holdRows ?? card.bounds
        let layout = HoldOpenLayout(card: from, cardRows: cardRows, screen: target.size,
                                    screenRows: opened.view.convert(opened.holdRows, to: screen), top: top)
        opening.frame = from
        opening.clipsToBounds = true
        opening.layer.cornerCurve = .continuous
        opening.layer.cornerRadius = HoldLayout.Metrics.cardCorner
        opening.isUserInteractionEnabled = false
        picture.bounds = CGRect(origin: .zero, size: target.size)
        picture.center = CGPoint(x: layout.start.midX, y: layout.start.midY)
        picture.transform = CGAffineTransform(scaleX: layout.scale, y: layout.scale)
        opening.addSubview(picture)
        insertSubview(opening, belowSubview: card)
        for key in ["in-y", "in-scale", "in-position"] {
            card.layer.removeAnimation(forKey: key)
            menuView.layer.removeAnimation(forKey: key)
        }
        card.frame = from
        // The card fades over the conversation, whose rows are on its rows.
        Self.fade(card.layer, from: 1, to: 0, duration: 0.2, keep: true)
        Self.fade(menuView.layer, from: menuView.layer.presentation()?.opacity ?? 1, to: 0, duration: 0.15, keep: true)
        let opening = opening
        UIView.animate(springDuration: 0.45, bounce: 0) {
            opening.frame = target
            opening.layer.cornerRadius = 0
            picture.transform = .identity
            picture.center = CGPoint(x: target.width / 2, y: target.height / 2)
        } completion: { [weak self] _ in
            self?.finish()
        }
    }

    /// Without a conversation to grow into: the overlay fades over what opened.
    private func fadeAway() {
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak self] in self?.finish() }
        for layer in [backdrop.layer, dim.layer, card.layer, menuView.layer] {
            Self.fade(layer, from: layer.presentation()?.opacity ?? 1, to: 0, duration: 0.2, keep: true)
        }
        CATransaction.commit()
    }

    /// A touch that catches the card's conversation gliding only stops it.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        !((preview as? HoldPreview)?.holdPreviewMoving ?? false)
    }

    /// The conversation's own drag takes the touch as it lands; the tap
    /// still fails by itself once the finger moves.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        true
    }

    override func accessibilityPerformEscape() -> Bool {
        close(animated: true)
        return true
    }
}

/// The dimmed screen behind the card: a tap, or VoiceOver's, puts it away.
private final class HoldDim: UIView {
    var activate: (() -> Void)?

    override func accessibilityActivate() -> Bool {
        activate?()
        return true
    }
}

/// Telegram's action stack: the items over a blurred, tinted rounded
/// panel, an icon in its column and the title after it, groups parted by
/// a line.
final class HoldMenuView: UIView {
    var onPick: ((MenuItem) -> Void)?
    /// Its size changed for a submenu, or back.
    var onResize: (() -> Void)?
    private(set) var layout: HoldLayout.Menu
    private let items: [[MenuItem]]
    private let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterial))
    private var rows: [UIView] = []
    private static let font = UIFont.systemFont(ofSize: 17)

    init(items: [[MenuItem]]) {
        self.items = items
        layout = Self.layout(items)
        super.init(frame: CGRect(origin: .zero, size: layout.size))
        accessibilityIdentifier = "hold-menu"
        layer.cornerRadius = layout.corner
        layer.cornerCurve = .continuous
        clipsToBounds = true
        blur.frame = bounds
        blur.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        blur.contentView.backgroundColor = UIColor(Palette.holdMenu)
        addSubview(blur)
        show(items)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private static func layout(_ items: [[MenuItem]]) -> HoldLayout.Menu {
        let titles = items.map { group in group.map { ($0.title as NSString).size(withAttributes: [.font: font]).width } }
        return HoldLayout.Menu(titles: titles, titleHeight: font.lineHeight)
    }

    /// Shows `groups`; a submenu's item opens it in place, its top kept
    /// (its bottom, where it would leave the screen).
    private func show(_ groups: [[MenuItem]]) {
        rows.forEach { $0.removeFromSuperview() }
        rows = []
        let next = Self.layout(groups)
        if next != layout {
            layout = next
            var frame = self.frame
            frame.size = next.size
            if let bounds = superview?.bounds, frame.maxY > bounds.maxY - 24 { frame.origin.y = max(bounds.minY + 24, bounds.maxY - 24 - frame.height) }
            self.frame = frame
            onResize?()
        }
        for line in layout.separators {
            let separator = UIView(frame: line)
            separator.backgroundColor = UIColor(Palette.holdSeparator)
            addSubview(separator)
            rows.append(separator)
        }
        for (group, frames) in zip(groups, layout.items) {
            for (item, frame) in zip(group, frames) {
                let row = HoldMenuItemView(item: item, frame: frame, font: Self.font) { [weak self] in self?.picked(item) }
                addSubview(row)
                rows.append(row)
            }
        }
        UIAccessibility.post(notification: .layoutChanged, argument: rows.first { $0 is HoldMenuItemView })
    }

    private func pick(_ item: MenuItem) {
        guard !item.children.isEmpty else { return onPick?(item) ?? () }
        // A submenu in place, under a row back to the menu.
        let items = self.items
        let back = MenuItem(title: item.title, icon: "chevron-back") { [weak self] in self?.show(items) }
        opened = back
        show([[back], item.children])
    }

    /// The submenu's back row, which shows the menu again rather than being picked.
    private var opened: MenuItem?

    fileprivate func picked(_ item: MenuItem) {
        if let opened, item.title == opened.title, item.icon == opened.icon, item.children.isEmpty {
            self.opened = nil
            return item.run()
        }
        pick(item)
    }
}

private final class HoldMenuItemView: UIControl {
    private let pick: () -> Void
    private let highlight = UIView()

    init(item: MenuItem, frame: HoldLayout.Menu.Item, font: UIFont, pick: @escaping () -> Void) {
        self.pick = pick
        super.init(frame: frame.frame)
        let ink = UIColor(item.destructive ? Palette.holdDestructive : Palette.holdInk).withAlphaComponent(item.disabled ? 0.35 : 1)
        isEnabled = !item.disabled
        highlight.frame = bounds
        highlight.backgroundColor = UIColor(Palette.holdHighlight)
        highlight.alpha = 0
        highlight.isUserInteractionEnabled = false
        addSubview(highlight)
        let origin = frame.frame.origin
        let icon: UIView
        if let picture = item.picture {
            icon = FeedFaceView(face: .mark(picture.mark, round: false), radius: HoldLayout.Metrics.pictureRadius, ringed: false,
                                side: HoldLayout.Metrics.iconSize, images: picture.images)
        } else {
            let glyph = UIImageView(image: Glyphs.image(item.icon, size: HoldLayout.Metrics.iconSize).withRenderingMode(.alwaysTemplate))
            glyph.tintColor = ink
            glyph.contentMode = .center
            icon = glyph
        }
        icon.frame = frame.icon.offsetBy(dx: -origin.x, dy: -origin.y)
        addSubview(icon)
        let title = UILabel(frame: frame.title.offsetBy(dx: -origin.x, dy: -origin.y))
        title.text = item.title
        title.font = font
        title.textColor = ink
        title.lineBreakMode = .byTruncatingTail
        addSubview(title)
        if !item.children.isEmpty {
            let more = UIImageView(image: Glyphs.image("chevron-forward", size: 14).withRenderingMode(.alwaysTemplate))
            more.tintColor = UIColor(Palette.holdInk).withAlphaComponent(0.5)
            more.contentMode = .center
            more.frame = CGRect(x: bounds.width - 30, y: 0, width: 20, height: bounds.height)
            addSubview(more)
        }
        isAccessibilityElement = true
        accessibilityLabel = item.title
        accessibilityTraits = item.disabled ? [.button, .notEnabled] : .button
        addAction(UIAction { [weak self] _ in self?.pick() }, for: .touchUpInside)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var isHighlighted: Bool {
        didSet { highlight.alpha = isHighlighted ? 1 : 0 }
    }
}
#endif
