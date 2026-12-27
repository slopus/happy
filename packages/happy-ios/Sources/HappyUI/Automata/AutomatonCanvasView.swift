#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// An automaton's canvas: the dotted grid, its own card at the origin, its
/// widgets at their grid frames and the arrows between them. Every widget,
/// the card and the arrows sit on one layer whose transform is the camera
/// (`CanvasLayerTransform`): a pan or a pinch sets that transform and
/// redraws the grid, and lays nothing out again. A double tap fits
/// everything; the button in the corner recentres on the card. Nothing is
/// edited here but the widgets' forms.
final class AutomatonCanvasView: UIView, UIGestureRecognizerDelegate, GenUIFieldRevealing {
    let context: AutomatonCanvasContext
    let card = AutomatonCardView()
    /// What a fit or a glide keeps clear of: the bar and the safe area.
    var safeArea = LayoutInsets() {
        didSet { if safeArea != oldValue { setNeedsLayout() } }
    }
    private(set) var camera = CanvasCamera()
    private var placed = false
    private(set) var canvas = AutomataWire.Canvas()
    private var shownOnce = false
    private let grid = AutomatonGridView()
    private let world = UIView()
    private let arrowsHost = UIView()
    private var widgets: [String: AutomatonWidgetView] = [:]
    private var arrows: [String: AutomatonArrowView] = [:]
    private let recenter = UIButton(type: .system)
    private let pan = UIPanGestureRecognizer()
    private let pinch = UIPinchGestureRecognizer()
    private let doubleTap = UITapGestureRecognizer()
    private var pinchAt: CGPoint?
    private var glide: (from: CanvasCamera, to: CanvasCamera, start: CFTimeInterval, link: CADisplayLink)?
    /// A glide asked for before the canvas had a size, made once it has one.
    private var pendingFocus: String??
    /// What passes under the bar fades into the ground there, so the title
    /// is never read over a widget.
    private let headerScrim = HeaderScrimView()
    private let tap = UITapGestureRecognizer()
    /// A form's field with the keyboard, and the keyboard's top edge here.
    private weak var field: UIView?
    private var fieldAbove: CGFloat = 0
    private var keyboardTop = CGFloat.greatestFiniteMagnitude

    static let glideDuration: CFTimeInterval = 0.45

