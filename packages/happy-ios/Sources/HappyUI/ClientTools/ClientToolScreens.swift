#if canImport(UIKit)
import HappyCore
import HappyWire
import SafariServices
import UIKit

/// One server's client tools on this app's screens (`ClientToolHost`):
/// what is on screen, the moves an agent may make, as the person would
/// make them, and the prompt that asks first. It is attached to the
/// server's engine while that server is the one on screen.
@MainActor
final class ClientToolScreens: ClientToolHost {
    let session: Session
    private weak var shell: ShellViewController?
    private weak var window: UIWindow?
    private let openLink: (HappyLink) -> Void
    private let prompts = ClientToolPrompts()
    private var presenter: ClientToolPromptPresenter?
    private var watches: [Watch] = []
    /// Attaching, updates and detaching, one after another.
    private var last: Task<Void, Never>?

    /// `openLink` opens a link of this server's as one from outside opens.
    init(session: Session, shell: ShellViewController, window: UIWindow, environment: UserEnvironmentSource?, openLink: @escaping (HappyLink) -> Void) {
        self.session = session
        self.shell = shell
        self.window = window
        self.openLink = openLink
        presenter = ClientToolPromptPresenter(host: { [weak window] in window }, answered: { [weak self] callId, answer in
            self?.prompts.answer(callId, answer.wire)
        })
        prompts.show = { [weak self] prompt in
            guard let self else { return }
            presenter?.show(prompt.map(content))
        }
        guard let environment else { return }
        let name = UIDevice.current.name, version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        let scope = scope
        after { [store = session.engine.clientTools] host in
            await store.attach(host, scope: scope) {
                environment.deviceId().map { ClientToolDevice(id: $0, kind: environment.current().deviceKind ?? .phone, name: name, appVersion: version) }
            }
        }
        watches = [
            session.watchHome { [weak self] _ in self?.scopeChanged() },
            session.watchAccess { [weak self] in self?.scopeChanged() },
        ]
    }

    /// Another server is on screen: this one is offered nothing, and what
    /// it was asking goes unanswered.
    func detach() {
        watches = []
        prompts.withdraw(connection: session.accountID)
        after { [store = session.engine.clientTools] host in await store.detach(host) }
    }

    private func after(_ body: @escaping @Sendable (ClientToolScreens) async -> Void) {
        last = Task { [last] in
            await last?.value
            await body(self)
        }
    }

    // MARK: What it can do now

    private var screens: ScreenPlace { ScreenPlace(session: session) }
    private var tabs: [ClientToolScope.Tab] { screens.tabs }
    private var scope: ClientToolScope { ClientToolScope(tabs: tabs, writes: session.gate.allows(.contentWrite)) }
    private var toldScope: ClientToolScope?

    private func scopeChanged() {
        let scope = scope
        guard scope != toldScope else { return }
        toldScope = scope
        after { [store = session.engine.clientTools] host in await store.update(scope, for: host) }
    }

    /// This server's screens, while the app shows them. Asked of the app's
    /// window, not of the shell's view, which leaves it under a full-screen
    /// page.
    private func place() throws -> (shell: ShellViewController, home: AgentHomeViewController) {
        guard let shell, shell.isViewLoaded, window?.windowScene != nil, UIApplication.shared.applicationState == .active,
              let home = shell.agentHome, home.connectionID == session.accountID else { throw ClientToolError.away }
        return (shell, home)
    }

    /// `place`, with nothing presented over it: a sheet goes, as it does for
    /// a link from outside; what waits for the person's answer stays.
    private func clear() async throws -> (shell: ShellViewController, home: AgentHomeViewController) {
        let (shell, _) = try place()
        if let presented = CallScreens.presented(over: shell) {
            if presented is UIAlertController { throw ClientToolError("An alert is open in the app, and only the person answers it.") }
            guard !presented.isModalInPresentation, !(shell.presentedViewController is AccountAddingFlow) else {
                throw ClientToolError("The person is in the middle of something in the app that can't be closed for them.")
            }
            await withCheckedContinuation { done in shell.dismiss(animated: true) { done.resume() } }
        }
        await CallScreens.settle(shell.stackTransition)
        try Task.checkCancellation()
        return try place()
    }

    // MARK: Asking

    func confirm(_ prompt: ClientToolPrompt) async -> ClientToolAnswer? {
        guard window?.windowScene != nil else { return nil }
        return await prompts.ask(prompt)
    }

