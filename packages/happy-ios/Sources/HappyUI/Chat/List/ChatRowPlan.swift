#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import HappyWire
import UIKit

/// One row, fully measured and placed, ready to draw: a short list of
/// boxes, texts and icons at fixed frames. Built off the main thread by
/// `ChatRowRenderer` from a pure layout; a cell only applies it.
///
/// Immutable after it is built, so it crosses from the measuring actor to
/// the main thread as is.
final class ChatRowPlan: @unchecked Sendable {
    let id: String
    let size: CGSize
    let items: [ChatDrawItem]
    /// Tap and long-press targets, in row coordinates, front to back.
    let hits: [ChatHit]
    /// The whole row's opacity (a pending message is dimmed).
    let alpha: CGFloat
    /// What VoiceOver reads for the row.
    let accessibilityLabel: String?
    /// V2 sidebar proposals, which the screen keeps as live views
    /// over the row: each laid out, at its frame in row coordinates.
    let proposals: [(artifactId: String, layout: SidebarProposalLayout, frame: CGRect)]
    /// What its tap toggles (Show full, Show less), as a VoiceOver action.
    let toggles: String?
    /// The person's own message: what its send transition flies in.
    let flight: ChatRowFlight?
    /// The person's own message, on its way, waiting or taken, whether or
    /// not it flies in: the newest of them, last, stays on the composer
    /// while what is above it grows.
    let mine: Bool
    /// Another person's message, in a channel, a DM or a shared
    /// conversation (`mine` too: it is a person's bubble): what grows in
    /// as it arrives (`ArrivalMotion`).
    let fromAnotherPerson: Bool
    /// An agent's words, which may still be arriving: shown a character at
    /// a time as they grow (`ChatRevealDriver`).
    let revealable: Bool
    private let reveal = ChatRevealMapBox()
    /// The words a person can select once the message is lifted, and the
    /// whole message as Copy copies it; nil where there are none.
    let selection: ChatSelectable?
    /// Its bubble holds the message's reactions: none go under it.
    let holdsReactions: Bool
    /// A strip in it runs to the screen's edges, past the row's sides
    /// (`ScreenStrip`).
    let crossesScreen: Bool

    /// A table's strip, inside its row's `.scroller`.
    static let tableId = "table"

    init(id: String, size: CGSize, items: [ChatDrawItem], hits: [ChatHit] = [], alpha: CGFloat = 1, accessibilityLabel: String? = nil, proposals: [(artifactId: String, layout: SidebarProposalLayout, frame: CGRect)] = [], toggles: String? = nil, flight: ChatRowFlight? = nil, mine: Bool = false, fromAnotherPerson: Bool = false, revealable: Bool = false, selection: ChatSelectable? = nil, holdsReactions: Bool = false) {
        self.id = id
        self.size = size
        self.items = items
        self.hits = hits
        self.alpha = alpha
        self.accessibilityLabel = accessibilityLabel
        self.proposals = proposals
        self.toggles = toggles
        self.flight = flight
        self.mine = mine
        self.fromAnotherPerson = fromAnotherPerson
        self.revealable = revealable
        self.selection = selection
        self.holdsReactions = holdsReactions
        crossesScreen = items.contains { item in
            if case .scroller(_, let frame, _, false) = item { ScreenStrip.crosses(frame, rowWidth: size.width) } else { false }
        }
    }

    /// Where its words are, in reading order, for a revealable plan. Worked
    /// out once, on whichever thread asks first: the planners ask off the
    /// main thread for the rows that may stream (`warmReveal`).
    var revealMap: RevealMap? {
        revealable ? reveal.value { ChatRevealMapping.map(self) } : nil
    }

    /// The map if it has been worked out already: never works it out.
    var preparedRevealMap: RevealMap? { revealable ? reveal.prepared : nil }

    func warmReveal() { _ = revealMap }

    /// The pack a sticker of this row says anybody may open.
    var stickerPack: String? {
        items.lazy.compactMap { if case .sticker(let sticker, _) = $0 { sticker.pack } else { nil } }.first
    }
}

/// A value worked out once, on any thread.
private final class ChatRevealMapBox: @unchecked Sendable {
    private let lock = NSLock()
    private var map: RevealMap?

    func value(_ make: () -> RevealMap) -> RevealMap {
        lock.lock()
        defer { lock.unlock() }
        if let map { return map }
        let made = make()
        map = made
        return made
    }

