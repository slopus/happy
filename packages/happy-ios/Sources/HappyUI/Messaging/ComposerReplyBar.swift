#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The bar over a channel's composer while the person answers a message
/// (`ComposerReplyLayout`): on the composer's glass, "Replying to Olga"
/// over one line of the message, its picture small beside them, and a
/// close button that answers nothing.
final class ComposerReplyBar: UIView {
    struct Content: Equatable {
        var title: String
        var words: String
        var media: ChatMedia?
    }

    var onClose: (() -> Void)?
    private(set) var content: Content?
    private let glass = GlassCapsuleView(interactive: false, tinted: false)
    private let accent = UIView()
    private let thumbnail = ChatMediaView()
    private let title = UILabel()
    private let words = UILabel()
    private let close = UIButton(type: .system)
    /// VoiceOver reads the two lines as one.
    private let spoken = UIAccessibilityElement()

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "composer-reply"
        glass.isUserInteractionEnabled = false
        glass.cornerConfiguration = .corners(radius: .fixed(ComposerReplyLayout.Metrics.radius))
        accent.backgroundColor = UIColor(Palette.unreadText)
        accent.layer.cornerRadius = ComposerReplyLayout.Metrics.accentWidth / 2
        title.textColor = UIColor(Palette.unreadText)
        words.textColor = UIColor(Palette.textSecondary)
        for label in [title, words] { label.lineBreakMode = .byTruncatingTail }
        close.setImage(.icon(.ionicons("close"), size: 20).withRenderingMode(.alwaysTemplate), for: .normal)
        close.tintColor = UIColor(Palette.textSecondary)
        close.accessibilityLabel = Strings.Messaging.cancelReply
        close.accessibilityIdentifier = "composer-reply-close"
        close.addAction(UIAction { [weak self] _ in self?.onClose?() }, for: .primaryActionTriggered)
        for view in [glass, accent, thumbnail, title, words, close] { addSubview(view) }
        spoken.accessibilityContainer = self
        spoken.accessibilityTraits = .staticText
        spoken.accessibilityIdentifier = "composer-reply-text"
        accessibilityElements = [spoken, close]
        applyFonts()
        registerForTraitChanges(UIView.textSizeTraits) { (self: Self, _) in self.applyFonts() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func applyFonts() {
        title.font = ChatTextStyles.personName.font(in: traitCollection.textEnvironment)
        words.font = ChatTextStyles.replyQuote.font(in: traitCollection.textEnvironment)
        superview?.setNeedsLayout()
        setNeedsLayout()
    }

    func show(_ content: Content) {
        guard content != self.content else { return }
        self.content = content
        title.text = content.title
        words.text = content.words
        thumbnail.apply(content.media)
        thumbnail.isHidden = content.media == nil
        spoken.accessibilityLabel = [content.title, content.words].filter { !$0.isEmpty }.joined(separator: ", ")
        setNeedsLayout()
    }

    func layout(width: CGFloat) -> ComposerReplyLayout {
        func line(_ label: UILabel) -> Measurable {
            Measurable { width in CGSize(width: width, height: label.font.lineHeight.rounded(.up)) }
        }
        return ComposerReplyLayout(width: width, title: line(title), words: line(words), showsThumbnail: content?.media != nil)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout(width: bounds.width)
        glass.frame = bounds
        accent.frame = layout.accent
        if let frame = layout.thumbnail { thumbnail.frame = frame }
        title.frame = layout.title
        words.frame = layout.words
        close.frame = layout.close
        spoken.accessibilityFrameInContainerSpace = layout.title.union(layout.words)
    }
}
#endif
