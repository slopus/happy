#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A tool result measured with the same native planner as artifact Gen UI,
/// but without an artifact card: the whole document in one card frame,
/// drawn as the reply itself. Its pictures are the ones the call showed,
/// read as the chat's own media. A card the server recorded with its call
/// (`request_secret`'s) saves its secret form, and reports a plugin's
/// setup, through the call (API.md "Inline cards"); every other card has no
/// privileged action.
struct GenUIMessageEmbed: Equatable, Sendable {
    var agentId: String?
    var toolCallId: String
    var document: GenUIRenderDocument
    var width: CGFloat
    var planner: GenUIPlanner
    /// What the server runs (`capabilities`): `plugins` opens a plugin's
    /// page; a recorded card's secret form saves where it reports
    /// `inlineSecretActions`.
    var served: GenUIServed
    /// What the call showed, by the document's `media/<n>`.
    var pictures: [String: GenUIPicture]
    var recorded: GenUIRecordedCard?
    /// A form's state as the server keeps it with the call (FORMS.md).
    var form: GenUIFormState?
    /// A card an agent posted to a channel: pictures can open, actions cannot run.
    var displayOnly = false
    /// The conversation's row it is in, which keeps its expanded charts.
    var row: String?
    var expanded: Set<String> = []

    init(agentId: String?, toolCallId: String, document: GenUIRenderDocument, width: CGFloat, environment: TextEnvironment?,
         served: GenUIServed = GenUIServed(), pictures: [String: GenUIPicture] = [:], recorded: GenUIRecordedCard? = nil, form: GenUIFormState? = nil, standsAlone: Bool = false) {
        self.agentId = agentId
        self.toolCallId = toolCallId
        self.document = document
        self.width = width
        self.served = served
        self.pictures = pictures
        self.recorded = recorded
        self.form = form
        planner = GenUIMessagePlanners.planner(agentId: agentId, toolCallId: toolCallId, document: document, traits: GenUITraits(text: environment, displayScale: environment?.displayScale ?? 2),
                                                standsAlone: standsAlone)
    }

    init(agentId: String?, toolCallId: String, document: GenUIRenderDocument, width: CGFloat, environment: TextEnvironment?, plugins: Bool) {
        self.init(agentId: agentId, toolCallId: toolCallId, document: document, width: width, environment: environment, served: GenUIServed(plugins: plugins))
    }

    var height: CGFloat { planner.height(width: width, expanded: expanded) }
    var identity: String { "message/\(agentId ?? "")/\(toolCallId)" }
    var plugins: Bool { served.plugins }

    /// The recorded card, named by its call: where its elements submit.
    var card: GenUICard? {
        guard recorded != nil, let agentId else { return nil }
        return .toolCall(agentId: agentId, callId: toolCallId)
    }

    /// What its elements may run: a recorded card's host is the cluster's,
    /// with its secret action where the server saves inline cards; any
    /// other only what direct Gen UI runs.
    var runs: GenUIRuns {
        if displayOnly {
            var runs = GenUIRuns(host: GenUIHost(server: .happyAgent, origin: false, secretActions: false, plugins: false), sends: false)
            runs.displayOnly = true
            return runs
        }
        if card != nil {
            let host = GenUIHost(server: .cluster, origin: true, secretActions: served.inlineSecretActions, plugins: served.plugins,
                                 actionResults: served.actionResults, links: served.links)
            return GenUIRuns(host: host, sends: true, forms: true)
        }
        let host = GenUIHost(server: .happyAgent, origin: agentId != nil, secretActions: false, plugins: served.plugins, links: served.links)
        var runs = GenUIRuns(host: host, sends: agentId != nil, forms: false)
        runs.messageOnly = true
        runs.submits = sendsForm
        return runs
    }

    /// Its `submit` elements send: a call's form, on a server that takes answers.
    var sendsForm: Bool { agentId != nil && served.forms && document.isForm }

    static func == (a: Self, b: Self) -> Bool {
        a.agentId == b.agentId && a.toolCallId == b.toolCallId && a.document == b.document && a.width == b.width && a.served == b.served
            && a.pictures == b.pictures && a.recorded == b.recorded && a.form == b.form && a.displayOnly == b.displayOnly && a.planner === b.planner
            && a.row == b.row && a.expanded == b.expanded
    }
}

/// Streaming text elsewhere in the chat must not remeasure an unchanged block.
private enum GenUIMessagePlanners {
    private struct Key: Hashable { var agentId: String?; var toolCallId: String; var traits: GenUITraits; var standsAlone: Bool }
    private static let lock = NSLock()
    nonisolated(unsafe) private static var cached: [Key: (GenUIRenderDocument, GenUIPlanner)] = [:]

    static func planner(agentId: String?, toolCallId: String, document: GenUIRenderDocument, traits: GenUITraits, standsAlone: Bool) -> GenUIPlanner {
        let key = Key(agentId: agentId, toolCallId: toolCallId, traits: traits, standsAlone: standsAlone)
        return lock.withLock {
            if let held = cached[key], held.0 == document { return held.1 }
            if cached.count >= 64 { cached.removeAll() }
            let planner = GenUIPlanner(document: document, traits: traits, framed: true, standsAlone: standsAlone)
            cached[key] = (document, planner)
            return planner
        }
    }
}

/// The conversation that sizes its rows' Gen UI cards, found up the
/// responder chain: it keeps which of their charts are expanded.
@MainActor
protocol GenUIRowsExpanding: AnyObject {
    /// `row`'s card `card` has these charts expanded now, by key.
    func genUIExpanded(_ expanded: Set<String>, card: String, row: String)
}

