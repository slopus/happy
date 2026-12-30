#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// The bar over a composer while the person answers a message or forwards
/// one (`ComposerReplyLayout`): on the composer's glass, "Replying to Olga"
/// or "Forwarding from Olga" over one line of the message, its picture
/// small beside them, and a close button that lets it go.
final class ComposerReplyBar: UIView {
    struct Content: Equatable {
        var title: String
        var words: String
        var media: ChatMedia?
        /// The title ends in the "(with AI)" mark: a long name is cut before it.
        var marked = false
        /// What the close button is called.
        var close: String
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
    private lazy var spoken = UIAccessibilityElement(accessibilityContainer: self)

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
        close.accessibilityIdentifier = "composer-reply-close"
        close.addAction(UIAction { [weak self] _ in self?.onClose?() }, for: .primaryActionTriggered)
        for view in [glass, accent, thumbnail, title, words, close] { addSubview(view) }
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
        title.lineBreakMode = content.marked ? .byTruncatingMiddle : .byTruncatingTail
        words.text = content.words
        close.accessibilityLabel = content.close
        thumbnail.apply(content.media)
        thumbnail.isHidden = content.media == nil
        spoken.accessibilityLabel = [content.title, content.words].filter { !$0.isEmpty }.joined(separator: ", ")
        setNeedsLayout()
    }

    /// Reads as `message` being answered, `name` naming a user ID and `agent` what
    /// members' own agents are called.
    func show(answering message: MessagingWire.Message, references: References, agent: String = ChannelAgent.unnamed, name: (String) -> String?) {
        show(message, title: Strings.Messaging.replyingTo(Self.author(message.authorUserId, byAgent: message.isAgent, withAI: message.viaAgent != nil, agent: agent, name)), marked: message.viaAgent != nil, close: Strings.Messaging.cancelReply, references: references)
    }

    /// Reads as `forward`, by whoever wrote it first, as it will once sent.
    func show(forwarding forward: MessageForward, references: References, agent: String = ChannelAgent.unnamed, name: (String) -> String?) {
        let author = forward.author
        show(forward.message, title: Strings.Messaging.forwardingFrom(author.agentName ?? Self.author(author.userId, byAgent: author.byAgent, withAI: forward.withAI, agent: agent, name)), marked: forward.withAI, close: Strings.Messaging.cancelForward, references: references)
    }

    private static func author(_ id: String, byAgent: Bool, withAI: Bool, agent: String, _ name: (String) -> String?) -> String {
        let named = Strings.Messaging.quoted(name(id).flatMap { $0.isEmpty ? nil : $0 } ?? Strings.Messaging.someone, byAgent: byAgent, agent: agent)
        return withAI ? Strings.WithAI.name(named) : named
    }

    private func show(_ message: MessagingWire.Message, title: String, marked: Bool, close: String, references: References) {
        let media = MessageExcerpt.thumbnail(message).map(ChannelChat.media).map(ChatMedia.thumbnail)
        show(.init(title: title, words: ChannelChat.excerpt(message, references: references), media: media, marked: marked, close: close))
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
