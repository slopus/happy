#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The colours classes are drawn in: one hue each, by the graph's slots
/// (`MemoryViews.hues`), else picked by its ID (`MemoryViews.hue`).
enum MemoryHues {
    static let all: [(ink: ColorToken, fill: ColorToken)] = [
        (Palette.tileBlue, Palette.tileBlueFill), (Palette.tileGreen, Palette.tileGreenFill), (Palette.tileOrange, Palette.tileOrangeFill),
        (Palette.tilePurple, Palette.tilePurpleFill), (Palette.tileTeal, Palette.tileTealFill), (Palette.tileRed, Palette.tileRedFill),
        (Palette.tileIndigo, Palette.tileIndigoFill),
    ]

    nonisolated static func of(_ classId: String?, in hues: [String: Int] = [:]) -> Int {
        classId.flatMap { hues[$0] } ?? MemoryViews.hue(classId, count: all.count)
    }
}

/// The graph as drawn, worked out off the main thread: each node's point
/// and look, the links among them, and the paths that draw them, by hue.
struct MemoryGraphPlan: @unchecked Sendable {
    struct Node: Equatable, Sendable {
        var id: String
        var name: String
        var point: CGPoint
        var hub: Bool
        var hue: Int
        /// The class it is drawn as a record of, for its card.
        var className: String
        /// Its label's size, at its own size of words.
        var label: CGSize
    }

    var nodes: [Node] = []
    var bounds: CGRect = .zero
    /// The classes' palette slots, for the pages the graph opens.
    var hues: [String: Int] = [:]
    /// The links, a node's own by its index.
    var neighbours: [[Int]] = []
    // Immutable once made: shared with the main thread to draw.
    var edges = CGPath(rect: .zero, transform: nil)
    var dots: [Int: CGPath] = [:]
    var hubs: [Int: CGPath] = [:]

    var isEmpty: Bool { nodes.isEmpty }

    nonisolated static func make(_ graph: MemoryGraph, scale: CGFloat) -> MemoryGraphPlan {
        typealias M = MemoryGraphMetrics
        let shape = MemoryViews.shape(graph)
        let placement = MemoryGraphPlacement(clusters: shape.clusters.map { (members: $0.members.count, hub: $0.id != nil) })
        let small = CardFont(.regular, M.labelSize)
        let large = CardFont(.semiBold, M.hubLabelSize)
        func measure(_ text: String, hub: Bool) -> CGSize {
            CardText.measure(text, font: hub ? large : small, width: 160, maxLines: 1, scale: scale)
        }
        var plan = MemoryGraphPlan()
        plan.hues = MemoryViews.hues(graph, count: MemoryHues.all.count)
        var index: [String: Int] = [:]
        for (cluster, disc) in zip(shape.clusters, placement.discs) {
            let hue = MemoryHues.of(cluster.id, in: plan.hues)
            for (member, point) in zip(cluster.members, disc.members) {
                let name = shape.names[member] ?? member
                index[member] = plan.nodes.count
                plan.nodes.append(Node(id: member, name: name, point: point, hub: false, hue: hue, className: cluster.name, label: measure(name, hub: false)))
            }
            // A hub is drawn over its records.
            if let id = cluster.id, let hub = disc.hub {
                index[id] = plan.nodes.count
                plan.nodes.append(Node(id: id, name: cluster.name, point: hub, hub: true, hue: hue, className: cluster.name, label: measure(cluster.name, hub: true)))
            }
        }
        plan.bounds = placement.bounds
        plan.neighbours = Array(repeating: [], count: plan.nodes.count)
        let edges = CGMutablePath()
        for edge in shape.edges {
            guard let from = index[edge.from], let to = index[edge.to] else { continue }
            plan.neighbours[from].append(to)
            plan.neighbours[to].append(from)
            edges.move(to: plan.nodes[from].point)
            edges.addLine(to: plan.nodes[to].point)
        }
        plan.edges = edges
        var dots: [Int: CGMutablePath] = [:], hubs: [Int: CGMutablePath] = [:]
        for node in plan.nodes {
            let radius = node.hub ? M.hub : M.node
            let circle = CGRect(x: node.point.x - radius, y: node.point.y - radius, width: 2 * radius, height: 2 * radius)
            let path = (node.hub ? hubs[node.hue] : dots[node.hue]) ?? CGMutablePath()
            path.addEllipse(in: circle)
            if node.hub { hubs[node.hue] = path } else { dots[node.hue] = path }
        }
        plan.dots = dots.mapValues { $0 as CGPath }
        plan.hubs = hubs.mapValues { $0 as CGPath }
        return plan
    }
}

