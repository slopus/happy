#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

extension ChatTextStyle {
    /// `font` where text is drawn in `environment`: at its text size, or
    /// as designed where there is none. Safe off main.
    func font(in environment: TextEnvironment?) -> UIFont {
        environment.map { font(in: $0) } ?? font
    }

    /// Like `TextStyle.attributes`: a fixed line height centres the glyphs in
    /// the line the way React Native does. In an `environment`, the size and
    /// the line height grow by RN's multiplier and the kern stays as given
    /// (`scaled(_:)`); `font` is then the caller's font at that size, and the
    /// text carries its screen's pixels (`chatDisplayScale`).
    func attributes(
        color: UIColor, font: UIFont? = nil, alignment: NSTextAlignment = .natural, lineBreakMode: NSLineBreakMode = .byWordWrapping,
        in environment: TextEnvironment? = nil
    ) -> [NSAttributedString.Key: Any] {
        let style = environment.map { scaled($0.scale) } ?? self
        let font = font ?? self.font(in: environment)
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = alignment
        paragraph.lineBreakMode = lineBreakMode
        var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color, .paragraphStyle: paragraph]
        if let lineHeight = style.lineHeight {
            paragraph.minimumLineHeight = lineHeight
            paragraph.maximumLineHeight = lineHeight
            attributes[.baselineOffset] = (lineHeight - font.lineHeight) / 4
        }
        if style.letterSpacing != 0 { attributes[.kern] = style.letterSpacing }
        if let environment { attributes[.chatDisplayScale] = environment.displayScale }
        return attributes
    }

    func string(
        _ text: String, color: ColorToken, alignment: NSTextAlignment = .natural, lineBreakMode: NSLineBreakMode = .byWordWrapping,
        in environment: TextEnvironment? = nil
    ) -> NSAttributedString {
        NSAttributedString(
            string: uppercase ? text.uppercased() : text,
            attributes: attributes(color: UIColor(color), alignment: alignment, lineBreakMode: lineBreakMode, in: environment)
        )
    }
}

/// Markdown spans as one attributed paragraph in a block's style: bold and
/// italic swap the face, inline code takes the mono style, links are
/// underlined and carry their URL (`RenderSpans`). In an `environment`,
/// every face is at its text size. `everyLink` makes any address a link,
/// for a document whose screen resolves its relative ones. `links` reads
/// where a Happy link goes in the conversation (`ChatLinks.kind`); without
/// it only web addresses and settings and file links are links.
enum ChatSpans {
    static func string(
        _ spans: [MarkdownSpan], style: ChatTextStyle, color: ColorToken, in environment: TextEnvironment?, everyLink: Bool = false, links: References? = nil,
        displayMath: Bool = false
    ) -> NSAttributedString {
        let result = NSMutableAttributedString()
        let uiColor = UIColor(color)
        for span in spans {
            var spanStyle = style
            if span.styles.contains(.code) {
                spanStyle = ChatTextStyles.markdownCode
                spanStyle.lineHeight = style.lineHeight
            } else if span.styles.contains(.bold) || span.styles.contains(.semibold) {
                spanStyle = style.with(style.strongFace)
            } else if span.styles.contains(.italic) {
                spanStyle = style.with(style.emphasisFace)
            }
            let font = spanStyle.font(in: environment)
            let base = style.attributes(color: uiColor, font: font, alignment: displayMath ? .center : .natural, in: environment)
            var attributes = link(span.url, base, style: style, in: environment, everyLink: everyLink, links: links)
            if let math = span.math, let attachment = ChatMath.attachment(
                math, display: displayMath, font: font, color: (attributes[.foregroundColor] as? UIColor) ?? uiColor,
                scale: environment.map { min(3, max(1, $0.displayScale)) } ?? 2
            ) {
                attributes[.attachment] = attachment
                attributes[.chatMathSource] = span.text
                attributes.removeValue(forKey: .baselineOffset)
                attributes.removeValue(forKey: .kern)
                result.append(NSAttributedString(string: "\u{FFFC}", attributes: attributes))
            } else {
                result.append(NSAttributedString(string: span.text, attributes: attributes))
            }
        }
        return result
    }

