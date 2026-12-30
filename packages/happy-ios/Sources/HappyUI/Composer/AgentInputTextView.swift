#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UniformTypeIdentifiers

/// The card's text view, which a paste may also attach to: with
/// `onPasteAttachment` set, a picture on the pasteboard offers Paste in the
/// edit menu and pastes as an attachment instead of text.
///
/// Only pictures: a message carries text and pictures alone (the daemon's
/// `send` takes `text` and `image` blocks), so a recording or a file on the
/// pasteboard offers nothing here rather than something that can't be sent.
public final class AgentInputTextView: UITextView {
    /// Attaches the pasteboard's picture; nil pastes as a plain text view does.
    public var onPasteAttachment: (() -> Void)?

    /// Read without asking for the pasteboard's contents, so no prompt shows.
    private var hasPicture: Bool {
        UIPasteboard.general.hasImages
    }

    public override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        if action == #selector(paste(_:)), onPasteAttachment != nil, hasPicture { return true }
        return super.canPerformAction(action, withSender: sender)
    }

    public override func paste(_ sender: Any?) {
        // A copied picture often carries its file name or address as text
        // too: the picture is what was meant. Copied text alone has no picture.
        if let onPasteAttachment, hasPicture {
            onPasteAttachment()
            return
        }
        // Copied text's links to what is on this server are chips.
        if let mentionHome, let copied = UIPasteboard.general.string,
           let pasted = Mentions.compose(pasting: copied, into: text ?? "", at: selectedRange, links: mentionLinks, home: mentionHome) {
            mentionLinks = pasted.links
            insertText(pasted.text)
            return
        }
        super.paste(sender)
    }

    // MARK: Chips

    /// What each chip in the text stands for (`Mentions.compose`).
    var mentionLinks: [String: String] {
        get { chipState.links }
        set { chipState.links = newValue }
    }
    /// The server the draft is written on; nil where a pasted link stays words.
    var mentionHome: Mentions.Home? {
        get { chipState.home }
        set { chipState.home = newValue }
    }

    private final class ChipState {
        var links: [String: String] = [:]
        var home: Mentions.Home?
        var styled = false
        var selectionBefore = NSRange(location: 0, length: 0)
        let layout = ComposerChipLayoutDelegate()
    }

    /// Lazy, in one object: `init(usingTextLayoutManager:)` is UIKit's own
    /// and runs none of this class's initial values.
    private lazy var chipState = ChipState()

    /// Draws the chips' grounds. Once, before there is text.
    func showsChips() {
        guard let textLayoutManager else { return }
        chipState.layout.before = textLayoutManager.delegate
        textLayoutManager.delegate = chipState.layout
    }

    private var chips: [NSRange] {
        mentionLinks.isEmpty ? [] : Mentions.chips(in: textStorage.mutableString, links: mentionLinks).map(\.range)
    }

    /// Each chip in its ink over its ground, and nothing else so; only what
    /// changed is touched, unless `anew`. Never while an input method is
    /// composing: its marked text is not to be restyled.
    func styleChips(anew: Bool = false) {
        guard chipState.styled || !mentionLinks.isEmpty, markedTextRange == nil else { return }
        let found = chips
        let storage = textStorage
        var styled: [NSRange] = []
        storage.enumerateAttribute(.composerChip, in: NSRange(location: 0, length: storage.length)) { value, range, _ in
            if value != nil { styled.append(range) }
        }
        guard anew || found != styled else { return }
        chipState.styled = !found.isEmpty
        storage.beginEditing()
        for range in styled {
            storage.removeAttribute(.composerChip, range: range)
            storage.addAttribute(.foregroundColor, value: UIColor(Palette.inputText), range: range)
        }
        for range in found {
            storage.addAttribute(.composerChip, value: ComposerChip(fill: UIColor(Palette.mentionMe).resolvedColor(with: traitCollection)), range: range)
            storage.addAttribute(.foregroundColor, value: UIColor(Palette.mention), range: range)
        }
        storage.endEditing()
    }

    /// Whether the edit may go on as it is (`Mentions.edit`); a deletion
    /// that would cut a chip takes it whole instead, one step to undo.
    func admitsEdit(of range: NSRange, to text: String) -> Bool {
        guard markedTextRange == nil, !mentionLinks.isEmpty else { return true }
        switch Mentions.edit(range, deleting: text.isEmpty, chips: chips) {
        case .allowed: return true
        case .refused: return false
        case .deletes(let whole):
            deleteWhole(whole)
            return false
        }
    }

    /// Backspace after a chip takes all of it, whoever sent it: UIKit asks
    /// its delegate (`admitsEdit`) of a keyboard's alone.
    public override func deleteBackward() {
        let caret = selectedRange
        if markedTextRange == nil, caret.length == 0, let chip = chips.first(where: { caret.location > $0.location && caret.location <= NSMaxRange($0) }) {
            return deleteWhole(chip)
        }
        super.deleteBackward()
    }

    /// `range` and nothing beside it: a selection's smart delete would take
    /// the space before a chip too.
    private func deleteWhole(_ range: NSRange) {
        let smart = smartInsertDeleteType
        smartInsertDeleteType = .no
        selectedRange = range
        super.deleteBackward()
        smartInsertDeleteType = smart
    }

    /// Moves a caret or a selection's end out of a chip (`Mentions.selection`);
    /// true when it did.
    @discardableResult
    func keepsSelectionOutOfChips() -> Bool {
        let now = selectedRange
        defer { chipState.selectionBefore = selectedRange }
        guard markedTextRange == nil, !mentionLinks.isEmpty else { return false }
        let next = Mentions.selection(now, previous: chipState.selectionBefore, chips: chips)
        guard next != now else { return false }
        chipState.selectionBefore = next
        selectedRange = next
        return true
    }

    /// What is copied has its chips as the links they stand for.
    public override func copy(_ sender: Any?) {
        guard let markdown = selectedMarkdown else { return super.copy(sender) }
        UIPasteboard.general.string = markdown
    }

    public override func cut(_ sender: Any?) {
        guard let markdown = selectedMarkdown else { return super.cut(sender) }
        UIPasteboard.general.string = markdown
        deleteBackward()
    }

    private var selectedMarkdown: String? {
        let selection = selectedRange
        guard selection.length > 0, chips.contains(where: { NSIntersectionRange($0, selection).length > 0 }) else { return nil }
        return Mentions.markdown(textStorage.mutableString.substring(with: selection), links: mentionLinks)
    }
}

