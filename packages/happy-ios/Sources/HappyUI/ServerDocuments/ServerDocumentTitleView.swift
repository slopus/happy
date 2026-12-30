#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A document's or todo list's title in the navigation bar
/// (`navigationItem.titleView`, `ServerDocumentTitleLayout`): its picture,
/// which opens the picker, and its title, typed in place, for whoever may
/// change them; for anyone else plain words. Under the title, whether it is
/// saved or that it is view only.
@MainActor
final class ServerDocumentTitleView: UIView {
    let field = UITextField()
    private let picture = UIButton(type: .custom)
    private let mark = DetailMarkView()
    private let note = UILabel()
    var onPicture: (() -> Void)?
    /// How far it may reach across the window, where something else has the
    /// rest of the bar's row; nil for all the bar gives it.
    var reach: ClosedRange<CGFloat>? { didSet { if reach != oldValue { setNeedsLayout() } } }

    private var room: CGRect {
        guard let reach, let window else { return bounds }
        let own = convert(CGRect(x: reach.lowerBound, y: 0, width: reach.upperBound - reach.lowerBound, height: 1), from: window)
        let left = max(0, own.minX), right = min(bounds.width, own.maxX)
        return CGRect(x: left, y: 0, width: max(0, right - left), height: bounds.height)
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { room.contains(point) }

    /// `placeholder`: what one without a name is shown as.
    init(images: Images, placeholder: String) {
        // Never zero wide: the bar doesn't look again at a title view that was.
        super.init(frame: CGRect(x: 0, y: 0, width: 1, height: ServerDocumentTitleLayout.Metrics.height))
        translatesAutoresizingMaskIntoConstraints = false
        setContentHuggingPriority(.fittingSizeLevel, for: .horizontal)
        setContentCompressionResistancePriority(.fittingSizeLevel, for: .horizontal)
        mark.images = images
        // Without a picture of its own, its kind's glyph as its row has it.
        mark.glyphSize = GroupedSidebarMetrics.tileGlyph
        mark.glyphTint = (Palette.tileBlue, Palette.tileBlueFill)
        mark.isUserInteractionEnabled = false
        picture.addSubview(mark)
        picture.accessibilityLabel = Strings.ServerDocuments.changePicture
        picture.accessibilityIdentifier = "server-document-picture"
        picture.addAction(UIAction { [weak self] _ in self?.onPicture?() }, for: .primaryActionTriggered)
        field.font = Fonts.ui(.semiBold, size: 16)
        field.textColor = UIColor(Palette.text)
        field.returnKeyType = .done
        field.attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [.font: Fonts.italic(Fonts.ui(.semiBold, size: 16)), .foregroundColor: UIColor(Palette.textSecondary)])
        field.autocapitalizationType = .sentences
        field.adjustsFontSizeToFitWidth = false
        field.accessibilityIdentifier = "server-document-title"
        field.accessibilityLabel = Strings.ServerDocuments.title
        note.font = Fonts.ui(.regular, size: 12)
        note.textColor = UIColor(Palette.textSecondary)
        note.accessibilityIdentifier = "server-document-note"
        for view in [picture, field, note] { addSubview(view) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// `name` isn't put over what is being typed.
    func show(name: String, mark next: Row.Mark, note words: String?, editable: Bool) {
        if !field.isEditing, field.text != name { field.text = name }
        mark.mark = next
        picture.isUserInteractionEnabled = editable
        picture.isAccessibilityElement = editable
        field.isUserInteractionEnabled = editable
        field.accessibilityTraits = editable ? .none : .header
        if note.text != words {
            note.text = words
            setNeedsLayout()
        }
    }

    /// Its name changed while the field has the keyboard, with nothing typed:
    /// it is there to go on from, the caret after it.
    func type(_ name: String) {
        guard field.isEditing, field.text != name else { return }
        field.text = name
        field.selectedTextRange = field.textRange(from: field.endOfDocument, to: field.endOfDocument)
    }

    override var intrinsicContentSize: CGSize {
        CGSize(width: UIView.layoutFittingExpandedSize.width, height: ServerDocumentTitleLayout.Metrics.height)
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        CGSize(width: size.width, height: ServerDocumentTitleLayout.Metrics.height)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let words = note.text?.isEmpty == false
        field.textAlignment = effectiveUserInterfaceLayoutDirection == .rightToLeft ? .right : .left
        let layout = ServerDocumentTitleLayout(size: room.size, titleHeight: ceil(field.font?.lineHeight ?? 0) + 2, noteHeight: words ? ceil(note.font.lineHeight) : nil)
        let room = room, mirrored = effectiveUserInterfaceLayoutDirection == .rightToLeft
        func placed(_ frame: CGRect) -> CGRect {
            frame.offsetBy(dx: mirrored ? room.maxX - frame.maxX - frame.minX : room.minX, dy: 0)
        }
        picture.frame = placed(layout.mark)
        mark.frame = picture.bounds
        field.frame = placed(layout.title)
        note.frame = layout.note.map(placed) ?? .zero
    }
}
#endif