    var prepared: RevealMap? {
        lock.lock()
        defer { lock.unlock() }
        return map
    }
}

extension ChatRowPlan {
    /// What a hold on the message takes, or its bubble or blocks as they are sent.
    private var heldFrame: CGRect? {
        hits.first { if case .copyMenu = $0.action { $0.hold } else { false } }?.frame ?? flight?.bubble.frame
    }

    /// Where the message is in its row: its words, or the pictures or files
    /// it is alone, not its author's face.
    var messageFrame: CGRect {
        if let frame = selection?.frame ?? heldFrame, !frame.isNull { return frame }
        let marks = items.reduce(CGRect.null) { frame, item in
            if case .face = item { frame } else { frame.union(item.markFrame) }
        }
        return marks.isNull ? CGRect(origin: .zero, size: size) : marks
    }

    /// What lifts when a picture, recording or file at `held` is held: the
    /// whole message, as its words lift it, with every tile of it.
    func lifting(held: CGRect) -> ChatSelectable {
        let tiles = items.reduce(held) { frame, item in
            if case .media(_, let tile) = item { frame.union(tile) } else { frame }
        }
        if var selection {
            selection.frame = selection.frame.union(tiles)
            return selection
        }
        return .wordless((heldFrame ?? .null).union(tiles))
    }
}

/// A message's selectable words (`MessageTextSelectionView`): the texts it
/// draws, in reading order, each the very layout drawn in the row at its
/// frame there, so a selection's highlight lies on its glyphs; what
/// copying puts back between them; and the message whole, as Copy copies it.
struct ChatSelectable {
    struct Text {
        let layout: ChatTextLayout
        /// Where it is drawn, in row coordinates.
        var frame: CGRect
        /// Copied before it when its start is (a list item's marker).
        var lead = ""
        /// Copied between the text before it and this one.
        var joiner = "\n\n"
        /// The strip it shows through (a code block, a table), which a
        /// highlight never runs past.
        var clip: CGRect? = nil
    }

    var texts: [Text]
    /// What Copy copies: the message as written.
    var whole: String
    /// The message's own shape in its row (a bubble, or what its marks
    /// cover), which is what lifts.
    var frame: CGRect
    /// No bubble of its own (an agent's words): it lifts on a card.
    var card: Bool

    /// A message with no words to select or copy (a sticker): it lifts
    /// for its actions alone.
    static func wordless(_ frame: CGRect) -> ChatSelectable {
        ChatSelectable(texts: [], whole: "", frame: frame, card: false)
    }

    var hasWords: Bool { !texts.isEmpty }

    var run: SelectionText {
        SelectionText(texts.map {
            SelectionText.Piece($0.layout.string.string, lead: $0.lead, joiner: $0.joiner, replacements: $0.layout.string.chatSelectionReplacements)
        })
    }

    /// What an agent's words lift as: the marks of `items` together.
    static func covering(_ items: [ChatDrawItem], texts: [Text], whole: String) -> ChatSelectable? {
        guard !texts.isEmpty else { return nil }
        let frame = items.map(\.markFrame).filter { !$0.isEmpty }.reduce(CGRect.null) { $0.union($1) }
        return ChatSelectable(texts: texts, whole: whole, frame: frame, card: true)
    }
}

struct ChatBox {
    var frame: CGRect
    var fill: ColorToken?
    var border: ColorToken?
    var borderWidth: CGFloat = 0
    var radius: CGFloat = 0
    var alpha: CGFloat = 1
    /// Which corners `radius` rounds.
    var corners: CACornerMask = .all
    /// Each corner's own radius, in place of `radius` and `corners`: a
    /// channel's bubble in its run.
    var radii: MessageLayout.Corners? = nil
    /// A shadow a point under it, this colour: a channel's bubble on its
    /// wallpaper (soft in light, a hard edge in dark).
    var depth: ColorToken? = nil
}

