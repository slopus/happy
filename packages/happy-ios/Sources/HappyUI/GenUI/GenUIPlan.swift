#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// What a Gen UI document's layout depends on besides the document and the
/// width: the person's text size and the screen. Theme, image loading, a
/// press or a choice never change a plan.
struct GenUITraits: Hashable, Sendable {
    /// The text size; nil draws at the designed size.
    var text: TextEnvironment?
    /// The screen's pixels per point, for hairlines.
    var displayScale: CGFloat
    /// How far a bare carousel may run past the column on each side: the
    /// host's side margin.
    var bleed: CGFloat

    init(text: TextEnvironment?, displayScale: CGFloat, bleed: CGFloat = MessageLayout.Metrics.marginH) {
        self.text = text
        self.displayScale = displayScale
        self.bleed = bleed
    }

    var hairline: CGFloat { 1 / max(1, displayScale) }
}

/// A Gen UI document laid out at one width: every element's frame and
/// what it draws. Made off the main thread from the document, the width
/// and the traits alone, and never changed after.
struct GenUIPlan: @unchecked Sendable {
    let width: CGFloat
    let root: GenUIPlaced
    let viewers: [String: [GenUIViewerItem]]
    var size: CGSize { root.frame.size }
}

/// One placed element: its frame in its parent's space, what it draws,
/// and what is drawn over it, in order.
struct GenUIPlaced: @unchecked Sendable {
    var key: String
    var frame: CGRect
    var mark: GenUIMark
    var children: [GenUIPlaced] = []
}

/// What a placed element draws. Colours are tokens, resolved when drawn.
enum GenUIMark {
    /// Nothing of its own: it only holds its children.
    case group
    /// A capped chart's control, which expands it in place or folds it back.
    case expand(GenUIExpandMark)
    case surface(GenUISurface)
    /// One device pixel of the divider colour.
    case hairline
    /// Text drawn at the top of its frame, centred down it when the frame
    /// is taller, as a label sets it.
    case text(GenUITextMark)
    /// A shared glyph in `rect` (the frame's own space), tinted.
    case glyph(name: String, ink: ColorToken, rect: CGRect)
    case bar(value: Double, ink: ColorToken)
    case marker(GenUIMarker.Status, rail: Bool)
    case spark([Double], ink: ColorToken)
    case plot(GenUIPlotShape)
    case image(GenUIImage, radius: CGFloat)
    /// A widget's web page, and its title as drawn until that is.
    case html(GenUIHTML, title: NSAttributedString, radius: CGFloat)
    /// Content wider than the frame that scrolls sideways; its children
    /// are in the content's space.
    case scroll(GenUIScrollMark)
    /// Its children, tappable.
    case press(GenUIPressMark)
    /// A button's control; its icon and label are its children.
    case button(GenUIButtonMark)
    /// A code block's own copy control, with its glyph in `rect`.
    case copy(String, rect: CGRect)
    /// A form field (`input`): its children are its parts.
    case input(GenUIInputMark)
    /// A typed field's box, a dropdown's or a select's "Other" box, where
    /// the native control sits (`GenUIFormControls`).
    case field(GenUIFieldMark)
    /// A toggle's switch, native too.
    case toggle(name: String)
    /// One option of a select: a list row, a chip or a picture card. Its
    /// words and picture are its children; its pick is drawn from the form.
    case option(GenUIOptionMark)
    /// The line under a field: its help, or what is wrong with it.
    case fieldNote(GenUIFieldNoteMark)
    /// The line under a form's card: its state, or why it wasn't sent.
    case formStatus(TextEnvironment?)
}

struct GenUISurface {
    var fill: ColorToken?
    var border: ColorToken?
    var borderWidth: CGFloat = 0
    var radius: CGFloat = 0
    var clips = false
}

struct GenUITextMark {
    let layout: ChatTextLayout
    /// Each link's characters and address, for a tap.
    let links: [(range: NSRange, url: String)]
    /// What VoiceOver reads.
    let plain: String
    /// The part of `layout` this mark draws, at its frame's origin; nil for all
    /// of it. A piece past the first is not read by VoiceOver.
    var part: CGRect?
}

struct GenUIScrollMark {
    var contentSize: CGSize
    /// Where a swipe may settle; empty for free scrolling.
    var stops: [CGFloat]
}

struct GenUIPressMark {
    var action: GenUIAction?
    var role: GenUIPress.Role
    var group: String?
    /// The pressed ground, in the press's space: past its content into the
    /// gaps around it, or the content itself for a carousel card.
    var ground: CGRect
    var radius: CGFloat
    /// What VoiceOver reads for it.
    var label: String
}

