#if canImport(UIKit)
import HappyLayout
import UIKit

/// A conversation's name in its header's capsule, which opens its detail
/// (`onOpen`); it is renamed in the detail's Edit.
@MainActor
final class ChatTitleView: UIView {
    private let label = UILabel()
    /// Its width changed: the header that holds it places it again.
    var onResize: (() -> Void)?

    /// In the header: what activating it does.
    var onOpen: (() -> Void)? {
        didSet { updateAccessibility() }
    }

    var text = "" {
        didSet {
            guard text != oldValue else { return }
            showText()
            updateAccessibility()
            resize()
        }
    }

    /// A private task's: a lock before its name.
    var isPrivate = false {
        didSet {
            guard isPrivate != oldValue else { return }
            showText()
            updateAccessibility()
            resize()
        }
    }

    /// A placeholder, not a name (a draft's "New Tab"): italic and muted.
    var isPlaceholder = false {
        didSet {
            guard isPlaceholder != oldValue else { return }
            let attributes = AppCoordinator.nativeTitleAttributes
            let font = attributes[.font] as? UIFont
            label.font = isPlaceholder ? font.map(Fonts.italic) : font
            label.textColor = isPlaceholder ? UIColor(Palette.textSecondary) : attributes[.foregroundColor] as? UIColor
            showText()
            resize()
        }
    }

    /// The name, after the lock where it is private, measured as one line.
    private func showText() {
        guard isPrivate, let font = label.font else {
            label.attributedText = nil
            label.text = text
            return
        }
        let lock = NSTextAttachment()
        let side = round(font.capHeight + 2)
        lock.image = UIImage.icon(.ionicons("lock-closed"), size: side).withTintColor(label.textColor, renderingMode: .alwaysOriginal)
        lock.bounds = CGRect(x: 0, y: round((font.capHeight - side) / 2), width: side, height: side)
        let line = NSMutableAttributedString(attachment: lock)
        line.append(NSAttributedString(string: "\u{2009}" + text, attributes: [.font: font, .foregroundColor: label.textColor as Any]))
        label.attributedText = line
    }

    /// The widest the name may be.
    var maxWidth: CGFloat = .greatestFiniteMagnitude {
        didSet { if maxWidth != oldValue { resize() } }
    }

    init() {
        super.init(frame: .zero)
        let attributes = AppCoordinator.nativeTitleAttributes
        label.font = attributes[.font] as? UIFont
        label.textColor = attributes[.foregroundColor] as? UIColor
        label.textAlignment = .center
        label.lineBreakMode = .byTruncatingTail
        addSubview(label)
        isAccessibilityElement = true
        accessibilityIdentifier = "chat-title"
        updateAccessibility()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func layout(room: CGFloat? = nil) -> ChatTitleLayout {
        let textWidth = label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: ChatTitleLayout.height)).width
        return ChatTitleLayout(textWidth: textWidth, maxWidth: maxWidth, editing: false, room: room)
    }

    private var layout: ChatTitleLayout { layout() }

    override var intrinsicContentSize: CGSize { layout.size }

    override func sizeThatFits(_ size: CGSize) -> CGSize { layout.size }

    override func layoutSubviews() {
        super.layoutSubviews()
        // Its header's capsule may hand it less than its widest.
        let layout = self.layout(room: bounds.width)
        label.frame = layout.text
    }

    private func resize() {
        let size = layout.size
        invalidateIntrinsicContentSize()
        setNeedsLayout()
        // The header places the name and its capsule, editing or not.
        superview?.setNeedsLayout()
        if frame.size != size { frame.size = size }
        onResize?()
    }

    private func updateAccessibility() {
        accessibilityLabel = text
        accessibilityValue = isPrivate ? Strings.PrivateTasks.toggle : nil
        accessibilityTraits = onOpen == nil ? .header : [.header, .button]
        accessibilityHint = onOpen != nil ? Strings.detailsHint : nil
    }

    override func accessibilityActivate() -> Bool {
        if let onOpen {
            onOpen()
            return true
        }
        return false
    }
}
#endif