/// Memory drawn as a graph (`MemoryGraphPlacement`): each class a hub in
/// its colour with its records around it, the links between them as fine
/// lines. A drag pans, a pinch zooms about the fingers, a double tap zooms
/// in there. Names show on the hubs, and on the records once they are far
/// enough apart. A tap selects the nearest node, lighting its links, and
/// shows its card at the foot, which opens it; a tap on nothing lets go.
final class MemoryGraphView: UIView, UIGestureRecognizerDelegate {
    var onOpen: ((String) -> Void)?

    private let canvas = CALayer()
    private let edgeLayer = CAShapeLayer()
    private var dotLayers: [Int: CAShapeLayer] = [:]
    private var hubLayers: [Int: CAShapeLayer] = [:]
    private let selectedEdges = CAShapeLayer()
    private let ring = CAShapeLayer()
    private let labels = CALayer()
    private var labelPool: [CATextLayer] = []
    private let card = UIControl()
    private let swatch = UIView()
    private let cardTitle = UILabel()
    private let cardSubtitle = UILabel()
    private let chevron = UIImageView(image: Glyphs.image("chevron-forward", size: 16))
    private var plan = MemoryGraphPlan()
    private var viewport = MemoryGraphViewport()
    private var fitted: CGFloat = 1
    /// The person moved the graph: a new plan or size keeps where they are.
    private var moved = false
    private var selected: Int?
    private var pinchAnchor: CGPoint = .zero

