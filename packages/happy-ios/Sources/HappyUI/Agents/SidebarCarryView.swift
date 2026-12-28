#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// What a finger carries over the new sidebar, drawn as `SidebarCarryPose`
/// says: one card that is a row, a short row, a small icon or a large
/// avatar, and everything between them. The picture taken as it was lifted,
/// a row's title and an avatar's name come and go over the card; the mark is
/// one view that travels.
@MainActor
final class SidebarCarryView: UIView {
    private let card = UIView()
    private let whole = UIImageView()
    private let title = UIImageView()
    /// The title fades out where the card is too short for it.
    private let titleFade = CAGradientLayer()
    private let landed = UIImageView()
    private let mark = SidebarTileView()
    private let name = UILabel()
    /// The mark's middle in the lifted picture, in the short row's, and in
    /// the picture of the row it lands as.
    private let wholeMark: CGPoint
    private var landedMark = CGPoint.zero
    private let carriesItem: Bool

    /// `row`: what it stands for, nil for a whole widget, which has no mark.
    init(image: UIImage, mark wholeMark: CGPoint, row: Row?, images: Images?) {
        self.wholeMark = wholeMark
        carriesItem = row != nil
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        accessibilityIdentifier = "home-carry"
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowRadius = SidebarCarryLayout.shadowRadius
        layer.shadowOffset = CGSize(width: 0, height: SidebarCarryLayout.shadowOffset)
        layer.shadowOpacity = 0
        // A whole widget's rows stand on the ground, not on a card of their own.
        card.backgroundColor = row == nil ? .clear : UIColor(Palette.groupedCard)
        card.layer.cornerCurve = .continuous
        card.clipsToBounds = true
        addSubview(card)
        whole.image = image
        whole.frame.size = image.size
        title.alpha = 0
        titleFade.colors = [UIColor.black.cgColor, UIColor.black.cgColor, UIColor.clear.cgColor]
        titleFade.startPoint = CGPoint(x: 0, y: 0.5)
        titleFade.endPoint = CGPoint(x: 1, y: 0.5)
        title.layer.mask = titleFade
        landed.alpha = 0
        name.font = .systemFont(ofSize: SidebarTilesLayout.Avatar.nameSize, weight: .medium)
        name.textAlignment = .center
        name.lineBreakMode = .byTruncatingTail
        name.textColor = UIColor(Palette.rowText)
        name.text = row?.label
        name.alpha = 0
        for view in [whole, title, landed, name] { card.addSubview(view) }
        if let row {
            mark.bounds.size = CGSize(width: Metrics.mark, height: Metrics.mark)
            mark.apply(row, look: .mark, selected: false, images: images)
            mark.isAccessibilityElement = false
            card.addSubview(mark)
        }
        mark.alpha = 0
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The short row's title, once it is drawn.
    func setTitle(_ image: UIImage) {
        title.image = image
        title.frame.size = image.size
        placeTitle()
    }

    /// The row it lands as, drawn whole: it comes in over the short one's
    /// title, the words in the same place.
    func setLanded(_ image: UIImage, mark: CGPoint) {
        landed.image = image
        landed.frame.size = image.size
        landedMark = mark
        landed.frame.origin = CGPoint(x: self.mark.center.x - mark.x, y: self.mark.center.y - mark.y)
        // Over the words already there, which go once it covers them.
        UIView.animate(withDuration: 0.12, animations: { self.landed.alpha = 1 }) { _ in self.title.alpha = 0 }
    }

    func show(_ pose: SidebarCarryPose) {
        bounds.size = pose.size
        center = pose.center
        card.frame = bounds
        card.layer.cornerRadius = max(0, min(pose.radius, pose.size.height / 2))
        mark.center = pose.mark
        let scale = max(0.01, pose.markSide / Metrics.mark)
        mark.transform = CGAffineTransform(scaleX: scale, y: scale)
        whole.frame.origin = CGPoint(x: pose.mark.x - wholeMark.x, y: pose.mark.y - wholeMark.y)
        landed.frame.origin = CGPoint(x: pose.mark.x - landedMark.x, y: pose.mark.y - landedMark.y)
        name.frame = pose.nameFrame
        whole.alpha = pose.whole
        mark.alpha = pose.markShown
        name.alpha = pose.nameShown
        title.alpha = landed.image == nil ? pose.titleShown : min(title.alpha, pose.titleShown)
        // Its own outline, so its shadow costs nothing to draw as it moves; a
        // whole widget's follows what its picture shows.
        if carriesItem { layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: card.layer.cornerRadius).cgPath }
        placeTitle()
    }

