#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

final class SpacesViewController: UIViewController, UISearchResultsUpdating {
    private typealias W = Strings.Spaces
    private let session: Session
    let list = CardListView()
    lazy var reloadItem = UIBarButtonItem(image: Glyphs.image("refresh", size: 20), primaryAction: UIAction(title: Strings.Browser.reload) { [weak self] _ in self?.refresh() })
    private var input = SpaceListInput()
    private var pipeline: ApplyPipeline<SpaceListInput, Applied, Output>?
    private var apps: [String: SpaceApp] = [:]
    private var query = ""
    private var following: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    private var pendingMore = Set<Bool>()
    private var changing = Set<String>()
    private var access: Watch?
    private var memoryOperation: Task<Void, Never>?
    private weak var memoryPrompt: UIAlertController?
    private var memorySpace: SpaceApp?
    private var writing = false
    /// Change Icon… and Remove Icon for a Space the person manages, where the
    /// server keeps icons (`EntityIconActions.offered`); the list is read again once one is taken.
    private lazy var icons = EntityIconActions(session: session, controller: self)

    init(session: Session) {
        self.session = session
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit {
        following?.cancel()
        reading?.cancel()
        memoryOperation?.cancel()
        pipeline?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        followsTextSize()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "artifacts-spaces"
        list.accessibilityIdentifier = "spaces-list"
        view.addSubview(list)
        list.onSelect = { [weak self] id in self?.select(id) }
        list.makeOverlay = { [weak self] overlay, id in
            overlay.kind == SpaceListInput.iconKind ? self?.icon(overlay, id: id) : self?.controls(id, join: overlay.kind == "join")
        }
        icons.changed = { [weak self] _ in self?.refresh() }
        list.menu = { [weak self] id in self?.menu(id) }
        list.accessibilityActions = { [weak self] id in self?.accessibleActions(id) ?? [] }
        pipeline = ApplyPipeline(input: input, state: Applied(), derive: Self.derive, apply: { [weak self] output in
            guard let self, output.input.width == self.list.contentWidth else { return false }
            if let pending = memorySpace, output.apps[pending.id] != pending { cancelMemory() }
            self.apps = output.apps
            self.list.apply(output.items, animated: true) { width in
                var input = output.input
                input.width = width
                return input.rows()
            }
            return true
        })
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _) in self.update() }
        var offered = session.snapshot.references.servesSpaces
        access = session.watch { [weak self] snapshot in
            let enabled = snapshot.references.servesSpaces
            guard offered != enabled else { return }
            offered = enabled
            if enabled { self?.refresh() }
            else {
                self?.reading?.cancel()
                self?.reading = nil
                self?.cancelMemory()
                self?.replace(note: W.removed)
            }
        }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        following?.cancel()
        following = Task { [store = session.store, weak self] in
            let events = await store.events(matching: SpaceApp.refreshEvents, onResume: true)
            guard !Task.isCancelled else { return }
            self?.refresh()
            for await _ in events {
                guard !Task.isCancelled else { return }
                self?.refresh(debounce: true)
            }
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        cancelMemory()
        following?.cancel()
        following = nil
        reading?.cancel()
        reading = nil
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        list.maxWidth = ContentWidth.maxWidth
        list.frame = view.bounds
        let safe = view.safeAreaInsets
        list.setInsets(UIEdgeInsets(top: safe.top + CardListMetrics.contentTop, left: 0, bottom: safe.bottom + CardListMetrics.contentBottom, right: 0))
        update()
    }