struct GenUIExpandMark {
    /// The chart's own key, which the host keeps while it is expanded.
    var plot: String
    var expanded: Bool
    /// What is drawn of it, in the control's space; the rest takes the finger.
    var plate: CGRect
}

struct GenUIButtonMark {
    var action: GenUIAction
    var group: String?
    var label: String
    var surface: GenUISurface
    /// The main button's label in the card's own ink, for when it was chosen
    /// or sent and lies on the accent's soft fill; nil for any other button.
    var chosen: GenUITextMark?
}

/// Lays one document out, at any width, from any thread. Each width's plan
/// is made once; the document's elements are read once.
final class GenUIPlanner: @unchecked Sendable {
    let traits: GenUITraits
    let document: GenUIRenderDocument
    private let tree: GenUINode
    private let framesForm: Bool
    private let statusInset: CGFloat
    private let standsAlone: Bool
    private let lock = NSLock()
    private struct Shown: Hashable { var width: CGFloat; var expanded: Set<String> }
    private var plans: [Shown: GenUIPlan] = [:]
    /// The document's elements by which of its charts are expanded.
    private var roots: [Set<String>: GenUIElement] = [:]

    /// `framed`: the whole document in one card, as a direct message draws
    /// it; a root that is a card already is that card, never a second one.
    /// A framed form has the line its state is told on under its card,
    /// as tall whatever the state (FORMS.md, RENDER.md M2), `statusInset`
    /// in from the card's edge where something else draws that edge too.
    /// `standsAlone`: that card is on a chat's wallpaper, in no bubble: a
    /// bubble's ground and corners.
    init(document: GenUIRenderDocument, traits: GenUITraits, framed: Bool = false, statusInset: CGFloat = 0, standsAlone: Bool = false) {
        self.standsAlone = standsAlone
        self.traits = traits
        self.document = document
        let drawn = document.tree()
        var tree = drawn ?? GenUINode(key: "fallback", kind: .text(GenUIText([GenUISpan(document.fallback)], role: .body)))
        if framed, !tree.isCard { tree = GenUINode(key: "#frame", kind: .box(GenUIBox(role: .card), [tree])) }
        self.tree = tree
        framesForm = framed && drawn != nil && document.isForm
        self.statusInset = statusInset
        roots[[]] = root([])
    }

    private func root(_ expanded: Set<String>) -> GenUIElement {
        if let root = roots[expanded] { return root }
        let context = GenUIPlanContext(document: document, traits: traits, expanded: expanded)
        let made = GenUIElements.make(tree, context: context, place: GenUIPlace(inCard: false, bleed: traits.bleed))
        let root = framesForm ? GenUIFormFrameElement(card: made, context: context, inset: statusInset) : made
        roots[expanded] = root
        return root
    }

    /// `expanded` are the charts the person opened past their `maxHeight`,
    /// by key: their screen's to keep, and part of what the height follows.
    func plan(width: CGFloat, expanded: Set<String> = []) -> GenUIPlan {
        let width = max(0, width)
        lock.lock()
        defer { lock.unlock() }
        let shown = Shown(width: width, expanded: expanded)
        if let plan = plans[shown] { return plan }
        let root = root(expanded)
        let size = root.measure(width)
        var placed = root.place(CGRect(x: 0, y: 0, width: width, height: size.height), below: 0)
        if standsAlone, case .surface(var surface) = placed.mark {
            surface.fill = Palette.agentBubble
            surface.radius = MessageLayout.Metrics.messagingRadius
            placed.mark = .surface(surface)
        }
        let plan = GenUIPlan(width: width, root: placed, viewers: document.viewers)
        plans[shown] = plan
        return plan
    }

    func height(width: CGFloat, expanded: Set<String> = []) -> CGFloat { plan(width: width, expanded: expanded).size.height }
}

/// What every element of one document shares while it is laid out.
final class GenUIPlanContext: @unchecked Sendable {
    let document: GenUIRenderDocument
    let traits: GenUITraits
    /// The charts drawn past their `maxHeight`, by key.
    let expanded: Set<String>

    init(document: GenUIRenderDocument, traits: GenUITraits, expanded: Set<String> = []) {
        self.document = document
        self.traits = traits
        self.expanded = expanded
    }

    var environment: TextEnvironment? { traits.text }
    var hairline: CGFloat { traits.hairline }
}

/// Where an element sits, decided by its ancestors.
struct GenUIPlace {
    /// In a card: body text at the card's size, carousels bleed to its edge.
    var inCard: Bool
    /// How far a carousel may run past the column on each side.
    var bleed: CGFloat
    /// The one child of a card with no padding, which clips it to its own corners.
    var flush = false
    /// First among its siblings: a section draws no hairline above it.
    var first = true
    /// In a grid: whether the cell's column aligns to the end. Nil elsewhere.
    var columnEnd: Bool?
}

