#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// A plan as Ultraview nodes: one node per placed element at its planned
/// frame. Built off the main thread; Ultraview lays the nodes out, draws
/// them on its display queue and the main thread only applies the result.
struct GenUIBuilt: @unchecked Sendable {
    let plan: GenUIPlan
    let root: UltraNode
    /// The appearance its drawings were first made for.
    let dark: Bool
    /// Nodes whose drawing follows light and dark, and how to draw each.
    let drawn: [(node: UltraNode, make: @Sendable (_ dark: Bool) -> any Drawing)]
    /// The elements of single-choice groups, by key.
    let choices: [String: GenUIChoiceNodes]
    /// The elements that open a secret form or a plugin's page, by key:
    /// marked once its form saved or its plugin was set up.
    let secrets: [String: GenUIChoiceNodes]
    /// Carousels that settle one card at a time.
    let snaps: [(node: UltraScrollNode, stops: [CGFloat])]
    /// Pictures still to load, over their ThumbHash.
    /// Each picture's node and file, and how long its longer side is drawn
    /// in points once it covers its box.
    let images: [(node: UltraNode, file: String, side: CGFloat)]
    /// Those that play, in place of a still: each one's place in the document, too.
    let films: [GenUIFilmNode]
    /// A widget's web pages.
    let pages: [GenUIPageNode]
    /// A form's parts drawn from its state (`GenUIForm`).
    let form: GenUIFormNodes

    /// This card carried onto the nodes `shown` has on screen, where the
    /// two are the same shape: a script's next card, in which only words
    /// and numbers moved. The views stay, so VoiceOver keeps its place and
    /// nothing is mounted again. Nil where the shapes differ, the card is
    /// large, or it has answers, carousels or fields, which hold on to
    /// their own nodes.
    func carried(onto shown: GenUIBuilt) -> GenUIBuilt? {
        for card in [self, shown] where !(card.choices.isEmpty && card.secrets.isEmpty && card.snaps.isEmpty && card.form.isEmpty) { return nil }
        var pairs: [(from: UltraNode, to: UltraNode)] = [(root, shown.root)]
        var next = 0
        while next < pairs.count {
            let (from, to) = pairs[next]
            next += 1
            let new = from.children, old = to.children
            guard type(of: from) == type(of: to), new.count == old.count, pairs.count + new.count <= 400,
                  (from.onPress == nil) == (to.onPress == nil), (from.onPressIn == nil) == (to.onPressIn == nil), (from.drawing == nil) == (to.drawing == nil) else { return nil }
            pairs += zip(new, old).map { ($0, $1) }
        }
        var places: [ObjectIdentifier: UltraNode] = [:]
        for (from, to) in pairs {
            places[ObjectIdentifier(from)] = to
            to.style = from.style
            to.accessibility = from.accessibility
            to.pressedOpacity = from.pressedOpacity
            // Not its press-in and -out, which light the ground beside them: the shown node's own.
            to.onPress = from.onPress
            if let drawing = from.drawing { to.drawing = drawing }
        }
        func place(_ node: UltraNode) -> UltraNode { places[ObjectIdentifier(node)] ?? node }
        return GenUIBuilt(plan: plan, root: shown.root, dark: dark, drawn: drawn.map { (place($0.node), $0.make) }, choices: [:], secrets: [:], snaps: [],
                          images: images.map { (place($0.node), $0.file, $0.side) }, films: films.map { $0.on(place($0.node)) },
                          pages: pages.map { GenUIPageNode(node: place($0.node), key: $0.key, page: $0.page, title: $0.title) }, form: form)
    }
}

/// A web page (`WidgetPageView`), over its node.
struct GenUIPageNode: @unchecked Sendable {
    let node: UltraNode
    let key: String
    let page: GenUIHTML
    let title: NSAttributedString
}

/// A picture that plays (`GenUIMotionView`), over its node.
struct GenUIFilmNode: @unchecked Sendable {
    let node: UltraNode
    /// The element's own, the same from one card of a script to the next.
    let key: String
    let file: String
    let side: CGFloat
    let animate: GenUIImage.Animate

    func on(_ node: UltraNode) -> GenUIFilmNode { GenUIFilmNode(node: node, key: key, file: file, side: side, animate: animate) }
}

/// A choice's nodes: what its group's answer changes.
struct GenUIChoiceNodes: @unchecked Sendable {
    enum Look {
        /// A press: its ground takes the accent's soft fill.
        case press(ground: UltraNode)
        /// A button: an accent ring on the accent's soft fill when chosen;
        /// a secret button's leading glyph, which turns to a check once
        /// its form saved.
        case button(saved: GenUISavedGlyph?)
    }