/// Lays a composer's paragraphs out as `ComposerChipFragment`s; whatever
/// else the layout manager asks goes to the delegate it had.
private final class ComposerChipLayoutDelegate: NSObject, NSTextLayoutManagerDelegate {
    weak var before: (any NSTextLayoutManagerDelegate)?

    func textLayoutManager(_ textLayoutManager: NSTextLayoutManager, textLayoutFragmentFor location: any NSTextLocation, in textElement: NSTextElement) -> NSTextLayoutFragment {
        ComposerChipFragment(textElement: textElement, range: textElement.elementRange)
    }

    override func responds(to selector: Selector!) -> Bool { super.responds(to: selector) || before?.responds(to: selector) == true }
    override func forwardingTarget(for selector: Selector!) -> Any? { before?.responds(to: selector) == true ? before : super.forwardingTarget(for: selector) }
}

extension NSAttributedString.Key {
    /// A chip's run in a composer (`ComposerChip`).
    static let composerChip = NSAttributedString.Key("HappyComposerChip")
}

/// One chip's ground, its colour already the appearance's. An object of its
/// own, so two chips side by side are two runs.
final class ComposerChip: NSObject {
    let fill: UIColor
    init(fill: UIColor) { self.fill = fill }
}

/// A paragraph of a composer, each chip in it on a rounded tint.
private final class ComposerChipFragment: NSTextLayoutFragment {
    override func draw(at point: CGPoint, in context: CGContext) {
        for line in textLineFragments {
            let bounds = line.typographicBounds, whole = line.characterRange
            line.attributedString.enumerateAttribute(.composerChip, in: whole) { value, range, _ in
                guard let chip = value as? ComposerChip else { return }
                let from = line.locationForCharacter(at: range.location).x
                let to = NSMaxRange(range) < NSMaxRange(whole) ? line.locationForCharacter(at: NSMaxRange(range)).x : bounds.width
                let rect = ComposerChipLayout.ground(from: from, to: to, line: bounds).offsetBy(dx: point.x, dy: point.y)
                context.setFillColor(chip.fill.cgColor)
                context.addPath(CGPath(roundedRect: rect, cornerWidth: ComposerChipLayout.radius(rect), cornerHeight: ComposerChipLayout.radius(rect), transform: nil))
                context.fillPath()
            }
        }
        super.draw(at: point, in: context)
    }
}
#endif