    func content(_ prompt: ClientToolPrompt) -> ClientToolPromptContent {
        typealias Text = Strings.ClientTools
        let rows = prompt.details.map { detail -> ClientToolPromptContent.Row in
            switch detail {
            case .address(let address): .init(label: Text.address, value: address, isAddress: true)
            case .link(let link):
                if let name = name(of: link) { .init(label: Text.link, value: name + "\n" + link) } else { .init(label: Text.link, value: link, isAddress: true) }
            case .tab(let id): .init(label: Text.tab, value: tabs.first { $0.id == id }?.label ?? id)
            case .conversation(let agentId): .init(label: Text.conversation, value: agentId.map(title) ?? Text.newTask)
            case .text(let text): .init(label: Text.text, value: text)
            }
        }
        return ClientToolPromptContent(callId: prompt.callId, question: prompt.question, rows: [.init(label: Text.askedIn, value: title(prompt.agentId))] + rows,
                                       note: prompt.note, attended: prompt.attended)
    }

    /// The conversation by the app's own title for it.
    private func title(_ agentId: String) -> String { known(agentId) ?? Strings.ClientTools.untitledConversation }

    private func known(_ agentId: String) -> String? { screens.known(agentId) }

    private func name(of link: String) -> String? {
        guard case .reference(let named)? = HappyLink(link)?.target else { return nil }
        if named.kind == .agent { return known(named.id) }
        let label = session.snapshot.references.view(.init(kind: named.kind.rawValue, id: named.id, version: named.version)).label
        return label.isEmpty || label == named.id ? nil : label
    }

    /// Has a push or pop just asked for begin now, not at the app's next
    /// layout: what a tool says is done is then on screen.
    private func begin(in shell: ShellViewController) { shell.view.layoutIfNeeded() }

    // MARK: The tools

    func currentView() throws -> ClientToolView {
        let (shell, home) = try place()
        return screens.top(in: shell, home: home)
    }

    func open(link: HappyLink) async throws {
        if let instance = link.instanceId, instance != session.instanceId { throw ClientToolError("That link is another server's, and only links to this one open.") }
        guard opens(link) else { throw ClientToolError("This app has no screen for that link, or the person can't open it.") }
        let (shell, _) = try await clear()
        switch link.target {
        case .reference(let named) where named.kind == .agent:
            try await show(conversation: named.id, in: shell)
        case .file(let file):
            // A vault's opens in its vault; a conversation's over the conversation.
            guard case .agent(let agentId) = file.target else { fallthrough }
            let chat = try await show(conversation: agentId, in: shell)
            await CallScreens.settle(shell.stackTransition)
            chat.open(file)
        default:
            openLink(link)
            begin(in: shell)
        }
    }

    private func opens(_ link: HappyLink) -> Bool {
        let references = session.snapshot.references
        switch link.target {
        case .settings(.notifications): return false
        case .settings, .message: return true
        case .file(let file): if case .workspace = file.target { return false } else { return true }
        case .reference(let named):
            switch named.kind {
            case .artifact, .surface, .vault, .channel: return !references.isPrivate(.init(kind: named.kind.rawValue, id: named.id))
            case .agent: return known(named.id) != nil
            case .space: return references.servesSpaces
            case .user: return UserProfileViewController.offered(session)
            case .quest: return references.quests != nil
            case .computer: return ComputeViewController.offered(session)
            case .repository: return session.isCloud
            case .workspace, .project, .service: return false
            // Joined or shown in the sidebar, where the server keeps folders.
            case .folder: return session.home.serves(SidebarArrangementStore.foldersCapability)
            }
        }
    }

    /// The conversation on screen: the one open already, else a new screen
    /// of it. As with every move here, it is done once the app shows it,
    /// sliding in or not: the next move waits for that (`clear`).
    @discardableResult
    private func show(conversation agentId: String, in shell: ShellViewController) async throws -> ChatViewController {
        try await show(conversation: agentId, in: shell, prefill: nil).chat
    }

    /// `show`, with `prefill` in its composer; whether it is there to see.
    private func show(conversation agentId: String, in shell: ShellViewController, prefill: ChatPrefill?) async throws -> (chat: ChatViewController, shown: Bool) {
        guard let title = known(agentId) else { throw ClientToolError("There is no such conversation here.") }
        let navigation: UINavigationController = shell.isExpanded ? shell.main : shell.phone
        if let open = navigation.viewControllers.last(where: { ($0 as? ChatViewController)?.shownAgentId == agentId }) as? ChatViewController {
            if navigation.topViewController !== open {
                navigation.popToViewController(open, animated: true)
                begin(in: shell)
                if prefill != nil { await CallScreens.settle(navigation.transitionCoordinator) }
            }
            if let prefill { open.append(prefill) }
            return (open, true)
        }
        let row = session.home.allRows.first { $0.agentId == agentId }
        let chat = ChatViewController(session: session, agentId: agentId, title: title, spaceId: row?.spaceId, intro: nil, prefill: prefill)
        chat.startsWriting = prefill != nil
        return (chat, try await show(chat, in: shell, prefill: prefill))
    }

