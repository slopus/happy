#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// A screen that shows a kind's content under a task's own bar.
@MainActor
protocol ServerDocumentShowing: UIViewController {
    /// Nil where the same screen shows an artifact.
    var server: ServerDocumentPage? { get }
}

extension DocumentViewController: ServerDocumentShowing {}
extension TodoListViewController: ServerDocumentShowing {}
extension QuestViewController: ServerDocumentShowing {}
extension TaskArtifactViewController: ServerDocumentShowing {}

/// What the app shows of a kind beyond its words and icon
/// (`ServerDocument.Kind`): its row on the New Tab page and the screen of
/// its content, which is the kind's own from there on.
@MainActor
struct KindScreen {
    /// Its animated emoji on the New Tab page.
    var scene: StateScene
    /// What it is for, under its name there; empty for a kind nobody makes in the app.
    var detail = ""
    /// "New document"; empty for the same.
    var new = ""
    /// The content's ground, under the bar.
    var ground: UIColor
    var make: (Session, ServerDocument.Ref, String, ServerDocumentPage) -> any ServerDocumentShowing
}

extension ServerDocument.Kind {
    /// Its animated emoji: its row on the New Tab page, and the face of one
    /// with no picture of its own in home's list. Read ahead at launch.
    nonisolated var scene: StateScene {
        switch self {
        case .document: .memo
        case .todoList: .checkmark
        case .quest: .tv
        case .artifact: .cloudVariation
        }
    }

    @MainActor var screen: KindScreen {
        switch self {
        case .document:
            KindScreen(scene: scene, detail: Strings.ServerDocuments.documentDetail, new: Strings.ServerDocuments.newDocument, ground: UIColor(Palette.documentGround)) { session, ref, name, page in
                DocumentViewController(session: session, artifactId: ref.key, name: name, server: page)
            }
        case .todoList:
            KindScreen(scene: scene, detail: Strings.ServerDocuments.todoListDetail, new: Strings.ServerDocuments.newTodoList, ground: UIColor(Palette.channelGround)) { session, ref, name, page in
                TodoListViewController(session: session, artifactId: ref.key, title: name, server: page, wallpapered: true)
            }
        case .quest:
            KindScreen(scene: scene, ground: UIColor(Palette.settingsGround)) { session, ref, _, page in
                QuestViewController(session: session, id: ref.id, page: page)
            }
        case .artifact:
            KindScreen(scene: scene, ground: UIColor(Palette.surface)) { session, ref, name, page in
                TaskArtifactViewController(session: session, ref: ref, name: name, page: page)
            }
        }
    }
}

extension Row {
    /// The animated emoji a document's or todo list's row wears in its
    /// mark's place, where its task has no picture of its own (its kind's
    /// glyph stands for none, `SidebarRows.wear`). Nil for any other row.
    nonisolated var contentScene: StateScene? {
        guard let about, case .glyph(let name) = mark, name == about.kind.glyph else { return nil }
        return about.kind.scene
    }
}

/// A row's animated emoji in its mark's square (`Row.contentScene`):
/// played once as the row first comes on screen, then held on its last
/// frame; stopped off screen, and only that frame with Reduce Motion
/// (`AnimatedSceneView`). It is the row's picture, not a control: it takes
/// no touch and VoiceOver never reaches it, both are the row's.
@MainActor
final class ContentSceneMark: UIView {
    let scene: StateScene
    private let art: AnimatedSceneView

    private init(scene: StateScene) {
        self.scene = scene
        // The New Tab page's rendering: its 30 pt is a row's mark.
        art = AnimatedSceneView(scene: scene, size: NewTabLayout.Metrics.icon, play: .onAppear, replayLabel: "", immediate: true)
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        accessibilityElementsHidden = true
        addSubview(art)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        art.frame = bounds
    }

    /// Whether frames are moving now. Tests read this.
    var isAnimating: Bool { art.isAnimating }

    /// `current`, kept where it already shows `scene`, so a row that is
    /// only reconfigured does not play again; else made anew in `host`.
    /// Nil, and `current` gone, where the row has none.
    static func apply(_ scene: StateScene?, current: ContentSceneMark?, in host: UIView, above: UIView) -> ContentSceneMark? {
        guard let scene else {
            current?.removeFromSuperview()
            return nil
        }
        if let current, current.scene == scene { return current }
        current?.removeFromSuperview()
        let view = ContentSceneMark(scene: scene)
        host.insertSubview(view, aboveSubview: above)
        return view
    }
}