    let group: String
    let node: UltraNode
    let look: Look
    /// A main button's: whether it was chosen, which its fill and label follow.
    var primary: GenUIPrimaryCell?
    /// A `plugin` element: "Set up" rather than "Saved" when done.
    var plugin = false
    /// A `handbook_apply` element: "Applied", and no longer pressable, when done.
    var applies = false
}

/// Something drawn with UIKit into an Ultraview bitmap, in light or dark.
struct GenUIDrawing: Drawing {
    let dark: Bool
    let body: @Sendable (CGRect) -> Void

    func draw(in context: CGContext, bounds: CGRect) {
        UITraitCollection.appearance(dark: dark, theme: ActiveTheme.current).performAsCurrent {
            UIGraphicsPushContext(context)
            body(bounds)
            UIGraphicsPopContext()
        }
    }
}

/// A picture filling its box, cropped and centred.
struct GenUIPictureDrawing: Drawing {
    let image: UIImage

    func draw(in context: CGContext, bounds: CGRect) {
        guard image.size.width > 0, image.size.height > 0 else { return }
        let scale = max(bounds.width / image.size.width, bounds.height / image.size.height)
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        UIGraphicsPushContext(context)
        image.draw(in: CGRect(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2, width: size.width, height: size.height))
        UIGraphicsPopContext()
    }
}

extension Color {
    /// A token's light and dark values.
    init(_ token: ColorToken) {
        func color(_ rgba: RGBA) -> Color { Color(red: rgba.red, green: rgba.green, blue: rgba.blue, alpha: rgba.alpha) }
        self = .dynamic(light: color(token.light), dark: color(token.dark))
    }
}

/// What a shown document's elements may run where it is shown: the host's
/// rule (`GenUIHost.enables`) and the means the screen has for it. What it
/// can't run is drawn disabled, never dropped (SPEC.md rule 7).
struct GenUIRuns: Equatable, Sendable {
    var host: GenUIHost
    /// A conversation to send `message` into: the origin agent's own.
    var sends: Bool
    /// A form to open the secret actions in.
    var forms: Bool
    var messageOnly = false
    /// A tool call's form whose server takes answers (`capabilities.forms`):
    /// its `submit` elements send. Whether the form is still open is the
    /// form's to say when one is pressed.
    var submits = false
    /// What the reader may do in the team's handbook, once read: a
    /// `handbook_apply` element runs only for one who may apply every page.
    var handbook: GenUIHandbookRights?
    /// Drawn only (a card in a channel): nothing in it runs.
    var displayOnly = false
    /// A widget whose script is running: its own buttons (`WidgetScript.tap`), and no other `tool`.
    var scriptTaps = false

    init(host: GenUIHost, sends: Bool, forms: Bool = false) {
        self.host = host
        self.sends = sends
        self.forms = forms
    }

    /// Everything a host may enable, for a gallery that only reports taps.
    static let reporting = GenUIRuns(host: GenUIHost(server: .happyAgent, origin: true, secretActions: true, plugins: true), sends: true, forms: true)

    func callAsFunction(_ action: GenUIAction) -> Bool {
        if displayOnly { return false }
        if case .submit = action { return submits }
        if WidgetScript.tap(action) != nil { return scriptTaps }
        if messageOnly && !GenUIMessage.enables(action) { return false }
        guard host.enables(action) else { return false }
        switch action {
        case .message: return sends
        case .secret, .clusterSecret: return forms
        case .handbookApply(let pages): return GenUIHandbookRights.mayApply(pages, rights: handbook) == true
        default: return true
        }
    }
}

/// What VoiceOver says of controls beyond their labels, read on the main
/// thread for a build off it.
struct GenUIWords: Equatable, Sendable {
    var copy = "Copy"
    var unavailable = "Unavailable here"
    var expandChart = "Expand chart"
    var collapseChart = "Collapse chart"

    @MainActor static var current: GenUIWords {
        GenUIWords(copy: Strings.Chat.copy, unavailable: Strings.GenUI.unavailable, expandChart: Strings.GenUI.expandChart, collapseChart: Strings.GenUI.collapseChart)
    }
}

extension GenUIAction {
    /// A secret action: its element is marked once its form saved.
    var opensSecretForm: Bool {
        switch self {
        case .secret, .clusterSecret: true
        default: false
        }
    }

    var opensPlugin: Bool {
        if case .plugin = self { return true }
        return false
    }

    var appliesHandbook: Bool {
        if case .handbookApply = self { return true }
        return false
    }

    /// Its element is marked once done: a secret saved, a plugin set up,
    /// handbook pages applied.
    var marksDone: Bool { opensSecretForm || opensPlugin || appliesHandbook }
}