/// One primitive's layout: how it measures at a width, how it sits among
/// its siblings, and what it draws in a frame.
class GenUIElement: @unchecked Sendable {
    let key: String
    private var sizes: [CGFloat: CGSize] = [:]

    init(key: String) {
        self.key = key
    }

    /// The natural size offered `width`, kept: content never changes.
    final func measure(_ width: CGFloat) -> CGSize {
        let width = max(0, width)
        if let size = sizes[width] { return size }
        let size = natural(width)
        sizes[width] = size
        return size
    }

    /// No wider than `width`; as wide as the content when it doesn't fill.
    func natural(_ width: CGFloat) -> CGSize { CGSize(width: width, height: 0) }
    /// The first baseline from the top.
    func baseline(_ width: CGFloat) -> CGFloat { measure(width).height }
    /// The narrowest it reads at.
    var minWidth: CGFloat { 0 }
    /// Takes what a row has left.
    var grows: Bool { false }
    /// Takes a stretching column's width.
    var fills: Bool { true }
    /// Keeps its width in a row short of room.
    var fixed: Bool { false }
    var neighbour: GenUIMetrics.Neighbour { .graphic }
    /// Where a list's inset hairline above it starts.
    var dividerInset: CGFloat { 0 }
    /// An element a list's leading column holds (a glyph, a thumbnail, a number).
    var isLeading: Bool { false }
    /// A step marker whose rail runs down to the next step.
    var hasRail: Bool { false }

    /// The element in `frame`; `below` is how far under the frame its next
    /// sibling starts, which a step's rail runs across.
    func place(_ frame: CGRect, below: CGFloat) -> GenUIPlaced {
        GenUIPlaced(key: key, frame: frame, mark: .group)
    }

    final var child: GenUIBoxLayout.Child {
        GenUIBoxLayout.Child(
            measure: { [unowned self] in measure($0) }, baseline: { [unowned self] in baseline($0) },
            minWidth: minWidth, grow: grows, fills: fills, fixed: fixed
        )
    }
}

extension GenUINode {
    var isCard: Bool {
        if case .box(let box, _) = kind { return box.role == .card }
        return false
    }

    var isPage: Bool {
        if case .html = kind { return true }
        return false
    }
}

/// Builds the layout for a node.
enum GenUIElements {
    static func make(_ node: GenUINode, context: GenUIPlanContext, place: GenUIPlace) -> GenUIElement {
        switch node.kind {
        case .box(let box, let children): GenUIBoxElement(key: node.key, box, children, context: context, place: place)
        case .grid(let grid, let children): GenUIGridElement(key: node.key, grid, children, context: context, place: place)
        case .scroll(let shape, let most, let children): GenUIScrollElement(key: node.key, shape: shape, most: most, children, context: context, place: place)
        case .switcher(let compact, let regular): GenUISwitchElement(key: node.key, compact: compact, regular: regular, context: context, place: place)
        case .press(let press, let children): GenUIPressElement(key: node.key, press, children, context: context, place: place)
        case .text(let text): GenUITextElement(key: node.key, text, place: place, context: context)
        case .icon(let icon): GenUIIconElement(key: node.key, icon)
        case .image(let image): GenUIImageElement(key: node.key, image, context: context)
        case .html(let page): GenUIHTMLElement(key: node.key, page, inFlush: place.flush, context: context)
        case .pill(let pill): GenUIPillElement(key: node.key, pill, context: context)
        case .button(let button): GenUIButtonElement(key: node.key, button, context: context)
        case .bar(let bar): GenUIBarElement(key: node.key, bar)
        case .marker(let marker): GenUIMarkerElement(key: node.key, marker)
        case .spark(let spark): GenUISparkElement(key: node.key, spark)
        case .plot(let plot): GenUIPlotElement(key: node.key, plot, context: context)
        case .code(let code): GenUICodeElement(key: node.key, code, context: context)
        case .input(let input): GenUIInputElement(key: node.key, input, context: context)
        }
    }
}

extension GenUIPlaced {
    /// Every placed element under this one, this one first, with its frame
    /// in this one's space. A scroll's content is in the scroll's own space.
    func flattened() -> [(placed: GenUIPlaced, frame: CGRect)] {
        var list: [(GenUIPlaced, CGRect)] = [(self, CGRect(origin: .zero, size: frame.size))]
        func walk(_ placed: GenUIPlaced, origin: CGPoint) {
            for child in placed.children {
                let frame = child.frame.offsetBy(dx: origin.x, dy: origin.y)
                list.append((child, frame))
                if case .scroll = child.mark { continue }
                walk(child, origin: frame.origin)
            }
        }
        walk(self, origin: .zero)
        return list
    }
}
#endif