extension MessageLayout.Corners {
    /// `rect` with each corner rounded by its own radius (a circular arc,
    /// as CSS's border-radius draws it), each kept within half the side.
    func path(in rect: CGRect) -> CGPath {
        let limit = min(rect.width, rect.height) / 2
        let (tl, tr, bl, br) = (min(topLeft, limit), min(topRight, limit), min(bottomLeft, limit), min(bottomRight, limit))
        let path = CGMutablePath()
        path.move(to: CGPoint(x: rect.minX + tl, y: rect.minY))
        path.addLine(to: CGPoint(x: rect.maxX - tr, y: rect.minY))
        path.addArc(tangent1End: CGPoint(x: rect.maxX, y: rect.minY), tangent2End: CGPoint(x: rect.maxX, y: rect.minY + tr), radius: tr)
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - br))
        path.addArc(tangent1End: CGPoint(x: rect.maxX, y: rect.maxY), tangent2End: CGPoint(x: rect.maxX - br, y: rect.maxY), radius: br)
        path.addLine(to: CGPoint(x: rect.minX + bl, y: rect.maxY))
        path.addArc(tangent1End: CGPoint(x: rect.minX, y: rect.maxY), tangent2End: CGPoint(x: rect.minX, y: rect.maxY - bl), radius: bl)
        path.addLine(to: CGPoint(x: rect.minX, y: rect.minY + tl))
        path.addArc(tangent1End: CGPoint(x: rect.minX, y: rect.minY), tangent2End: CGPoint(x: rect.minX + tl, y: rect.minY), radius: tl)
        path.closeSubpath()
        return path
    }
}

extension CACornerMask {
    static let all: CACornerMask = [.layerMinXMinYCorner, .layerMaxXMinYCorner, .layerMinXMaxYCorner, .layerMaxXMaxYCorner]
    static let top: CACornerMask = [.layerMinXMinYCorner, .layerMaxXMinYCorner]
    static let bottom: CACornerMask = [.layerMinXMaxYCorner, .layerMaxXMaxYCorner]
}

enum ChatDrawItem {
    case box(ChatBox)
    case text(ChatTextLayout, CGRect)
    case icon(Icon, size: CGFloat, frame: CGRect, tint: ColorToken)
    /// ActivityIndicator size="small", scaled.
    case spinner(CGRect, tint: ColorToken, scale: CGFloat)
    /// A label carrying the shimmer while its work goes (`ChatShimmerView`).
    case shimmer(ChatShimmerText, frame: CGRect)
    /// A busy link's band over the words drawn under it (`ChatSheen`): a
    /// copy of the text at `frame` with only that link's words, in the
    /// band's colour, wiped through across `run`, the link in the frame.
    case sheen(ChatTextLayout, frame: CGRect, run: CGRect)
    /// A running tool's timer: whole seconds since `since` (ms), as "12.0s",
    /// at the row's text size (nil: the designed size).
    case elapsed(since: Int64, frame: CGRect, text: TextEnvironment?)
    /// A running call's clock at its line's far right (`ChatToolClockLabel`).
    case clock(ChatToolClock, frame: CGRect)
    /// A ring whose opacity breathes while a reply is on its way
    /// (PermissionFooter's loading ring).
    case pulse(ChatBox)
    /// A DiffChunk, planned at the frame's width. Its "Show N more lines"
    /// asks for `diffShowMore(toolId:chunk:file:)`. A card it ends clips
    /// `corners` to `radius` (`overflow: hidden`).
    case diff(DiffChunkPlan, frame: CGRect, toolId: String, chunk: Int, radius: CGFloat = 0, corners: CACornerMask = .all)
    /// A DiffFileHeader, planned at the frame's width, naming `path`.
    case diffHeader(DiffHeaderPlan, path: String, frame: CGRect)
    /// A strip that scrolls sideways (HorizontalScrollView: a code block, a
    /// table), or up and down with `vertical` (a long permission list),
    /// showing `content` through `frame`, its corners rounded by `radius`.
    /// The content's items and hits are in its own coordinates.
    case scroller(ChatRowPlan, frame: CGRect, radius: CGFloat = 0, vertical: Bool = false)
    /// FileView's picture, loaded once it is on screen.
    case attachment(ChatAttachment, frame: CGRect)
    /// A markdown image block's picture, loaded once it is on screen;
    /// `label` is what VoiceOver reads.
    case webImage(URL, frame: CGRect, label: String)
    /// A mermaid diagram, drawn by its own page; the page reports how tall
    /// it is with `mermaidHeight`.
    case mermaid(ChatMermaid, frame: CGRect)
    /// A picture or recording a V2 agent presented, or a photo the
    /// person sent, loaded once it is on screen.
    case media(ChatMedia, frame: CGRect)
    /// A file card's chip and detail line while its file may still be on
    /// its way: the ring or the glyph, and the size or how much is here.
    case fileStatus(ChatFileStatus, frame: CGRect)
    /// Live content of its own, drawn by a view that reads and follows it.
    case embed(ChatEmbed, frame: CGRect)
    /// A person's own message's clock or checks (`ChatDeliveryView`).
    case delivery(ChatDeliveryMark, frame: CGRect)
    /// A tool section's one line (`ChatToolLineView`): it keeps what it
    /// showed and replaces it letter by letter.
    case toolLine(ChatToolLine, frame: CGRect)
    /// Another person's face beside their message (`ChatFaceView`).
    case face(ChatPersonFace, frame: CGRect)
    /// An artifact's picture across its card's top (`ChatCoverView`).
    case cover(ChatCover, frame: CGRect)
    /// A sticker, its line and shadow within the frame (`StickerView`).
    case sticker(ChatSticker, frame: CGRect)
}

