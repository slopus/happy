#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// What a task with content (`ServerDocument`) has around that content, the
/// same for every kind: its picture and name in the bar, who else is
/// looking, its conversation in the right sidebar, and its menu, all of
/// them the task's own. The content's own screen (`KindScreen`) asks it
/// whether the person may edit, and hears it change; out of the person's
/// reach, the whole screen is closed over with a plain line and nothing of
/// the content stays readable.
@MainActor
final class ServerDocumentPage: NSObject, UITextFieldDelegate {
    let session: Session
    private var following: ServerDocumentFollowing
    var ref: ServerDocument.Ref { following.ref }
    /// Its name as whoever opened it knew it, until home says.
    private let openingName: String
    /// Its task, for one made here that home hasn't listed yet.
    private let madeTask: String?
    private(set) weak var host: UIViewController?
    let viewers: ViewersBarItem
    private let titleView: ServerDocumentTitleView
    private lazy var entityIcons = host.map { EntityIconActions(session: session, controller: $0) }
    private var homeWatch: Watch?
    private var accessWatch: Watch?
    private var listeners: [() -> Void] = []
    /// The name typed and on its way, over home's until that is settled.
    private var savingName: String?
    private var typing: TitleTyping?
    /// Made just now: its title is typed first.
    private var naming: Bool
    /// Opened with its sidebar open, as it appears.
    private var opening: Opening?
    /// Its conversation while it is open, in the sidebar or over the content.
    private weak var chat: ChatViewController?
    /// The right sidebar beside the content, with its conversation in it,
    /// where there is room for both.
    private var sidebar: ServerDocumentSidebar?
    /// How the task takes the person in as they open it (`TaskAccess`).
    private var taskAccess: TaskAccess?
    private var openedTask: TaskAccess?
    private var readingTask: Task<Void, Never>?
    /// Shared or Private, chosen here for a draft and on its way: nothing
    /// is written meanwhile, or it could be published as it was.
    private var choosingPrivate: Bool?

    /// Its sidebar open: on a message, and with what was being written.
    struct Opening {
        var messageId: String?
        var draft: Draft?
        var typing = false
    }

    /// The content's own items in the menu.
    var menu: () -> [UIMenuElement] = { [] }
    /// The title of one made just now was typed: its content is next.
    var named: () -> Void = {}
    /// The quiet line under the title: Saved, connecting.
    var note: String? { didSet { if note != oldValue { showTitle() } } }

    /// `madeTask`: made here just now, by its task's ID; its title is typed first.
    init(session: Session, ref: ServerDocument.Ref, name: String?, madeTask: String? = nil, opening: Opening? = nil, ground: UIColor) {
        self.session = session
        self.madeTask = madeTask
        self.opening = opening
        naming = madeTask != nil
        following = ServerDocumentFollowing(ref, made: madeTask != nil)
        openingName = name ?? ""
        titleView = ServerDocumentTitleView(images: session.images, placeholder: ref.kind.untitled)
        viewers = ViewersBarItem(session: session, target: .agent(ref.id), ground: ground)
        super.init()
    }

    /// Gone, deleted or no longer the person's to see.
    var closed: Bool { following.gone }
    /// The person may change its content, name and picture.
    var edits: Bool { following.edits == true && taskAccess?.writable != false && choosingPrivate == nil && session.gate.allows(.contentWrite) }
    private var row: Row? { following.row }
    private var taskId: String? { row?.targetId ?? madeTask }
    /// Its name, empty while it has none.
    private var name: String { savingName ?? (row == nil ? openingName : following.name) }
    var shownTitle: String { name.isEmpty ? ref.kind.untitled : name }

    /// Hears it change: whether it may be edited, or that it is gone.
    func listen(_ listener: @escaping () -> Void) { listeners.append(listener) }