    /// A person's message as typed (desktop's `messagePlainTextSegments`):
    /// its words as they are, and each link drawn as a message's are.
    static func plain(_ segments: [HappyReferences.PlainSegment], style: ChatTextStyle, color: ColorToken, in environment: TextEnvironment?, links: References) -> NSAttributedString {
        let result = NSMutableAttributedString()
        let uiColor = UIColor(color)
        for segment in segments {
            let base = style.attributes(color: uiColor, in: environment)
            switch segment {
            case .text(let words):
                result.append(NSAttributedString(string: words, attributes: base))
            case .link(let words, let url):
                result.append(NSAttributedString(string: words, attributes: link(url, base, style: style, in: environment, everyLink: false, links: links)))
            }
        }
        return result
    }

    /// `attributes` for words linking to `url`: underlined and carrying it
    /// where a tap goes somewhere, marked busy where its agent works; a
    /// person, a channel or anything else a `happy://` reference names in
    /// the strong face and the mention's ink, a person on a tint when it
    /// is the reader. A team server's code is inert text: only the scanner
    /// takes one.
    private static func link(
        _ url: String?, _ attributes: [NSAttributedString.Key: Any], style: ChatTextStyle, in environment: TextEnvironment?, everyLink: Bool, links: References?
    ) -> [NSAttributedString.Key: Any] {
        guard let url, !url.isEmpty, !ServerLink.isServerLink(url) else { return attributes }
        var attributes = attributes
        func linked(busy: Bool = false) -> [NSAttributedString.Key: Any] {
            attributes[.underlineStyle] = NSUnderlineStyle.single.rawValue
            attributes[.chatLink] = url
            if busy { attributes[.chatBusy] = true }
            return attributes
        }
        guard let links else {
            return everyLink || LegacyMarkdown.isHTTPLink(url) || ChatLinks.drawn(url) ? linked() : attributes
        }
        switch ChatLinks.kind(url, references: links) {
        case .web, .elsewhere, .contextFile: return linked()
        case .here(let link, let busy):
            // What a `happy://` reference names (a task, bot, automaton,
            // chat, artifact, Space or Surface) reads as a mention does,
            // under its live name, and opens on a tap; a file, settings or
            // message link, and a share link written out, stay links.
            guard case .reference = link.target, HappyLink.isHappyURL(url) else { return linked(busy: busy) }
            attributes[.foregroundColor] = UIColor(Palette.mention)
            attributes[.font] = style.with(style.strongFace).font(in: environment)
            attributes[.chatMention] = true
            attributes[.chatLink] = url
            if busy { attributes[.chatBusy] = true }
            return attributes
        case .mention(let me):
            attributes[.foregroundColor] = UIColor(Palette.mention)
            attributes[.font] = style.with(style.strongFace).font(in: environment)
            attributes[.chatMention] = true
            if me { attributes[.backgroundColor] = UIColor(Palette.mentionMe) }
            return attributes
        case .channel:
            // A channel reads as a mention does, and opens on a tap.
            attributes[.foregroundColor] = UIColor(Palette.mention)
            attributes[.font] = style.with(style.strongFace).font(in: environment)
            attributes[.chatMention] = true
            attributes[.chatLink] = url
            return attributes
        case .words: return everyLink ? linked() : attributes
        }
    }
}

/// The band a busy link's words carry (desktop's ShimmerText, `sheen`): the
/// words stay as drawn, and a pale copy of them alone is wiped through.
enum ChatSheen {
    /// A `.sheen` for each busy link in `layout`, drawn at `frame` on `ground`.
    static func items(_ layout: ChatTextLayout, frame: CGRect, ground: ColorToken) -> [ChatDrawItem] {
        let string = layout.string
        var items: [ChatDrawItem] = []
        string.enumerateAttribute(.chatBusy, in: NSRange(location: 0, length: string.length)) { value, range, _ in
            guard value != nil else { return }
            let rects = layout.selectionRects(for: range)
            guard let first = rects.first else { return }
            let run = rects.dropFirst().reduce(first) { $0.union($1) }
            let copy = NSMutableAttributedString(attributedString: string)
            copy.addAttribute(.foregroundColor, value: UIColor.clear, range: NSRange(location: 0, length: copy.length))
            copy.removeAttribute(.backgroundColor, range: NSRange(location: 0, length: copy.length))
            let ink = (string.attribute(.foregroundColor, at: range.location, effectiveRange: nil) as? UIColor).map { ColorToken($0) } ?? Palette.text
            copy.addAttribute(.foregroundColor, value: UIColor(Shimmer.highlight(.sheen, ink: ink, ground: ground)), range: range)
            items.append(.sheen(ChatTextLayout(copy, width: layout.width, maxLines: layout.maxLines), frame: frame, run: run))
        }
        return items
    }
}