/// An artifact's picture as its card shows it: filling the frame, its top
/// corners rounded by `radius`.
struct ChatCover: Equatable, Sendable {
    var preview: References.Preview
    var radius: CGFloat
    /// Every corner rounded, not only the top: a web link's picture.
    var rounded = false
}

/// A person's face as a channel shows it beside their message: their
/// picture over its ThumbHash, else their placeholder, round.
struct ChatPersonFace: Equatable, Sendable {
    var userId: String
    var mark: Row.Mark
}

/// What an embedded view shows.
enum ChatEmbed: Equatable, Sendable {
    /// A `gen_ui` tool call's document (`GenUIBlockView`).
    case genUIMessage(GenUIMessageEmbed)
    /// A widget an agent presented, live (`GenUIBlockView`).
    case widget(WidgetEmbed)
}

/// A diagram in a row: `index` is its place among the row's diagrams, so
/// it keeps its height while the message streams (MermaidRenderer's state,
/// kept by MarkdownView's `key={index}`).
struct ChatMermaid: Equatable, Sendable {
    var row: String
    var index: Int
    var content: String
}

/// The row a markdown text is in, and the heights its diagrams reported.
struct ChatMermaidHeights: Equatable, Sendable {
    var row = ""
    var heights: [Int: CGFloat] = [:]
}

/// One picture or recording in a V2 conversation: `key` names it
/// to the screen's `ChatMediaSource`, and its thumbhash shows until it
/// arrives. A recording shows its first frame under a play button.
struct ChatMedia: Equatable, Sendable {
    var key: String
    var isVideo: Bool
    var thumbhash: String?
    /// What VoiceOver reads: its name.
    var label: String
    /// Still going to the computer: its ring.
    var upload: ChatUpload? = nil
    /// It fills its tile, cropped, as a `media` component's items do,
    /// rather than fitting inside it.
    var covers = false
    /// Under something it is one shape with (a name's bar in a channel):
    /// its top corners aren't rounded.
    var squareTop = false
    /// Each corner's own radius, as a channel rounds its bubbles (nil:
    /// the chat's tile).
    var corners: MessageLayout.Corners? = nil
    /// How many of its message's pictures past this one aren't shown: "+N"
    /// over it, and said after its name.
    var more = 0
    /// Small in the quote of a message: a picture only, with no ring,
    /// badge or element of its own.
    var thumbnail = false

    /// Small beside a quote's words: a picture fills its square, and a
    /// sticker, which has a shape and no ground, stands whole in it.
    static func thumbnail(_ media: Media) -> ChatMedia {
        let sticker = media.item.isSticker
        return ChatMedia(key: media.key, isVideo: false, thumbhash: sticker ? nil : media.item.thumbhash, label: "", covers: !sticker,
                         corners: MessageLayout.Corners(sticker ? 0 : MessagingMetrics.quoteThumbnailRadius), thumbnail: true)
    }
}

/// A picture or video of a message on its way: how far it is lives on
/// `UploadProgressBoard` under `key`, applied to its tile a frame at a
/// time; the plan only says it is sending, or failed.
struct ChatUpload: Equatable, Sendable {
    var key: String
    var failed: Bool

    /// The ring's disc in a tile at `frame`.
    static func ring(in frame: CGRect) -> CGRect {
        UploadRingLayout.disc(in: frame.size).offsetBy(dx: frame.minX, dy: frame.minY)
    }
}

/// A file card's live part (`ChatFileStatusView`): in the card's own
/// coordinates, its chip, where the glyph or Telegram's ring goes, and its
/// detail line, which says the kind and then the size or progress.
struct ChatFileStatus: Equatable, Sendable {
    /// The media's `ChatMedia.key`.
    var key: String
    var glyph: Icon
    var glyphSize: CGFloat
    /// The kind before the size ("PDF"), nil when it has none.
    var kind: String?
    /// The size presented with it.
    var size: Int?
    var chip: CGRect
    var detail: CGRect
    var fontScale: CGFloat
}