    func start(in host: UIViewController) {
        self.host = host
        host.sidebarVisited(.conversation(agentId: ref.id), session: session)
        host.navigationItem.titleView = titleView
        titleView.field.delegate = self
        titleView.field.addAction(UIAction { [weak self] _ in self?.typing?.edited() }, for: .editingChanged)
        titleView.onPicture = { [weak self] in self?.changePicture() }
        viewers.changed = { [weak self] in self?.showItems() }
        Task { [engine = session.engine, ref] in await engine.contentOpened(ref) }
        homeWatch = session.watchHome { [weak self] home in self?.heard(home) }
        accessWatch = session.watchAccess { [weak self] in self?.show() }
    }

    /// The host is on screen: one made just now takes its title.
    func appeared() {
        if let host, session.home.isPlain(ref) { return ServerDocumentScreens.showPlain(host, ref, title: name, session: session) }
        if let opening {
            self.opening = nil
            open(opening)
        }
        guard naming, edits, titleView.window != nil else { return }
        titleView.field.becomeFirstResponder()
    }

    /// Its conversation, asked for by a link or as it became a document:
    /// opened, or moved to the message named where it is open already.
    func open(_ opening: Opening) {
        guard let host, !closed else { return }
        if sidebarOpen, let chat {
            if let messageId = opening.messageId { _ = chat.focus(.init(conversation: .agent(ref.id), messageId: messageId)) }
            return
        }
        guard host.presentedViewController == nil, host.navigationController?.topViewController === host else { return }
        host.view.endEditing(true)
        showSidebar(opening)
    }

    // MARK: Following

    private func heard(_ home: HomeSnapshot) {
        // Its server turned them off, or it holds nothing this app can show: it is the plain task it always was.
        if home.isPlain(ref), let host, host.viewIfLoaded?.window != nil {
            return ServerDocumentScreens.showPlain(host, ref, title: name, session: session)
        }
        if following.heard(home), !asked {
            asked = true
            check()
        }
        if row != nil { asked = false }
        followTask()
        if let changed = typing?.heard(following.name) { titleView.type(changed) }
        show()
    }

    /// Asked for since home last held it.
    private var asked = false

    /// Its content was refused or is gone, or home doesn't list it: whether
    /// it may still be read is asked.
    func check() {
        guard !closed else { return }
        Task { [engine = session.engine, ref] in await engine.checkContent(ref) }
    }

    /// Opening it takes the person into its task as opening a conversation
    /// does (`ChatViewController.followTask`).
    private func followTask() {
        let engine = session.engine, agentId = ref.id
        readingTask?.cancel()
        readingTask = Task { [weak self] in
            let access = await engine.taskAccess(agentId: agentId)
            guard !Task.isCancelled, let self, !closed else { return }
            if access != taskAccess {
                taskAccess = access
                show()
            }
            guard let access, access.opens(after: openedTask) else { return }
            openedTask = access
            if access.pendingID == nil { Task { await engine.bringIn(access) } }
        }
    }

    private struct Shown: Equatable {
        var row: Row?
        var name: String
        var edits: Bool
        var closed: Bool
    }

    private var shown: Shown?

    private func show() {
        let next = Shown(row: row, name: name, edits: edits, closed: closed)
        guard next != shown else { return }
        let wasEditing = shown?.edits
        shown = next
        if closed { return close() }
        if !edits, titleView.field.isEditing { titleView.field.resignFirstResponder() }
        showTitle()
        showItems()
        chat?.about = about
        if wasEditing != edits { for listener in listeners { listener() } }
    }

    /// The end of it, whoever ended it: what is over the screen goes, and a
    /// plain line stands where its content was.
    private func close() {
        homeWatch = nil
        accessWatch = nil
        readingTask?.cancel()
        guard let host else { return }
        host.view.endEditing(true)
        // What its conversation shows over it, but never what says that
        // changes were not saved (`ServerDocumentScreens.tell`).
        if sidebarOpen, let over = chat?.presentedViewController, !(over is UIAlertController) { over.dismiss(animated: true) }
        sidebar?.remove()
        sidebar = nil
        // Its conversation, its history or a todo's is of the same content.
        if let navigation = host.navigationController, navigation.topViewController !== host, navigation.viewControllers.contains(host) {
            navigation.popToViewController(host, animated: false)
        }
        host.navigationItem.titleView = nil
        host.navigationItem.title = ref.kind.label
        host.navigationItem.rightBarButtonItems = nil
        var gone = UIContentUnavailableConfiguration.empty()
        gone.image = Glyphs.image(ref.kind.glyph, size: 40)
        gone.text = Strings.ServerDocuments.lost
        gone.secondaryText = Strings.ServerDocuments.lostBody
        gone.background.backgroundColor = host.view.backgroundColor
        host.contentUnavailableConfiguration = gone
        for listener in listeners { listener() }
        UIAccessibility.post(notification: .screenChanged, argument: Strings.ServerDocuments.lost)
    }

