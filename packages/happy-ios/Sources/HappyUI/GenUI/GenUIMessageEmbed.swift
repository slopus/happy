#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A tool result measured with the same native planner as artifact Gen UI,
/// but without an artifact card, file loader or privileged action host:
/// the whole document in one card frame, drawn as the reply itself.
struct GenUIMessageEmbed: Equatable, Sendable {
    var agentId: String?
    var toolCallId: String
    var document: GenUIRenderDocument
    var width: CGFloat
    var planner: GenUIPlanner
    /// The server's `capabilities.plugins`: a `plugin` element opens its page.
    var plugins: Bool

    init(agentId: String?, toolCallId: String, document: GenUIRenderDocument, width: CGFloat, environment: TextEnvironment?, plugins: Bool = false) {
        self.agentId = agentId
        self.toolCallId = toolCallId
        self.document = document
        self.width = width
        self.plugins = plugins
        planner = GenUIMessagePlanners.planner(agentId: agentId, toolCallId: toolCallId, document: document, traits: GenUITraits(text: environment, displayScale: environment?.displayScale ?? 2))
    }

    var height: CGFloat { planner.height(width: width) }
    var identity: String { "message/\(agentId ?? "")/\(toolCallId)" }

    static func == (a: Self, b: Self) -> Bool {
        a.agentId == b.agentId && a.toolCallId == b.toolCallId && a.document == b.document && a.width == b.width && a.plugins == b.plugins && a.planner === b.planner
    }
}

/// Streaming text elsewhere in the chat must not remeasure an unchanged block.
private enum GenUIMessagePlanners {
    private struct Key: Hashable { var agentId: String?; var toolCallId: String; var traits: GenUITraits }
    private static let lock = NSLock()
    nonisolated(unsafe) private static var cached: [Key: (GenUIRenderDocument, GenUIPlanner)] = [:]

    static func planner(agentId: String?, toolCallId: String, document: GenUIRenderDocument, traits: GenUITraits) -> GenUIPlanner {
        let key = Key(agentId: agentId, toolCallId: toolCallId, traits: traits)
        return lock.withLock {
            if let held = cached[key], held.0 == document { return held.1 }
            if cached.count >= 64 { cached.removeAll() }
            let planner = GenUIPlanner(document: document, traits: traits, framed: true)
            cached[key] = (document, planner)
            return planner
        }
    }
}

/// The conversation a Gen UI tool call sits in, found up the responder
/// chain: the computer its answers are kept on, and what runs its actions.
@MainActor
protocol GenUIMessageActing: AnyObject {
    var genUIClient: AgentClient { get }
    func genUIMessage(run action: GenUIAction, agentId: String)
}

extension GenUIBlockView {
    func apply(_ embed: GenUIMessageEmbed) {
        accessibilityIdentifier = "chat-gen-ui-message"
        conversationMessage = embed.identity
        interaction.onViewer = nil
        // No artifact authority: no secret forms, and a plugin's page reports no setup.
        let host = GenUIHost(server: .happyAgent, origin: embed.agentId != nil, secretActions: false, plugins: embed.plugins)
        var runs = GenUIRuns(host: host, sends: embed.agentId != nil, forms: false)
        runs.messageOnly = true
        interaction.onAction = { [weak self] _, action in
            guard let self, let agentId = embed.agentId, runs(action),
                  let host = self.messageHost else { return }
            host.genUIMessage(run: action, agentId: agentId)
        }
        show(embed.planner, width: embed.width, identity: embed.identity, files: nil, runs: runs)
        sharesAnswers()
    }

    /// A conversation's tool call's answers on its computer, once the view
    /// is in the conversation to ask.
    func sharesAnswers() {
        guard let identity = conversationMessage, let client = messageHost?.genUIClient else { return }
        interaction.use(.message(client, identity: identity))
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