extension NSAttributedString.Key {
    /// A tappable http(s) link's URL. Not `.link`: that one makes TextKit
    /// recolour the run.
    static let chatLink = NSAttributedString.Key("HappyChatLink")
    /// A link to a conversation whose work runs now: its words carry the
    /// band (`ChatSheen`). TextKit ignores it.
    static let chatBusy = NSAttributedString.Key("HappyChatBusy")
    /// A person or channel named in a message, in the mention's ink: a
    /// filled bubble draws it in its own ink instead (`ChatPlanner.inked`).
    /// TextKit ignores it.
    static let chatMention = NSAttributedString.Key("HappyChatMention")
    /// The pixels per point of the screen text made at a text size is drawn
    /// on (`TextEnvironment.displayScale`), so `ChatTextLayout` rounds its
    /// box up to that screen's pixels. TextKit ignores it.
    static let chatDisplayScale = NSAttributedString.Key("HappyChatDisplayScale")
    /// The TeX source of a single, atomic attachment, including delimiters.
    static let chatMathSource = NSAttributedString.Key("HappyChatMathSource")
}

extension NSAttributedString {
    var chatSelectionReplacements: [Int: String] {
        var replacements: [Int: String] = [:]
        enumerateAttribute(.chatMathSource, in: NSRange(location: 0, length: length)) { value, range, _ in
            guard let source = value as? String else { return }
            for offset in range.location..<NSMaxRange(range) { replacements[offset] = source }
        }
        return replacements
    }

    var chatPlainText: String {
        let replacements = chatSelectionReplacements
        guard !replacements.isEmpty else { return string }
        let result = NSMutableString(string: string)
        for offset in replacements.keys.sorted(by: >) {
            if let source = replacements[offset] { result.replaceCharacters(in: NSRange(location: offset, length: 1), with: source) }
        }
        return result as String
    }

    /// Keep attachments within a narrow column and allow a formula to grow
    /// its line. Copy the attributes instead of mutating a cached attachment.
    fileprivate func fittingChatMath(width: CGFloat) -> NSAttributedString {
        let replacements = chatSelectionReplacements
        guard !replacements.isEmpty else { return self }
        let result = NSMutableAttributedString(attributedString: self)
        let ns = string as NSString
        var paragraphs: Set<NSRange> = []
        for offset in replacements.keys {
            let range = NSRange(location: offset, length: 1)
            paragraphs.insert(ns.paragraphRange(for: range))
            guard let original = attribute(.attachment, at: offset, effectiveRange: nil) as? NSTextAttachment,
                  original.bounds.width > width else { continue }
            let fitted = NSTextAttachment()
            fitted.image = original.image
            let scale = max(width, 0) / original.bounds.width
            fitted.bounds = original.bounds.applying(CGAffineTransform(scaleX: scale, y: scale))
            result.addAttribute(.attachment, value: fitted, range: range)
        }
        for paragraph in paragraphs {
            enumerateAttribute(.paragraphStyle, in: paragraph) { value, range, _ in
                guard let style = value as? NSParagraphStyle, style.maximumLineHeight > 0,
                      let mutable = style.mutableCopy() as? NSMutableParagraphStyle else { return }
                mutable.maximumLineHeight = 0
                result.addAttribute(.paragraphStyle, value: mutable, range: range)
            }
        }
        return result
    }
}

