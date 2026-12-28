#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// What a conversation draws for media beyond a flow of pictures: a layout
/// the agent wrote (`MediaTree`), and desktop's result cards for documents,
/// files and artifacts. Planned off the main thread with the rest of a row.
enum ChatMediaPlan {
    /// A tree measured and ready to place: its boxes, and its paragraphs by id.
    struct Tree {
        var media: [Media]
        var boxes: [MediaTreeLayout.Box]
        var texts: [Int: MeasuredText]
    }

    static func tree(_ media: [Media], _ tree: MediaTree, environment: TextEnvironment?) -> Tree {
        var texts: [Int: MeasuredText] = [:]
        func boxes(_ blocks: [MediaTree.Block]) -> [MediaTreeLayout.Box] {
            blocks.compactMap { block in
                switch block {
                case .container(let style, let children):
                    return .container(MediaTreeLayout.Style(style), boxes(children))
                case .item(let index, _, let style):
                    guard media.indices.contains(index) else { return nil }
                    return .item(index: index, MediaTreeLayout.Style(style), item(media[index]))
                case .paragraph(let align, let runs):
                    let id = texts.count
                    let text = MeasuredText(string(runs, align: align, environment: environment))
                    texts[id] = text
                    return .text(id: id, text.measurable)
                }
            }
        }
        return Tree(media: media, boxes: boxes(tree.blocks), texts: texts)
    }

    /// An item's shape and natural size before its bytes arrive: as stated,
    /// else its thumbhash's shape; a recording that says nothing is 16:9.
    static func item(_ media: Media) -> MediaTreeLayout.Item {
        let item = media.item
        guard media.isVisual else { return MediaTreeLayout.Item(isCard: true, ratio: 1, natural: nil) }
        var natural: CGSize?
        var ratio = media.isVideo ? 16.0 / 9 : 4.0 / 3
        if let width = item.width, let height = item.height, width > 0, height > 0 {
            let scale = (item.scale ?? 1) > 0 ? item.scale ?? 1 : 1
            natural = CGSize(width: width / scale, height: height / scale)
            ratio = width / height
        } else if let hashed = Media.hashedRatio(item.thumbhash) {
            ratio = hashed
        }
        return MediaTreeLayout.Item(isCard: false, ratio: CGFloat(ratio), natural: natural)
    }

