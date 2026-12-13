#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// A Space runs only after this session has read an authorized edition.
/// All management is native. The WebKit origin can only see its own files
/// and app API, and is replaced on a live/preview or version change.
final class SpaceViewController: UIViewController {
    private typealias W = Strings.Spaces
    private let session: Session
    let id: String
    private var rememberWhenVisible = true
    private var preview: Bool
    private var edition: SpaceApp.Edition?
    private var browser: BrowserViewController?
    private var access: Watch?
    private var following: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    private var memoryOperation: Task<Void, Never>?
    private weak var memoryPrompt: UIAlertController?
    private var writing = false
    private let spinner = UIActivityIndicatorView(style: .medium)
    private lazy var reload = UIBarButtonItem(image: Glyphs.image("refresh", size: 20), primaryAction: UIAction(title: Strings.Browser.reload) { [weak self] _ in self?.read(reload: true) })

    init(session: Session, id: String, preview: Bool, title: String? = nil) {
        self.session = session
        self.id = id
        self.preview = preview
        super.init(nibName: nil, bundle: nil)
        self.title = title ?? W.title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    deinit { reading?.cancel(); following?.cancel(); memoryOperation?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "space-viewer"
        view.addSubview(spinner)
        spinner.hidesWhenStopped = true
        spinner.startAnimating()
        navigationItem.rightBarButtonItem = reload
        var offered = session.snapshot.references.servesSpaces
        access = session.watch { [weak self] snapshot in
            let enabled = snapshot.references.servesSpaces
            guard enabled != offered else { return }
            offered = enabled
            if enabled { self?.read() }
            else {
                self?.reading?.cancel()
                self?.unavailable(W.removed)
            }
        }
        following = Task { [store = session.store, weak self] in
            let events = await store.events(matching: ["spaces.changed"] + Permissions.refreshEvents, onResume: true)
            guard !Task.isCancelled else { return }
            self?.read()
            for await _ in events {
                guard !Task.isCancelled else { return }
                self?.read()
            }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        browser?.view.frame = view.bounds
        spinner.setLayoutFrame(ArtifactMediaLayout.spinner(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets)))
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        remember()
    }

    /// A delayed update or reload must never recreate a closed shortcut.
    private func remember() {
        guard rememberWhenVisible, let edition, viewIfLoaded?.window != nil else { return }
        rememberWhenVisible = false
        Task { [engine = session.engine, preview] in await engine.openedSpace(edition, preview: preview) }
    }

    private func close() {
        memoryOperation?.cancel()
        memoryOperation = nil
        memoryPrompt?.dismiss(animated: false)
        memoryPrompt = nil
        browser?.willMove(toParent: nil)
        browser?.web?.stopLoading()
        browser?.view.removeFromSuperview()
        browser?.removeFromParent()
        browser = nil
        edition = nil
        navigationItem.rightBarButtonItems = [reload]
        navigationItem.subtitle = nil
    }

    private func unavailable(_ text: String) {
        close()
        title = W.title
        spinner.stopAnimating()
        var notice = UIContentUnavailableConfiguration.empty()
        notice.text = text
        contentUnavailableConfiguration = notice
    }

    private func read(reload: Bool = false) {
        reading?.cancel()
        if edition == nil { contentUnavailableConfiguration = nil; spinner.startAnimating() }
        reading = Task { [client = session.client, id, preview, weak self] in
            do {
                let edition = try await client.spaceEdition(id, preview: preview)
                guard !Task.isCancelled, let self else { return }
                if reload || self.edition?.version.number != edition.version.number {
                    let page = try await BrowserPage.space(client: client, edition: edition, preview: preview)
                    try Task.checkCancellation()
                    close()
                    let browser = BrowserViewController(url: page.url, session: session, page: page)
                    addChild(browser)
                    view.addSubview(browser.view)
                    browser.didMove(toParent: self)
                    self.browser = browser
                    view.setNeedsLayout()
                }
                self.edition = edition
                remember()
                title = edition.version.title
                navigationItem.subtitle = W.version(edition.version.number, preview: preview)
                spinner.stopAnimating()
                showMenu(edition)
            } catch {
                guard !Task.isCancelled else { return }
                let status = (error as? AgentClientError)?.status
                self?.unavailable([403, 404, 410].contains(status) ? W.removed : W.loadFailed)
            }
        }
    }

    private func changeScope(_ preview: Bool) {
        close()
        rememberWhenVisible = true
        self.preview = preview
        read()
    }

    private func showMenu(_ edition: SpaceApp.Edition) {
        let space = edition.space
        var options: [UIMenuElement] = []
        if let joined = space.joined {
            options.append(UIAction(title: joined ? W.leave : W.join) { [weak self] _ in self?.membership(!joined) })
        }
        if let link = HappyLink(.reference(.init(kind: .space, id: id, preview: preview)), instanceId: session.instanceId).url {
            options.append(UIAction(title: W.copyLink, image: Glyphs.image("link-outline")) { _ in CopyLinkItem.copy(link) })
        }
        if preview && space.publishedVersion != nil {
            options.append(UIAction(title: W.live) { [weak self] _ in self?.changeScope(false) })
        } else if !preview && space.draftVersion != nil {
            options.append(UIAction(title: W.preview) { [weak self] _ in self?.changeScope(true) })
        }
        if let member = memoryMember, let browser {
            options.append(UIAction(title: W.memory(preview), identifier: .init("space-memory")) { [weak self, weak browser] _ in
                guard let browser else { return }
                self?.manageMemory(member: member, browser: browser)
            })
        }
        options.append(action(space, .fork(version: edition.version.number), W.fork, W.forkPrompt))
        if let source = space.forkedFrom, HappyLink.isInstanceID(source.spaceId) {
            options.append(UIAction(title: W.upstream) { [weak self] _ in
                guard let self else { return }
                navigationController?.pushViewController(SpaceViewController(session: session, id: source.spaceId, preview: false), animated: true)
            })
        }
        if let sharing = space.sharing {
            options.append(shareMenu(space, sharing: sharing))
            if preview, space.draftVersion != nil {
                options.append(action(space, .publish, W.publish, W.publishPrompt))
                if space.publishedVersion != nil { options.append(action(space, .discard, W.discard, W.discardPrompt, destructive: true)) }
            }
        }
        let item = UIBarButtonItem(image: Glyphs.image("more", size: 22), menu: UIMenu(children: options))
        item.accessibilityLabel = W.controls
        item.accessibilityIdentifier = "space-options"
        item.isEnabled = !writing && memoryOperation == nil
        navigationItem.rightBarButtonItems = [item, reload]
    }

    /// A shared task result has no member context. Joined and Discover
    /// both do. Which member acts is determined by the signed-in session.
    private var memoryMember: String? {
        guard session.client.signsIn, edition?.space.joined != nil, session.snapshot.references.servesSpaces else { return nil }
        return session.context?.account.agentConnections.userId(for: session.accountID) ?? session.home.userId
    }

    /// Tie both the read and confirmation to the same WebKit instance. A
    /// stale menu or prompt cannot move a grant to a new page or account.
    private func manageMemory(member: String, browser: BrowserViewController, allow: Bool? = nil) {
        guard !writing, memoryOperation == nil, self.browser === browser, memoryMember == member,
              navigationController?.topViewController === self else { return }
        navigationItem.rightBarButtonItem?.isEnabled = false
        memoryOperation = Task { [client = session.client, id, preview, weak self, weak browser] in
            defer {
                if !Task.isCancelled, let self {
                    memoryOperation = nil
                    navigationItem.rightBarButtonItem?.isEnabled = !writing
                }
            }
            do {
                if let allow {
                    try await client.setSpaceMemoryWrite(id, preview: preview, enabled: allow)
                    guard !Task.isCancelled, let self, let browser, self.browser === browser, memoryMember == member else { return }
                    read(reload: true)
                } else {
                    let status = try await client.spaceMemory(id, preview: preview)
                    guard !Task.isCancelled, let self, let browser, self.browser === browser, memoryMember == member,
                          navigationController?.topViewController === self, presentedViewController == nil else { return }
                    showMemory(status, member: member, browser: browser)
                }
            } catch {
                guard !Task.isCancelled, let self, let browser, self.browser === browser,
                      memoryMember == member, navigationController?.topViewController === self else { return }
                Alerts.show(allow == nil ? W.memoryUnavailable : W.changeFailed, on: self)
                read()
            }
        }
    }

    private func showMemory(_ status: SpaceApp.Memory, member: String, browser: BrowserViewController) {
        let message = W.memoryPrompt(status, preview: preview)
        let alert = UIAlertController(title: W.memory(preview), message: message, preferredStyle: .alert)
        if status.maySeekWrite || status.canRevoke {
            let allow = status.maySeekWrite
            alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
            alert.addAction(UIAlertAction(title: allow ? W.memoryAllow : W.memoryRevoke, style: allow ? .default : .destructive) { [weak self, weak browser] _ in
                guard let browser else { return }
                self?.manageMemory(member: member, browser: browser, allow: allow)
            })
        } else {
            alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
        }
        memoryPrompt = alert
        present(alert, animated: true)
    }

    /// User grants change one at a time, keeping every other recipient,
    /// including anyone the directory didn't return. A menu is rebuilt
    /// against the new revision after every write.
    private func shareMenu(_ space: SpaceApp, sharing: SpaceApp.Sharing) -> UIMenu {
        let everyone = action(space, .shareWithServer, W.everyone, W.serverPrompt)
        let onlyMe = action(space, .shareWithUsers([]), W.privateSpace, W.privatePrompt)
        everyone.state = sharing.kind == .server ? .on : .off
        onlyMe.state = sharing.kind == .users && sharing.userIds?.isEmpty == true ? .on : .off
        let people = UIDeferredMenuElement.uncached { [weak self, client = session.client] complete in
            Task { @MainActor in
                guard let members = try? await client.members(), let self else {
                    complete([UIAction(title: W.membersUnavailable, attributes: .disabled) { _ in }]); return
                }
                let selected = Set(sharing.userIds ?? [])
                let actions = members.compactMap { member -> UIAction? in
                    guard let user = member.userId, user != space.ownerUserId else { return nil }
                    let included = selected.contains(user)
                    let name = member.name ?? user
                    let next = selected.symmetricDifference([user]).sorted()
                    let change = self.action(space, .shareWithUsers(next), name, W.memberPrompt(name, remove: included, replacesServer: sharing.kind == .server))
                    change.state = included ? .on : .off
                    return change
                }
                complete(actions)
            }
        }
        return UIMenu(title: W.sharing, children: [onlyMe, everyone, UIMenu(title: W.selected, children: [people])])
    }

    private func membership(_ joined: Bool) {
        guard !writing else { return }
        writing = true
        navigationItem.rightBarButtonItem?.isEnabled = false
        Task { [client = session.client, id, weak self] in
            do { try await client.setSpaceJoined(id, joined: joined) }
            catch { if let self { Alerts.show(W.changeFailed, on: self) } }
            self?.writing = false
            self?.read()
        }
    }

    private func action(_ space: SpaceApp, _ change: SpaceApp.Change, _ title: String, _ message: String, destructive: Bool = false) -> UIAction {
        UIAction(title: title, attributes: destructive ? .destructive : []) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, !writing, await Alerts.confirm(title, message, confirmTitle: title, destructive: destructive, on: self) else { return }
                guard edition?.space.version == space.version else { return Alerts.show(W.conflict, on: self) }
                writing = true
                navigationItem.rightBarButtonItem?.isEnabled = false
                defer { writing = false; navigationItem.rightBarButtonItem?.isEnabled = true }
                do {
                    let next = try await session.client.changeSpace(space, change)
                    switch change {
                    case .fork:
                        guard navigationController?.topViewController === self else { return }
                        navigationController?.pushViewController(SpaceViewController(session: session, id: next.id, preview: true, title: next.title), animated: true)
                    case .publish, .discard: changeScope(false)
                    case .shareWithServer, .shareWithUsers: read()
                    }
                } catch {
                    let status = (error as? AgentClientError)?.status
                    Alerts.show(status == 409 || status == 412 ? W.conflict : W.changeFailed, on: self)
                    read()
                }
            }
        }
    }
}
#endif