    private struct Applied: Sendable {
        var items: [String: CardItem] = [:]
        var order: [String] = []
        var apps: [String: SpaceApp] = [:]
        var counter: UInt64 = 0
    }
    private struct Output: Sendable {
        let input: SpaceListInput
        let apps: [String: SpaceApp]
        let items: [CardItem]
    }
    nonisolated private static func derive(_ input: SpaceListInput, _ applied: Applied) -> (output: Output, state: Applied)? {
        var counter = applied.counter
        let items = CardItems.revise(input.rows(), previous: applied.items, counter: &counter)
        let order = items.map(\.id)
        let apps = Dictionary((input.joined.items + input.discover.items).map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        guard apps != applied.apps || order != applied.order || counter != applied.counter else { return nil }
        let state = Applied(items: Dictionary(uniqueKeysWithValues: items.map { ($0.id, $0) }), order: order, apps: apps, counter: counter)
        return (Output(input: input, apps: apps, items: items), state)
    }

    private func update() {
        input.width = list.contentWidth
        input.maxWidth = ContentWidth.maxWidth
        input.scale = traitCollection.textEnvironment?.scale.multiplier ?? 1
        input.displayScale = max(1, traitCollection.displayScale)
        input.dark = traitCollection.userInterfaceStyle == .dark
        input.theme = traitCollection.theme
        pipeline?.update { [input] in $0 = input }
    }

    func updateSearchResults(for searchController: UISearchController) {
        let next = (searchController.searchBar.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard query != next else { return }
        query = next
        replace(note: W.loading)
        refresh(debounce: true)
    }

    private func replace(note: String) {
        pendingMore.removeAll()
        input.joined = .init()
        input.discover = .init()
        input.note = note
        update()
    }

    private func refresh(debounce: Bool = false, more: Bool? = nil) {
        guard session.snapshot.references.servesSpaces, following != nil else { return }
        if let more {
            // Wait for a fresh cursor if a refresh is already in flight.
            pendingMore.insert(more)
            guard reading == nil else { return }
        }
        load(restart: more == nil, debounce: debounce)
    }

    private func load(restart: Bool, debounce: Bool = false) {
        reading?.cancel()
        let more = pendingMore
        let joinedCount = max(1, input.joined.count + (more.contains(true) ? 1 : 0))
        let discoverCount = max(1, input.discover.count + (more.contains(false) ? 1 : 0))
        let previousJoined = restart ? SpaceApp.Pages() : input.joined
        let previousDiscover = restart ? SpaceApp.Pages() : input.discover
        reading = Task { [client = session.client, query, weak self] in
            if debounce { try? await Task.sleep(for: .milliseconds(220)) }
            var attempt = 0
            while !Task.isCancelled {
                do {
                    async let joined = client.spacePages(query: query, joined: true, through: joinedCount, startingWith: previousJoined)
                    async let discover = client.spacePages(query: query, joined: false, through: discoverCount, startingWith: previousDiscover)
                    let (first, second) = try await (joined, discover)
                    guard !Task.isCancelled, let self else { return }
                    input.joined = first
                    input.discover = second
                    let empty = first.items.isEmpty && first.cursor == nil && second.items.isEmpty && second.cursor == nil
                    input.note = empty ? (query.isEmpty ? W.empty : W.noMatches) : nil
                    reading = nil
                    pendingMore.subtract(more)
                    update()
                    if !pendingMore.isEmpty { load(restart: false) }
                    return
                } catch {
                    guard !Task.isCancelled else { return }
                    if SpaceApp.lostAccess(error) {
                        self?.reading = nil
                        self?.cancelMemory()
                        self?.replace(note: W.removed)
                        return
                    }
                    if !SpaceApp.shouldRetry(error) {
                        self?.reading = nil
                        self?.pendingMore.removeAll()
                        if self?.input.joined.count == 0 { self?.replace(note: W.unavailable) }
                        return
                    }
                    if self?.input.joined.count == 0 { self?.replace(note: W.unavailable) }
                    try? await Task.sleep(for: SpaceApp.retryDelay(attempt))
                    attempt += 1
                }
            }
        }
    }

    private func select(_ id: String) {
        if id == SpaceListInput.joinedMore { return refresh(more: true) }
        if id == SpaceListInput.discoverMore { return refresh(more: false) }
        guard let space = apps[id] else { return }
        present(SpaceViewController(session: session, id: id, preview: space.publishedVersion == nil, title: space.title), animated: true)
    }

    private func controls(_ id: String, join: Bool) -> UIView {
        let more = UIButton(type: .system)
        more.setImage(Glyphs.image("more", size: 19), for: .normal)
        more.accessibilityIdentifier = "space-options-" + id
        more.accessibilityLabel = W.controls
        more.showsMenuAsPrimaryAction = true
        more.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] complete in complete(self?.menu(id)?.children ?? []) }])
        guard join else { return more }
        let controls = UIStackView(arrangedSubviews: [joinButton(id), more])
        controls.distribution = .fill
        controls.alignment = .center
        more.setContentHuggingPriority(.defaultLow, for: .horizontal)
        return controls
    }

    /// A Space's own icon over its tile, through the computer's images over its ThumbHash.
    private func icon(_ overlay: CardOverlay, id: String) -> UIView? {
        if let space = apps[id], case .icon(let path, let face)? = space.icon {
            // An icon on its tinted tile, art or an emoji on a neutral one.
            return EntityIconTileView(path: path, face: face, frame: overlay.frame, radius: overlay.radius,
                                      displayScale: traitCollection.displayScale, images: session.images)
        }
        guard let space = apps[id], case .image(let path, let thumbhash)? = space.icon else { return nil }
        return FeedCoverView(image: path, width: 0, height: 0, thumbhash: thumbhash, frame: overlay.frame, radius: overlay.radius,
                             displayScale: traitCollection.displayScale, images: session.images)
    }

    private func joinButton(_ id: String) -> UIButton {
        var config = UIButton.Configuration.tinted()
        config.cornerStyle = .capsule
        config.buttonSize = .small
        config.title = W.join
        let button = UIButton(configuration: config, primaryAction: UIAction { [weak self] _ in self?.change(id) })
        button.setContentHuggingPriority(.required, for: .horizontal)
        button.accessibilityIdentifier = "space-join-" + id
        return button
    }

    private func menu(_ id: String) -> UIMenu? {
        guard let space = apps[id] else { return nil }
        var options: [UIMenuElement] = []
        for preview in [false, true] {
            guard let number = preview ? space.draftVersion : space.publishedVersion else { continue }
            var group: [UIMenuElement] = [UIAction(title: preview ? W.preview : W.live, identifier: .init(preview ? "space-preview" : "space-live")) { [weak self] _ in
                guard let self, apps[id] == space else { return }
                present(SpaceViewController(session: session, id: id, preview: preview, title: space.title), animated: true)
            }]
            let spaceLink = HappyLink(.reference(.init(kind: .space, id: id, preview: preview)), instanceId: session.instanceId)
            // A Happy Cloud server's is its web app's address.
            // The live version's link is Share's Copy link; the draft's is its own.
            if preview || space.publishedVersion == nil, let link = HappyCloud.serverName(session.server).flatMap({ CloudWebLink.format(spaceLink, server: $0) }) ?? spaceLink.url {
                group.append(UIAction(title: W.copyLink, image: Glyphs.image("link-outline")) { _ in CopyLinkItem.copy(link) })
            }
            if let member = memoryMember, space.joined != nil {
                group.append(UIAction(title: W.memory(preview), identifier: .init(preview ? "space-memory-preview" : "space-memory-live")) { [weak self] _ in
                    self?.manageMemory(space, preview: preview, member: member)
                })
            }
            group.append(action(space, .fork(version: number), W.fork, W.forkPrompt))
            options.append(UIMenu(title: W.version(number, preview: preview), options: .displayInline, children: group))
        }
        // Share… where the person may share it, and its link.
        let shares = ShareActions.actions(.space(id), title: space.title, canShare: space.canShare, preview: space.publishedVersion == nil, session: session, from: self)
        if !shares.isEmpty { options.append(UIMenu(options: .displayInline, children: shares)) }
        if let joined = space.joined {
            options.append(UIAction(title: joined ? W.leave : W.join) { [weak self] _ in self?.change(id) })
        }
        if let source = space.forkedFrom, HappyLink.isInstanceID(source.spaceId) {
            options.append(UIAction(title: W.upstream) { [weak self] _ in
                guard let self else { return }
                present(SpaceViewController(session: session, id: source.spaceId, preview: false), animated: true)
            })
        }
        // Its own icon, for the people who manage it, as desktop's Space menu has it.
        if space.sharing != nil || space.canEdit != nil, EntityIconActions.offered(session) {
            // What it wears now: its own face, else the Spaces glyph on its tile.
            let may = EntityIconActions.may(session, space.canEdit, else: space.sharing != nil)
            options.append(UIMenu(options: .displayInline, children: icons.menuActions(.init(target: .space(id), name: space.title,
                                                                                             renamable: may && EntityIconActions.pictures(session),
                                                                                             mark: space.icon ?? .glyph("layers"), markTint: (Palette.tileIndigo, Palette.tileIndigoFill),
                                                                                             pick: space.avatar?.pick, removable: space.icon != nil,
                                                                                             customColor: space.avatar?.isCustomIcon == true ? space.avatar?.iconColor : nil,
                                                                                             icons: EntityIconActions.icons(session), version: space.version,
                                                                                             art: EntityIconActions.art(session), emoji: EntityIconActions.emoji(session),
                                                                                             editable: may))))
        }
        if let sharing = space.sharing {
            options.append(shareMenu(space, sharing: sharing))
            if space.draftVersion != nil {
                options.append(action(space, .publish, W.publish, W.publishPrompt))
                if space.publishedVersion != nil { options.append(action(space, .discard, W.discard, W.discardPrompt, destructive: true)) }
            }
        }
        return UIMenu(title: space.title, children: options)
    }

    /// The entire card is one VoiceOver element. Mirror its native menu,
    /// naming ambiguous actions by edition and resolving the current row at
    /// activation so a changed revision never runs a stale action.
    private func accessibleActions(_ id: String) -> [UIAccessibilityCustomAction] {
        spokenMenu(id).map { name, _ in
            UIAccessibilityCustomAction(name: name) { [weak self] _ in
                guard let self, viewIfLoaded?.window != nil, presentedViewController == nil,
                      session.snapshot.references.servesSpaces,
                      let action = spokenMenu(id).first(where: { $0.0 == name })?.1 else { return false }
                action.performWithSender(nil, target: nil)
                return true
            }
        }
    }

    private func spokenMenu(_ id: String) -> [(String, UIAction)] {
        guard let space = apps[id], let menu = menu(id) else { return [] }
        var actions: [(String, UIAction)] = []
        for element in menu.children {
            if let action = element as? UIAction { actions.append((action.title, action)) }
            guard let group = element as? UIMenu else { continue }
            if group.title == W.sharing, let sharing = space.sharing {
                actions.append((W.sharing, UIAction(title: W.sharing) { [weak self] _ in
                    self?.showSharing(space, sharing: sharing)
                }))
            } else {
                for case let action as UIAction in group.children {
                    let scoped = action.title == W.fork || action.title == W.copyLink
                    actions.append((scoped ? "\(action.title) · \(group.title)" : action.title, action))
                }
            }
        }
        return actions
    }

    private func change(_ id: String) {
        guard let app = apps[id], changing.insert(id).inserted else { return }
        Task { [client = session.client, weak self] in
            defer { self?.changing.remove(id) }
            do { try await client.setSpaceJoined(id, joined: app.joined != true) }
            catch { if let self { Alerts.show(W.changeFailed, on: self) } }
            self?.refresh()
        }
    }

    private var memoryMember: String? {
        guard session.client.signsIn, session.snapshot.references.servesSpaces else { return nil }
        return session.context?.account.agentConnections.userId(for: session.accountID) ?? session.home.userId
    }

    private func cancelMemory() {
        memoryOperation?.cancel()
        memoryOperation = nil
        memoryPrompt?.dismiss(animated: false)
        memoryPrompt = nil
        memorySpace = nil
    }

    /// Consent is valid only for this exact catalog row, account and scope.
    private func manageMemory(_ space: SpaceApp, preview: Bool, member: String, allow: Bool? = nil) {
        guard !writing, memoryOperation == nil, space.joined != nil, apps[space.id] == space,
              memoryMember == member, viewIfLoaded?.window != nil, allow == nil || memorySpace == space else { return }
        memorySpace = space
        memoryOperation = Task { [client = session.client, id = space.id, weak self] in
            defer { if !Task.isCancelled { self?.memoryOperation = nil } }
            do {
                if let allow {
                    try await client.setSpaceMemoryWrite(id, preview: preview, enabled: allow)
                    guard !Task.isCancelled, let self, apps[id] == space, memoryMember == member else { return }
                    memorySpace = nil
                    refresh()
                } else {
                    let status = try await client.spaceMemory(id, preview: preview)
                    guard !Task.isCancelled, let self, apps[id] == space, memoryMember == member,
                          viewIfLoaded?.window != nil, presentedViewController == nil else { return }
                    showMemory(status, space: space, preview: preview, member: member)
                }
            } catch {
                guard !Task.isCancelled, let self, memoryMember == member, viewIfLoaded?.window != nil else { return }
                Alerts.show(allow == nil ? W.memoryUnavailable : W.changeFailed, on: self)
                refresh()
            }
        }
    }

    private func showMemory(_ status: SpaceApp.Memory, space: SpaceApp, preview: Bool, member: String) {
        let message = W.memoryPrompt(status, preview: preview)
        let alert = UIAlertController(title: W.memory(preview), message: space.title + "\n\n" + message, preferredStyle: .alert)
        if status.maySeekWrite || status.canRevoke {
            let allow = status.maySeekWrite
            alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
            alert.addAction(UIAlertAction(title: allow ? W.memoryAllow : W.memoryRevoke, style: allow ? .default : .destructive) { [weak self] _ in
                self?.manageMemory(space, preview: preview, member: member, allow: allow)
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
                complete(self.memberActions(members, space: space, sharing: sharing))
            }
        }
        return UIMenu(title: W.sharing, children: [onlyMe, everyone, UIMenu(title: W.selected, children: [people])])
    }

    private func memberActions(_ members: [ServerMember], space: SpaceApp, sharing: SpaceApp.Sharing) -> [UIAction] {
        let selected = Set(sharing.userIds ?? [])
        return members.compactMap { member -> UIAction? in
            guard let user = member.userId, user != space.ownerUserId else { return nil }
            let included = selected.contains(user)
            let name = member.name ?? user
            let next = selected.symmetricDifference([user]).sorted()
            let change = action(space, .shareWithUsers(next), name, W.memberPrompt(name, remove: included, replacesServer: sharing.kind == .server))
            change.state = included ? .on : .off
            return change
        }
    }

    private func showSharing(_ space: SpaceApp, sharing: SpaceApp.Sharing) {
        Task { [weak self, client = session.client] in
            let members = try? await client.members()
            guard let self, viewIfLoaded?.window != nil, presentedViewController == nil,
                  session.snapshot.references.servesSpaces, apps[space.id] == space else { return }
            let alert = UIAlertController(title: W.sharing, message: members == nil ? W.membersUnavailable : space.title, preferredStyle: .alert)
            let options = shareMenu(space, sharing: sharing).children.compactMap { $0 as? UIAction }
            for choice in options + memberActions(members ?? [], space: space, sharing: sharing) {
                let label = choice.state == .on ? W.selectedOption(choice.title) : choice.title
                alert.addAction(UIAlertAction(title: label, style: .default) { _ in choice.performWithSender(nil, target: nil) })
            }
            alert.addAction(UIAlertAction(title: Strings.Common.cancel, style: .cancel))
            present(alert, animated: true)
        }
    }

    private func action(_ space: SpaceApp, _ change: SpaceApp.Change, _ title: String, _ message: String, destructive: Bool = false) -> UIAction {
        UIAction(title: title, attributes: destructive ? .destructive : []) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, !writing, await Alerts.confirm(title, message, confirmTitle: title, destructive: destructive, on: self) else { return }
                guard apps[space.id] == space, session.snapshot.references.servesSpaces else { return Alerts.show(W.conflict, on: self) }
                writing = true
                defer { writing = false }
                do {
                    let next = try await session.client.changeSpace(space, change)
                    await session.engine.recheckOpenedSpace(next.id)
                    refresh()
                    if case .fork = change, viewIfLoaded?.window != nil {
                        present(SpaceViewController(session: session, id: next.id, preview: true, title: next.title), animated: true)
                    }
                } catch {
                    let status = (error as? AgentClientError)?.status
                    Alerts.show(status == 409 || status == 412 ? W.conflict : W.changeFailed, on: self)
                    refresh()
                }
            }
        }
    }
}
#endif