/// Text laid out once at one width and then only drawn.
///
/// TextKit objects may be used from any thread, one thread at a time. This
/// one is built and fully laid out on the measuring queue, then handed to
/// the main thread, which only reads it; nothing mutates it after `init`.
final class ChatTextLayout: @unchecked Sendable {
    /// The width the text was wrapped at.
    let width: CGFloat
    let maxLines: Int
    /// The used size, rounded up to the screen's pixels as React Native
    /// rounds a Text's box, or to whole points for text made at the
    /// designed size, which says no screen (`chatDisplayScale`).
    let size: CGSize
    /// How far in from the wrapping width's left edge the text starts: 0
    /// unless it is centred or set from the right in a width wider than it.
    let leading: CGFloat
    let string: NSAttributedString
    private let manager: NSLayoutManager
    private let container: NSTextContainer
    private let storage: NSTextStorage
    // UltraList draws on its display queue while the main thread can hit
    // test the same immutable plan. TextKit itself requires serial access.
    private let access = NSRecursiveLock()

    init(_ string: NSAttributedString, width: CGFloat, maxLines: Int = 0) {
        self.string = string
        self.width = width
        self.maxLines = maxLines
        storage = NSTextStorage(attributedString: string.fittingChatMath(width: width))
        manager = NSLayoutManager()
        container = NSTextContainer(size: CGSize(width: max(0, width), height: .greatestFiniteMagnitude))
        container.lineFragmentPadding = 0
        container.maximumNumberOfLines = maxLines
        if maxLines > 0 { container.lineBreakMode = .byTruncatingTail }
        manager.addTextContainer(container)
        storage.addLayoutManager(manager)
        if string.length == 0 {
            size = .zero
            leading = 0
        } else {
            manager.ensureLayout(for: container)
            let used = manager.usedRect(for: container)
            let scale = string.attribute(.chatDisplayScale, at: 0, effectiveRange: nil) as? CGFloat ?? 0
            size = CGSize(width: min(PixelGrid.ceil(used.width, scale: scale), max(0, width)), height: PixelGrid.ceil(used.height, scale: scale))
            leading = max(0, used.minX)
        }
    }

    /// Unwrapped: one line per source line, as wide as the longest.
    convenience init(unwrapped string: NSAttributedString) {
        self.init(string, width: 100_000)
    }

    /// Draws into the current context with the text's top-left at `origin`.
    func draw(at origin: CGPoint, visibleRect: CGRect? = nil) {
        access.lock()
        defer { access.unlock() }
        guard string.length > 0 else { return }
        let range = visibleRect.map {
            manager.glyphRange(forBoundingRect: $0.offsetBy(dx: -origin.x, dy: -origin.y), in: container)
        } ?? manager.glyphRange(for: container)
        manager.drawBackground(forGlyphRange: range, at: origin)
        manager.drawGlyphs(forGlyphRange: range, at: origin)
    }

    /// The character under a point in the text's own coordinates.
    func characterIndex(at point: CGPoint) -> Int? {
        access.lock()
        defer { access.unlock() }
        guard string.length > 0, CGRect(origin: .zero, size: size).insetBy(dx: -4, dy: -4).contains(point) else { return nil }
        var fraction: CGFloat = 0
        let glyph = manager.glyphIndex(for: point, in: container, fractionOfDistanceThroughGlyph: &fraction)
        let rect = manager.boundingRect(forGlyphRange: NSRange(location: glyph, length: 1), in: container)
        guard rect.insetBy(dx: -6, dy: -6).contains(point) else { return nil }
        return manager.characterIndexForGlyph(at: glyph)
    }

    func link(at point: CGPoint) -> String? {
        guard let index = characterIndex(at: point), index < string.length else { return nil }
        return string.attribute(.chatLink, at: index, effectiveRange: nil) as? String
    }

    /// How far the last line reaches from the left (Telegram's
    /// `trailingLineWidth`): the room after it is where a bubble's time
    /// may go.
    var trailingWidth: CGFloat {
        access.lock()
        defer { access.unlock() }
        guard string.length > 0 else { return 0 }
        let glyphs = manager.glyphRange(for: container)
        guard glyphs.length > 0 else { return 0 }
        let used = manager.lineFragmentUsedRect(forGlyphAt: NSMaxRange(glyphs) - 1, effectiveRange: nil)
        // A text ending in a line break ends on an empty line.
        if string.string.last?.isNewline == true { return 0 }
        return min(width, used.maxX)
    }