    /// `.happy-media-tree`'s type: 14 on 20, its steps 12/16, 16/24 and a
    /// 20/28 semibold title; strong is bold, em slanted, code mono.
    static func string(_ runs: [MediaTree.Run], align: String?, environment: TextEnvironment?) -> NSAttributedString {
        let scale = environment?.scale.multiplier ?? 1
        let result = NSMutableAttributedString()
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = switch align {
        case "center": .center
        case "right", "end": .right
        case "justify": .justified
        default: .natural
        }
        var tallest: CGFloat = 0
        for run in runs {
            let (size, line): (CGFloat, CGFloat) = switch run.size {
            case "small": (12, 16)
            case "large": (16, 24)
            case "title": (20, 28)
            default: (14, 20)
            }
            let font = run.code
                ? Fonts.mono(bold: run.bold, size: size * 0.9 * scale)
                : Fonts.ui(run.bold ? .bold : run.size == "title" ? .semiBold : .regular, size: size * scale)
            tallest = max(tallest, line * scale)
            let color: ColorToken = switch run.tone {
            case "muted": Palette.treeMuted
            case "accent": Palette.treeAccent
            default: Palette.treeText
            }
            var attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: UIColor(color)]
            if run.italic { attributes[.obliqueness] = 0.2 }
            if let environment { attributes[.chatDisplayScale] = environment.displayScale }
            result.append(NSAttributedString(string: run.text, attributes: attributes))
        }
        paragraph.minimumLineHeight = tallest
        paragraph.maximumLineHeight = tallest
        result.addAttribute(.paragraphStyle, value: paragraph, range: NSRange(location: 0, length: result.length))
        return result
    }

    // MARK: Cards

    struct Card {
        var glyph: Icon
        var title: String
        var detail: String
        var action: ChatRowAction
        /// A file's: its chip and detail follow its download.
        var file: Media? = nil
        /// On the wallpaper, in no bubble: its ground is the bubbles'.
        var standsAlone = false
    }

    /// A Happy link's card in an agent's message: its kind's glyph, what
    /// it names and the server's line on it; a tap opens it.
    static func happyCard(_ preview: LinkPreview) -> Card {
        let glyph: String = switch preview.happy?.type {
        case "agent": "chatbubbles-outline"
        case "channel": "people-outline"
        case "user": "person-outline"
        case "artifact": "document-text-outline"
        case "space": "apps-outline"
        case "vaultFile", "file": "document-outline"
        case "message": "chatbubble-outline"
        case "settings": "settings-outline"
        default: "link-outline"
        }
        // The server's line already names its kind ("Task · Working").
        let detail = [preview.description, preview.siteName].compactMap { $0?.isEmpty == false ? $0 : nil }.first ?? ""
        return Card(glyph: .ionicons(glyph), title: preview.title ?? "", detail: detail, action: .openURL(preview.url))
    }

    static func card(file media: Media, standsAlone: Bool = false) -> Card {
        Card(
            glyph: .ionicons("document-outline"), title: media.item.name,
            detail: Strings.fileDetail(kind: media.item.kind, mimeType: media.item.mimeType, size: media.item.size),
            action: .openMedia(media.key), file: media, standsAlone: standsAlone
        )
    }

    /// An artifact's card (`ArtifactCardLayout`): its picture, else its
    /// kind's tile, over its title and kind; a tap opens it, an app
    /// (`ArtifactPageMode`, never run in the conversation) full screen.
    struct ArtifactCard {
        var artifact: Artifact
        var app: Bool
        var preview: References.Preview?
    }

    /// `standsAlone`: on the wallpaper where the agent's bubbles start, so
    /// its ground, corners and depth are theirs.
    static func draw(_ card: ArtifactCard, in frame: CGRect, standsAlone: Bool = false, environment: TextEnvironment?) -> (items: [ChatDrawItem], hit: ChatHit) {
        typealias C = ArtifactCardLayout
        typealias M = CardListMetrics
        let layout = ArtifactCardLayout(frame: frame, bordered: !standsAlone)
        let scale = environment?.scale.multiplier ?? 1
        let artifact = card.artifact
        let radius = standsAlone ? MessageLayout.Metrics.messagingRadius : C.radius
        var items: [ChatDrawItem] = [.box(standsAlone
            ? ChatBox(frame: frame, fill: Palette.agentBubble, radius: radius, depth: Palette.bubbleDepth)
            : ChatBox(frame: frame, fill: Palette.cardFill, border: Palette.divider, borderWidth: C.border, radius: radius))]
        let inner = standsAlone ? radius : radius - C.border
        if let preview = card.preview {
            // As the Artifacts list's slot: a picture its shape or wider
            // fills it; a narrower one stands whole in the middle.
            let ratio = CGFloat(preview.ratio ?? 0)
            let fills = ArtifactCoverSlot.fills(ratio: ratio, slot: layout.slot.size)
            items.append(.box(ChatBox(frame: layout.slot, fill: ArtifactListItems.coverGround(background: preview.background), radius: inner, corners: .top)))
            let picture = ArtifactCoverSlot.picture(ratio: ratio, in: layout.slot, scale: environment?.displayScale ?? 1)
            items.append(.cover(ChatCover(preview: preview, radius: fills ? inner : 0), frame: picture))
        } else {
            let look = card.app ? (icon: Icon.ionicons("game-controller"), ink: Palette.tileBlue, fill: Palette.tileBlueFill) : ArtifactListItems.tile(type: artifact.type)
            items.append(.box(ChatBox(frame: layout.slot, fill: look.fill, radius: inner, corners: .top)))
            items.append(.icon(look.icon, size: C.glyph, frame: layout.glyph, tint: look.ink))
        }
        let title = artifact.title.isEmpty ? Strings.untitledArtifact : artifact.title
        let kind = card.app ? Strings.ArtifactApp.kind : Strings.Artifacts.kind(artifact.type)
        items.append(line(title, weight: .semiBold, size: M.titleSize, color: Palette.text, frame: layout.title, scale: scale, environment: environment))
        items.append(line(kind, weight: .regular, size: M.subtitleSize, color: Palette.settingsSecondary, frame: layout.detail, scale: scale, environment: environment))
        return (items, ChatHit(frame: frame, action: .openArtifact(artifact)))
    }

    /// A web link's preview in a person's bubble (`LinkPreviewCardLayout`),
    /// as Telegram draws one: a faint block with a bar down its edge, the
    /// site's name, the page's title and a few of its words in the bubble's
    /// ink, and its picture over its ThumbHash; a tap opens the link.
    struct LinkCard {
        /// The bubble's: its ground faintly, the bar and site's name, and its words.
        struct Inks {
            var fill: ColorToken
            var accent: ColorToken
            var text: ColorToken
        }

        var preview: LinkPreview
        var inks: Inks
        /// Its title, at most two lines, and its words, at most three.
        var title: MeasuredText?
        var description: MeasuredText?

        init(_ preview: LinkPreview, inks: Inks, environment: TextEnvironment?) {
            self.preview = preview
            self.inks = inks
            title = preview.kind == .image ? nil : preview.title.map {
                MeasuredText(LinkCard.titleStyle.string($0, color: inks.text, in: environment), maxLines: 2)
            }
            description = preview.kind == .image ? nil : preview.description.map {
                MeasuredText(LinkCard.descriptionStyle.string($0, color: inks.text, in: environment), maxLines: 3)
            }
        }

        static let titleStyle = ChatTextStyle(.system(.semibold), size: 14, lineHeight: 18)
        static let descriptionStyle = ChatTextStyle(.system(.regular), size: 14, lineHeight: 18)

        var content: LinkPreviewCardLayout.Content {
            let kind: LinkPreviewCardLayout.Content.Kind = switch preview.kind {
            case .page: .page
            case .image: .image
            case .video: .video
            case .happy: .page
            }
            return LinkPreviewCardLayout.Content(kind: kind, image: preview.image.map { CGSize(width: $0.width, height: $0.height) },
                                                 title: title?.measurable, description: description?.measurable)
        }

        /// What VoiceOver reads of it.
        var label: String { [preview.title, preview.site].compactMap { $0 }.joined(separator: ", ") }
    }

    static func draw(_ card: LinkCard, layout: LinkPreviewCardLayout, environment: TextEnvironment?) -> (items: [ChatDrawItem], hit: ChatHit) {
        typealias C = LinkPreviewCardLayout
        let scale = environment?.scale.multiplier ?? 1
        let preview = card.preview
        let frame = layout.frame
        let picture = preview.image.map { References.Preview(path: $0.path, width: $0.width, height: $0.height, thumbhash: $0.thumbhash) }
        var items: [ChatDrawItem] = []
        if layout.style == .image {
            if let picture { items.append(.cover(ChatCover(preview: picture, radius: C.radius, rounded: true), frame: frame)) }
            return (items, ChatHit(frame: frame, action: .openURL(preview.url)))
        }
        items.append(.box(ChatBox(frame: frame, fill: card.inks.fill, radius: C.radius)))
        if let bar = layout.bar {
            items.append(.box(ChatBox(frame: bar, fill: card.inks.accent, radius: C.radius, corners: [.layerMinXMinYCorner, .layerMinXMaxYCorner])))
        }
        if let site = layout.site {
            items.append(line(preview.site, weight: .semiBold, size: 14, color: card.inks.accent, frame: site, scale: scale, environment: environment))
        }
        if let title = card.title, let at = layout.title { items.append(.text(title.layout(for: at), at)) }
        if let description = card.description, let at = layout.description { items.append(.text(description.layout(for: at), at)) }
        if let emoji = preview.image?.emoji, let image = layout.image {
            // An emoji avatar, drawn as text on its neutral tile.
            items.append(.box(ChatBox(frame: image, fill: Palette.tileNeutralFill, radius: C.imageRadius)))
            items.append(emojiLine(emoji, frame: image, environment: environment))
        } else if let picture, let image = layout.image {
            items.append(.cover(ChatCover(preview: picture, radius: C.imageRadius, rounded: true), frame: image))
        }
        if let play = layout.play {
            items.append(.box(ChatBox(frame: play, fill: Palette.mediaBadge, radius: play.height / 2)))
            items.append(.icon(.ionicons("play"), size: 20, frame: play.insetBy(dx: (play.width - 20) / 2, dy: (play.height - 20) / 2), tint: Palette.mediaBadgeText))
        }
        return (items, ChatHit(frame: frame, action: .openURL(preview.url)))
    }

    /// An emoji centred in `frame`, its glyph about two thirds of it.
    private static func emojiLine(_ emoji: String, frame: CGRect, environment: TextEnvironment?) -> ChatDrawItem {
        let font = UIFont(name: "AppleColorEmoji", size: min(frame.width, frame.height) * 0.56) ?? .systemFont(ofSize: frame.height * 0.56)
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = .center
        paragraph.minimumLineHeight = frame.height
        paragraph.maximumLineHeight = frame.height
        var attributes: [NSAttributedString.Key: Any] = [.font: font, .paragraphStyle: paragraph, .baselineOffset: (frame.height - font.lineHeight) / 4]
        if let environment { attributes[.chatDisplayScale] = environment.displayScale }
        return .text(ChatTextLayout(NSAttributedString(string: emoji, attributes: attributes), width: frame.width, maxLines: 1), frame)
    }

    /// One line exactly the frame's height, the glyphs centred in it.
    private static func line(_ text: String, weight: Fonts.Weight, size: CGFloat, color: ColorToken, frame: CGRect, scale: CGFloat, environment: TextEnvironment?) -> ChatDrawItem {
        let font = Fonts.ui(weight, size: size * min(scale, 1.2))
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byTruncatingTail
        paragraph.minimumLineHeight = frame.height
        paragraph.maximumLineHeight = frame.height
        var attributes: [NSAttributedString.Key: Any] = [
            .font: font, .foregroundColor: UIColor(color), .paragraphStyle: paragraph, .baselineOffset: (frame.height - font.lineHeight) / 4,
        ]
        if let environment { attributes[.chatDisplayScale] = environment.displayScale }
        return .text(ChatTextLayout(NSAttributedString(string: text, attributes: attributes), width: frame.width, maxLines: 1), frame)
    }

    /// The card's boxes, glyph, title and detail in `frame`, and its tap.
    static func draw(_ card: Card, in frame: CGRect, environment: TextEnvironment?) -> (items: [ChatDrawItem], hit: ChatHit) {
        typealias C = ResultCardLayout
        let scale = environment?.scale.multiplier ?? 1
        let layout = ResultCardLayout(frame: frame, opens: true)
        func line(_ text: String, weight: Fonts.Weight, size: CGFloat, color: ColorToken, frame: CGRect) -> ChatDrawItem {
            // One line exactly the frame's height, the glyphs centred in it.
            let font = Fonts.ui(weight, size: size * min(scale, 1.2))
            let paragraph = NSMutableParagraphStyle()
            paragraph.lineBreakMode = .byTruncatingTail
            paragraph.minimumLineHeight = frame.height
            paragraph.maximumLineHeight = frame.height
            var attributes: [NSAttributedString.Key: Any] = [
                .font: font, .foregroundColor: UIColor(color), .paragraphStyle: paragraph, .baselineOffset: (frame.height - font.lineHeight) / 4,
            ]
            if let environment { attributes[.chatDisplayScale] = environment.displayScale }
            return .text(ChatTextLayout(NSAttributedString(string: text, attributes: attributes), width: frame.width, maxLines: 1), frame)
        }
        var items: [ChatDrawItem] = [
            .box(card.standsAlone ? ChatBox(frame: frame, fill: Palette.agentBubble, radius: C.radius, depth: Palette.bubbleDepth)
                : ChatBox(frame: frame, fill: Palette.cardFill, border: Palette.divider, borderWidth: 1, radius: C.radius)),
            .box(ChatBox(frame: layout.chip, fill: Palette.cardChip, radius: C.chipRadius)),
            line(card.title, weight: .semiBold, size: 14, color: Palette.cardTitle, frame: layout.title),
        ]
        if let file = card.file {
            // Telegram's file bubble: the ring on the chip while the file
            // isn't here, and how much of it is beside the kind.
            let local = { (rect: CGRect) in rect.offsetBy(dx: -frame.minX, dy: -frame.minY) }
            items.append(.fileStatus(ChatFileStatus(
                key: file.key, glyph: card.glyph, glyphSize: C.glyph,
                kind: Strings.fileKind(kind: file.item.kind, mimeType: file.item.mimeType),
                size: file.item.size.map { Int($0) }, chip: local(layout.chip), detail: local(layout.detail),
                fontScale: min(scale, 1.2)
            ), frame: frame))
        } else {
            items.append(.icon(card.glyph, size: C.glyph, frame: layout.glyph, tint: Palette.cardDetail))
            items.append(line(card.detail, weight: .medium, size: 12, color: Palette.cardDetail, frame: layout.detail))
        }
        if let chevron = layout.chevron {
            items.append(.icon(.ionicons("chevron-forward"), size: 16, frame: chevron, tint: Palette.cardDetail))
        }
        return (items, ChatHit(frame: frame, action: card.action))
    }
}
#endif
