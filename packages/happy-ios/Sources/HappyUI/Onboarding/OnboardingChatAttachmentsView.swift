#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// What an agent's message attaches, under its words
/// (`OnboardingChatLayout.attachments`): its pictures and recordings in the
/// app's own tiles (`ChatMediaView`), the way a channel's message shows its
/// photos, YouTube's own player for a YouTube video
/// (`OnboardingYouTubeView`), and a row for each link or file. A tap opens
/// one (`onOpen`): a picture full screen, a recording in the player, a link
/// or file in a sheet inside the app. A YouTube video that can't play
/// becomes a link row (`onResize`: the block's height changed).
final class OnboardingChatAttachmentsView: UIView {
    let attachments: [OnboardingChatAttachment]
    /// A tap on one, by its place in `attachments`, from the view that shows it.
    var onOpen: ((Int, UIView) -> Void)?
    /// A page one of YouTube's players opens (its logo, its title), for the app's browser sheet.
    var onBrowse: ((URL) -> Void)?
    /// A YouTube video was played in its player, the first time.
    var onPlay: (() -> Void)?
    /// A YouTube video fell back to a link row: the block is another height.
    var onResize: (() -> Void)?
    /// Each picture's or recording's tile (in its control), or a YouTube player.
    private var visuals: [(index: Int, shape: MediaFlow.Image, control: UIView, tile: UIView?)] = []
    private var rows: [(index: Int, row: OnboardingLinkRow)] = []
    /// The keys of its tiles, by attachment, for the viewer.
    private(set) var keys: [Int: String] = [:]