    /// Each line as drawn at `origin`, with where each of its characters
    /// ends, for showing a reply a character at a time (`RevealMap`). Off
    /// the main thread: it walks every glyph.
    func revealLines(at origin: CGPoint) -> [RevealMap.Line] {
        access.lock()
        defer { access.unlock() }
        guard string.length > 0 else { return [] }
        var lines: [RevealMap.Line] = []
        let all = manager.glyphRange(for: container)
        manager.enumerateLineFragments(forGlyphRange: all) { [manager] fragment, used, _, glyphs, _ in
            let characters = manager.characterRange(forGlyphRange: glyphs, actualGlyphRange: nil)
            guard characters.length > 0, glyphs.length > 0 else { return }
            // A glyph's place is where it starts; a character ends where
            // the next glyph starts, the last at the line's used end.
            var starts: [CGFloat] = []
            starts.reserveCapacity(glyphs.length)
            for glyph in glyphs.location..<NSMaxRange(glyphs) {
                starts.append(fragment.minX + manager.location(forGlyphAt: glyph).x)
            }
            var ends: [CGFloat] = []
            ends.reserveCapacity(characters.length)
            var last = used.minX
            for character in characters.location..<NSMaxRange(characters) {
                let glyph = min(max(0, manager.glyphIndexForCharacter(at: character) - glyphs.location), starts.count - 1)
                let end = glyph + 1 < starts.count ? starts[glyph + 1] : used.maxX
                last = max(last, end)
                ends.append(origin.x + last)
            }
            let frame = CGRect(x: origin.x + used.minX, y: origin.y + fragment.minY, width: used.width, height: fragment.height)
            lines.append(RevealMap.Line(frame: frame, ends: ends))
        }
        return lines
    }

    // MARK: Selection

    /// The characters a selection of `range` covers, one rect per line
    /// fragment, from the layout that draws the glyphs: each line's full
    /// height, from the first glyph's left to the last one's right.
    func selectionRects(for range: NSRange) -> [CGRect] {
        access.lock()
        defer { access.unlock() }
        let range = NSIntersectionRange(range, NSRange(location: 0, length: string.length))
        guard range.length > 0 else { return [] }
        let glyphs = manager.glyphRange(forCharacterRange: range, actualCharacterRange: nil)
        let ns = string.string as NSString
        var rects: [CGRect] = []
        manager.enumerateLineFragments(forGlyphRange: glyphs) { line, _, _, lineGlyphs, _ in
            var part = NSIntersectionRange(lineGlyphs, glyphs)
            // A wrapped line's trailing space and a paragraph's newline are
            // not highlighted: the line's rect stops on its last glyph.
            while part.length > 0, NSMaxRange(part) == NSMaxRange(lineGlyphs) {
                let character = ns.character(at: self.manager.characterIndexForGlyph(at: NSMaxRange(part) - 1))
                guard let scalar = UnicodeScalar(character), CharacterSet.whitespacesAndNewlines.contains(scalar) else { break }
                part.length -= 1
            }
            guard part.length > 0 else { return }
            let box = self.manager.boundingRect(forGlyphRange: part, in: self.container)
            if box.width > 0 { rects.append(CGRect(x: box.minX, y: line.minY, width: box.width, height: line.height)) }
        }
        return rects
    }

    /// The place between characters nearest `point`, in the text's own
    /// coordinates, wherever the point is: a dragged handle's.
    func caretIndex(nearest point: CGPoint) -> Int {
        access.lock()
        defer { access.unlock() }
        guard string.length > 0 else { return 0 }
        var fraction: CGFloat = 0
        let glyph = manager.glyphIndex(for: point, in: container, fractionOfDistanceThroughGlyph: &fraction)
        // Past the last line's foot: its end. Above the first: the start.
        if point.y >= manager.usedRect(for: container).maxY { return string.length }
        if point.y < 0 { return 0 }
        var index = manager.characterIndexForGlyph(at: glyph)
        if fraction > 0.5 { index += 1 }
        // Never after a line's breaking newline: on the line it ends.
        let ns = string.string as NSString
        if index > 0, index <= ns.length, fraction > 0.5, ns.character(at: index - 1) == 0x0A { index -= 1 }
        return min(max(0, index), string.length)
    }