/// Builds a plan's nodes. Used on one thread at a time.
final class GenUINodeBuilder {
    private let interaction: GenUIInteraction
    private let dark: Bool
    private let runs: GenUIRuns
    private let words: GenUIWords
    private var drawn: [(node: UltraNode, make: @Sendable (Bool) -> any Drawing)] = []
    private var choices: [String: GenUIChoiceNodes] = [:]
    private var secrets: [String: GenUIChoiceNodes] = [:]
    private var snaps: [(node: UltraScrollNode, stops: [CGFloat])] = []
    private var images: [(node: UltraNode, file: String, side: CGFloat)] = []
    private var films: [GenUIFilmNode] = []
    private var pages: [GenUIPageNode] = []
    private var form = GenUIFormNodes()

    private init(interaction: GenUIInteraction, dark: Bool, runs: GenUIRuns, words: GenUIWords) {
        self.interaction = interaction
        self.dark = dark
        self.runs = runs
        self.words = words
    }

    /// `interaction` hears the nodes' taps; `dark` is the appearance they
    /// are first drawn in; `runs` says which actions are enabled. Neither
    /// moves anything: the plan is the same for every host.
    static func build(_ plan: GenUIPlan, interaction: GenUIInteraction, dark: Bool, runs: GenUIRuns, words: GenUIWords = GenUIWords()) -> GenUIBuilt {
        let builder = GenUINodeBuilder(interaction: interaction, dark: dark, runs: runs, words: words)
        let root = builder.node(plan.root, absolute: false)
        return GenUIBuilt(plan: plan, root: root, dark: dark, drawn: builder.drawn, choices: builder.choices, secrets: builder.secrets, snaps: builder.snaps,
                          images: builder.images, films: builder.films, pages: builder.pages, form: builder.form)
    }

    /// The longer side, in points, of `image` scaled to cover `box`; the
    /// box's longer side when its stored pixels make no ratio.
    static func coveringSide(_ image: GenUIImage, in box: CGSize) -> CGFloat {
        guard image.width > 0, image.height > 0 else { return max(box.width, box.height) }
        let scale = max(box.width / image.width, box.height / image.height)
        return max(image.width, image.height) * scale
    }

    private func style(_ frame: CGRect, absolute: Bool = true) -> Style {
        var style = Style()
        if absolute {
            style.position = .absolute
            style.left = .points(frame.minX)
            style.top = .points(frame.minY)
        }
        style.width = .points(frame.width)
        style.height = .points(frame.height)
        style.flexShrink = 0
        return style
    }

    private func draws(_ node: UltraNode, _ make: @escaping @Sendable (CGRect) -> Void) {
        let factory: @Sendable (Bool) -> any Drawing = { dark in GenUIDrawing(dark: dark, body: make) }
        node.drawing = factory(dark)
        drawn.append((node, factory))
    }

    /// One placed element and everything under it. Each mark is built by a
    /// method of its own, so this frame, recursed once per level, stays small.
    private func node(_ placed: GenUIPlaced, absolute: Bool = true) -> UltraNode {
        let style = style(placed.frame, absolute: absolute)
        switch placed.mark {
        case .group: return holding(UltraNode(style: style), placed.children)
        case .surface(let surface): return self.surface(placed, surface, style)
        case .expand(let expand): return self.expand(expand, style)
        case .hairline: return hairline(style)
        case .text(let text): return self.text(placed.key, text, style)
        case .glyph(let name, let ink, let rect): return glyph(name, ink, rect, style)
        case .bar(let value, let ink): return bar(value, ink, placed.frame, style)
        case .marker(let status, let rail): return marker(status, rail, style)
        case .spark(let values, let ink): return spark(values, ink, style)
        case .plot(let shape): return plot(shape, style)
        case .image(let image, let radius): return self.image(placed, image, radius, style)
        case .html(let page, let title, let radius): return html(placed, page, title, radius, style)
        case .scroll(let scroll): return self.scroll(placed, scroll, style)
        case .press(let press): return self.press(placed, press, style)
        case .button(let button): return self.button(placed, button, style)
        case .copy(let text, let rect): return copy(text, rect, style)
        case .input: return holding(UltraNode(style: style), placed.children)
        case .field: return field(placed.frame.size, style)
        // The switch itself is native (`GenUIFormControls`).
        case .toggle: return UltraNode(style: style)
        case .option(let option): return self.option(placed, option, style)
        case .fieldNote(let note): return fieldNote(placed, note, style)
        case .formStatus(let environment): return formStatus(environment, style)
        }
    }

    /// A typed field's box; what is typed in it is a native control over it.
    private func field(_ size: CGSize, _ style: Style) -> UltraNode {
        var style = style
        style.backgroundColor = Color(Palette.button)
        style.borderRadius = GenUIFormMetrics.fieldRadius
        let node = UltraNode(style: style)
        var ring = self.style(CGRect(origin: .zero, size: size))
        ring.borderColor = Color(Palette.divider)
        ring.borderWidth = 1
        ring.borderRadius = GenUIFormMetrics.fieldRadius
        ring.pointerEvents = .none
        let border = UltraNode(style: ring)
        node.addChild(border)
        form.boxes.append(border)
        return node
    }