    override init(frame: CGRect) {
        super.init(frame: frame)
        clipsToBounds = true
        accessibilityIdentifier = "memory-graph"
        // The graph's transform applies from the view's top left, as the viewport's does.
        canvas.anchorPoint = .zero
        layer.addSublayer(canvas)
        canvas.addSublayer(edgeLayer)
        edgeLayer.fillColor = nil
        edgeLayer.lineCap = .round
        selectedEdges.fillColor = nil
        selectedEdges.lineCap = .round
        ring.fillColor = nil
        layer.addSublayer(labels)
        card.layer.cornerRadius = MemoryGraphMetrics.cardRadius
        card.layer.cornerCurve = .continuous
        card.layer.shadowOpacity = 0.12
        card.layer.shadowRadius = 12
        card.layer.shadowOffset = CGSize(width: 0, height: 4)
        card.accessibilityIdentifier = "memory-graph-card"
        card.isAccessibilityElement = true
        card.accessibilityTraits = .button
        card.isHidden = true
        card.addAction(UIAction { [weak self] _ in self?.openSelected() }, for: .touchUpInside)
        swatch.layer.cornerRadius = MemoryGraphMetrics.cardSwatch / 2
        cardTitle.font = Fonts.ui(.semiBold, size: 16)
        cardSubtitle.font = Fonts.ui(.regular, size: 13)
        for view in [swatch, cardTitle, cardSubtitle, chevron] as [UIView] {
            view.isUserInteractionEnabled = false
            card.addSubview(view)
        }
        addSubview(card)

        let pan = UIPanGestureRecognizer(target: self, action: #selector(panned(_:)))
        pan.maximumNumberOfTouches = 2
        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched(_:)))
        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(doubleTapped(_:)))
        doubleTap.numberOfTapsRequired = 2
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        tap.require(toFail: doubleTap)
        for recognizer in [pan, pinch, doubleTap, tap] as [UIGestureRecognizer] {
            recognizer.delegate = self
            addGestureRecognizer(recognizer)
        }
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.applyColors() }
        applyColors()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        gestureRecognizer.view === other.view && !(gestureRecognizer is UITapGestureRecognizer) && !(other is UITapGestureRecognizer)
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        !(touch.view?.isDescendant(of: card) ?? false)
    }

    /// The graph to draw: a new one keeps the selection where its node is
    /// still there, and where the person moved to.
    func show(_ plan: MemoryGraphPlan) {
        let selectedId = selected.map { self.plan.nodes[$0].id }
        self.plan = plan
        selected = selectedId.flatMap { id in plan.nodes.firstIndex { $0.id == id } }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        edgeLayer.path = plan.edges
        for (hue, layer) in dotLayers where plan.dots[hue] == nil { layer.removeFromSuperlayer(); dotLayers[hue] = nil }
        for (hue, layer) in hubLayers where plan.hubs[hue] == nil { layer.removeFromSuperlayer(); hubLayers[hue] = nil }
        for (hue, path) in plan.dots {
            let layer = dotLayers[hue] ?? CAShapeLayer()
            if dotLayers[hue] == nil { canvas.addSublayer(layer); dotLayers[hue] = layer }
            layer.path = path
        }
        for (hue, path) in plan.hubs {
            let layer = hubLayers[hue] ?? CAShapeLayer()
            if hubLayers[hue] == nil { hubLayers[hue] = layer }
            layer.path = path
        }
        // Links of the selection over the dots, hubs and the ring over all.
        canvas.addSublayer(selectedEdges)
        for layer in hubLayers.values { canvas.addSublayer(layer) }
        canvas.addSublayer(ring)
        CATransaction.commit()
        applyColors()
        if !moved { fit() } else { place() }
        showSelection()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        canvas.frame = bounds
        labels.frame = bounds
        if !moved { fit() } else { place() }
        layoutCard()
    }

    /// The part of the view the bars and the card leave the graph.
    private var visible: CGRect { bounds.inset(by: safeAreaInsets) }

    private func fit() {
        viewport = MemoryGraphViewport.fit(plan.bounds, in: visible)
        fitted = viewport.scale
        place()
    }

    // MARK: Drawing

    private func place() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        canvas.sublayerTransform = CATransform3DMakeAffineTransform(CGAffineTransform(a: viewport.scale, b: 0, c: 0, d: viewport.scale, tx: viewport.offset.x, ty: viewport.offset.y))
        // Lines a hairline on screen at any scale.
        let line = 1 / max(viewport.scale, 0.0001)
        edgeLayer.lineWidth = line
        selectedEdges.lineWidth = 2 * line
        ring.lineWidth = 2.5 * line
        for layer in hubLayers.values { layer.lineWidth = 2 * line }
        placeLabels()
        CATransaction.commit()
    }

    private func placeLabels() {
        typealias M = MemoryGraphMetrics
        let area = bounds.insetBy(dx: -40, dy: -20)
        var shown: [(node: MemoryGraphPlan.Node, frame: CGRect)] = []
        let names = viewport.showsNames
        // The hubs' first, then the selection's, then the records' as room allows.
        var order = plan.nodes.indices.filter { plan.nodes[$0].hub }
        if let selected { order.insert(selected, at: 0) }
        if names { order += plan.nodes.indices.filter { !plan.nodes[$0].hub && $0 != selected } }
        var taken = Set<Int>()
        for index in order where shown.count < M.mostLabels && taken.insert(index).inserted {
            let node = plan.nodes[index]
            let frame = viewport.label(under: node.point, radius: node.hub ? M.hub : M.node, size: node.label)
            guard area.intersects(frame) else { continue }
            shown.append((node, frame))
        }
        while labelPool.count < shown.count {
            let label = CATextLayer()
            label.contentsScale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
            label.alignmentMode = .center
            label.truncationMode = .end
            labels.addSublayer(label)
            labelPool.append(label)
        }
        let ink = UIColor(Palette.text).resolvedColor(with: traitCollection).cgColor
        let quiet = UIColor(Palette.settingsSecondary).resolvedColor(with: traitCollection).cgColor
        for (label, entry) in zip(labelPool, shown) {
            label.isHidden = false
            label.frame = entry.frame
            let font = entry.node.hub ? Fonts.ui(.semiBold, size: M.hubLabelSize) : Fonts.ui(.regular, size: M.labelSize)
            if (label.string as? String) != entry.node.name { label.string = entry.node.name }
            label.font = font
            label.fontSize = font.pointSize
            label.foregroundColor = entry.node.hub ? ink : quiet
        }
        for label in labelPool.dropFirst(shown.count) { label.isHidden = true }
    }

    private func applyColors() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let traits = traitCollection
        func color(_ token: ColorToken) -> CGColor { UIColor(token).resolvedColor(with: traits).cgColor }
        edgeLayer.strokeColor = color(Palette.groupedCellHighlight)
        for (hue, layer) in dotLayers { layer.fillColor = color(MemoryHues.all[hue].ink) }
        for (hue, layer) in hubLayers {
            layer.fillColor = color(Palette.surface)
            layer.strokeColor = color(MemoryHues.all[hue].ink)
        }
        selectedEdges.strokeColor = color(Palette.text)
        ring.strokeColor = color(Palette.text)
        card.backgroundColor = UIColor(Palette.groupedCard)
        card.layer.shadowColor = UIColor.black.cgColor
        cardTitle.textColor = UIColor(Palette.text)
        cardSubtitle.textColor = UIColor(Palette.settingsSecondary)
        chevron.tintColor = UIColor(Palette.settingsSecondary)
        CATransaction.commit()
        placeLabels()
    }

    // MARK: Selection

    private func showSelection() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        guard let selected, plan.nodes.indices.contains(selected) else {
            ring.path = nil
            selectedEdges.path = nil
            card.isHidden = true
            placeLabels()
            return
        }
        let node = plan.nodes[selected]
        let radius = (node.hub ? MemoryGraphMetrics.hub : MemoryGraphMetrics.node) + 3
        ring.path = CGPath(ellipseIn: CGRect(x: node.point.x - radius, y: node.point.y - radius, width: 2 * radius, height: 2 * radius), transform: nil)
        let path = CGMutablePath()
        for other in plan.neighbours[selected] {
            path.move(to: node.point)
            path.addLine(to: plan.nodes[other].point)
        }
        selectedEdges.path = path
        swatch.backgroundColor = UIColor(MemoryHues.all[node.hue].ink)
        cardTitle.text = node.name
        cardSubtitle.text = node.hub ? nil : node.className
        card.accessibilityLabel = [node.name, node.hub ? nil : node.className].compactMap { $0 }.joined(separator: ", ")
        card.isHidden = false
        layoutCard()
        placeLabels()
    }

    private func layoutCard() {
        let layout = MemoryGraphCardLayout(bounds: bounds.size, bottom: safeAreaInsets.bottom, left: safeAreaInsets.left, right: safeAreaInsets.right,
                                           maxWidth: ContentWidth.maxWidth, title: ceil(cardTitle.font.lineHeight),
                                           subtitle: cardSubtitle.text?.isEmpty == false ? ceil(cardSubtitle.font.lineHeight) : 0)
        card.frame = layout.card
        swatch.frame = layout.swatch
        cardTitle.frame = layout.title
        cardSubtitle.frame = layout.subtitle
        chevron.frame = layout.chevron
    }

    private func openSelected() {
        guard let selected, plan.nodes.indices.contains(selected) else { return }
        Haptics.play(.pick)
        onOpen?(plan.nodes[selected].id)
    }

    /// Selects the node with `id`, as a tap on it would (the harness's).
    var hues: [String: Int] { plan.hues }

    func select(_ id: String) {
        selected = plan.nodes.firstIndex { $0.id == id }
        showSelection()
    }

    /// Zooms in on the selection, so names show (the harness's).
    func zoomOnSelection(_ factor: CGFloat) {
        guard let selected else { return }
        moved = true
        let point = viewport.screen(plan.nodes[selected].point)
        let center = CGPoint(x: visible.midX, y: visible.midY)
        viewport = viewport.panned(by: CGPoint(x: center.x - point.x, y: center.y - point.y))
            .zoomed(by: factor, around: center, limits: MemoryGraphViewport.limits(fitted: fitted))
        place()
    }

    // MARK: Gestures

    @objc private func panned(_ recognizer: UIPanGestureRecognizer) {
        guard recognizer.state == .changed else { return }
        moved = true
        viewport = viewport.panned(by: recognizer.translation(in: self))
        recognizer.setTranslation(.zero, in: self)
        place()
    }

    @objc private func pinched(_ recognizer: UIPinchGestureRecognizer) {
        guard recognizer.state == .changed || recognizer.state == .began else { return }
        moved = true
        viewport = viewport.zoomed(by: recognizer.scale, around: recognizer.location(in: self), limits: MemoryGraphViewport.limits(fitted: fitted))
        recognizer.scale = 1
        place()
    }

    @objc private func doubleTapped(_ recognizer: UITapGestureRecognizer) {
        moved = true
        let anchor = recognizer.location(in: self)
        let target = viewport.zoomed(by: 2, around: anchor, limits: MemoryGraphViewport.limits(fitted: fitted))
        viewport = target
        place()
    }

    @objc private func tapped(_ recognizer: UITapGestureRecognizer) {
        let found = viewport.nearest(to: recognizer.location(in: self), in: plan.nodes.map(\.point))
        guard found != selected else { return }
        selected = found
        if found != nil { Haptics.play(.pick) }
        showSelection()
    }
}
#endif