    // MARK: The bar

    private func showTitle() {
        guard !closed else { return }
        let known = following.edits != nil
        // Who else has it, over a plain Saved.
        let said = note == Strings.Documents.saved ? shared ?? note : note
        let quiet = known && !edits && choosingPrivate == nil ? Strings.ServerDocuments.viewOnly : said ?? (isPrivate ? shared ?? Strings.PrivateTasks.toggle : nil)
        titleView.show(name: name, mark: row?.mark ?? session.home.mark(ref), note: quiet, editable: edits)
        // What Back and the app switcher call it.
        host?.navigationItem.title = shownTitle
    }

    private lazy var moreItem: UIBarButtonItem = {
        let item = UIBarButtonItem(image: UIImage(systemName: "ellipsis"), menu: UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in done(self?.menuItems() ?? []) }]))
        item.accessibilityLabel = Strings.Documents.more
        item.accessibilityIdentifier = "server-document-more"
        return item
    }()

    /// The left sidebar's toggle, turned around (`ShellViewController`).
    private lazy var sidebarItem: UIBarButtonItem = {
        let item = UIBarButtonItem(image: UIImage(systemName: "sidebar.right"), primaryAction: UIAction { [weak self] _ in self?.toggleSidebar() })
        item.accessibilityIdentifier = "server-document-sidebar"
        return item
    }()

    private lazy var doneItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.titleView.field.resignFirstResponder() })

    private func showItems() {
        guard let host, !closed else { return }
        // For everyone who may open it, view only included. Outermost, over
        // the sidebar it opens.
        sidebarItem.accessibilityLabel = isBeside ? Strings.ServerDocuments.closeSidebar : Strings.ServerDocuments.openSidebar
        sidebarItem.accessibilityHint = isBeside ? nil : Strings.ServerDocuments.chat
        // Typing its title takes the bar.
        guard !titleView.field.isEditing else { return host.navigationItem.setRightBarButtonItems((isBeside ? [sidebarItem] : []) + [doneItem], animated: false) }
        host.navigationItem.setRightBarButtonItems([sidebarItem, moreItem, viewers], animated: false)
    }

    private func menuItems() -> [UIMenuElement] {
        var groups: [[UIMenuElement]] = []
        if row?.isDraft == true, edits, session.client.knownToServePrivateTasks == true {
            // As new work's Shared | Private: until it is published.
            groups.append([(false, Strings.PrivateTasks.shared, "people-outline"), (true, Strings.PrivateTasks.toggle, "lock-closed-outline")].map { on, title, glyph in
                UIAction(title: title, image: Glyphs.image(glyph, size: 20), state: isPrivate == on ? .on : .off) { [weak self] _ in self?.choosePrivate(on) }
            })
        }
        if edits {
            groups.append([
                UIAction(title: Strings.ServerDocuments.rename, image: Glyphs.image("pencil-outline", size: 20)) { [weak self] _ in self?.titleView.field.becomeFirstResponder() },
                UIAction(title: Strings.ServerDocuments.changePicture, image: Glyphs.image("image-outline", size: 20)) { [weak self] _ in self?.changePicture() },
            ])
        }
        var links: [UIMenuElement] = []
        if let row, let host, ShareActions.isPrivateDocument(row) {
            if let share = ShareActions.documentItem(row, session: session, from: host) {
                links.append(UIAction(title: share.title, image: Glyphs.image(share.icon, size: 20), identifier: .init("server-document-share")) { _ in share.run() })
            }
        } else if row?.isDraft != true, let copy = CopyLinkItem.action(.reference(.init(kind: .agent, id: ref.id)), in: session, identifier: "server-document-copy-link") { links.append(copy) }
        groups.append(links + menu())
        return groups.filter { !$0.isEmpty }.map { UIMenu(options: .displayInline, children: $0) }
    }

    // MARK: Private

    /// Who else has it, in place of Private.
    private var shared: String? { choosingPrivate == nil ? row.flatMap { ShareActions.words($0, session: session) } : nil }

    private var isPrivate: Bool { choosingPrivate ?? (row?.isPrivate == true) }

    /// A draft made its owner's alone, or shared again. Nothing is written
    /// until the server has it: the first change publishes it as it then is.
    private func choosePrivate(_ on: Bool) {
        guard let taskId, edits, on != isPrivate else { return }
        host?.view.endEditing(true)
        choosingPrivate = on
        show()
        let client = session.client
        Task { [weak self] in
            var failure: (any Error)?
            do { try await client.setTaskPrivate(taskId, on) } catch { failure = error }
            guard let self else { return }
            choosingPrivate = nil
            show()
            if let failure { say(Strings.PrivateTasks.toggle, Store.describe(failure)) }
        }
    }

    // MARK: Title and picture

    func textFieldShouldBeginEditing(_ textField: UITextField) -> Bool { edits && taskId != nil }

    func textFieldDidBeginEditing(_ textField: UITextField) {
        typing = TitleTyping(name: name)
        showItems()
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        let first = naming
        textField.resignFirstResponder()
        if first { named() }
        return false
    }

    func textFieldDidEndEditing(_ textField: UITextField) {
        naming = false
        let title = typing?.ended(with: textField.text ?? "")
        typing = nil
        defer { showItems(); showTitle() }
        guard !closed, let title, let taskId else { return }
        savingName = title
        let engine = session.engine
        // Kept and sent as any task's name: at once, or when it can be.
        Task { [weak self] in
            let sent = await engine.rename(kind: "task", id: taskId, title: title)
            if let sent { _ = await engine.intents.outcome(sent.id) }
            guard let self, savingName == title else { return }
            savingName = nil
            show()
            showTitle()
            if sent == nil { say(Strings.ServerDocuments.renameFailed, "") }
        }
    }

    private func changePicture() {
        guard edits, let row, let subject = EntityIconActions.subject(row, session: session) else { return }
        host?.view.endEditing(true)
        entityIcons?.choose(subject)
    }

    private func say(_ title: String, _ message: String) {
        guard let host, !closed else { return }
        // Its conversation may be over it.
        let top = host.navigationController?.topViewController ?? host
        Alerts.show(title, message, on: top.presentedViewController ?? top)
    }

    // MARK: The right sidebar

    private var about: ChatAbout {
        ChatAbout(title: shownTitle, line: ref.kind.chatLine(edits: edits), suggestions: ref.kind.chatSuggestions(edits: edits))
    }

    /// Beside the content, or a screen of its own over it.
    private var sidebarOpen: Bool { chat?.navigationController != nil && sidebar?.isTucked != true }

    /// Its conversation is beside the content (`ShellViewController.pairChanged`).
    var isBeside: Bool { sidebar?.isOpen == true }

    /// The room it stood in is wanted: the content is as it was.
    func closeBeside() { if isBeside { closeSidebar(animated: true) } }

    /// What the content has of the host's `bounds`: all of it, but for the sidebar beside it.
    func contentFrame(_ bounds: CGRect) -> CGRect {
        guard let sidebar else { return bounds }
        return sidebar.contentFrame
    }

    /// The host's safe area where the content is: the side the sidebar
    /// stands at is the sidebar's to keep clear of.
    func contentSafeArea(_ insets: UIEdgeInsets) -> UIEdgeInsets {
        var insets = insets
        (insets.left, insets.right) = SidePanelLayout.contentSides(left: insets.left, right: insets.right, open: sidebar?.isOpen == true,
                                                                   rightToLeft: host?.view.effectiveUserInterfaceLayoutDirection == .rightToLeft)
        return insets
    }

    /// Whether `screen`, a stack or what is on it, has room for the content and its sidebar.
    static func fitsSidebar(_ screen: UIViewController) -> Bool {
        ServerDocumentSidebar.fits(screen)
    }

    /// The title keeps to its content, beside a sidebar whose own bar is in the same row.
    private func titleReach(_ host: UIViewController) -> ClosedRange<CGFloat>? {
        guard let sidebar, sidebar.isOpen else { return nil }
        let frame = host.view.convert(sidebar.contentFrame, to: nil)
        return frame.minX ... max(frame.minX, frame.maxX - DocumentScreenLayout.Metrics.padding)
    }

    /// The host was laid out. Grown too narrow for both, the sidebar
    /// becomes a screen over the content.
    func laidOut() {
        guard let host else { return }
        rewrapped(host)
        guard let sidebar, sidebar.isTucked == Self.fitsSidebar(host) else {
            sidebar?.place()
            titleView.reach = titleReach(host)
            resumeTyping()
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self, let host = self.host, self.sidebar === sidebar, sidebar.isTucked == Self.fitsSidebar(host) else { return }
            if sidebar.isTucked { comeBack(sidebar) } else { goOver(host, sidebar) }
        }
    }

    /// How big the content was as last laid out.
    private var contentSize = CGSize.zero

    /// Its panel moves to another width: words that wrap anew dissolve into
    /// their new lines on the way instead of jumping there in one frame. A
    /// window that turns dissolves by itself.
    private func rewrapped(_ host: UIViewController) {
        let size = contentFrame(host.view.bounds).size, before = contentSize
        contentSize = size
        guard before != .zero, abs(before.width - size.width) > 0.5, before.height == size.height, UIView.inheritedAnimationDuration > 0 else { return }
        for view in host.view.subviews where sidebar?.owns(view) != true { PanelMotion.fade(view) }
    }

    /// The conversation was laid out, or came back into sight. Grown wide
    /// enough for both, it goes beside the content.
    func chatPlaced() {
        guard canGoBeside() else { return resumeTyping() }
        DispatchQueue.main.async { [weak self] in self?.goBeside() }
    }

    /// Whether it is a screen over the content that has room beside it now,
    /// with nothing over it that would be lost.
    private func canGoBeside() -> Bool {
        guard sidebar == nil, !closed, let host, let chat, let navigation = host.navigationController else { return false }
        return navigation.topViewController === chat && navigation.viewControllers.dropLast().last === host && chat.presentedViewController == nil && Self.fitsSidebar(navigation)
    }

    private func goBeside() {
        guard canGoBeside(), let host, let chat, let navigation = host.navigationController else { return }
        // Still sliding in, or the window still changing: once that is over.
        if let coordinator = navigation.transitionCoordinator {
            coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.chatPlaced() }
            return
        }
        PanelMotion.fade(navigation.view)
        ScreenMoves.perform(in: navigation.view) {
            navigation.popToViewController(host, animated: false)
            navigation.view.setNeedsLayout()
            navigation.view.layoutIfNeeded()
            putBeside([chat], in: host, animated: false)
        }
        ServerDocumentScreens.told(navigation)
        showItems()
        resumeTyping()
    }

    /// There is room for both again. What has the keyboard keeps it.
    private func comeBack(_ sidebar: ServerDocumentSidebar) {
        guard host?.navigationController?.transitionCoordinator == nil else { return }
        sidebar.untuck(animated: true)
        showItems()
    }

    /// The other way. What the person is typing in stays in sight: the
    /// content, where that is what they type in, its conversation back
    /// beside it when there is room.
    private func goOver(_ host: UIViewController, _ sidebar: ServerDocumentSidebar) {
        defer { resumeTyping() }
        let screens = sidebar.content.viewControllers
        let typed = host.navigationController?.view.typedIn ?? ScreenMoves.typedIn
        guard let navigation = host.navigationController, navigation.topViewController === host, host.presentedViewController == nil, !screens.isEmpty,
              typed.map({ $0.isDescendant(of: sidebar.content.view) }) ?? true else {
            PanelMotion.fade(host.view)
            if screens.isEmpty { closeSidebar() } else { sidebar.tuck() }
            return showItems()
        }
        putOver(screens, in: navigation, from: sidebar)
        showItems()
    }

    private func putOver(_ screens: [UIViewController], in navigation: UINavigationController, from sidebar: ServerDocumentSidebar) {
        PanelMotion.fade(navigation.view)
        ScreenMoves.perform(in: navigation.view) {
            self.sidebar = nil
            sidebar.remove()
            navigation.setViewControllers(navigation.viewControllers + screens, animated: false)
            navigation.view.setNeedsLayout()
            navigation.view.layoutIfNeeded()
        }
    }

    /// The keyboard goes on where it was before the window changed.
    private func resumeTyping() {
        guard ScreenMoves.typedIn != nil else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, let typed = ScreenMoves.typedIn, let navigation = host?.navigationController,
                  typed.window != nil, typed.isDescendant(of: navigation.view) else { return }
            ScreenMoves.resumed()
            if !typed.isFirstResponder { typed.becomeFirstResponder() }
        }
    }

    private func toggleSidebar() {
        if isBeside { closeSidebar(animated: true) } else { openSidebar() }
    }

    private func closeSidebar(animated: Bool = false) {
        sidebar?.close(animated: animated)
        sidebar = nil
        chat = nil
        showItems()
        if let host { ShellViewController.over(host)?.pairChanged() }
    }

    /// Opens it with its task's conversation. The content stays where it was
    /// and shows the agent's changes.
    func openSidebar() {
        guard let host, !closed, !sidebarOpen, host.presentedViewController == nil else { return }
        host.view.endEditing(true)
        showSidebar(.init())
    }

    /// `text`, a button's in the content, sent to its conversation as the
    /// same button there sends it, and the conversation brought into view.
    func say(_ text: String) {
        guard edits else { return }
        openSidebar()
        guard sidebarOpen, let chat else { return }
        chat.loadViewIfNeeded()
        chat.genUIMessage(run: .message(text), agentId: ref.id)
    }

    /// Its conversation beside the content; where there is no room for
    /// both, a screen of its own over it, as on every phone.
    private func showSidebar(_ opening: Opening) {
        guard let host, let navigation = host.navigationController else { return }
        if let sidebar, sidebar.isTucked {
            if Self.fitsSidebar(host) { sidebar.untuck(animated: true) } else { putOver(sidebar.content.viewControllers, in: navigation, from: sidebar) }
            if let messageId = opening.messageId { _ = chat?.focus(.init(conversation: .agent(ref.id), messageId: messageId)) }
            return showItems()
        }
        let chat = ChatViewController(session: session, agentId: ref.id, title: shownTitle, spaceId: nil, intro: nil, focusing: opening.messageId, about: about)
        chat.openingDraft = opening.draft
        chat.startsTyping = opening.typing
        adopt(chat)
        if Self.fitsSidebar(navigation) { putBeside([chat], in: host, animated: true) } else { navigation.pushViewController(chat, animated: true) }
        showItems()
    }

    /// `chat` is its conversation, over the content or beside it. Over it
    /// where there is room for both, it goes beside it next.
    func adopt(_ chat: ChatViewController) {
        self.chat = chat
        chat.about = about
        chat.placed = { [weak self] in self?.chatPlaced() }
    }

    private func putBeside(_ screens: [UIViewController], in host: UIViewController, animated: Bool) {
        let content = UINavigationController()
        content.setViewControllers(screens, animated: false)
        HeaderBar.apply(to: content.navigationBar)
        let sidebar = ServerDocumentSidebar(content, in: host)
        self.sidebar = sidebar
        sidebar.open(animated: animated)
    }
}

#endif