    /// One option: tapped, it is picked or let go (`GenUIInteraction.onPick`).
    private func option(_ placed: GenUIPlaced, _ option: GenUIOptionMark, _ style: Style) -> UltraNode {
        var style = style
        let size = placed.frame.size
        switch option.look {
        case .chip:
            style.backgroundColor = Color(Palette.button)
            style.borderRadius = GenUIMetrics.buttonRadius
        case .card:
            style.backgroundColor = Color(Palette.button)
            style.borderRadius = GenUIFormMetrics.cardRadius
            style.overflow = .hidden
        case .radio, .check:
            break
        }
        let node = UltraNode(style: style)
        // A list row's pressed ground reaches past its words into the card's gaps.
        var ground: UltraNode?
        if option.look == .radio || option.look == .check {
            var groundStyle = self.style(CGRect(origin: .zero, size: size).insetBy(dx: -8, dy: 0))
            groundStyle.borderRadius = 8
            groundStyle.pointerEvents = .none
            let made = UltraNode(style: groundStyle)
            node.addChild(made)
            ground = made
        }
        for child in placed.children {
            let content = self.node(child)
            content.accessibility.hidden = true
            node.addChild(content)
        }
        let cell = GenUIFormCell()
        var indicator: UltraNode?
        if let rect = option.indicator {
            let made = UltraNode(style: self.style(rect))
            let look = option.look
            formDraws(made) { _ in GenUIFormMarks.indicator(look, cell.look, in: CGRect(origin: .zero, size: rect.size)) }
            node.addChild(made)
            indicator = made
        }
        // The ring a picked chip or card takes, over its content.
        var ring: UltraNode?
        if option.look == .chip || option.look == .card {
            var ringStyle = self.style(CGRect(origin: .zero, size: size))
            ringStyle.borderColor = Color(Palette.divider)
            ringStyle.borderWidth = 1
            ringStyle.borderRadius = option.look == .chip ? GenUIMetrics.buttonRadius : GenUIFormMetrics.cardRadius
            ringStyle.pointerEvents = .none
            let made = UltraNode(style: ringStyle)
            node.addChild(made)
            ring = made
        }
        node.accessibility = Accessibility(label: option.label, role: .button, isElement: true)
        let name = option.name
        let value = option.value
        node.onPress = { [weak interaction = self.interaction] in interaction?.onPick?(name, value) }
        if let ground {
            node.onPressIn = { [weak cell] in if cell?.look.enabled == true { ground.updateStyle { $0.backgroundColor = Color(Palette.rowPressed) } } }
            node.onPressOut = { ground.updateStyle { $0.backgroundColor = nil } }
        } else {
            node.pressedOpacity = 0.7
        }
        form.options.append(GenUIOptionNodes(key: placed.key, mark: option, node: node, cell: cell, indicator: indicator, ring: ring))
        return node
    }

    /// The line under a field: its help, or its error in the danger tone.
    private func fieldNote(_ placed: GenUIPlaced, _ note: GenUIFieldNoteMark, _ style: Style) -> UltraNode {
        let node = UltraNode(style: style)
        let cell = GenUIFormCell()
        let help = note.help
        let lines = note.lines
        let environment = note.environment
        formDraws(node) { bounds in
            if let error = cell.look.text {
                let string = GenUIFormText.string(error, GenUIFormText.note, GenUITone.danger.text, in: environment, lines: lines)
                ChatTextLayout(string, width: bounds.width, maxLines: lines).draw(at: .zero)
            } else {
                help?.layout.draw(at: .zero)
            }
        }
        node.accessibility = Accessibility(label: help?.plain ?? "", role: .text)
        form.notes.append(GenUINoteNodes(name: note.name, node: node, cell: cell, help: help?.plain))
        return node
    }

    /// The line under a form's card: its state.
    private func formStatus(_ environment: TextEnvironment?, _ style: Style) -> UltraNode {
        let node = UltraNode(style: style)
        let cell = GenUIFormCell()
        formDraws(node) { bounds in
            guard let text = cell.look.text else { return }
            let color = cell.look.tone.map { $0 == .muted ? Palette.genuiTertiary : $0.text } ?? Palette.genuiTertiary
            let string = GenUIFormText.string(text, GenUIFormText.note, color, in: environment, lines: 1)
            ChatTextLayout(string, width: bounds.width, maxLines: 1).draw(at: .zero)
        }
        node.accessibility = Accessibility(label: "", role: .text)
        form.status = GenUIStatusNodes(node: node, cell: cell)
        return node
    }

    /// Like `draws`, and drawn again whenever the form changes.
    private func formDraws(_ node: UltraNode, _ make: @escaping @Sendable (CGRect) -> Void) {
        let factory: @Sendable (Bool) -> any Drawing = { dark in GenUIDrawing(dark: dark, body: make) }
        node.drawing = factory(dark)
        drawn.append((node, factory))
        form.drawn.append((node, factory))
    }