    /// The word around character `index`, as Telegram finds it
    /// (`CFStringTokenizer` by word in the current locale), or the one
    /// character when there is no word there.
    func wordRange(at index: Int) -> NSRange {
        let ns = string.string as NSString
        guard ns.length > 0 else { return NSRange(location: 0, length: 0) }
        let index = min(max(0, index), ns.length - 1)
        let tokenizer = CFStringTokenizerCreate(kCFAllocatorDefault, ns as CFString, CFRange(location: 0, length: ns.length), kCFStringTokenizerUnitWord, CFLocaleCopyCurrent())
        var token = CFStringTokenizerGoToTokenAtIndex(tokenizer, index)
        if token.isEmpty { token = CFStringTokenizerAdvanceToNextToken(tokenizer) }
        let found = CFStringTokenizerGetCurrentTokenRange(tokenizer)
        if !token.isEmpty, found.location <= index, found.location + found.length > index {
            return NSRange(location: found.location, length: found.length)
        }
        return ns.rangeOfComposedCharacterSequence(at: index)
    }
}

/// One piece of text measured at whatever widths a layout asks for. The
/// layout that ends up placed is picked afterwards by its frame, so the
/// text that is drawn is exactly the text that was measured.
final class MeasuredText {
    let string: NSAttributedString
    let maxLines: Int
    private var layouts: [ChatTextLayout] = []

    init(_ string: NSAttributedString, maxLines: Int = 0) {
        self.string = string
        self.maxLines = maxLines
    }

    var measurable: Measurable {
        Measurable { [self] width in layout(width: width).size }
    }

    /// The last line's width when wrapped at a width (`trailingWidth`), as
    /// the width of what it measures.
    var trailing: Measurable {
        Measurable { [self] width in CGSize(width: layout(width: width).trailingWidth, height: 0) }
    }

    /// Its widest piece no line can break inside (a word, without the
    /// spaces after it), on one line.
    var widestWord: CGFloat {
        let text = string.string as NSString
        guard text.length > 0 else { return 0 }
        let tokens = CFStringTokenizerCreate(nil, text as CFString, CFRange(location: 0, length: text.length), kCFStringTokenizerUnitLineBreak, nil)
        var widest: CGFloat = 0
        while !CFStringTokenizerAdvanceToNextToken(tokens).isEmpty {
            let token = CFStringTokenizerGetCurrentTokenRange(tokens)
            var range = NSRange(location: token.location, length: token.length)
            while range.length > 0, let last = Unicode.Scalar(text.character(at: NSMaxRange(range) - 1)), CharacterSet.whitespacesAndNewlines.contains(last) { range.length -= 1 }
            if range.length > 0 { widest = max(widest, string.attributedSubstring(from: range).size().width) }
        }
        return widest
    }

    /// How far its last line's glyphs are raised off the line's foot: the
    /// `baselineOffset` a style with a line height sets.
    var lift: CGFloat {
        guard string.length > 0 else { return 0 }
        return (string.attribute(.baselineOffset, at: string.length - 1, effectiveRange: nil) as? CGFloat) ?? 0
    }

    func layout(width: CGFloat) -> ChatTextLayout {
        if let cached = layouts.first(where: { $0.width == width }) { return cached }
        let layout = ChatTextLayout(string, width: width, maxLines: maxLines)
        layouts.append(layout)
        return layout
    }

    /// The layout measured for a placed frame: one wrapped at the frame's
    /// width, or a wider offer that came out at the same size (a bubble
    /// hugging its text) and starts at its left. Centred text measured
    /// wider sits in the middle of that width, so a frame hugging it is
    /// laid out again at its own width.
    func layout(for frame: CGRect) -> ChatTextLayout {
        if let exact = layouts.first(where: { $0.width == frame.width }) { return exact }
        if let fitting = layouts.first(where: { $0.size.height == frame.height && $0.size.width <= frame.width + 0.5 && $0.leading < 0.5 }) {
            return fitting
        }
        return layout(width: frame.width)
    }
}