    private static let titleEnd: CGFloat = 10
    private static let titleFading: CGFloat = 20

    private func placeTitle() {
        title.frame.origin = CGPoint(x: mark.center.x - GroupedSidebarMetrics.endCenter, y: mark.center.y - title.frame.height / 2)
        let end = card.bounds.width - title.frame.minX - Self.titleEnd
        let fades = end < title.bounds.width - Self.titleEnd - 1
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        titleFade.frame = CGRect(x: 0, y: 0, width: fades ? max(1, end) : title.bounds.width, height: title.bounds.height)
        titleFade.locations = fades ? [0, NSNumber(value: Double(max(0, 1 - Self.titleFading / max(1, end)))), 1] : [0, 1, 1]
        CATransaction.commit()
    }
}

/// What says where a carried item lands (`SidebarLandingLayout.Aimed`), over
/// the list and under the picture, in greys: a line between two rows or two
/// tiles, an outline on the folder or empty place that takes it, and the
/// other forms it can be pinned in, each a ghost of it, at the line's end.
@MainActor
final class SidebarLandingView: UIView {
    /// Holds the marks in the list's content, so they ride with it.
    private let content = UIView()
    private let across = UIView()
    private let down = UIView()
    private let target = UIView()
    private let bar = UIView()
    private var forms: [SidebarLandingFormView] = []
    private var shown: SidebarLandingLayout.Aimed?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        addSubview(content)
        for line in [across, down] {
            line.layer.cornerRadius = SidebarLandingLayout.Metrics.line / 2
            line.backgroundColor = UIColor(Palette.rowText).withAlphaComponent(0.5)
        }
        across.accessibilityIdentifier = "home-landing-line"
        down.accessibilityIdentifier = "home-landing-line-tiles"
        target.accessibilityIdentifier = "home-landing-target"
        target.backgroundColor = UIColor(Palette.rowText).withAlphaComponent(0.08)
        target.layer.borderWidth = 1.5
        target.layer.cornerCurve = .continuous
        bar.accessibilityIdentifier = "home-landing-forms"
        bar.backgroundColor = UIColor(Palette.groupedGround)
        bar.layer.cornerRadius = SidebarTilesLayout.radius + SidebarLandingLayout.Metrics.formInset
        bar.layer.cornerCurve = .continuous
        bar.layer.shadowColor = UIColor.black.cgColor
        bar.layer.shadowOpacity = 0.16
        bar.layer.shadowRadius = 12
        bar.layer.shadowOffset = CGSize(width: 0, height: 4)
        for view in [target, across, down, bar] {
            view.alpha = 0
            content.addSubview(view)
        }
        colorBorders()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.colorBorders() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func colorBorders() {
        target.layer.borderColor = UIColor(Palette.rowText).withAlphaComponent(0.4).resolvedColor(with: traitCollection).cgColor
    }

    /// Where the list's content starts in this view.
    func ride(_ origin: CGPoint) { content.frame.origin = origin }

    /// What it says now; nil for nothing. `row`: whose ghosts the forms are.
    func show(_ aimed: SidebarLandingLayout.Aimed?, row: Row?, images: Images?) {
        guard aimed != shown else { return }
        shown = aimed
        let line = aimed?.line
        let runs = line.map { $0.width >= $0.height }
        place(across, at: runs == true ? line : nil)
        place(down, at: runs == false ? line : nil)
        place(target, at: aimed?.target)
        if let box = aimed?.target { target.layer.cornerRadius = min(GroupedSidebarMetrics.radius, box.height / 2) }
        if let offered = aimed?.offered, let row { build(offered.forms, row: row, images: images) }
        if let box = aimed?.offered?.frame { bar.layer.shadowPath = UIBezierPath(roundedRect: CGRect(origin: .zero, size: box.size), cornerRadius: bar.layer.cornerRadius).cgPath }
        place(bar, at: aimed?.offered?.frame)
        guard let offered = aimed?.offered else { return }
        for (index, form) in forms.enumerated() {
            form.frame = offered.forms[index].frame.offsetBy(dx: -offered.frame.minX, dy: -offered.frame.minY)
            form.set(over: index == offered.over)
        }
    }