/// A picture the person attached: `ref` under the session's attachments,
/// and its thumbhash, shown until the picture arrives.
struct ChatAttachment: Equatable, Sendable {
    var ref: String
    var thumbhash: String?
    /// Still in this device's outbox: its `localId`, whose copy is drawn
    /// rather than downloaded.
    var local: String? = nil
    /// Still going to the server: its ring.
    var upload: ChatUpload? = nil
    /// The plaintext's size, as the file event says it.
    var size: Int? = nil
    /// A recording: its first frame under the play button, streamed when tapped.
    var isVideo = false
    /// Its name and type, for the player to know what it plays.
    var name = ""
    var mimeType: String? = nil
}

/// What a tap on part of a row does.
enum ChatRowAction: Equatable, Sendable {
    /// An agent's copy button.
    case copyMessage(id: String, text: String)
    case toggleGroup(String)
    /// Open or close a tool's body, by message id.
    case toggleTool(String)
    case openMessage(String)
    /// One file of a patch, on the message's screen.
    case openMessageFile(id: String, file: String)
    case openFile(String)
    /// A web address a tool call's screen shows.
    case openURL(String)
    /// A Happy link shown as a button (API.md, "Buttons"): opens as its
    /// link would; `label` is what it says.
    case linkButton(url: String, label: String)
    case option(String)
    case retry(localId: String)
    /// A sending picture's cross: takes it out of message `messageId`. A
    /// legacy chat's picture is its own outbox item, so both are its `localId`.
    case cancelUpload(messageId: String, piece: String)
    case permission(ChatPermissionTap)
    /// An option in a tool's question form, by tool message id.
    case questionOption(toolId: String, questionId: String, option: Int)
    case questionSubmit(toolId: String)
    /// "Show N more lines" on file `file` of a tool's diff `chunk`.
    case diffShowMore(toolId: String, chunk: Int, file: Int)
    /// A diagram's page says how tall it is, in points.
    case mermaidHeight(row: String, index: Int, height: CGFloat)
    /// A V2 picture or recording, opened whole by its `ChatMedia.key`.
    case openMedia(String)
    /// A media file's ring (or a video's badge): pause its download, or
    /// start or resume it; one already here opens instead. By its
    /// `ChatMedia.key`, or a legacy attachment's ref.
    case toggleDownload(String)
    /// A legacy chat's recording, played streaming.
    case playAttachment(ChatAttachment)
    /// A V2 artifact's card.
    case openArtifact(Artifact)
    /// A pipeline result's row: its run's page.
    case openPipelineRun(runId: String, pipelineName: String?)
    /// A finished V2 turn's "View traces" / "Hide traces", by its run.
    case toggleTurn(String)
    /// A person in a channel or DM, by user ID (their name, face or
    /// "@Name" on a message, or a service line's name): their profile.
    case openPerson(String)
    /// A Happy Call's card in a channel, by call ID: join it while it goes
    /// on, play its recording once it has one.
    case openCall(String)
    /// A reaction's chip: the reader's own `emoji` on the message, added or taken back.
    case react(messageId: String, emoji: String)
    /// A Space's card on Happy's message in a channel: the Space.
    case openSpace(id: String, title: String)
    /// The quote over a reply in a channel: the message it answers.
    case openReply(messageId: String)
    /// "Forwarded from" over a message: the original, in the conversation,
    /// channel or DM it is in.
    case openForwarded(HappyLink.Message)
    /// An animated sticker, by its `ChatSticker.id`: it plays once more.
    case playSticker(String)

    // Long presses

    /// LongPressCopyable: a "Copy" menu over the whole message.
    case copyMenu(String)
    /// React Native's `selectable` Text: the edit menu's Copy, for all of
    /// this text.
    case selectable(String)
    /// Selectable markdown: like `selectable` for its paragraph, or with
    /// Markdown Copy v2 the text selection screen for the whole markdown.
    case markdownSelectable(paragraph: String, markdown: String)
}

/// A permission button, with what its reply needs.
struct ChatPermissionTap: Equatable, Sendable {
    var permissionId: String
    var kind: PermissionButton.Kind
    var reply: PermissionReply
}

struct ChatHit {
    var frame: CGRect
    var action: ChatRowAction
    /// Answers a long press rather than a tap.
    var hold = false
}
#endif
