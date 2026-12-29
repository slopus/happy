#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A widget's card as it is drawn wherever it shows (its page, the sidebar,
/// a chat): its render document in one card frame, measured with the same
/// planner as any Gen UI, its pictures the widget's own. A widget runs no
/// form and acts for nobody: only `open`, `copy`, `plugin`, `billing` and,
/// while its own script runs, the script's buttons (`WidgetScripts`).
struct WidgetEmbed: Equatable, Sendable {
    var widget: Widget
    var width: CGFloat
    var planner: GenUIPlanner
    /// What the server runs: a `plugin` element opens its page, an `open_link` its link.
    var served: GenUIServed
    /// The charts its screen has expanded past their `maxHeight`, by key.
    var expanded: Set<String>
    /// The conversation's row it is in, where that keeps them.
    var row: String?
    /// Where it stands, for a card drawn differently there.
    var place: Widget.Place?
    /// How many cards of the same widget its row has before it.
    var turn: Int

    /// `place`: where it stands, for a card drawn differently there.
    init(widget: Widget, in place: Widget.Place? = nil, width: CGFloat, traits: GenUITraits, served: GenUIServed, expanded: Set<String> = [], row: String? = nil, turn: Int = 0) {
        self.place = place
        self.turn = turn
        self.expanded = expanded
        self.row = row
        self.widget = widget
        self.width = width
        self.served = served
        planner = WidgetPlanners.planner(widget, in: place, traits: traits)
    }

    var height: CGFloat { planner.height(width: width, expanded: expanded) }
    /// What tells its place from the widget's others on this server: its web pages are kept by it (`WidgetRunningPages`).
    var spot: String { place?.rawValue ?? row.map { "\($0)/\(turn)" } ?? "" }
    /// Another version is another document: it starts with no answers.
    var identity: String { "widget/\(widget.id)/\(widget.version)" }
    /// What its expanded charts are kept by: the same through its versions.
    static func card(_ widgetId: String) -> String { "widget/\(widgetId)" }

    var runs: GenUIRuns {
        var runs = GenUIRuns(host: GenUIHost(server: .cluster, origin: false, secretActions: false, plugins: served.plugins, links: served.links), sends: false, forms: false)
        runs.messageOnly = true
        runs.scriptTaps = widget.live?.running == true && widget.live?.document != nil
        return runs
    }

    /// Its height at `width`, off the main thread too.
    static func height(_ widget: Widget, in place: Widget.Place? = nil, width: CGFloat, traits: GenUITraits, expanded: Set<String> = []) -> CGFloat {
        WidgetPlanners.planner(widget, in: place, traits: traits).height(width: width, expanded: expanded)
    }

    static func == (a: Self, b: Self) -> Bool {
        a.widget == b.widget && a.width == b.width && a.served == b.served && a.planner === b.planner && a.expanded == b.expanded && a.row == b.row && a.place == b.place && a.turn == b.turn
    }
}

/// One planner per widget version, place with a card of its own and text
/// size, so a sidebar, a page and a chat drawing the same card measure it once.
enum WidgetPlanners {
    private struct Key: Hashable { var id: String; var version: String; var place: Widget.Place?; var traits: GenUITraits }
    private static let lock = NSLock()
    nonisolated(unsafe) private static var cached: [Key: (GenUIRenderDocument, GenUIPlanner)] = [:]

    static func planner(_ widget: Widget, in place: Widget.Place? = nil, traits: GenUITraits) -> GenUIPlanner {
        // A script's card takes the place of the one before it, measured anew.
        let document = widget.document(in: place)
        let key = Key(id: widget.id, version: widget.version, place: widget.ownCard(in: place)?.place, traits: traits)
        return lock.withLock {
            if let held = cached[key], held.0 == document { return held.1 }
            if cached.count >= 64 { cached.removeAll() }
            let planner = GenUIPlanner(document: document, traits: traits, framed: true)
            cached[key] = (document, planner)
            return planner
        }
    }
}

/// What draws a widget's card finds up its responder chain: the account it
/// reads pictures from, and where its actions run.
@MainActor
protocol WidgetActing: AnyObject {
    var widgetSession: Session? { get }
    /// What runs its widgets' scripts: its session's, unless it says otherwise.
    var widgetScripts: WidgetScripts? { get }
    /// What reads its widgets' files and draws their web pages: its session's too.
    var widgetPages: WidgetPages? { get }
    /// The conversation it stands in, whose agent a computer link opens through first.
    var widgetAgentId: String? { get }
}

extension WidgetActing {
    var widgetScripts: WidgetScripts? { widgetSession?.scripts }
    var widgetPages: WidgetPages? { widgetSession?.widgetPages }
    var widgetAgentId: String? { nil }
}

extension WidgetActing where Self: UIViewController {
    /// Runs a widget's element: a link, a copy, a plugin's page or Billing.
    func runWidget(_ action: GenUIAction) {
        guard let session = widgetSession, GenUIMessage.enables(action) else { return }
        if case .plugin = action, !session.snapshot.references.genUIServed.plugins { return }
        if case .openLink = action, !session.snapshot.references.servesLinks { return }
        if GenUIActionRunner.run(action, session: session, from: self, agentId: widgetAgentId) { return }
        if case .open(let link) = action { openWidgetLink(link, session: session) }
    }