    init(context: AutomatonCanvasContext) {
        self.context = context
        super.init(frame: .zero)
        clipsToBounds = true
        backgroundColor = UIColor(Palette.surface)
        accessibilityIdentifier = "automaton-canvas"
        addSubview(grid)
        world.layer.anchorPoint = .zero
        arrowsHost.isUserInteractionEnabled = false
        world.addSubview(arrowsHost)
        card.images = context.images
        world.addSubview(card)
        addSubview(world)
        addSubview(headerScrim)
        var configuration: UIButton.Configuration
        if #available(iOS 26.0, *) { configuration = .glass() } else { configuration = .gray() }
        configuration.image = .icon(.ionicons("locate-outline"), size: 22)
        configuration.cornerStyle = .capsule
        recenter.configuration = configuration
        recenter.accessibilityLabel = Strings.Automata.recenter
        recenter.accessibilityIdentifier = "automaton-recenter"
        recenter.addAction(UIAction { [weak self] _ in self?.focus(nil, animated: true) }, for: .primaryActionTriggered)
        addSubview(recenter)
        pan.addTarget(self, action: #selector(panned(_:)))
        pan.maximumNumberOfTouches = 2
        pan.delegate = self
        pinch.addTarget(self, action: #selector(pinched(_:)))
        pinch.delegate = self
        doubleTap.numberOfTapsRequired = 2
        doubleTap.delaysTouchesEnded = false
        doubleTap.addTarget(self, action: #selector(doubleTapped))
        // A tap away from a field lets its keyboard go.
        tap.cancelsTouchesInView = false
        tap.delegate = self
        tap.addTarget(self, action: #selector(tappedAway))
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardMoved(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        for recognizer in [pan, pinch, doubleTap, tap] as [UIGestureRecognizer] { addGestureRecognizer(recognizer) }
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in
            for arrow in self.arrows.values { arrow.applyColors() }
            self.grid.setNeedsDisplay()
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // MARK: Content

    /// The canvas as its feed has it now: widgets made, changed in place
    /// or gone, arrows routed again; the camera stays where it is.
    func show(_ state: AutomatonCanvasFeed.State) {
        let canvas = state.shown
        for (id, view) in widgets { view.show(state, id: id) }
        guard canvas != self.canvas || !shownOnce else { return }
        shownOnce = true
        self.canvas = canvas
        var gone = Set(widgets.keys)
        for widget in canvas.widgets {
            gone.remove(widget.id)
            if let view = widgets[widget.id], !view.kindChanged(widget) {
                view.show(widget)
            } else {
                widgets[widget.id]?.removeFromSuperview()
                let view = AutomatonWidgetView(widget: widget, context: context)
                world.addSubview(view)
                widgets[widget.id] = view
                view.show(state, id: widget.id)
            }
            widgets[widget.id]?.frame = AutomatonCanvasLayout.frame(Self.rect(widget))
        }
        for id in gone { widgets.removeValue(forKey: id)?.removeFromSuperview() }
        card.frame = AutomatonCanvasLayout.frame(AutomatonCanvasLayout.base)
        // The layer covers everything, so every widget takes its touches;
        // the arrows' own coordinates are canvas points too.
        let bounds = AutomatonCanvasLayout.bounds(canvas.widgets.map(Self.rect)).insetBy(dx: -Self.margin, dy: -Self.margin)
        if world.bounds != bounds {
            world.bounds = bounds
            arrowsHost.frame = bounds
            arrowsHost.bounds = bounds
            applyCamera()
        }
        showArrows()
        setNeedsLayout()
    }

    /// Room past the outermost widget, for arrows that bow out and their labels.
    private static let margin: CGFloat = 240

    static func rect(_ widget: AutomataWire.Widget) -> CanvasGridRect {
        CanvasGridRect(x: widget.x, y: widget.y, w: widget.w, h: widget.h)
    }

    private func rect(of id: String) -> CanvasGridRect? {
        id == AutomataWire.baseId ? AutomatonCanvasLayout.base : canvas.widgets.first { $0.id == id }.map(Self.rect)
    }

    private func showArrows() {
        var gone = Set(arrows.keys)
        for arrow in canvas.arrows {
            guard let from = rect(of: arrow.from.widget), let to = rect(of: arrow.to.widget),
                  let fromSide = CanvasSide(rawValue: arrow.from.side), let toSide = CanvasSide(rawValue: arrow.to.side) else { continue }
            gone.remove(arrow.id)
            let view = arrows[arrow.id] ?? {
                let view = AutomatonArrowView()
                arrowsHost.addSubview(view)
                arrows[arrow.id] = view
                return view
            }()
            let start = AutomatonCanvasLayout.anchor(from, side: fromSide, index: arrow.from.index)
            let end = AutomatonCanvasLayout.anchor(to, side: toSide, index: arrow.to.index)
            let route = AutomatonCanvasLayout.route(CanvasArrowShape(rawValue: arrow.shape) ?? .straight, from: start, fromSide: fromSide, to: end, toSide: toSide)
            view.show(arrow, route: route, in: arrowsHost.bounds)
        }
        for id in gone { arrows.removeValue(forKey: id)?.removeFromSuperview() }
    }

    // MARK: Camera

    private func applyCamera() {
        let transform = CanvasLayerTransform(camera: camera, origin: world.bounds.origin)
        world.transform = CGAffineTransform(a: transform.scale, b: 0, c: 0, d: transform.scale, tx: transform.tx, ty: transform.ty)
        grid.camera = camera
    }

    private func set(_ camera: CanvasCamera) {
        self.camera = camera
        applyCamera()
    }

    private var viewport: LayoutInsets { AutomatonCanvasChrome.viewport(safeArea: safeArea) }

    /// Everything in sight.
    func fit(animated: Bool) {
        let fit = CanvasCamera.fitting(canvas.widgets.map(Self.rect), in: bounds.size, insets: viewport)
        animated ? glide(to: fit) : set(fit)
    }

    /// Glides to a widget, or to the card for nil, centred at 100% where it fits.
    func focus(_ widgetId: String?, animated: Bool) {
        guard bounds.width > 0, placed else { pendingFocus = .some(widgetId); return }
        let target = widgetId.flatMap(rect(of:)) ?? AutomatonCanvasLayout.base
        let focus = CanvasCamera.focusing(target, in: bounds.size, insets: viewport)
        animated ? glide(to: focus) : set(focus)
    }

    /// Zoomed by `factor` about the screen's middle, gliding there, as a pinch would.
    func zoom(by factor: CGFloat) {
        glide(to: camera.zoomed(by: factor, around: CGPoint(x: bounds.midX, y: bounds.midY)))
    }

    private func glide(to target: CanvasCamera) {
        glide?.link.invalidate()
        let link = CADisplayLink(target: self, selector: #selector(glided(_:)))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        glide = (camera, target, CACurrentMediaTime(), link)
    }

    private func stopGlide() {
        glide?.link.invalidate()
        glide = nil
    }

    @objc private func glided(_ link: CADisplayLink) {
        guard let glide else { return link.invalidate() }
        let t = min(1, (CACurrentMediaTime() - glide.start) / Self.glideDuration)
        let centre = CGPoint(x: bounds.midX, y: bounds.midY)
        set(t >= 1 ? glide.to : CanvasCamera.blend(from: glide.from, to: glide.to, t: CanvasCamera.ease(t), centre: centre))
        if t >= 1 { stopGlide(); sharpen() }
    }

    /// At rest, text is drawn again at the zoom it is seen at, so a widget
    /// read close up stays crisp; a pan or a pinch never redraws it.
    private func sharpen() {
        let scale = min(6, max(1, camera.scale) * (window?.screen.scale ?? 3))
        func walk(_ layer: CALayer) {
            if layer.contentsScale != scale, layer.delegate is UILabel || layer is CATextLayer {
                layer.contentsScale = scale
                layer.setNeedsDisplay()
            }
            layer.sublayers?.forEach(walk)
        }
        walk(world.layer)
    }

    // MARK: Gestures

    @objc private func panned(_ recognizer: UIPanGestureRecognizer) {
        if recognizer.state == .began { stopGlide() }
        let moved = recognizer.translation(in: self)
        recognizer.setTranslation(.zero, in: self)
        set(camera.panned(by: moved))
        if recognizer.state == .ended { sharpen() }
    }

    @objc private func pinched(_ recognizer: UIPinchGestureRecognizer) {
        let at = recognizer.location(in: self)
        switch recognizer.state {
        case .began:
            stopGlide()
            pinchAt = at
        case .changed:
            // Two fingers moving together pan too.
            let last = pinchAt ?? at
            set(camera.panned(by: CGPoint(x: at.x - last.x, y: at.y - last.y)).zoomed(by: recognizer.scale, around: at))
            recognizer.scale = 1
            pinchAt = at
        default:
            pinchAt = nil
            sharpen()
        }
    }

    @objc private func doubleTapped() { fit(animated: true) }

    @objc private func tappedAway() { endEditing(true) }

    /// Only while a field has the keyboard, and never for a touch on
    /// another control, which is the control's.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard gestureRecognizer === tap else { return true }
        guard field?.isFirstResponder == true else { return false }
        var view = touch.view
        while let current = view, current !== self {
            if current is UIControl || current is UITextView { return false }
            view = current.superview
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        gestureRecognizer === tap || (gestureRecognizer === pan && other === pinch) || (gestureRecognizer === pinch && other === pan)
    }

    /// A widget whose content scrolls keeps an up-and-down drag for itself.
    override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        guard recognizer === pan else { return super.gestureRecognizerShouldBegin(recognizer) }
        let velocity = pan.velocity(in: self)
        guard abs(velocity.y) > abs(velocity.x), let hit = hitTest(pan.location(in: self), with: nil) else { return true }
        var view: UIView? = hit
        while let current = view, current !== self {
            if let scroll = current as? UIScrollView, scroll.isScrollEnabled, scroll.contentSize.height > scroll.bounds.height + 1 { return false }
            view = current.superview
        }
        return true
    }

    // MARK: Fields

    func genUIReveal(_ view: UIView, above: CGFloat) {
        // In its own widget first, where that scrolls.
        var parent = view.superview
        while let current = parent, current !== world {
            if let scroll = current as? UIScrollView {
                scroll.scrollRectToVisible(view.convert(view.bounds, to: scroll).inset(by: UIEdgeInsets(top: -above, left: 0, bottom: -12, right: 0)), animated: false)
                break
            }
            parent = current.superview
        }
        // Then the canvas, clear of the bar and the keyboard.
        let frame = view.convert(view.bounds, to: self)
        let room = Self.fieldRoom
        let floor = min(keyboardTop, bounds.height - safeArea.bottom) - room
        let ceiling = safeArea.top + room
        var dy: CGFloat = 0
        if frame.maxY > floor { dy = floor - frame.maxY }
        if frame.minY - above * camera.scale + dy < ceiling { dy = ceiling - (frame.minY - above * camera.scale) }
        if abs(dy) > 0.5 { glide(to: camera.panned(by: CGPoint(x: 0, y: dy))) }
    }

    func genUIFieldBeganEditing(_ field: UIView, above: CGFloat) {
        self.field = field
        fieldAbove = above
        genUIReveal(field, above: above)
    }

    private static let fieldRoom: CGFloat = 16

    @objc private func keyboardMoved(_ note: Notification) {
        guard let screen = window?.screen, let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let local = convert(end, from: screen.coordinateSpace)
        keyboardTop = local.isEmpty || local.minY >= bounds.maxY ? .greatestFiniteMagnitude : local.minY
        guard keyboardTop < bounds.maxY, let field, field.isFirstResponder else { return }
        genUIReveal(field, above: fieldAbove)
    }

    // MARK: Layout

    override func layoutSubviews() {
        super.layoutSubviews()
        grid.frame = bounds
        headerScrim.setLayoutFrame(HeaderScrim.frame(width: bounds.width, barFoot: safeArea.top))
        world.layer.position = .zero
        recenter.frame = AutomatonCanvasChrome.recenter(size: bounds.size, safeArea: safeArea)
        guard bounds.width > 0, bounds.height > 0 else { return }
        if !placed {
            // Everything first; a glide asked for meanwhile starts from there.
            placed = true
            fit(animated: false)
            sharpen()
        }
        if let pending = pendingFocus {
            pendingFocus = nil
            focus(pending, animated: true)
        }
    }
}

/// The canvas's dots, drawn for the camera: a grid unit apart, doubling
/// while they would crowd (`CanvasGridDots`).
final class AutomatonGridView: UIView {
    var camera = CanvasCamera() {
        didSet { if camera != oldValue { setNeedsDisplay() } }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        isUserInteractionEnabled = false
        contentMode = .redraw
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext() else { return }
        let dots = CanvasGridDots(camera: camera, size: bounds.size)
        let side: CGFloat = 1.5
        context.setFillColor(UIColor(Palette.textSecondary).withAlphaComponent(0.35).resolvedColor(with: traitCollection).cgColor)
        for row in 0..<dots.rows {
            for column in 0..<dots.columns {
                let point = CGPoint(x: dots.first.x + CGFloat(column) * dots.step, y: dots.first.y + CGFloat(row) * dots.step)
                context.addEllipse(in: CGRect(x: point.x - side / 2, y: point.y - side / 2, width: side, height: side))
            }
        }
        context.fillPath()
    }
}

/// One arrow in canvas points: its route stroked in its line's style,
/// width and colour, its heads, and its label in a pill on its middle.
final class AutomatonArrowView: UIView {
    private let line = CAShapeLayer()
    private let heads = CAShapeLayer()
    private let pill = UIView()
    private let label = UILabel()
    private var colour = "muted"

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        line.fillColor = nil
        line.lineJoin = .round
        layer.addSublayer(line)
        layer.addSublayer(heads)
        label.font = Fonts.ui(.medium, size: 11)
        pill.layer.cornerCurve = .continuous
        pill.addSubview(label)
        addSubview(pill)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// `canvas`: the canvas points the arrows' layer covers, which this
    /// view covers too, so its own coordinates are canvas points.
    func show(_ arrow: AutomataWire.Arrow, route: CanvasArrowRoute, in canvas: CGRect) {
        frame = canvas
        bounds = canvas
        colour = arrow.color
        let path = CGMutablePath()
        path.move(to: route.start)
        for segment in route.segments {
            switch segment {
            case .line(let point): path.addLine(to: point)
            case .curve(let c1, let c2, let point): path.addCurve(to: point, control1: c1, control2: c2)
            }
        }
        line.path = path
        line.lineWidth = CGFloat(arrow.width)
        let style = CanvasArrowLine(rawValue: arrow.line) ?? .solid
        line.lineDashPattern = AutomatonCanvasLayout.dashes(style, width: arrow.width).map { NSNumber(value: Double($0)) }
        line.lineCap = style == .dotted ? .round : .butt
        let tips: [(CGPoint, CGPoint)] = switch arrow.heads {
        case "start": [(route.start, route.startDirection)]
        case "both": [(route.start, route.startDirection), (route.end, route.endDirection)]
        case "none": []
        default: [(route.end, route.endDirection)]
        }
        let drawn = CGMutablePath()
        for (tip, direction) in tips {
            drawn.addLines(between: AutomatonCanvasLayout.head(tip: tip, direction: direction, width: arrow.width))
            drawn.closeSubpath()
        }
        heads.path = drawn
        label.text = arrow.label
        pill.isHidden = arrow.label?.isEmpty != false
        if !pill.isHidden {
            let placed = AutomatonCanvasChrome.label(middle: route.middle, text: label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude)))
            pill.frame = placed.pill
            label.frame = placed.text.offsetBy(dx: -placed.pill.minX, dy: -placed.pill.minY)
            pill.layer.cornerRadius = placed.pill.height / 2
        }
        applyColors()
    }

    /// The theme's colour for the arrow's name.
    private var ink: ColorToken {
        switch colour {
        case "text": Palette.text
        case "accent": GenUITone.accent.ink
        case let name where name.hasPrefix("chart-"): GenUIColors.series(Int(name.dropFirst("chart-".count)) ?? 1)
        default: GenUIColors.muted
        }
    }

    func applyColors() {
        let ink = UIColor(ink).resolvedColor(with: traitCollection)
        line.strokeColor = ink.cgColor
        heads.fillColor = ink.cgColor
        label.textColor = ink
        pill.backgroundColor = UIColor(Palette.surface)
        pill.layer.borderColor = ink.withAlphaComponent(0.35).cgColor
        pill.layer.borderWidth = 1
    }
}
#endif