/// Tasks that are something (`ServerDocument`): the screen of one, a new one,
/// and a conversation's screen turning into one's and back.
@MainActor
enum ServerDocumentScreens {
    /// Its screen: its content under its task's bar (`ServerDocumentPage`).
    /// `madeTask`: its task, made just now, its title typed first.
    /// `opening`: with its sidebar open.
    static func make(session: Session, ref: ServerDocument.Ref, name: String?, madeTask: String? = nil, opening: ServerDocumentPage.Opening? = nil) -> UIViewController {
        let name = session.home.content(ref.id).map { $0.isPlaceholder ? "" : $0.label } ?? name ?? session.home.quest(ref.id)?.name ?? ""
        let screen = ref.kind.screen
        return screen.make(session, ref, name, ServerDocumentPage(session: session, ref: ref, name: name, madeTask: madeTask, opening: opening, ground: screen.ground))
    }

    /// The screen a conversation's row opens where its task has content
    /// this server shows: on the mention it carries, if any. Nil for a
    /// plain one.
    static func make(session: Session, row: Row) -> UIViewController? {
        guard let ref = session.home.shows(row.about) else { return nil }
        if let mention = row.mentionAt {
            // Mentioned in a subtask of it: that conversation, a plain one.
            guard mention.agentId == nil || mention.agentId == ref.id else { return nil }
            return make(session: session, ref: ref, name: row.isPlaceholder ? "" : row.label, opening: .init(messageId: mention.messageId))
        }
        return make(session: session, ref: ref, name: row.isPlaceholder ? "" : row.label)
    }

    /// The screen `agentId`'s conversation opens as, on `messageId`, where
    /// home knows its task has content, or lists it as a quest; nil for any
    /// other. One home doesn't know opens as a conversation, which finds
    /// out (`replace`).
    static func conversation(_ agentId: String, messageId: String? = nil, session: Session) -> UIViewController? {
        let home = session.home
        guard let ref = home.shows(home.content(agentId)?.about ?? home.quest(agentId)?.ref) else { return nil }
        return make(session: session, ref: ref, name: nil, opening: messageId.map { .init(messageId: $0) })
    }

    /// The same, opened over `screen`: one that shows it already stays, and
    /// goes to the message. False where it is a plain conversation.
    static func open(_ agentId: String, messageId: String? = nil, session: Session, from screen: UIViewController) -> Bool {
        guard let next = conversation(agentId, messageId: messageId, session: session), let navigation = screen.navigationController else { return false }
        if let page = (screen as? any ServerDocumentShowing)?.server, page.ref.id == agentId {
            if let messageId { page.open(.init(messageId: messageId)) }
        } else if let beside = screen as? ChatViewController, beside.about != nil, beside.shownAgentId == agentId {
            if let messageId { _ = beside.focus(.init(conversation: .agent(agentId), messageId: messageId)) }
        } else {
            navigation.pushViewController(next, animated: true)
        }
        return true
    }

    /// The quest `id`, opened over `screen` by its row on the Quests page or
    /// a link: its task's screen. One home doesn't know opens as its
    /// conversation, which finds out; one the server lists without a task
    /// opens nothing.
    static func openQuest(_ id: String, session: Session, from screen: UIViewController) {
        if let quest = session.home.quest(id), quest.ref == nil { return }
        guard !open(id, session: session, from: screen) else { return }
        screen.navigationController?.pushViewController(ChatViewController(session: session, agentId: id, title: session.home.quest(id)?.name ?? "", spaceId: nil, intro: nil), animated: true)
    }

    /// The content `chat` turned out to be the conversation of, or became
    /// while it was open, in its place; or, where that is under it already,
    /// that one.
    static func replace(_ chat: UIViewController, with ref: ServerDocument.Ref, _ opening: ServerDocumentPage.Opening?, session: Session) {
        guard let navigation = chat.navigationController, let index = navigation.viewControllers.firstIndex(of: chat) else { return }
        PanelMotion.fade(navigation.view)
        if index > 0 {
            let under = navigation.viewControllers[index - 1]
            if let page = (under as? any ServerDocumentShowing)?.server, page.ref == ref, !page.closed {
                navigation.popToViewController(under, animated: false)
                if let opening { page.open(opening) }
                return
            }
            // A link to it followed in its own sidebar.
            if let beside = under as? ChatViewController, beside.about != nil, beside.shownAgentId == ref.id {
                navigation.popToViewController(under, animated: false)
                if let messageId = opening?.messageId { _ = beside.focus(.init(conversation: .agent(ref.id), messageId: messageId)) }
                return
            }
        }
        var stack = navigation.viewControllers
        stack[index] = make(session: session, ref: ref, name: chat.title, opening: opening)
        navigation.setViewControllers(stack, animated: false)
        told(navigation)
    }