    /// Pushed; with a prefill, once it is in the composer, there to see. A
    /// composer not ready in time finds it in its draft: false.
    private func show(_ chat: ChatViewController, in shell: ShellViewController, prefill: ChatPrefill?) async throws -> Bool {
        chat.keepsPrefill = prefill != nil
        CallScreens.put(chat, in: shell) { _ in false }
        begin(in: shell)
        guard let prefill else { return true }
        try await prefilled(chat, within: .seconds(5))
        if chat.prefilled { return sees(chat, in: shell) }
        await session.drafts.append(prefill, toAgent: chat.shownAgentId, at: Date().timeIntervalSince1970 * 1_000)
        return chat.prefilled && sees(chat, in: shell)
    }

    /// Whether `chat` is what the app shows: the person can have left it since.
    private func sees(_ chat: ChatViewController, in shell: ShellViewController) -> Bool {
        shell.topViewController === chat && chat.viewIfLoaded?.window != nil
    }

    /// Returns when `chat` has its prefill in the composer, at once if it
    /// has it already, or when `limit` ran out.
    private func prefilled(_ chat: ChatViewController, within limit: Duration) async throws {
        guard !chat.prefilled else { return }
        let (over, end) = AsyncStream<Void>.makeStream()
        chat.onPrefilled = { end.finish() }
        let timer = Task {
            try? await Task.sleep(for: limit)
            end.finish()
        }
        for await _ in over {}
        timer.cancel()
        chat.onPrefilled = nil
        try Task.checkCancellation()
    }

    func select(tab: String) async throws {
        guard tabs.contains(where: { $0.id == tab }) else { throw ClientToolError("This app has no such section now.") }
        let (shell, home) = try await clear()
        let row = home.rows.first { $0.depth == 0 && $0.kind == .space && $0.targetKind == tab }
        if !shell.isExpanded, let drawer = PhoneDrawer.of(shell.phone) {
            switch tab {
            case "home": drawer.showHome()
            case "settings": drawer.select(Drawer.settingsRow(label: Strings.Drawer.settings))
            default:
                guard let row else { throw ClientToolError("This app has no such section now.") }
                drawer.select(row)
            }
        } else {
            switch tab {
            case "home":
                shell.setSidebarHidden(false)
                shell.setStack([home], animated: true)
            case "settings": shell.showInMain(SettingsViewController(context: shell.context, computer: session.accountID), animated: true)
            default:
                guard let row, let screen = home.place(row) else { throw ClientToolError("This app has no such section now.") }
                shell.showInMain(screen, animated: true)
            }
        }
        begin(in: shell)
    }

    func draft(_ text: String, agentId: String?) async throws -> Bool {
        guard session.gate.allows(.contentWrite) else { throw ClientToolError("The person's role can't write to agents here.") }
        let prefill = ChatPrefill(prefix: text, appends: true)
        if let agentId {
            guard known(agentId) != nil else { throw ClientToolError("There is no such conversation here.") }
            let (shell, _) = try await clear()
            return try await show(conversation: agentId, in: shell, prefill: prefill).shown
        }
        let (shell, _) = try await clear()
        // Compose open already: what is written there is the new task's draft.
        if let compose = shell.topViewController as? ChatViewController, compose.unmadeChoice != nil {
            compose.append(prefill)
            return true
        }
        let task = await session.store.newTask(drafts: session.drafts)
        try Task.checkCancellation()
        return try await show(await NewWork.chat(session, task: task, prefill: prefill), in: shell, prefill: prefill)
    }

    func open(page: URL) async throws {
        let (shell, _) = try await clear()
        guard let top = shell.topViewController else { throw ClientToolError.away }
        top.openBrowser(page, session: session)
    }
}

/// What a server's screen shows: the link to it, its kind and its title,
/// for an agent that asks (`current_view`) and for feedback, which says
/// where it was written.
@MainActor
struct ScreenPlace {
    let session: Session

