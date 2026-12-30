#if canImport(UIKit)
import HappyCore
import UIKit

/// What every screen showing a Gen UI runs the same way: `open` an https
/// address in the browser (a Happy link is the screen's own to open), `copy`, `plugin`, the plugin's page, and
/// `billing`, the connection's Billing (or Settings, where it isn't). Only
/// what `GenUIRuns` enabled reaches here; the model wrote these, so each is
/// checked again before it runs.
@MainActor
enum GenUIActionRunner {
    /// Whether `action` was one of these, and so was run.
    @discardableResult
    static func run(_ action: GenUIAction, session: Session, from controller: UIViewController, agentId: String? = nil) -> Bool {
        switch action {
        case .open(let address):
            if SettingsLinks.openNotificationsOnTap(address) { return true }
            // A Happy link is the screen's to open, as its own links are.
            if GenUIMessage.happyLink(address) != nil { return false }
            guard let url = URL(string: address), url.scheme?.lowercased() == "https" else { return true }
            controller.openBrowser(url, session: session, agentID: agentId)
        case .copy(let text):
            UIPasteboard.general.string = text
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            UIAccessibility.post(notification: .announcement, argument: Strings.Common.copied)
        case .plugin(let id, let installationId):
            PluginScreens.open(pluginId: id, session: session, from: controller, installationId: installationId)
        case .billing:
            BillingViewController.open(session: session, from: controller)
        case .openLink(let link):
            controller.open(.computer(link), session: session, agentID: agentId)
        case .message, .secret, .clusterSecret, .handbookApply, .tool, .submit, .unsupported:
            return false
        }
        return true
    }

    /// Opens a `secret` element's form, on the secret it saved before if it
    /// did; saved, the element is marked wherever its version shows.
    static func openSecret(_ prefill: GenUISecretPrefill, key: String, artifactId: String, version: Int, in block: GenUIBlockView,
                           client: AgentClient, from controller: UIViewController) {
        let answers = block.interaction.answers
        let form = GenUISecretFormViewController(client: client, artifactId: artifactId, version: version, element: key, prefill: prefill,
                                                 name: answers.secretId(key)) { saved in
            answers.save(key, secret: saved.secret.id)
        }
        present(form, from: controller)
    }

    /// Opens a `cluster_secret` element's form, on the secret it names, or
    /// else the one it saved before; saved, the element is marked wherever
    /// its card shows. `tracker`, on a server that keeps results, draws
    /// the save at once and settles it by the answer. An inline card says
    /// itself whether it only moves a secret (`ownerOnly`); an artifact
    /// version's terms say it (nil).
    static func openClusterSecret(_ prefill: GenUIClusterSecretPrefill, key: String, card: GenUICard, ownerOnly: Bool? = nil, in block: GenUIBlockView,
                                  client: AgentClient, tracker: GenUIActionTracker? = nil, from controller: UIViewController) {
        let answers = block.interaction.answers
        let form = GenUIClusterSecretFormViewController(client: client, card: card, ownerOnly: ownerOnly, element: key, prefill: prefill,
                                                        savedId: answers.secretId(key), tracker: tracker) { saved in
            answers.save(key, secret: saved.secretId)
        }
        present(form, from: controller)
    }

    /// Opens a `plugin` element's page; the tap sends nothing. Where its
    /// version keeps results (`GenUIHost.submitsPlugins`), the page watches
    /// for an active installation of the plugin (the one it names, if it
    /// names one), already there or made while
    /// it shows, and then submits the element once, drawn at once
    /// (`GenUIActionTracker`) and settled by the answer.
    static func openPlugin(_ pluginId: String, installationId: String? = nil, key: String, card: GenUICard, in block: GenUIBlockView,
                           session: Session, origin: String?, from controller: UIViewController) {
        let page = PluginScreens.open(pluginId: pluginId, session: session, from: controller, installationId: installationId)
        guard block.runs?.host.submitsPlugins == true,
              let tracker = GenUIActionTracker.make(session: session, block: block, key: key, origin: origin) else { return }
        let answers = block.interaction.answers
        let client = session.client
        // Held while the page lives, so the result lands even if every view of the version went.
        page.onCatalog = { catalog in
            // Unsettled (its tries ran out) it goes again under the same IDs; refused, only a new tap tries again.
            guard !tracker.isSubmitting, !tracker.refused, answers.unsettled.contains(key) || answers.state(key) != .done,
                  catalog.isSetUp(pluginId, installationId: installationId) else { return }
            tracker.isSubmitting = true
            let title = catalog.name(of: pluginId)
            Task { @MainActor in
                let submission = await client.actionSubmissions.submission(card: card, element: key)
                await tracker.begin(submission.optimistic(kind: "plugin", title: title, userId: tracker.me, plugin: pluginId))
                tracker.end(await client.actionSubmissions.submit(submission, via: client))
                tracker.isSubmitting = false
            }
        }
    }

    /// Elements whose pages are being applied, by card and key: a second
    /// tap waits for the first's answer.
    private static var applying: Set<String> = []