    private func holding(_ node: UltraNode, _ children: [GenUIPlaced]) -> UltraNode {
        for child in children { node.addChild(self.node(child)) }
        return node
    }

    private func surface(_ placed: GenUIPlaced, _ surface: GenUISurface, _ style: Style) -> UltraNode {
        var style = style
        if let fill = surface.fill { style.backgroundColor = Color(fill) }
        if surface.radius > 0 { style.borderRadius = surface.radius }
        if surface.clips { style.overflow = .hidden }
        let node = holding(UltraNode(style: style), placed.children)
        // A border takes room in layout like padding, which would move
        // the planned children: it is drawn by a node of its own, over them.
        if let border = surface.border, surface.borderWidth > 0 {
            var ring = self.style(CGRect(origin: .zero, size: placed.frame.size))
            ring.borderColor = Color(border)
            ring.borderWidth = surface.borderWidth
            ring.borderRadius = surface.radius
            ring.pointerEvents = .none
            node.addChild(UltraNode(style: ring))
        }
        return node
    }

    private func hairline(_ style: Style) -> UltraNode {
        var style = style
        style.backgroundColor = Color(Palette.divider)
        return UltraNode(style: style)
    }

    private func text(_ key: String, _ text: GenUITextMark, _ style: Style) -> UltraNode {
        let node = UltraNode(style: style)
        let layout = text.layout
        if let part = text.part {
            // Its piece of the text alone, and only the lines that cross it.
            draws(node) { bounds in layout.draw(at: CGPoint(x: -part.minX, y: -part.minY), visibleRect: bounds) }
            node.accessibility = Accessibility(label: text.plain, role: .text)
            node.accessibility.hidden = part.origin != .zero
            return node
        }
        draws(node) { bounds in
            // Set in its frame as a label sets it: centred down it.
            layout.draw(at: CGPoint(x: 0, y: max(0, (bounds.height - layout.size.height) / 2)))
        }
        node.accessibility = Accessibility(label: text.plain, role: .text)
        if let link = text.links.first?.url, runs(.open(link)) {
            node.onPress = { [weak interaction = self.interaction] in interaction?.activate(key, .open(link), group: nil) }
            node.accessibility.role = .link
        }
        return node
    }

    private func glyph(_ name: String, _ ink: ColorToken, _ rect: CGRect, _ style: Style) -> UltraNode {
        let node = UltraNode(style: style)
        draws(node) { _ in GenUIIcons.draw(name, in: rect, ink: UIColor(ink)) }
        return node
    }

    private func bar(_ value: Double, _ ink: ColorToken, _ frame: CGRect, _ style: Style) -> UltraNode {
        var style = style
        style.backgroundColor = Color(GenUITone.neutral.fill)
        style.borderRadius = frame.height / 2
        style.overflow = .hidden
        let node = UltraNode(style: style)
        var fill = self.style(CGRect(x: 0, y: 0, width: frame.width * CGFloat(value), height: frame.height))
        fill.backgroundColor = Color(ink)
        fill.borderRadius = frame.height / 2
        node.addChild(UltraNode(style: fill))
        node.accessibility = Accessibility(label: "\(Int((value * 100).rounded()))%", isElement: true)
        return node
    }

    private func marker(_ status: GenUIMarker.Status, _ rail: Bool, _ style: Style) -> UltraNode {
        let node = UltraNode(style: style)
        draws(node) { bounds in GenUIMarks.marker(status, rail: rail, in: bounds) }
        node.accessibility = Accessibility(label: status.rawValue, isElement: true)
        return node
    }

    private func spark(_ values: [Double], _ ink: ColorToken, _ style: Style) -> UltraNode {
        let node = UltraNode(style: style)
        draws(node) { bounds in GenUIMarks.spark(values, ink: UIColor(ink), in: bounds) }
        return node
    }

    private func plot(_ shape: GenUIPlotShape, _ style: Style) -> UltraNode {
        let node = UltraNode(style: style)
        draws(node) { bounds in
            guard let context = UIGraphicsGetCurrentContext() else { return }
            shape.draw(in: context, bounds: bounds)
        }
        node.accessibility = Accessibility(label: shape.plot.summary, role: .image)
        return node
    }