    var tabs: [ClientToolScope.Tab] {
        Drawer.sections(session.home.allRows, home: Strings.Drawer.home, settings: Strings.Drawer.settings)
    }

    func top(in shell: ShellViewController, home: UIViewController) -> ClientToolView {
        describe(Self.screen(in: shell, home: home), home: home)
    }

    /// The screen on top of `shell`, presented or pushed.
    static func screen(in shell: ShellViewController, home: UIViewController) -> UIViewController {
        var top: UIViewController = CallScreens.presented(over: shell) ?? shell.topViewController ?? home
        if let navigation = top as? UINavigationController, let inside = navigation.topViewController { top = inside }
        return top === shell.placeholder ? home : top
    }

    /// A conversation by the app's own title for it.
    func known(_ agentId: String) -> String? {
        if let row = session.home.allRows.first(where: { $0.agentId == agentId }) { return row.label.isEmpty ? Strings.untitled : row.label }
        let reference = HappyReferences.Reference(kind: "agent", id: agentId), references = session.snapshot.references
        return references.entity(reference) == nil ? nil : references.view(reference).label
    }

    private func describe(_ screen: UIViewController, home: UIViewController) -> ClientToolView {
        func link(_ target: HappyLink.Target) -> String? { HappyLink(target).url }
        func reference(_ kind: HappyLink.Kind, _ id: String) -> String? { link(.reference(.init(kind: kind, id: id))) }
        let title = screen.title ?? screen.navigationItem.title
        switch screen {
        case home: return ClientToolView(kind: "home", title: Strings.Drawer.home)
        case let chat as ChatViewController:
            if chat.unmadeChoice != nil || chat.shownAgentId.isEmpty { return ClientToolView(kind: "new_task", title: Strings.ClientTools.newTask) }
            return ClientToolView(url: reference(.agent, chat.shownAgentId), kind: "conversation", title: known(chat.shownAgentId) ?? title)
        case let channel as ChannelViewController: return ClientToolView(url: reference(.channel, channel.channelId), kind: "channel", title: title)
        case let viewer as ArtifactViewController where viewer.source.isTask:
            // A file of a task's artifact: its task's.
            return ClientToolView(url: reference(.agent, viewer.source.id), kind: ServerDocument.Kind.artifact.wire, title: known(viewer.source.id) ?? title)
        case let viewer as ArtifactViewController: return ClientToolView(url: reference(.artifact, viewer.artifact.id), kind: "artifact", title: viewer.artifact.title.isEmpty ? title : viewer.artifact.title)
        case let content as any ServerDocumentShowing where content.server != nil:
            guard let page = content.server else { return ClientToolView(kind: "other", title: title) }
            return ClientToolView(url: reference(.agent, page.ref.id), kind: page.ref.kind.wire, title: page.shownTitle)
        case let document as DocumentViewController: return ClientToolView(url: reference(.artifact, document.artifactId), kind: "document", title: title)
        case let todos as TodoListViewController: return ClientToolView(url: reference(.artifact, todos.artifactId), kind: "todo_list", title: title)
        case let space as SpaceViewController: return ClientToolView(url: reference(.space, space.id), kind: "space", title: title)
        case let vault as VaultViewController: return ClientToolView(url: reference(session.snapshot.references.writesVaultLinks ? .vault : .surface, vault.surfaceId), kind: "vault", title: title)
        case is SettingsViewController: return ClientToolView(url: link(.settings(.general)), kind: "settings", title: Strings.Drawer.settings)
        case is SFSafariViewController, is BrowserViewController: return ClientToolView(kind: "web_page", title: title)
        case is InboxViewController: return place("inbox")
        case is FeedViewController: return place("feed")
        case is ArtifactsViewController: return place("artifacts")
        case is AutomationsViewController: return place("automations")
        case is PluginsViewController: return place("plugins")
        case is PipelinesViewController: return place("pipelines")
        case is WidgetsViewController: return place("widgets")
        case is HandbookViewController: return place("handbook")
        case is MemoryViewController: return place("memory")
        case is FilesViewController: return place("files")
        case is QuestsViewController: return place(Quest.pageKind)
        default: return ClientToolView(kind: "other", title: title)
        }
        func place(_ tab: String) -> ClientToolView { ClientToolView(kind: tab, title: tabs.first { $0.id == tab }?.label ?? title) }
    }
}

private extension ClientToolPromptViewController.Answer {
    var wire: ClientToolAnswer {
        switch self {
        case .allowOnce: .allowOnce
        case .alwaysAllow: .alwaysAllow
        case .deny: .deny
        }
    }
}
#endif