    /// What is in sight glides to where it says now; what isn't comes in there.
    private func place(_ view: UIView, at frame: CGRect?) {
        let seen = view.alpha > 0
        if let frame, !seen {
            UIView.performWithoutAnimation { view.frame = frame }
        }
        guard frame != nil || seen else { return }
        UIView.animate(withDuration: 0.16, delay: 0, options: [.curveEaseOut, .beginFromCurrentState, .allowUserInteraction]) {
            if let frame { view.frame = frame }
            view.alpha = frame == nil ? 0 : 1
        }
    }

    private func build(_ offered: [SidebarLandingLayout.Offered.Form], row: Row, images: Images?) {
        guard offered.count != forms.count || !zip(offered, forms).allSatisfy({ $0.shape == $1.shape && $0.apart == $1.apart }) else { return }
        for form in forms { form.removeFromSuperview() }
        forms = offered.map { SidebarLandingFormView(shape: $0.shape, apart: $0.apart, row: row, images: images) }
        for form in forms { bar.addSubview(form) }
    }
}

/// One form offered: a ghost of the item as it would be pinned, darker with
/// the finger on it. One that starts a widget of its own wears a "+".
@MainActor
private final class SidebarLandingFormView: UIView {
    let shape: SidebarLandingLayout.Shape
    let apart: Bool
    private let mark = SidebarTileView()
    private let plus = UIImageView()

    init(shape: SidebarLandingLayout.Shape, apart: Bool, row: Row, images: Images?) {
        self.shape = shape
        self.apart = apart
        super.init(frame: .zero)
        layer.cornerRadius = SidebarTilesLayout.radius
        layer.cornerCurve = .continuous
        backgroundColor = UIColor(Palette.rowText).withAlphaComponent(0.06)
        mark.bounds.size = CGSize(width: Metrics.mark, height: Metrics.mark)
        mark.apply(row, look: .mark, selected: false, images: images)
        mark.isAccessibilityElement = false
        mark.alpha = 0.55
        addSubview(mark)
        if apart {
            plus.image = Glyphs.image("add", size: 14)
            plus.tintColor = UIColor(Palette.rowText)
            plus.contentMode = .center
            addSubview(plus)
        }
        isAccessibilityElement = false
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func set(over: Bool) {
        UIView.animate(withDuration: 0.12, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.backgroundColor = UIColor(Palette.rowText).withAlphaComponent(over ? 0.18 : 0.06)
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let side = shape == .avatar ? SidebarTilesLayout.Avatar.picture * 0.9 : SidebarTilesLayout.mark
        mark.center = CGPoint(x: bounds.midX, y: bounds.midY)
        mark.transform = CGAffineTransform(scaleX: side / Metrics.mark, y: side / Metrics.mark)
        plus.frame = CGRect(x: bounds.maxX - 18, y: 2, width: 16, height: 16)
    }
}

/// The small handle over a widget, which carries it whole: quiet, there
/// for a finger that looks for it.
@MainActor
final class SidebarHandleView: UIView {
    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        layer.cornerRadius = SidebarLandingLayout.handleSize.height / 2
        backgroundColor = UIColor(Palette.rowText).withAlphaComponent(0.16)
        accessibilityIdentifier = "home-widget-handle"
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Puts `handle` in `view` at `frame`, or takes it away for nil.
    static func place(_ handle: inout SidebarHandleView?, at frame: CGRect?, in view: UIView) {
        guard let frame else {
            handle?.removeFromSuperview()
            handle = nil
            return
        }
        let shown = handle ?? SidebarHandleView()
        if shown.superview !== view { view.addSubview(shown) }
        shown.frame = frame
        handle = shown
    }
}
#endif