/// The conversation a Gen UI tool call sits in, found up the responder
/// chain: the computer its answers are kept on, and what runs its actions.
@MainActor
protocol GenUIMessageActing: AnyObject {
    var genUIClient: AgentClient { get }
    func genUIMessage(run action: GenUIAction, agentId: String)
    /// A recorded card's secret action: its form, saved through `card`.
    func genUIMessage(form action: GenUIAction, key: String, card: GenUICard, ownerOnly: Bool, in block: GenUIBlockView)
    /// A recorded card's `plugin`: its page, which reports the setup through `card`.
    func genUIMessage(plugin pluginId: String, installationId: String?, key: String, card: GenUICard, in block: GenUIBlockView)
}

/// A card's pictures, the call's media (`media/<n>` is its item `n`), read
/// through the conversation's media source once the block is in it.
@MainActor
final class GenUIMessageFiles: GenUIViewerFiles {
    private weak var block: GenUIBlockView?
    private let toolCallId: String
    private let pictures: [String: GenUIPicture]

    init(block: GenUIBlockView, toolCallId: String, pictures: [String: GenUIPicture]) {
        self.block = block
        self.toolCallId = toolCallId
        self.pictures = pictures
    }

    /// The call's media item a picture is, as the conversation registers it.
    nonisolated static func media(toolCallId: String, _ picture: GenUIPicture) -> Media {
        var media = Media(toolCallId: toolCallId, index: picture.index, item: AgentWire.MediaItem(
            kind: "image", name: picture.file, mimeType: picture.mimeType, size: picture.size, width: picture.width, height: picture.height,
            thumbhash: picture.thumbhash
        ))
        media.attachment = picture.digest
        return media
    }

    var viewerSource: ChatMediaSource? { block?.chatMediaSource }

    func viewerPicture(_ path: String) -> Picture? {
        guard let picture = pictures[path] else { return nil }
        // The local placeholders in a forwarded draft have no channel file.
        if let digest = picture.digest, digest.isEmpty || MessageForward.isPreviewDigest(digest) { return nil }
        var shown = Picture(Self.media(toolCallId: toolCallId, picture))
        shown.animated = picture.animated
        return shown
    }

    func film(_ path: String) async -> (data: Data, name: String)? {
        guard let key = viewerPicture(path)?.key, let data = await viewerSource?.fileBytes(key) else { return nil }
        return (data, pictures[path]?.digest ?? key)
    }

    func image(_ path: String, pixels: Int) async -> UIImage? {
        guard let key = viewerPicture(path)?.key, let source = viewerSource else { return nil }
        if let cached = source.cachedImage(key, pixels: pixels) { return cached }
        return await source.image(key, pixels: pixels)
    }
}

extension GenUIBlockView {
    func apply(_ embed: GenUIMessageEmbed) {
        accessibilityIdentifier = "chat-gen-ui-message"
        conversationMessage = embed.identity
        seat(nil)
        expands(card: embed.identity, row: embed.row)
        let runs = embed.runs
        let card = embed.card
        let ownerOnly = embed.recorded?.ownerOnly ?? false
        // A call's form: shared by every view of the call, its state the server's.
        if embed.document.isForm, !embed.displayOnly {
            let form = GenUIForm.of(identity: embed.identity)
            form.update(document: embed.document, state: embed.form, served: embed.sendsForm,
                        call: embed.agentId.map { (agentId: $0, callId: embed.toolCallId) })
            self.form = form
        } else {
            form = nil
        }
        interaction.onAction = { [weak self] key, action in
            guard let self, let agentId = embed.agentId, runs(action) else { return }
            if case .submit = action { return self.form?.submit(element: key) ?? () }
            guard let host = self.messageHost else { return }
            if let card {
                switch action {
                case .clusterSecret: return host.genUIMessage(form: action, key: key, card: card, ownerOnly: ownerOnly, in: self)
                case .plugin(let pluginId, let installationId) where runs.host.submitsPlugins: return host.genUIMessage(plugin: pluginId, installationId: installationId, key: key, card: card, in: self)
                default: break
                }
            }
            host.genUIMessage(run: action, agentId: agentId)
        }
        let files = embed.pictures.isEmpty ? nil : GenUIMessageFiles(block: self, toolCallId: embed.toolCallId, pictures: embed.pictures)
        show(embed.planner, width: embed.width, identity: embed.identity, files: files, runs: runs, expanded: embed.expanded)
        sharesAnswers()
    }

    /// A conversation's card: its row keeps which charts are expanded.
    func expands(card: String, row: String?) {
        onExpand = { [weak self] expanded in
            guard let row else { return }
            var responder: UIResponder? = self
            while let current = responder {
                if let host = current as? GenUIRowsExpanding { return host.genUIExpanded(expanded, card: card, row: row) }
                responder = current.next
            }
        }
    }

    /// A conversation's tool call's answers on its computer, once the view
    /// is in the conversation to ask.
    func sharesAnswers() {
        guard let identity = conversationMessage, let client = messageHost?.genUIClient else { return }
        interaction.use(.message(client, identity: identity))
        form?.client = client
    }

    /// The conversation's media, which a card's pictures are read through.
    var chatMediaSource: ChatMediaSource? {
        var responder: UIResponder? = self
        while let current = responder {
            if let provider = current as? ChatMediaProviding { return provider.chatMedia }
            responder = current.next
        }
        return nil
    }

    private var messageHost: GenUIMessageActing? {
        var responder: UIResponder? = self
        while let current = responder {
            if let host = current as? GenUIMessageActing { return host }
            responder = current.next
        }
        return nil
    }
}
#endif