    /// A capped chart's control: a glyph on a plate of the card's ground,
    /// so the lines under it don't run through it.
    private func expand(_ expand: GenUIExpandMark, _ style: Style) -> UltraNode {
        let node = UltraNode(style: style)
        let plate = expand.plate
        let glyph = Glyphs.image(expand.expanded ? "contract-outline" : "expand-outline", size: GenUIMetrics.expandGlyph)
        draws(node) { _ in
            let ground = UIBezierPath(roundedRect: plate.insetBy(dx: 0.5, dy: 0.5), cornerRadius: 8)
            UIColor(Palette.cardFill).withAlphaComponent(0.92).setFill()
            ground.fill()
            UIColor(Palette.divider).setStroke()
            ground.lineWidth = 1
            ground.stroke()
            let size = glyph.size
            glyph.withTintColor(UIColor(GenUITone.neutral.text).resolvedColor(with: .current), renderingMode: .alwaysOriginal)
                .draw(in: CGRect(x: plate.midX - size.width / 2, y: plate.midY - size.height / 2, width: size.width, height: size.height))
        }
        node.accessibility = Accessibility(label: expand.expanded ? words.collapseChart : words.expandChart, role: .button)
        let plot = expand.plot
        node.onPress = { [weak interaction = self.interaction] in interaction?.onExpand?(plot) }
        node.pressedOpacity = 0.6
        return node
    }

    private func image(_ placed: GenUIPlaced, _ image: GenUIImage, _ radius: CGFloat, _ style: Style) -> UltraNode {
        var style = style
        style.backgroundColor = Color(GenUITone.neutral.fill)
        style.borderRadius = radius
        style.overflow = .hidden
        // An overlay's shade and words are planned over the picture.
        let node = holding(UltraNode(style: style), placed.children)
        if let placeholder = ThumbHashImages.image(image.thumbhash) { node.drawing = GenUIPictureDrawing(image: placeholder) }
        let side = GenUINodeBuilder.coveringSide(image, in: placed.frame.size)
        if let animate = image.animate {
            films.append(GenUIFilmNode(node: node, key: placed.key, file: image.file, side: side, animate: animate))
        } else {
            images.append((node, image.file, side))
        }
        node.accessibility = Accessibility(label: image.alt, role: .image)
        if let viewer = image.viewer {
            let key = placed.key
            node.onPress = { [weak interaction = self.interaction] in interaction?.onViewer?(key, viewer.group, viewer.index) }
            node.pressedOpacity = 0.85
            node.accessibility.role = .button
        }
        return node
    }

    /// The page's box, which `WidgetPageView` fills.
    private func html(_ placed: GenUIPlaced, _ page: GenUIHTML, _ title: NSAttributedString, _ radius: CGFloat, _ style: Style) -> UltraNode {
        var style = style
        style.borderRadius = radius
        style.overflow = .hidden
        let node = UltraNode(style: style)
        pages.append(GenUIPageNode(node: node, key: placed.key, page: page, title: title))
        return node
    }

    private func scroll(_ placed: GenUIPlaced, _ scroll: GenUIScrollMark, _ style: Style) -> UltraNode {
        var content = Style()
        content.width = .points(scroll.contentSize.width)
        content.height = .points(scroll.contentSize.height)
        let node = UltraScrollNode(style: style, contentContainerStyle: content, horizontal: true, children: placed.children.map { self.node($0) })
        node.showsHorizontalScrollIndicator = false
        if !scroll.stops.isEmpty { snaps.append((node, scroll.stops)) }
        return node
    }

    private func press(_ placed: GenUIPlaced, _ press: GenUIPressMark, _ style: Style) -> UltraNode {
        let node = UltraNode(style: style)
        // The pressed ground sits under the content, past it into the gaps.
        var groundStyle = self.style(press.ground)
        groundStyle.borderRadius = press.radius
        groundStyle.pointerEvents = .none
        let ground = UltraNode(style: groundStyle)
        node.addChild(ground)
        for child in placed.children {
            let content = self.node(child)
            content.accessibility.hidden = true
            node.addChild(content)
        }
        let action = press.action.flatMap { runs($0) ? $0 : nil }
        node.accessibility = Accessibility(label: press.label, role: action == nil ? .none : .button, isElement: true)
        guard let action else { return node }
        let key = placed.key
        let group = press.group
        node.onPress = { [weak interaction = self.interaction] in interaction?.activate(key, action, group: group) }
        if press.role == .tile {
            node.pressedOpacity = 0.6
        } else {
            node.onPressIn = { ground.updateStyle { $0.backgroundColor = Color(Palette.rowPressed) } }
            node.onPressOut = { ground.updateStyle { $0.backgroundColor = nil } }
        }
        if case .submit = action { form.submits[key] = GenUIChoiceNodes(group: "", node: node, look: .press(ground: ground)) }
        else if let group { choices[key] = GenUIChoiceNodes(group: group, node: node, look: .press(ground: ground)) }
        if action.marksDone {
            secrets[key] = GenUIChoiceNodes(group: group ?? "", node: node, look: .press(ground: ground), plugin: action.opensPlugin, applies: action.appliesHandbook)
        }
        return node
    }