/// Draws a `ChatTextLayout`. Nothing is measured here.
class ChatTextView: UIView {
    var layout: ChatTextLayout? {
        didSet {
            guard layout !== oldValue, !Self.drawsAlike(layout, oldValue) else { return }
            setNeedsDisplay()
            accessibilityLabel = layout?.string.chatPlainText
        }
    }

    /// Its words are on screen, or it has none to draw.
    var isDrawn: Bool { layer.contents != nil || layout == nil || bounds.isEmpty }

    /// The same words at the same width, planned again as a reply streams
    /// on below them: what is drawn stands.
    static func drawsAlike(_ a: ChatTextLayout?, _ b: ChatTextLayout?) -> Bool {
        guard let a, let b else { return false }
        return a.width == b.width && a.size == b.size && a.maxLines == b.maxLines && a.string.isEqual(to: b.string)
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isOpaque = false
        backgroundColor = .clear
        contentMode = .topLeft
        // Code is clipped at its card until it scrolls sideways.
        clipsToBounds = true
        layer.drawsAsynchronously = true
        isAccessibilityElement = true
        accessibilityTraits = .staticText
        // Dynamic colours resolve when drawn.
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in
            self.setNeedsDisplay()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var frame: CGRect {
        // Content stays top-left while the frame animates; a new size only
        // needs a redraw.
        didSet { if frame.size != oldValue.size { setNeedsDisplay() } }
    }

    override func draw(_ rect: CGRect) {
        layout?.draw(at: .zero)
    }

    func link(at point: CGPoint) -> String? {
        layout?.link(at: point)
    }
}

/// A `ChatTextView` for text taller than `ChatTextTiling.threshold`: a
/// pasted log opened in full. Core Animation draws it a tile at a time, on
/// its own threads, and only the tiles on screen, each only the glyphs in
/// it; the main thread draws nothing and no bitmap is the text's height.
final class ChatTiledTextView: ChatTextView {
    private final class TiledLayer: CATiledLayer {
        // Tiles come in drawn, as the rest of a row does.
        override class func fadeDuration() -> CFTimeInterval { 0 }
    }

    override class var layerClass: AnyClass { TiledLayer.self }

    /// What the drawing threads read: the words and the appearance they
    /// are drawn in, set on the main thread.
    private let drawn = Drawn()

    override init(frame: CGRect) {
        super.init(frame: frame)
        if let tiled = layer as? CATiledLayer {
            tiled.levelsOfDetail = 1
            tiled.levelsOfDetailBias = 0
        }
        layer.drawsAsynchronously = false
        drawn.traits = traitCollection
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _) in
            self.drawn.traits = self.traitCollection
            self.retile()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var layout: ChatTextLayout? {
        didSet { drawn.layout = layout }
    }

    /// The tiles come in as they are drawn; nothing waits on them.
    override var isDrawn: Bool { true }

    override var frame: CGRect {
        didSet { if frame.width != oldValue.width { retile() } }
    }

    private func retile() {
        guard let tiled = layer as? CATiledLayer else { return }
        let scale = max(1, traitCollection.displayScale)
        tiled.tileSize = CGSize(width: max(1, bounds.width) * scale, height: ChatTextTiling.tile * scale)
        setNeedsDisplay()
    }

    /// Called on Core Animation's tile threads, never the main one.
    nonisolated override func draw(_ rect: CGRect) {
        let (layout, traits) = drawn.read()
        guard let layout else { return }
        traits.performAsCurrent { layout.draw(at: .zero, visibleRect: rect) }
    }

    private final class Drawn: @unchecked Sendable {
        private let lock = NSLock()
        private var storedLayout: ChatTextLayout?
        private var storedTraits = UITraitCollection()

        var layout: ChatTextLayout? {
            get { lock.withLock { storedLayout } }
            set { lock.withLock { storedLayout = newValue } }
        }

        var traits: UITraitCollection {
            get { lock.withLock { storedTraits } }
            set { lock.withLock { storedTraits = newValue } }
        }