    /// A widget's Happy link, opened as a message's is. A message has read
    /// the agents it names before it is tapped and a widget hasn't, so one
    /// the lists don't hold is read now; what can't be opened says so.
    private func openWidgetLink(_ link: String, session: Session) {
        let references = session.snapshot.references
        guard case .words = ChatLinks.kind(link, references: references) else {
            _ = openHappyLink(link, references: references, rows: session.snapshot.allRows, session: session)
            return
        }
        guard case .reference(let named)? = GenUIMessage.happyLink(link)?.target, named.kind == .agent else {
            return sayWidget(Strings.GenUI.unavailable)
        }
        Task { [weak self] in
            do {
                let agent = try await session.client.agent(named.id)
                guard let self, self.viewIfLoaded?.window != nil else { return }
                let chat = ChatViewController(session: session, agentId: named.id, title: agent.title ?? "", spaceId: nil, intro: nil)
                self.navigationController?.pushViewController(chat, animated: true)
            } catch AgentClientError.status(403, let code, _) where code == "no_access" {
                self?.sayWidget(Strings.Chat.conversationNoAccess)
            } catch {
                self?.sayWidget(Strings.GenUI.unavailable)
            }
        }
    }

    private func sayWidget(_ text: String) {
        guard viewIfLoaded?.window != nil else { return }
        let alert = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
        present(alert, animated: true)
    }
}

/// A widget's files (`media/<n>`), kept on this phone by digest
/// (`WidgetBytes`): a new version, or another widget, with the same picture
/// reads nothing again.
@MainActor
final class WidgetFiles: GenUIViewerFiles, ChatMediaSource {
    private weak var block: UIView?
    private let widget: Widget
    private let spot: String

    init(block: UIView, widget: Widget, spot: String) {
        self.spot = spot
        self.block = block
        self.widget = widget
    }

    /// A file's bytes, from this phone or else the server.
    func data(_ path: String) async -> Data? {
        guard let picture = widget.pictures[path], let digest = widget.digests[path], let bytes = block?.widgetActing?.widgetPages?.files else { return nil }
        return await bytes.read(widget.id, index: picture.index, digest: digest)
    }

    /// What tells the file at `path` from any other.
    func digest(_ path: String) -> String? { widget.digests[path] }

    /// The web page an `html` shows; nil for one the widget doesn't hold.
    func page(_ page: GenUIHTML) -> WidgetPageSource? {
        guard let index = widget.pages[page.file], let digest = widget.digests[page.file] else { return nil }
        return WidgetPageSource(widgetId: widget.id, index: index, digest: digest, title: page.title, style: widget.pageStyle, spot: spot)
    }

    func viewerPicture(_ path: String) -> Picture? {
        guard let picture = widget.pictures[path], block?.widgetActing?.widgetPages != nil else { return nil }
        var shown = Picture(key: path, thumbhash: picture.thumbhash, label: Strings.picture)
        shown.animated = picture.animated
        return shown
    }

    func fileBytes(_ key: String) async -> Data? { await data(key) }

    func film(_ path: String) async -> (data: Data, name: String)? {
        guard let digest = widget.digests[path], let data = await data(path) else { return nil }
        return (data, digest)
    }

    func image(_ path: String, pixels: Int) async -> UIImage? {
        guard let data = await data(path) else { return nil }
        return await Task.detached(priority: .userInitiated) { Images.decode(data, maxPixels: pixels) }.value
    }
}

extension UIView {
    /// The screen that draws this view's widget, up the responder chain.
    var widgetActing: WidgetActing? {
        var responder: UIResponder? = self
        while let current = responder {
            if let acting = current as? WidgetActing { return acting }
            responder = current.next
        }
        return nil
    }
}

extension GenUIBlockView {
    /// `onExpand`: where a screen that is no conversation keeps the charts expanded.
    func apply(_ embed: WidgetEmbed, onExpand: ((Set<String>) -> Void)? = nil) {
        accessibilityIdentifier = "widget-card:\(embed.widget.id)"
        conversationMessage = nil
        form = nil
        if let onExpand { self.onExpand = onExpand } else { expands(card: WidgetEmbed.card(embed.widget.id), row: embed.row) }
        let runs = embed.runs
        interaction.onAction = { [weak self] _, action in
            guard let self, runs(action), let acting = self.widgetActing as? (UIViewController & WidgetActing) else { return }
            if let handler = WidgetScript.tap(action) {
                acting.widgetScripts?.tap(handler, of: embed.widget)
            } else {
                acting.runWidget(action)
            }
        }
        let files = embed.widget.pictures.isEmpty && embed.widget.pages.isEmpty ? nil : WidgetFiles(block: self, widget: embed.widget, spot: embed.spot)
        show(embed.planner, width: embed.width, identity: embed.identity, files: files, runs: runs, expanded: embed.expanded)
        seat(embed.widget)
    }
}
#endif