    private func button(_ placed: GenUIPlaced, _ button: GenUIButtonMark, _ style: Style) -> UltraNode {
        var style = style
        let primary = button.chosen.map { _ in GenUIPrimaryCell() }
        // The main button's is drawn, so it follows the person's theme as its label does.
        if primary == nil, let fill = button.surface.fill { style.backgroundColor = Color(fill) }
        if let border = button.surface.border {
            style.borderColor = Color(border)
            style.borderWidth = button.surface.borderWidth
        }
        style.borderRadius = button.surface.radius
        let enabled = runs(button.action)
        if !enabled { style.opacity = 0.4 }
        let node = UltraNode(style: style)
        let submits = if case .submit = button.action { true } else { false }
        let draws = submits ? formDraws : self.draws
        if let primary, let fill = button.surface.fill {
            let radius = button.surface.radius
            var under = self.style(CGRect(origin: .zero, size: placed.frame.size))
            under.pointerEvents = .none
            let ground = UltraNode(style: under)
            draws(ground) { bounds in
                guard !primary.chosen else { return }
                UIColor(fill).setFill()
                UIBezierPath(cgPath: CGPath(roundedRect: bounds, cornerWidth: min(radius, bounds.height / 2), cornerHeight: min(radius, bounds.height / 2), transform: nil)).fill()
            }
            ground.accessibility.hidden = true
            node.addChild(ground)
        }
        // The label and icon are planned from the button's outer edge;
        // its border's room is taken back.
        let inset = button.surface.border == nil ? 0 : button.surface.borderWidth
        var saved: GenUISavedGlyph?
        for child in placed.children {
            var shifted = child
            shifted.frame = child.frame.offsetBy(dx: -inset, dy: -inset)
            let content: UltraNode
            if enabled, button.action.marksDone, case .glyph(let name, let ink, let rect) = shifted.mark {
                // The glyph a done element turns into a check, a failed one into an `x`.
                let glyph = GenUISavedGlyph()
                saved = glyph
                content = UltraNode(style: self.style(shifted.frame))
                draws(content) { _ in
                    switch glyph.state {
                    case .done: GenUIIcons.draw("check", in: rect, ink: UIColor(ink))
                    case .failed: GenUIIcons.draw("x", in: rect, ink: UIColor(GenUITone.danger.ink))
                    case .none: GenUIIcons.draw(name, in: rect, ink: UIColor(primary?.ink(ink) ?? ink))
                    }
                }
            } else if let primary, case .glyph(let name, let ink, let rect) = shifted.mark {
                content = UltraNode(style: self.style(shifted.frame))
                draws(content) { _ in GenUIIcons.draw(name, in: rect, ink: UIColor(primary.ink(ink))) }
            } else if let primary, let chosen = button.chosen, case .text(let label) = shifted.mark {
                content = UltraNode(style: self.style(shifted.frame))
                draws(content) { bounds in
                    let layout = primary.isOnAccent ? chosen.layout : label.layout
                    layout.draw(at: CGPoint(x: 0, y: max(0, (bounds.height - layout.size.height) / 2)))
                }
            } else {
                content = self.node(shifted)
            }
            content.accessibility.hidden = true
            node.addChild(content)
        }
        node.accessibility = Accessibility(label: button.label, role: .button)
        guard enabled else {
            node.accessibility.hint = words.unavailable
            return node
        }
        let key = placed.key
        let action = button.action
        let group = button.group
        node.onPress = { [weak interaction = self.interaction] in interaction?.activate(key, action, group: group) }
        node.pressedOpacity = 0.6
        if case .submit = action { form.submits[key] = GenUIChoiceNodes(group: "", node: node, look: .button(saved: nil), primary: primary) }
        else if let group { choices[key] = GenUIChoiceNodes(group: group, node: node, look: .button(saved: nil), primary: primary) }
        if action.marksDone {
            secrets[key] = GenUIChoiceNodes(group: group ?? "", node: node, look: .button(saved: saved), primary: primary, plugin: action.opensPlugin, applies: action.appliesHandbook)
        }
        return node
    }

    private func copy(_ text: String, _ rect: CGRect, _ style: Style) -> UltraNode {
        let node = UltraNode(style: style)
        let copied = GenUICopied()
        let factory: @Sendable (Bool) -> any Drawing = { dark in
            GenUIDrawing(dark: dark) { _ in GenUIIcons.draw(copied.shown ? "check" : "copy", in: rect, ink: UIColor(GenUITone.neutral.text)) }
        }
        node.drawing = factory(dark)
        drawn.append((node, factory))
        node.accessibility = Accessibility(label: words.copy, role: .button)
        let dark = dark
        node.onPress = { [weak node] in
            UIPasteboard.general.string = text
            // A check for a moment once it's copied.
            copied.shown = true
            node?.drawing = factory(dark)
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
                copied.shown = false
                node?.drawing = factory(dark)
            }
        }
        return node
    }
}