        func read() -> (ChatTextLayout?, UITraitCollection) {
            lock.withLock { (storedLayout, storedTraits) }
        }
    }
}

/// A `ChatTextView` that draws text coming on screen, as UltraList draws
/// its rows (`ChatNodeDrawing`), into a bitmap off the main thread: a row
/// brought in ahead of the scroll costs the main thread nothing to draw.
/// Text on screen with nothing drawn yet is drawn at once, so nothing
/// shows blank; text that grew shows its last drawing meanwhile.
final class ChatOffMainTextView: ChatTextView {
    private var drawing: Task<Void, Never>?
    /// The width the shown bitmap was drawn at.
    private var drawnWidth: CGFloat?
    /// The words the shown bitmap was drawn for.
    private var drawnLayout: ChatTextLayout?
    /// What shows is a drawing of its words as they are now, not of the
    /// fewer they were (a reply coming out reads its glyphs from it).
    var showsItsLayout: Bool {
        layer.contents != nil && (drawnLayout === layout || Self.drawsAlike(drawnLayout, layout))
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        // Another appearance: drawn again at once, with the rest of the screen.
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in
            self.forget()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override var layout: ChatTextLayout? {
        didSet {
            // Other words than it showed: none until they are drawn. The
            // same words grown, as a reply streams: the last ones meanwhile.
            guard layout !== oldValue else { return }
            if let old = oldValue?.string, let new = layout?.string, Self.grew(old, into: new) { return }
            forget()
        }
    }

    /// `new` starts with all of `old`, its attributes included.
    private static func grew(_ old: NSAttributedString, into new: NSAttributedString) -> Bool {
        old.length > 0 && new.length >= old.length && new.attributedSubstring(from: NSRange(location: 0, length: old.length)).isEqual(to: old)
    }

    /// Nothing drawn, and nothing on its way.
    private func forget() {
        drawing?.cancel()
        drawing = nil
        layer.contents = nil
        drawnWidth = nil
        drawnLayout = nil
        setNeedsDisplay()
    }

    override func display(_ layer: CALayer) {
        drawing?.cancel()
        drawing = nil
        guard let layout, bounds.width > 0, bounds.height > 0 else {
            layer.contents = nil
            drawnWidth = nil
            drawnLayout = nil
            return
        }
        let size = bounds.size
        let traits = traitCollection
        let scale = layer.contentsScale
        // Another width wraps the words elsewhere: what was drawn is wrong.
        if drawnWidth != size.width { layer.contents = nil }
        // On screen with nothing drawn: now. Words that grew, as a reply
        // streams, keep showing the last of them (pinned top-left) until
        // the rest is drawn.
        if layer.contents == nil, let window, !isInHiddenView, convert(bounds, to: window).intersects(window.bounds) {
            layer.contents = Self.draw(layout, size: size, scale: scale, traits: traits)
            drawnWidth = size.width
            drawnLayout = layout
            return
        }
        drawing = Task { [weak self] in
            let image = await Task.detached(priority: .userInitiated) { Self.draw(layout, size: size, scale: scale, traits: traits) }.value
            // Only for the words and size it was drawn for.
            guard !Task.isCancelled, let self, self.layout === layout, self.bounds.size == size else { return }
            self.layer.contents = image
            self.drawnWidth = size.width
            self.drawnLayout = layout
        }
    }

    /// It or a view it is in is hidden, wherever it sits: UltraList builds
    /// the next row ahead of a scroll hidden at its container's top, on
    /// screen, and drawing its words then held a drag's frame 10 ms.
    private var isInHiddenView: Bool {
        sequence(first: self as UIView, next: \.superview).contains { $0.isHidden }
    }

    private nonisolated static func draw(_ layout: ChatTextLayout, size: CGSize, scale: CGFloat, traits: UITraitCollection) -> CGImage? {
        let format = UIGraphicsImageRendererFormat(for: traits)
        format.scale = scale
        format.opaque = false
        // The palette is sRGB: 8 bits a channel, not the wide format's 16,
        // half the bytes to draw and to hand to the render server.
        format.preferredRange = .standard
        return UIGraphicsImageRenderer(size: size, format: format).image { _ in
            traits.performAsCurrent { layout.draw(at: .zero) }
        }.cgImage
    }
}
#endif