    /// The content `chat` became the conversation of while it was open, put
    /// under it: the same screen stays, what is written in it and where it
    /// was scrolled to included. Where a sidebar has no room, Back goes to
    /// the content; where it has, this screen goes beside it. False where
    /// something is over it, or it is over that content already (`replace`).
    static func put(_ ref: ServerDocument.Ref, under chat: ChatViewController, session: Session) -> Bool {
        guard let navigation = chat.navigationController, let index = navigation.viewControllers.firstIndex(of: chat) else { return false }
        let beside = ServerDocumentPage.fitsSidebar(navigation)
        guard !beside || chat.presentedViewController == nil else { return false }
        if index > 0 {
            let under = navigation.viewControllers[index - 1]
            if (under as? any ServerDocumentShowing)?.server?.ref == ref || (under as? ChatViewController)?.shownAgentId == ref.id { return false }
        }
        let content = make(session: session, ref: ref, name: chat.title)
        guard let page = (content as? any ServerDocumentShowing)?.server else { return false }
        page.adopt(chat)
        var stack = navigation.viewControllers
        stack.insert(content, at: index)
        navigation.setViewControllers(stack, animated: false)
        // Not on screen yet, it follows its task all the same: the name, and
        // whether it may still be read.
        content.loadViewIfNeeded()
        told(navigation)
        if beside { page.chatPlaced() }
        return true
    }

    /// Its server has them off: `screen` makes room for the plain task it is.
    static func showPlain(_ screen: UIViewController, _ ref: ServerDocument.Ref, title: String, session: Session) {
        guard let navigation = screen.navigationController, let index = navigation.viewControllers.firstIndex(of: screen) else { return }
        screen.view.endEditing(true)
        screen.presentedViewController?.dismiss(animated: false)
        let row = session.home.allRows.first { $0.agentId == ref.id }
        // What was over it (its history) is of the content, and goes with it.
        let chat = ChatViewController(session: session, agentId: ref.id, title: row?.label ?? title, spaceId: row?.spaceId, intro: nil)
        PanelMotion.fade(navigation.view)
        navigation.setViewControllers(Array(navigation.viewControllers[..<index]) + [chat], animated: false)
        told(navigation)
    }

    /// A main panel's root may have changed with no push or pop to say so.
    static func told(_ navigation: UINavigationController) {
        if let top = navigation.topViewController { navigation.delegate?.navigationController?(navigation, didShow: top, animated: false) }
    }

    /// The kinds a new one may be here: those the server makes, for whoever may write.
    static func offered(_ session: Session?) -> [ServerDocument.Kind] {
        guard let session, session.gate.allows(.contentWrite) else { return [] }
        return session.home.documents?.kinds ?? []
    }

    /// The names of one whose making failed, by account and kind: trying
    /// again is the same request, in case it was made and only its answer
    /// was lost.
    private static var failed: [String: (identity: Identity, mutationId: String)] = [:]

    /// Makes one, unnamed, and hands over its screen, to be shown at once.
    static func create(_ kind: ServerDocument.Kind, session: Session, on host: UIViewController, show: @escaping (UIViewController) -> Void, done: @escaping () -> Void) {
        let client = session.client, key = "\(session.accountID):\(kind.rawValue)"
        let names = failed[key] ?? (Identity.make(), ClientID.make())
        failed[key] = names
        Task { [weak host] in
            defer { done() }
            do {
                let made = try await client.makeDocument(kind, names.identity, mutationId: names.mutationId)
                failed[key] = nil
                guard host != nil else { return }
                show(make(session: session, ref: made.ref, name: nil, madeTask: made.taskId))
            } catch {
                guard let host else { return }
                Alerts.show(Strings.ServerDocuments.createFailed, Store.describe(error), on: host)
            }
        }
    }

    /// Says that changes were not saved, and lets the person copy them.
    static func tell(_ edits: UnsavedEdits, on host: UIViewController, told: @escaping () -> Void) {
        let title = edits.title.isEmpty ? edits.ref.kind.untitled : edits.title
        let alert = UIAlertController(title: Strings.ServerDocuments.unsaved(title), message: edits.text.isEmpty ? nil : Strings.ServerDocuments.unsavedBody, preferredStyle: .alert)
        if edits.text.isEmpty {
            alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default) { _ in told() })
        } else {
            alert.addAction(UIAlertAction(title: Strings.ServerDocuments.discard, style: .cancel) { _ in told() })
            let copy = UIAlertAction(title: Strings.ServerDocuments.copyText, style: .default) { _ in
                UIPasteboard.general.string = edits.text
                told()
            }
            alert.addAction(copy)
            alert.preferredAction = copy
        }
        host.present(alert, animated: true)
    }
}
#endif