    init(_ attachments: [OnboardingChatAttachment], media: OnboardingChatMedia?) {
        self.attachments = attachments
        super.init(frame: .zero)
        accessibilityIdentifier = "cloud-chat-attachments"
        for (index, attachment) in attachments.enumerated() {
            let shown: (ChatMedia, MediaFlow.Image)?
            switch attachment {
            case .image(let image):
                let size = MediaFlow.Image(width: image.width.map { CGFloat($0) }, height: image.height.map { CGFloat($0) })
                shown = media.map { ($0.media(image, label: Strings.picture), size) }
            case .video(let url, let title):
                shown = media.map { ($0.media(video: url, label: Strings.media(isVideo: true, name: title ?? url.lastPathComponent)), MediaFlow.Image(hashedRatio: OnboardingChatLayout.Attachment.videoRatio)) }
            case .youtube(let video, let url, let title):
                let player = OnboardingYouTubeView(video, title: title, media: media)
                player.accessibilityIdentifier = "cloud-chat-youtube-\(index)"
                player.onBrowse = { [weak self] url in self?.onBrowse?(url) }
                player.onPlay = { [weak self] in self?.onPlay?() }
                player.onFail = { [weak self] in self?.fellBack(index, url: url, title: title) }
                addSubview(player)
                visuals.append((index, OnboardingChatLayout.Attachment.youTube, player, nil))
                continue
            case .link(let url, let title), .file(let url, let title):
                addRow(index, url: url, title: title, file: { if case .file = attachment { true } else { false } }())
                continue
            }
            guard let (item, shape) = shown else { continue }
            let control = UIControl()
            let tile = ChatMediaView()
            tile.apply(item)
            control.addSubview(tile)
            control.isAccessibilityElement = true
            control.accessibilityLabel = item.label
            control.accessibilityTraits = item.isVideo ? .startsMediaSession : [.image, .button]
            control.accessibilityIdentifier = "cloud-chat-media-\(index)"
            control.addAction(UIAction { [weak self, weak control] _ in
                guard let self, let control else { return }
                onOpen?(index, control)
            }, for: .touchUpInside)
            addSubview(control)
            visuals.append((index, shape, control, tile))
            keys[index] = item.key
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func addRow(_ index: Int, url: URL, title: String?, file: Bool) {
        let row = OnboardingLinkRow(url: url, title: title, file: file)
        row.accessibilityIdentifier = "cloud-chat-link-\(index)"
        row.addAction(UIAction { [weak self, weak row] _ in
            guard let self, let row else { return }
            onOpen?(index, row)
        }, for: .touchUpInside)
        addSubview(row)
        rows.append((index, row))
        rows.sort { $0.index < $1.index }
    }

    /// A YouTube video its player can't play: a link row in its place, opening its address as a link does.
    private func fellBack(_ index: Int, url: URL, title: String?) {
        guard let at = visuals.firstIndex(where: { $0.index == index }) else { return }
        visuals[at].control.removeFromSuperview()
        visuals.remove(at: at)
        addRow(index, url: url, title: title, file: false)
        setNeedsLayout()
        onResize?()
    }

    private func placed(width: CGFloat) -> (size: CGSize, media: [CGRect], links: [CGRect]) {
        OnboardingChatLayout.attachments(visuals: visuals.map(\.shape), links: rows.count, width: width)
    }

    func size(width: CGFloat) -> CGSize { placed(width: width).size }

    override func layoutSubviews() {
        super.layoutSubviews()
        let placed = placed(width: bounds.width)
        for (visual, frame) in zip(visuals, placed.media) {
            visual.control.setLayoutFrame(frame)
            visual.tile?.setLayoutFrame(CGRect(origin: .zero, size: frame.size))
        }
        for (row, frame) in zip(rows, placed.links) { row.row.setLayoutFrame(frame) }
        join()
    }

    /// A card of the step comes right under the last of it, in the same run.
    var joinsBelow = false { didSet { if joinsBelow != oldValue { setNeedsLayout() } } }

    /// The corners on the agent's side, where one piece meets the next: the
    /// message is always right over the first.
    private func join() {
        let foot = visuals.map(\.control.frame.maxY).max() ?? 0
        for visual in visuals {
            let leading = visual.control.frame.minX < 1
            let last = rows.isEmpty && visual.control.frame.maxY >= foot - 1
            let corners = UICornerConfiguration.chatRun(above: leading, below: leading && (!last || joinsBelow))
            if let tile = visual.tile as? ChatMediaView { tile.round(corners) } else { visual.control.cornerConfiguration = corners }
        }
        for (index, row) in rows.enumerated() { row.row.joinCorners(above: true, below: index < rows.count - 1 || joinsBelow) }
    }
}

/// A link's or a file's row (`OnboardingChatLayout.linkRow`): on the chat's
/// glass, its glyph in a chip, its title (else its host) over its host, and a chevron.
final class OnboardingLinkRow: UIControl {
    private let glass = OnboardingChatSurface()
    private let chip = UIView()
    private let glyph = UIImageView()
    private let title = StyledLabel(style: SetupStepCardView.rowTitleStyle, color: Palette.startText, lines: 1)
    private let chevron = UIImageView(image: UIImage(systemName: "chevron.forward", withConfiguration: UIImage.SymbolConfiguration(pointSize: OnboardingChatLayout.Attachment.chevron, weight: .semibold)))
    private let host = StyledLabel(style: SetupStepCardView.rowDetailStyle, color: Palette.startTextSecondary, lines: 1)

    init(url: URL, title: String?, file: Bool) {
        super.init(frame: .zero)
        let name = url.host() ?? url.absoluteString
        clipsToBounds = true
        addSubview(glass)
        chip.isUserInteractionEnabled = false
        chip.layer.cornerRadius = SetupStepCardLayout.Metrics.rowMarkRadius
        chip.layer.cornerCurve = .continuous
        addSubview(chip)
        glyph.image = .icon(.ionicons(file ? "document-text-outline" : "link-outline"), size: SetupStepCardLayout.Metrics.glyph)
        glyph.tintColor = UIColor(Palette.startText)
        glyph.contentMode = .center
        chip.addSubview(glyph)
        // The steps' rows' own.
        chevron.tintColor = UIColor(Palette.startTextSecondary).withAlphaComponent(0.6)
        chevron.contentMode = .center
        chevron.isUserInteractionEnabled = false
        addSubview(chevron)
        self.title.string = title ?? name
        self.title.lineBreakMode = .byTruncatingTail
        host.string = name
        host.lineBreakMode = .byTruncatingTail
        for label in [self.title, host] {
            label.isUserInteractionEnabled = false
            addSubview(label)
        }
        isAccessibilityElement = true
        accessibilityLabel = title ?? name
        accessibilityValue = title == nil ? nil : name
        accessibilityTraits = .link
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var isHighlighted: Bool {
        didSet {
            guard isHighlighted != oldValue else { return }
            OnboardingChatMotion.change { self.glass.alpha = self.isHighlighted ? 0.6 : 1 }
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let placed = OnboardingChatLayout.linkRow(bounds.size)
        glass.frame = bounds
        chip.backgroundColor = SetupStepCardView.faint(traitCollection)
        chip.setLayoutFrame(placed.chip)
        glyph.frame = chip.bounds
        title.setLayoutFrame(placed.title)
        host.setLayoutFrame(placed.host)
        chevron.setLayoutFrame(placed.chevron)
    }
}
#endif