/// What an element's action came to, as it is drawn.
enum GenUIElementState: Equatable, Sendable { case none, done, failed }

/// Whether a main button was chosen or sent: its own fill goes, for the
/// accent's soft one behind it, and in dark its label takes the card's ink.
final class GenUIPrimaryCell: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false

    var chosen: Bool {
        get { lock.withLock { value } }
        set { lock.withLock { value = newValue } }
    }

    /// Read while drawing, under the traits drawn for. Light keeps its own label.
    var isOnAccent: Bool { chosen && UITraitCollection.current.userInterfaceStyle == .dark }
    func ink(_ own: ColorToken) -> ColorToken { isOnAccent ? Palette.cardTitle : own }
}

/// A secret or plugin button's state: its glyph draws a check when done,
/// an `x` when failed.
final class GenUISavedGlyph: @unchecked Sendable {
    private let lock = NSLock()
    private var value = GenUIElementState.none

    var state: GenUIElementState {
        get { lock.withLock { value } }
        set { lock.withLock { value = newValue } }
    }
}

/// Whether a code block's copy control shows its check.
private final class GenUICopied: @unchecked Sendable {
    private let lock = NSLock()
    private var value = false

    var shown: Bool {
        get { lock.withLock { value } }
        set { lock.withLock { value = newValue } }
    }
}

/// The drawings that aren't text: a step marker and a sparkline.
enum GenUIMarks {
    /// One diameter for every status, in the ink of the tone the theme
    /// gives it: a disc with a check (done) or a cross (failed) in the
    /// card's colour, a ring with a dot half its size (active), an empty
    /// ring (pending). The rail to the next step is a hairline-coloured
    /// line down the rest of `bounds`.
    static func marker(_ status: GenUIMarker.Status, rail: Bool, in bounds: CGRect) {
        let side = GenUIMetrics.marker
        let ring: CGFloat = 1.5
        let ink = UIColor(GenUIColors.marker(status.rawValue).ink)
        if rail {
            let top = side + 4
            UIColor(Palette.divider).setFill()
            UIRectFill(CGRect(x: side / 2 - GenUIMetrics.rail / 2, y: top, width: GenUIMetrics.rail, height: max(0, bounds.height - 4 - top)))
        }
        let disc = CGRect(x: 0, y: 0, width: side, height: side)
        switch status {
        case .done, .failed:
            ink.setFill()
            UIBezierPath(ovalIn: disc).fill()
            GenUIIcons.draw(status == .done ? "check" : "x", in: disc.insetBy(dx: 4, dy: 4), ink: UIColor(Palette.cardFill))
        case .active, .pending:
            ink.setStroke()
            let circle = UIBezierPath(ovalIn: disc.insetBy(dx: ring / 2, dy: ring / 2))
            circle.lineWidth = ring
            circle.stroke()
            if status == .active {
                ink.setFill()
                UIBezierPath(ovalIn: disc.insetBy(dx: side / 4, dy: side / 4)).fill()
            }
        }
    }

    /// A tiny trend line fitted to its box, a soft wash under it and a dot
    /// on the newest value.
    static func spark(_ values: [Double], ink: UIColor, in bounds: CGRect) {
        guard values.count > 1, let context = UIGraphicsGetCurrentContext() else { return }
        let low = values.min() ?? 0
        let high = values.max() ?? 1
        let span = high > low ? high - low : 1
        let box = bounds.insetBy(dx: 3, dy: 3)
        let points = values.enumerated().map { index, value in
            CGPoint(x: box.minX + box.width * CGFloat(index) / CGFloat(values.count - 1), y: box.maxY - box.height * CGFloat((value - low) / span))
        }
        let line = UIBezierPath()
        line.move(to: points[0])
        points.dropFirst().forEach(line.addLine)
        let wash = UIBezierPath(cgPath: line.cgPath)
        wash.addLine(to: CGPoint(x: points[points.count - 1].x, y: bounds.maxY))
        wash.addLine(to: CGPoint(x: points[0].x, y: bounds.maxY))
        wash.close()
        context.saveGState()
        wash.addClip()
        if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [ink.withAlphaComponent(0.16).cgColor, ink.withAlphaComponent(0).cgColor] as CFArray, locations: [0, 1]) {
            context.drawLinearGradient(gradient, start: CGPoint(x: 0, y: box.minY), end: CGPoint(x: 0, y: bounds.maxY), options: [])
        }
        context.restoreGState()
        ink.setStroke()
        line.lineWidth = 1.5
        line.lineJoinStyle = .round
        line.lineCapStyle = .round
        line.stroke()
        let last = points[points.count - 1]
        ink.setFill()
        UIBezierPath(ovalIn: CGRect(x: last.x - 2.5, y: last.y - 2.5, width: 5, height: 5)).fill()
    }
}
#endif