    /// Applies a `handbook_apply` element's pages, all or none: submitted
    /// to its card as desktop does, under the same IDs on every try. It is
    /// marked done only when the server says it applied them; a refusal
    /// marks it failed and shows the server's reason.
    static func applyHandbook(_ pages: [GenUIHandbookPage], key: String, card: GenUICard, in block: GenUIBlockView,
                              session: Session, from controller: UIViewController) {
        let answers = block.interaction.answers
        let running = "\(card.answersKey)/\(key)"
        guard answers.state(key) != .done, applying.insert(running).inserted else { return }
        let client = session.client
        let me = session.snapshot.references.me
        let title = pages.map(\.title).joined(separator: ", ")
        Task { @MainActor [weak controller] in
            let submission = await client.actionSubmissions.submission(card: card, element: key)
            let answer = await client.actionSubmissions.submit(submission, via: client)
            applying.remove(running)
            switch answer {
            case .stored(let result):
                let applied = result.flatMap { $0.isHandbookApply && !$0.isFailure ? $0 : nil }
                answers.setLocal(key, applied ?? submission.optimistic(kind: "handbook_apply", title: title, userId: me))
            case .refused(let code, let message):
                var failed = submission.optimistic(kind: "handbook_apply", title: title, userId: me)
                failed.messageId = nil
                failed.outcome = .failure(code: code, message: message)
                answers.setLocal(key, failed)
                if let controller { Alerts.show(Strings.Common.error, message ?? code, on: controller) }
            case .failed, .notSetUp:
                if let controller { Alerts.show(Strings.Common.error, Strings.Server.failedToConnectToServer, on: controller) }
            }
        }
    }

    /// Opens a secret action's form, if it is one. Happy Agent's `secret`
    /// sits only in an artifact version.
    static func openForm(_ action: GenUIAction, key: String, card: GenUICard, ownerOnly: Bool? = nil, in block: GenUIBlockView,
                         client: AgentClient, tracker: GenUIActionTracker? = nil, from controller: UIViewController) {
        switch action {
        case .secret(let prefill):
            guard case .version(let artifactId, let version) = card else { return }
            openSecret(prefill, key: key, artifactId: artifactId, version: version, in: block, client: client, from: controller)
        case .clusterSecret(let prefill):
            openClusterSecret(prefill, key: key, card: card, ownerOnly: ownerOnly, in: block, client: client, tracker: tracker, from: controller)
        default: break
        }
    }

    /// A form in a sheet with its own bar, over `controller`.
    private static func present(_ form: UIViewController, from controller: UIViewController) {
        let navigation = UINavigationController(rootViewController: form)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        navigation.isModalInPresentation = true
        controller.present(navigation, animated: true)
    }
}
/// One element's submission as the person sees it, on a server that keeps
/// results: drawn at once, the element marked and an optimistic message in
/// the origin agent's conversation under the ID the server will tell it
/// with (when that conversation is read here), then settled by the answer
/// (`GenUIActionAnswer.settle`).
@MainActor
final class GenUIActionTracker {
    let answers: GenUIAnswers
    let key: String
    let me: String?
    /// The origin agent's conversation, when it is read here: looked up at
    /// each submission, then kept for its settling.
    private let find: () -> Conversation?
    private var conversation: Conversation?
    /// The result drawn and not yet settled.
    private(set) var optimistic: GenUIActionResult?
    var isSubmitting = false
    /// Refused: tried again only from a new tap.
    private(set) var refused = false

    init(answers: GenUIAnswers, key: String, me: String?, conversation find: @escaping () -> Conversation?) {
        self.answers = answers
        self.key = key
        self.me = me
        self.find = find
    }

    /// For `block`'s element `key`, when its server keeps results and its
    /// card has an origin agent.
    static func make(session: Session, block: GenUIBlockView, key: String, origin: String?) -> GenUIActionTracker? {
        guard block.runs?.host.actionResults == true, let origin else { return nil }
        return GenUIActionTracker(answers: block.interaction.answers, key: key, me: session.snapshot.references.me) { [weak session] in session?.warm.loaded(origin) }
    }

    /// Draws `result`: its message first, then the mark.
    func begin(_ result: GenUIActionResult) async {
        if let earlier = optimistic?.messageId, earlier != result.messageId { await conversation?.withdraw(earlier) }
        optimistic = result
        refused = false
        conversation = find() ?? conversation
        if let conversation, let id = result.messageId { await conversation.notice(result, id: id) }
        answers.unsettled.insert(key)
        answers.setLocal(key, result)
    }

    /// Settles the drawn result by the server's answer: stored, the mark is
    /// its result; not set up, unmarked; refused, failed; a failure keeps
    /// both while it is tried again.
    func end(_ answer: GenUIActionAnswer) {
        guard let optimistic else { return }
        var mark: GenUIActionResult? = optimistic
        var keepsMessage = true
        switch answer {
        case .stored(let action?):
            mark = action
            keepsMessage = action.messageId != nil
        case .stored(nil), .failed: break
        case .notSetUp:
            mark = nil
            keepsMessage = false
        case .refused(let code, let message):
            mark?.messageId = nil
            mark?.outcome = .failure(code: code, message: message)
            keepsMessage = false
            refused = true
        }
        answers.setLocal(key, mark)
        if let id = optimistic.messageId, let conversation {
            if !keepsMessage {
                Task { await conversation.withdraw(id) }
            } else if let mark, mark != optimistic {
                // The stored result in place of the guess until the server's copy comes.
                Task { await conversation.notice(mark, id: id) }
            }
        }
        if answer != .failed {
            self.optimistic = nil
            answers.unsettled.remove(key)
        }
    }

    /// Given up unsettled (its form closed after a lost save): both go.
    func abandon() {
        guard let optimistic else { return }
        self.optimistic = nil
        answers.unsettled.remove(key)
        answers.setLocal(key, nil)
        if let id = optimistic.messageId, let conversation { Task { await conversation.withdraw(id) } }
    }
}
#endif
