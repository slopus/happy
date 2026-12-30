#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// One artifact, or one file of it a link opened. Markdown uses the
/// conversation renderer, its pictures and recordings resolved against the
/// version's files (`ArtifactMarkdown`) and read through the file route,
/// linked ones through the computer's network. Images, image series and
/// videos show natively (`ArtifactGalleryView`), opening in the viewer. A
/// `gen_ui` version draws the document its daemon compiled
/// (`GenUIRenderDocument.path`) natively, against its own pictures.
/// Other entries use the shared browser with an artifact-scoped file/API
/// origin over the agent connection, but for an app (`ArtifactPageMode`),
/// which is presented full screen (`AppPageViewController`) in its place.
/// A connection that fails, is slow or isn't there never ends it: it waits
/// and tries again for as long as it is on screen (`PageRetry`), and only
/// a definite answer (deleted, no access) is said.
/// A vault entry's version shows the same way (`Vault`), its files read
/// through the vault's routes and its page on an origin with no bridge.
/// The artifact a task holds (`ArtifactSource.task`) shows here too, inside
/// its task's screen (`TaskArtifactViewController`), whose bar, picture and
/// menu are the task's: nothing here is the catalog's then.
final class ArtifactViewController: UIViewController, ChatMediaProviding, NoAccessSaying {
    /// A vault entry's version, as a version of an artifact: a file is
    /// its one file, an app its manifest.
    struct Vault {
        let surfaceId: String
        let entryId: String
        let version: AgentWire.ArtifactVersion
        let files: ArtifactMedia.Files
        /// An app, whose files open as pages; a file has no page.
        let app: Bool
    }

    private let session: Session
    let artifact: Artifact
    /// Where it is read from, and what anything kept of it is keyed by.
    let source: ArtifactSource
    private let vault: Vault?
    /// Opened from a link in another of its files: that version, that file.
    private let opened: (version: AgentWire.ArtifactVersion, path: String)?
    private var version: AgentWire.ArtifactVersion?
    private var media: ArtifactMedia?
    private let scrollView = UIScrollView()
    private let message = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var document: ChatPlanView?
    private var documentPlan: ChatRowPlan?
    /// The prepared Markdown, the file it is, and its pictures by address.
    private var documentText: String?
    private var documentPath = ""
    private var pictures: [String: MarkdownDocument.Picture] = [:]
    /// The width the document was last planned at, or is being, and with
    /// which of its pictures' sizes.
    private var plannedWidth: CGFloat?
    private var plannedSizes = 0
    private var gallery: ArtifactGalleryView?
    /// A `gen_ui` version's document, and the width and text it was last
    /// planned at.
    private var genUI: (block: GenUIBlockView, document: GenUIRenderDocument, files: GenUIArtifactFiles, runs: GenUIRuns)?
    private var genUIPlanned: (width: CGFloat, text: TextEnvironment?)?
    private var handbookRead: Task<Void, Never>?
    private var servedRead: Task<Void, Never>?
    private var isFirstAppearance = true
    private var documentTap: UITapGestureRecognizer?
    private var browser: BrowserViewController?
    private var model: ModelViewController?
    /// An app's version and file, and the button that opens it again.
    private var app: (version: Int, entry: String, close: ArtifactAppClose)?
    private var openButton: UIButton?
    private var loading: Task<Void, Never>?
    /// The artifact's own opening, and then the reads of its pictures,
    /// recordings and model.
    private let retrier: PageRetrier
    private let mediaRetrier: PageRetrier
    private let waiting = ConnectionWaitView()
    /// Something of the artifact is drawn: a picture still to come is
    /// waited for in its place, and never covers it.
    private var showsContent = false { didSet { updateWaiting(); if showsContent { drawn?() } } }
    /// The first failure of this opening was counted.
    private var counted = false
    /// What the Happy links in the document read as now, and the rows a
    /// conversation one opens is found in (`openReference`).
    private var references = References()
    private var rows: [Row] = []
    /// The references as the store has them, and the agents home's rows
    /// show at work: a link to one the document names shimmers.
    private var known = References()
    private var homeBusy: Set<String> = []
    private var watch: Watch?
    private var homeWatch: Watch?
    /// It shows something, a line saying why it can't included: its task's
    /// screen takes the version before it away.
    var drawn: (() -> Void)?
    /// The server refused it, or has none: its task may be out of reach.
    var refused: (() -> Void)?
    /// Sends a card's `message` to the task's own conversation; nil outside a task.
    var says: ((String) -> Void)?
    /// The person may write to the task: its cards send, and open their forms.
    var writes = false {
        didSet {
            guard writes != oldValue, source.isTask, genUI != nil else { return }
            genUI?.runs.sends = writes
            genUI?.runs.forms = writes
            genUIPlanned = nil
            view.setNeedsLayout()
        }
    }
    /// How far down the version before it was read.
    var startOffset: CGFloat?
    var readOffset: CGFloat { scrollView.contentOffset.y + scrollView.adjustedContentInset.top }
    /// How long the first drawing waits for the pictures' sizes, so it
    /// doesn't jump as they arrive.
    static let sizeWait: Duration = .seconds(1)

    var chatMedia: ChatMediaSource? { media }

    init(session: Session, artifact: Artifact) {
        self.session = session
        self.artifact = artifact
        source = .catalog(artifact.id)
        vault = nil
        opened = nil
        retrier = PageRetrier(session: session)
        mediaRetrier = PageRetrier(session: session)
        super.init(nibName: nil, bundle: nil)
        title = artifact.title.isEmpty ? Strings.untitledArtifact : artifact.title
        navigationItem.largeTitleDisplayMode = .never
    }

    /// One version of the artifact the task of `agentId` holds, inside its task's screen.
    init(session: Session, taskArtifact agentId: String, type: String, version: Int, title: String) {
        self.session = session
        var artifact = Artifact(id: agentId, version: version, type: type, title: title, followsLatest: false)
        artifact.pinned = true
        self.artifact = artifact
        source = .task(agentId)
        vault = nil
        opened = nil
        retrier = PageRetrier(session: session)
        mediaRetrier = PageRetrier(session: session)
        super.init(nibName: nil, bundle: nil)
    }

    /// A file of `version` a link in another of its files named.
    init(session: Session, artifact: Artifact, source: ArtifactSource, version: AgentWire.ArtifactVersion, path: String) {
        self.session = session
        self.artifact = artifact
        self.source = source
        vault = nil
        opened = (version, path)
        retrier = PageRetrier(session: session)
        mediaRetrier = PageRetrier(session: session)
        super.init(nibName: nil, bundle: nil)
        title = (path as NSString).lastPathComponent
        navigationItem.largeTitleDisplayMode = .never
    }

    /// A vault entry's version at its entry, or at `path`, a file of it a
    /// link opened.
    init(session: Session, vault: Vault, path: String? = nil) {
        self.session = session
        self.vault = vault
        artifact = Artifact(id: vault.entryId, version: vault.version.number, type: vault.app ? "html" : "file", title: vault.version.title, followsLatest: false)
        source = .catalog(vault.entryId)
        opened = (vault.version, path ?? vault.version.entry?.path ?? "")
        retrier = PageRetrier(session: session)
        mediaRetrier = PageRetrier(session: session)
        super.init(nibName: nil, bundle: nil)
        title = path.map { ($0 as NSString).lastPathComponent } ?? vault.version.title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "artifact"
        // Opened: the Feed counts the artifact seen.
        if vault == nil, !source.isTask {
            let subject = FeedSubject(type: "artifact", id: artifact.id)
            Task { [feed = session.engine.feed] in await feed.seen(subject) }
        }
        scrollView.alwaysBounceVertical = true
        view.addSubview(scrollView)
        message.font = Fonts.ui(.regular, size: 15)
        message.textColor = UIColor(Palette.rowText)
        message.textAlignment = .center
        message.numberOfLines = 0
        message.accessibilityIdentifier = "artifact-message"
        scrollView.addSubview(message)
        spinner.hidesWhenStopped = true
        view.addSubview(spinner)
        spinner.startAnimating()
        view.addSubview(waiting)
        let documentTap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        scrollView.addGestureRecognizer(documentTap)
        self.documentTap = documentTap
        watch = session.watch { [weak self] snapshot in self?.follow(snapshot) }
        homeWatch = session.watchHome { [weak self] home in self?.follow(home) }
        // The artifact, at the version it was pinned to; a file a link
        // opened inside it has no link of its own.
        if opened == nil, vault == nil, !source.isTask {
            let target = HappyLink.Target.reference(.init(kind: .artifact, id: artifact.id, version: artifact.pinned ? artifact.version : nil))
            let share = ShareActions.barItem(identifier: "artifact-share", session: session, from: self) { [weak self] in
                guard let self else { return nil }
                return ShareSubject(target, title: artifact.title)
            }
            navigationItem.rightBarButtonItems = [CopyLinkItem.make(target, in: session, identifier: "artifact-copy-link"), share].compactMap { $0 }
            offerIcon()
        }
        retrier.retry = { [weak self] in self?.open() }
        retrier.changed = { [weak self] in self?.updateWaiting() }
        mediaRetrier.changed = { [weak self] in self?.updateWaiting() }
        retrier.start()
        open()
    }

    deinit {
        // What still waits for a picture's next try lets go.
        let retrier = mediaRetrier
        Task { @MainActor in retrier.close() }
    }

    private func open() {
        loading?.cancel()
        loading = Task { [weak self] in await self?.load() }
    }

    private func updateWaiting() {
        waiting.show(retrier.text ?? (showsContent ? nil : mediaRetrier.text))
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        retrier.appeared(in: view)
        mediaRetrier.appeared(in: view)
        Analytics.shared.artifactViewed(type: artifact.type)
        if app != nil, openButton == nil { presentApp() }
        // Back from another screen: what the server runs may have changed.
        if genUI != nil, !isFirstAppearance { readServed() }
        isFirstAppearance = false
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        retrier.disappeared()
        mediaRetrier.disappeared()
        if isMovingFromParent || isBeingDismissed || navigationController?.isBeingDismissed == true { end() }
    }

    /// Nothing is read, tried again or waited for any more.
    func end() {
        loading?.cancel()
        servedRead?.cancel()
        retrier.close()
        mediaRetrier.close()
    }

    /// One try at opening it.
    private func load() async {
        do {
            try await read()
            guard !Task.isCancelled else { return }
            retrier.end()
        } catch {
            guard !Task.isCancelled else { return }
            let passes = session.mayPass(error)
            if !passes || !counted { Analytics.shared.artifactLoadFailed(error.isNotFound ? nil : error, isFile: vault != nil) }
            counted = true
            if passes { return retrier.failed() }
            retrier.end()
            show(message: error.isNotFound && !source.isTask ? Strings.artifactDeleted : Strings.artifactUnavailable)
            if [403, 404].contains((error as? AgentClientError)?.status) { refused?() }
        }
    }

    private func read() async throws {
        let client = session.client
        let artifact = artifact
        // A link that didn't say its type: a todo list or a document opens
        // in its editor in this screen's place.
        if opened == nil, vault == nil, artifact.type.isEmpty {
            let type = try await type()
            try Task.checkCancellation()
            if ArtifactSummary.collaborativeTypes.contains(type) { return becomeEditor(type) }
        }
        let version: AgentWire.ArtifactVersion
        if let opened {
            version = opened.version
        } else {
            version = try await client.artifactVersion(source, version: artifact.opensLatest ? nil : artifact.version)
            try Task.checkCancellation()
            if !version.title.isEmpty, !source.isTask { title = version.title }
        }
        self.version = version
        if case .catalog = source, let live = version.live, let url = URL(string: live.url) {
            showBrowser(BrowserViewController(url: url, session: session, artifact: source))
            return
        }
        guard let entry = version.entry else { return show(message: Strings.artifactUnavailable) }
        let path = opened?.path ?? entry.path
        guard let file = version.files.first(where: { $0.path == path }) ?? (path == entry.path ? entry : nil) else {
            return show(message: Strings.artifactUnavailable)
        }
        let media = vault.map { ArtifactMedia(client: client, files: $0.files, library: session.media, workspace: { throw BrowserError.unavailable }) }
            ?? ArtifactMedia(client: client, artifact: source, version: version.number, library: session.media)
        media.retrier = mediaRetrier
        self.media = media
        // A `gen_ui` version draws its render document, listed in its
        // files or not; never its entry as a page.
        let listed = version.files.first { $0.path == GenUIRenderDocument.path }
        var isGenUI = file == entry && listed != nil
        if file == entry, listed == nil, vault == nil { isGenUI = try await type() == "gen_ui" }
        try Task.checkCancellation()
        // Every file it holds can be saved, whatever shows it (desktop's file list).
        offerFiles(file, version: version, media: media)
        if isGenUI {
            try await showGenUI(listed, version: version, media: media)
        } else if Self.isMarkdown(file) {
            try await showDocument(file, version: version, media: media)
        } else if ArtifactMedia.isVisual(file) {
            // An image series is all of its pictures, in path order.
            let shown = file == entry ? version.files.filter(ArtifactMedia.isVisual) : [file]
            await showGallery(shown.isEmpty ? [file] : shown, media: media)
        } else if let format = ModelFormat(path: file.path) {
            showModel(file, format: format, media: media)
        } else if vault?.app == false {
            show(message: Strings.artifactUnavailable)
        } else {
            try await showWeb(version: version.number, entry: file.path)
        }
    }

    private func becomeEditor(_ type: String) {
        guard let navigationController, let index = navigationController.viewControllers.firstIndex(of: self) else { return }
        var opened = artifact
        opened.type = type
        if opened.title.isEmpty { opened.title = title ?? "" }
        var stack = navigationController.viewControllers
        stack[index] = ArtifactScreens.make(session: session, artifact: opened)
        navigationController.setViewControllers(stack, animated: false)
    }

    /// The artifact's type, read from its object when what opened it didn't
    /// know (a link); empty when the answer doesn't say.
    private func type() async throws -> String {
        if !artifact.type.isEmpty { return artifact.type }
        do { return try await session.client.artifact(source)["type"]?.stringValue ?? "" }
        catch where !PageAnswer.passes(error) && !(error is CancellationError) { return "" }
    }

    static func isMarkdown(_ file: AgentWire.ArtifactVersion.File) -> Bool {
        let ext = (file.path as NSString).pathExtension.lowercased()
        return file.mimeType.hasPrefix("text/markdown") || ext == "md" || ext == "markdown"
    }

    private func show(message text: String) {
        spinner.stopAnimating()
        message.text = text
        view.setNeedsLayout()
        drawn?()
    }

    // MARK: Markdown

    /// The Happy links in the document read as the names they have now,
    /// as a conversation's do.
    private func follow(_ snapshot: Snapshot) {
        rows = snapshot.allRows
        known = snapshot.references
        known.instanceId = session.instanceId
        known.server = HappyCloud.serverName(session.server)
        referencesChanged()
    }

    private func follow(_ home: HomeSnapshot) {
        let busy = References.busy(in: home.allRows)
        guard busy != homeBusy else { return }
        homeBusy = busy
        referencesChanged()
    }

    /// Only the work of what the document links shows: another agent
    /// starting or stopping plans nothing again.
    private func referencesChanged(reading: Bool = true) {
        var next = known
        next.busy = documentText.map { known.busy.union(homeBusy).intersection(known.agents(in: $0)) } ?? []
        guard next != references else { return }
        references = next
        if reading { readNamed() }
        guard documentPlan != nil else { return }
        plannedWidth = nil
        Task { [weak self] in await self?.plan() }
    }

    /// The titles and names the document's links need, read once each.
    private func readNamed() {
        guard let text = documentText else { return }
        let store = session.store
        let artifacts = references.unread(in: text)
        let users = references.unknownUsers(in: text)
        let agents = references.unreadAgents(in: text)
        if !artifacts.isEmpty { Task { await store.readArtifacts(artifacts) } }
        if !users.isEmpty { Task { await store.readUsers(users) } }
        if !agents.isEmpty { Task { await store.readAgents(agents) } }
    }

    /// The Markdown with each picture it shows registered with the media
    /// source, drawn once their sizes are in (or a second has gone by), and
    /// drawn again as the rest arrive.
    private func showDocument(_ file: AgentWire.ArtifactVersion.File, version: AgentWire.ArtifactVersion, media: ArtifactMedia) async throws {
        let key = ArtifactMedia.key(file.path)
        _ = media.media(file)
        let body = try await media.read(key)
        try Task.checkCancellation()
        let prepared = await Task.detached(priority: .userInitiated) {
            let text = ArtifactMarkdown.prepare(String(decoding: body, as: UTF8.self))
            return (text, ArtifactMarkdown.pictures(text))
        }.value
        documentPath = file.path
        let files = Dictionary(version.files.map { ($0.path, $0) }, uniquingKeysWith: { first, _ in first })
        for raw in prepared.1 where pictures[raw] == nil {
            let label = Strings.picture
            let shown: ChatMedia?
            switch ArtifactMarkdown.resolve(raw, from: file.path) {
            case .file(let path, _):
                shown = files[path].flatMap { ArtifactMedia.isVisual($0) ? media.media($0) : nil }
            case .web(let url): shown = media.media(web: url, label: label)
            case .data(let url): shown = media.media(data: url, label: label)
            case .fragment, .external, .refused: shown = nil
            }
            if let shown { pictures[raw] = MarkdownDocument.Picture(media: shown, size: nil) }
        }
        documentText = prepared.0
        // Its links' work, before its first plan.
        referencesChanged(reading: false)
        readNamed()
        let keys = Array(Set(pictures.values.map(\.media.key)))
        let sizes = Task { [weak self] in
            await withTaskGroup(of: Void.self) { group in
                for key in keys { group.addTask { _ = await media.pixelSize(key) } }
                for await _ in group { self?.sizeArrived() }
            }
        }
        await firstOf(sizes, within: Self.sizeWait)
        try Task.checkCancellation()
        await plan()
    }

    /// The shown file's Share, Save and Copy in the bar, beside its link,
    /// as every file's bar has them, and under All Files each other file
    /// of the version, saved the same way: desktop's artifact viewer lists
    /// its files with a download each. A page's browser carries them in
    /// its own share menu, after the link.
    private func offerFiles(_ file: AgentWire.ArtifactVersion.File, version: AgentWire.ArtifactVersion, media: ArtifactMedia) {
        filesMenu = { [weak self] in
            guard let self else { return [] }
            return fileActions(file, version: version, media: media)
        }
        let export = UIBarButtonItem(image: .icon(.ionicons("share-outline"), size: 22), menu: UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            done(self?.filesMenu?() ?? [])
        }]))
        export.accessibilityLabel = Strings.MediaExport.actions
        export.accessibilityIdentifier = "artifact-export"
        navigationItem.rightBarButtonItems = [export] + (navigationItem.rightBarButtonItems ?? []).filter { $0.accessibilityIdentifier != "artifact-export" }
    }

    /// Edit in the bar, for its name and icon: greyed where the person
    /// may not change them.
    private func offerIcon() {
        let actions = ArtifactActions(session: session, controller: self)
        iconActions = actions
        let icon = UIBarButtonItem(image: .icon(.ionicons("create-outline"), size: 22), menu: UIMenu(children: [actions.menu(artifact.id) { [weak self] name in self?.title = name }]))
        icon.accessibilityLabel = Strings.EntityIcons.edit
        icon.accessibilityIdentifier = "artifact-icon"
        navigationItem.rightBarButtonItems = (navigationItem.rightBarButtonItems ?? []) + [icon]
    }

    private var iconActions: ArtifactActions?

    /// What the files menu holds now.
    private var filesMenu: (() -> [UIMenuElement])?

    /// The same, for the menu of its task's screen.
    var fileItems: [UIMenuElement] { filesMenu?() ?? [] }

    private func fileActions(_ file: AgentWire.ArtifactVersion.File, version: AgentWire.ArtifactVersion, media: ArtifactMedia) -> [UIMenuElement] {
        let bar: UIView = navigationController?.navigationBar ?? view
        let rect = CGRect(x: bar.bounds.maxX - 44, y: 0, width: 44, height: bar.bounds.height)
        func actions(_ file: AgentWire.ArtifactVersion.File) -> [UIAction] {
            let key = media.media(file).key
            return MediaExport.actions(MediaExportAction.offered(mimeType: file.mimeType, video: ArtifactMedia.isVideo(file), name: file.path),
                                       host: self, source: bar, rect: rect) { await media.shareable(key) }
        }
        var elements: [UIMenuElement] = [UIMenu(title: (file.path as NSString).lastPathComponent, options: .displayInline, children: actions(file))]
        let others = version.files.filter { $0.path != file.path && $0.path != GenUIRenderDocument.path }
        if !others.isEmpty {
            let files = ([file] + others).map { each in
                let menu = UIMenu(title: each.path, image: .icon(.ionicons(ModelFormat(path: each.path) == nil ? "document-outline" : "cube-outline"), size: 20), children: actions(each))
                menu.subtitle = each.size > 0 ? MediaSizeText.size(Int(each.size)) : nil
                return menu as UIMenuElement
            }
            elements.append(UIMenu(title: Strings.ArtifactFiles.allFiles, image: .icon(.ionicons("folder-outline"), size: 20), children: files))
        }
        return elements
    }

    // MARK: Models

    /// A 3D model in the viewer (desktop's `ModelViewer`), read whole as
    /// it is shared, its Share and Save in this screen's bar.
    private func showModel(_ file: AgentWire.ArtifactVersion.File, format: ModelFormat, media: ArtifactMedia) {
        spinner.stopAnimating()
        scrollView.isHidden = true
        let key = media.media(file).key
        let viewer = ModelViewController(name: (file.path as NSString).lastPathComponent, format: format) { [weak self] in
            let file = await media.shown(key)
            self?.showsContent = true
            return file
        }
        addChild(viewer)
        view.insertSubview(viewer.view, belowSubview: waiting)
        viewer.didMove(toParent: self)
        model = viewer
        view.setNeedsLayout()
    }

    /// Waits for `task`, no longer than `limit`.
    private func firstOf(_ task: Task<Void, Never>, within limit: Duration) async {
        await withTaskGroup(of: Void.self) { group in
            group.addTask { await task.value }
            group.addTask { try? await Task.sleep(for: limit) }
            await group.next()
            group.cancelAll()
        }
    }

    private var replanning = false
    private var planning = 0

    /// A picture's size is in: the document is planned again, once for
    /// all that arrive together.
    private func sizeArrived() {
        guard documentPlan != nil, !replanning else { return }
        replanning = true
        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(100))
            guard let self else { return }
            self.replanning = false
            await self.plan()
        }
    }

    /// The Markdown planned off the main thread, as a conversation's agent
    /// text, at the view's width with the pictures' sizes known so far;
    /// layout plans again when the width changes.
    private func plan() async {
        guard let text = documentText, let media else { return }
        let width = columnWidth
        guard width > 0 else { view.setNeedsLayout(); return }
        var shown = pictures
        for (raw, picture) in shown { shown[raw]?.size = media.knownSize(picture.media.key) }
        let known = shown.values.filter { $0.size != nil }.count
        guard plannedWidth != width || plannedSizes != known || documentPlan == nil else { return }
        plannedWidth = width
        plannedSizes = known
        planning += 1
        let generation = planning
        let key = ChatPlanner.Key(width: width, maxContentWidth: ContentWidth.maxWidth, environment: traitCollection.textEnvironment)
        let syntax = session.syntax
        let id = "\(source.key):\(documentPath)"
        let references = references
        let plan = await Task.detached(priority: .userInitiated) {
            // Its Happy links read as a message's, but keep the words they
            // were written with: only an empty `[]` reads as the live name.
            let resolved = HappyReferences.markdown(text, instanceId: references.instanceId, server: references.server, keepingLabels: true, view: references.view)
            return Self.plan(resolved, id: id, key: key, syntax: syntax, document: MarkdownDocument(pictures: shown), references: references)
        }.value
        // Only the newest plan is drawn.
        guard generation == planning else { return }
        spinner.stopAnimating()
        showsContent = true
        documentPlan = plan
        let planView = document ?? {
            let planView = ChatPlanView()
            planView.drawsStaticContent = true
            planView.isAccessibilityElement = true
            planView.accessibilityIdentifier = "artifact-document"
            scrollView.addSubview(planView)
            document = planView
            return planView
        }()
        planView.apply(plan)
        planView.accessibilityLabel = plan.accessibilityLabel
        view.setNeedsLayout()
    }

    /// The agent text's look (desktop's Figtree 16/24 markdown) in the
    /// reading column, its pictures in their own shapes.
    nonisolated static func plan(_ text: String, id: String, key: ChatPlanner.Key, syntax: CodeSyntaxService, document: MarkdownDocument, references: References? = nil) -> ChatRowPlan {
        let markdown = MarkdownPiece(
            text, color: Palette.text, diagrams: ChatMermaidHeights(row: id), syntax: syntax, in: key.environment,
            body: ChatTextStyles.text, header: ChatTextStyles.header, document: document, links: references
        )
        let layout = MessageLayout.agent(width: key.width, maxContentWidth: key.maxContentWidth, parts: [.markdown(markdown.blocks)])
        guard case .markdown(let placed, let origin)? = layout.parts.first else { return ChatRowPlan(id: id, size: layout.size, items: []) }
        let drawn = markdown.draw(placed, origin: origin)
        return ChatRowPlan(id: id, size: layout.size, items: drawn.items, hits: drawn.hits, accessibilityLabel: text)
    }

    /// Every picture and recording the document shows, in its order, once each.
    private var documentPictures: [Picture] {
        guard let text = documentText else { return [] }
        var seen = Set<String>()
        return ArtifactMarkdown.pictures(text).compactMap { raw in
            guard let picture = pictures[raw], seen.insert(picture.media.key).inserted else { return nil }
            return Picture(key: picture.media.key, thumbhash: nil, label: picture.media.label, size: media?.knownSize(picture.media.key), isVideo: picture.media.isVideo)
        }
    }

    @objc private func tapped(_ recognizer: UITapGestureRecognizer) {
        guard let document else { return }
        let point = recognizer.location(in: document)
        if let link = document.link(at: point) {
            open(link: link)
        } else if case .openMedia(let key)? = document.action(at: point) {
            openDocumentPicture(key)
        }
    }

    /// The viewer on one of the document's pictures, swiped through the rest in its order.
    func openDocumentPicture(_ key: String) {
        let all = documentPictures
        openViewer(all, index: all.firstIndex { $0.key == key } ?? 0)
    }

    /// A link in the document: what a Happy link names opens in the app, as
    /// one in a message does; another of the artifact's files opens here,
    /// pushed; an address on the web in the browser, through the computer.
    func open(link: String) {
        // A file it links as the instance link it means here.
        if openHappyLink(link, references: references, rows: rows, session: session) { return }
        switch ArtifactMarkdown.resolve(link, from: documentPath) {
        case .file(let path, _):
            guard let version, let media, let file = version.files.first(where: { $0.path == path }) else { return show(alert: Strings.ArtifactMedia.fileUnavailable) }
            if ArtifactMedia.isVisual(file), !Self.isMarkdown(file) {
                let shown = media.media(file)
                openViewer([Picture(key: shown.key, thumbhash: nil, label: shown.label, size: media.knownSize(shown.key), isVideo: shown.isVideo)], index: 0)
            } else if let vault {
                navigationController?.pushViewController(ArtifactViewController(session: session, vault: vault, path: path), animated: true)
            } else {
                navigationController?.pushViewController(ArtifactViewController(session: session, artifact: artifact, source: source, version: version, path: path), animated: true)
            }
        case .web(let url):
            openBrowser(url, session: session)
        case .external(let url):
            UIApplication.shared.open(url)
        case .fragment, .data, .refused:
            break
        }
    }

    /// A document's link to a conversation the reader may not see.
    func sayNoAccess() { show(alert: Strings.Chat.conversationNoAccess) }

    private func show(alert text: String) {
        let alert = UIAlertController(title: nil, message: text, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
        present(alert, animated: true)
    }

    private func openViewer(_ pictures: [Picture], index: Int) {
        guard let media, !pictures.isEmpty else { return }
        present(PictureViewController(source: media, pictures: pictures, index: index), animated: true)
    }

    // MARK: Gen UI

    /// The version's render document, planned at the column's width once
    /// layout knows it; never per frame, again only when the width or the
    /// text size changes. One the version's files list reads as they do; one
    /// they don't (Happy Cloud's) by its path, unavailable only when that
    /// read fails.
    private func showGenUI(_ listed: AgentWire.ArtifactVersion.File?, version: AgentWire.ArtifactVersion, media: ArtifactMedia) async throws {
        let body: Data
        if let listed {
            _ = media.media(listed)
            body = try await media.read(ArtifactMedia.key(listed.path))
        } else {
            do {
                body = try await session.client.genUIRender(source, version: version.number)
            } catch AgentClientError.status(404, _, _) {
                // The version is there; its document isn't.
                throw AgentClientError.invalidResponse
            }
        }
        try Task.checkCancellation()
        let document = await Task.detached(priority: .userInitiated) { GenUIRenderDocument.parse(body) }.value
        guard let document else { return show(message: Strings.artifactUnavailable) }
        // Its own presses take its taps.
        documentTap?.isEnabled = false
        let block = GenUIBlockView()
        block.accessibilityIdentifier = "artifact-gen-ui"
        // The chat's card of this version shares its answers: a secret saved there is marked here.
        if vault == nil { block.interaction.use(.of(session.client, source, version: version.number)) }
        block.onHeight = { [weak self] _ in
            guard let self else { return }
            // Its card is planned and built off the main thread: until it is
            // there, this still loads, and a version before it still shows.
            if !showsContent {
                spinner.stopAnimating()
                showsContent = true
            }
            view.setNeedsLayout()
        }
        let card = GenUICard.version(source, version: version.number)
        let fromVault = vault != nil
        // A task's is its own agent's, whoever the version names.
        let origin = source.isTask ? source.id : version.origin
        block.interaction.onAction = { [weak self, weak block] key, action in
            guard let self, let block else { return }
            if case .handbookApply(let pages) = action, !fromVault {
                return GenUIActionRunner.applyHandbook(pages, key: key, card: card, in: block,
                                                       session: self.session, from: self)
            }
            if case .plugin(let pluginId, let installationId) = action, !fromVault {
                return GenUIActionRunner.openPlugin(pluginId, installationId: installationId, key: key, card: card, in: block, session: self.session,
                                                    origin: origin, from: self)
            }
            if GenUIActionRunner.run(action, session: self.session, from: self, agentId: origin) { return }
            if case .open(let link) = action { return self.open(link: link) }
            guard !fromVault else { return }
            if case .message(let text) = action { return self.says?(text) ?? () }
            let tracker = GenUIActionTracker.make(session: self.session, block: block, key: key, origin: origin)
            GenUIActionRunner.openForm(action, key: key, card: card, in: block, client: self.session.client, tracker: tracker, from: self)
        }
        scrollView.addSubview(block)
        // Only a task's has a conversation to send a `message` into here; a
        // vault's version names no agent.
        let host = GenUIHost(server: session.isCloud ? .cluster : .happyAgent, origin: origin != nil, served: session.snapshot.references.genUIServed)
        // Everyone sees what a review proposes; the button waits for the reader's rights.
        let approval = vault == nil ? document.handbookApproval : nil
        genUI = (block, document, GenUIArtifactFiles(media: media, files: version.files), GenUIRuns(host: host, sends: source.isTask && writes, forms: source.isTask ? writes : vault == nil))
        view.setNeedsLayout()
        readServed()
        if let approval { readHandbookRights(approval, document: document) }
    }

    /// What the reader may do in the team's handbook, read once for a
    /// review card: its button runs for one who may apply every page, and
    /// is taken off the card for one who may not, unless it was applied.
    /// Until the rights are read it is drawn disabled.
    private func readHandbookRights(_ approval: (key: String, pages: [GenUIHandbookPage]), document: GenUIRenderDocument) {
        handbookRead?.cancel()
        handbookRead = Task { [weak self, session] in
            let rights = GenUIHandbookRights.mayApply(approval.pages, rights: nil) == true ? nil : try? await session.client.handbookRights()
            guard !Task.isCancelled, let self, var genUI = self.genUI else { return }
            let may = GenUIHandbookRights.mayApply(approval.pages, rights: rights)
            // Unread (a server that doesn't say, or a failed read): it stays disabled; the server decides on a press anyway.
            guard let may else { return }
            if may {
                genUI.runs.handbook = rights ?? GenUIHandbookRights(apply: false, security: false)
            } else if genUI.block.interaction.answers.state(approval.key) != .done {
                genUI.document = document.removing(approval.key)
            }
            self.genUI = genUI
            self.genUIPlanned = nil
            self.view.setNeedsLayout()
        }
    }

    /// What the server runs, as its newest bootstrap says, each time the
    /// Gen UI shows: an update may have started or stopped serving its
    /// secret actions or plugins since the store last heard. Its buttons
    /// follow the answer, and so does every other screen of this server.
    private func readServed() {
        servedRead?.cancel()
        servedRead = Task { [weak self, session] in
            guard let health = try? await session.client.health(), !Task.isCancelled else { return }
            await session.store.externalCapabilities(health.capabilities)
            guard let self, var genUI = self.genUI else { return }
            var served = GenUIServed(health.capabilities)
            served.links = session.snapshot.references.servesLinks
            let host = GenUIHost(server: genUI.runs.host.server, origin: genUI.runs.host.origin, served: served)
            guard host != genUI.runs.host else { return }
            genUI.runs.host = host
            self.genUI = genUI
            self.genUIPlanned = nil
            self.view.setNeedsLayout()
        }
    }

    private func layoutGenUI(width: CGFloat) {
        guard let genUI else { return }
        let margin = MessageLayout.Metrics.marginH
        let column = GenUIPageLayout.column(width: width, maxWidth: ContentWidth.maxWidth, margin: margin)
        let text = traitCollection.textEnvironment
        if column > 0, genUIPlanned?.width != column || genUIPlanned?.text != text {
            genUIPlanned = (column, text)
            genUI.block.load(genUI.document, width: column, traits: GenUITraits(text: text, displayScale: traitCollection.displayScale), files: genUI.files, runs: genUI.runs)
        }
        let height = genUI.block.sizeThatFits(CGSize(width: column, height: .greatestFiniteMagnitude)).height
        let layout = GenUIPageLayout(width: width, maxWidth: ContentWidth.maxWidth, margin: margin, height: height)
        genUI.block.frame = layout.block
        scrollView.contentSize = CGSize(width: width, height: layout.contentHeight)
    }

    // MARK: Pictures and recordings

    /// The files in a grid, or one large; drawn once their sizes are in
    /// (or a second has gone by), and laid out again as the rest arrive.
    private func showGallery(_ files: [AgentWire.ArtifactVersion.File], media: ArtifactMedia) async {
        let shown = files.map { media.media($0) }
        let gallery = ArtifactGalleryView()
        gallery.onOpen = { [weak self] index in self?.openGallery(at: index) }
        self.gallery = gallery
        let sizes = Task { [weak self] in
            await withTaskGroup(of: Void.self) { group in
                for item in shown {
                    group.addTask {
                        _ = await media.pixelSize(item.key)
                        if item.isVideo { _ = await media.duration(item.key) }
                    }
                }
                for await _ in group { self?.updateGallery() }
            }
        }
        gallery.apply(shown.map { ArtifactGalleryView.Item(media: $0) })
        await firstOf(sizes, within: Self.sizeWait)
        guard !Task.isCancelled else { return }
        spinner.stopAnimating()
        scrollView.isHidden = true
        view.insertSubview(gallery, belowSubview: spinner)
        updateGallery()
        view.setNeedsLayout()
    }

    private func updateGallery() {
        guard let gallery, let media else { return }
        gallery.apply(gallery.items.map { item in
            var item = item
            item.size = media.knownSize(item.media.key)
            if item.media.isVideo, item.duration == nil { item.duration = media.cachedDuration(item.media.key) }
            return item
        })
        if !showsContent, gallery.items.contains(where: { $0.size != nil }) { showsContent = true }
    }

    private func openGallery(at index: Int) {
        guard let gallery, let media else { return }
        let pictures = gallery.items.map { Picture(key: $0.media.key, thumbhash: nil, label: $0.media.label, size: media.knownSize($0.media.key), isVideo: $0.media.isVideo) }
        openViewer(pictures, index: index)
    }

    // MARK: Pages

    private func showWeb(version: Int, entry: String) async throws {
        if let vault {
            let page = try await BrowserPage.vault(client: session.client, surfaceId: vault.surfaceId, entryId: vault.entryId, version: version, entry: entry)
            try Task.checkCancellation()
            return showBrowser(BrowserViewController(url: page.url, session: session, page: page))
        }
        var declared: ArtifactPageDeclaration?
        do { declared = try await session.client.artifactPage(source, version: version, path: entry, isEntry: opened == nil) }
        catch where !PageAnswer.passes(error) && !(error is CancellationError) { declared = nil }
        try Task.checkCancellation()
        let runsAsApp = declared?.mode == .app
        if runsAsApp, let declared, !source.isTask { return showApp(version: version, entry: entry, close: declared.close) }
        let page = try await BrowserPage.artifact(client: session.client, source, version: version, entry: entry)
        try Task.checkCancellation()
        if runsAsApp {
            // A task's stays under its task's bar, which has Back, the menu
            // and the conversation: no close button over the page.
            let browser = BrowserViewController(url: page.url, session: session, artifact: source, page: page, app: true, underBar: true)
            browser.appClose = AppPageScripts.Close(corner: .none, box: 0, rightToLeft: false)
            browser.appClosed = { [weak self] in self?.navigationController?.popViewController(animated: true) }
            return showBrowser(browser)
        }
        showBrowser(BrowserViewController(url: page.url, session: session, artifact: source, page: page))
    }

    /// An app opens full screen over everything, and this viewer steps out
    /// from under it, so closing it goes back to where it was opened from.
    /// As a stack's root it stays, offering to open it again.
    private func showApp(version: Int, entry: String, close: ArtifactAppClose) {
        spinner.stopAnimating()
        scrollView.isHidden = true
        app = (version, entry, close)
        presentApp()
        drawn?()
    }

    private func presentApp() {
        guard let app else { return }
        // Not on screen yet, or still being pushed: once it is.
        guard view.window != nil, presentedViewController == nil else { return }
        if let coordinator = navigationController?.transitionCoordinator {
            coordinator.animate(alongsideTransition: nil) { [weak self] context in
                if !context.isCancelled { self?.presentApp() }
            }
            return
        }
        let controller = AppPageViewController(session: session, artifact: source, version: app.version, entry: app.entry, close: app.close, title: title ?? artifact.title)
        let navigation = navigationController
        guard let navigation, navigation.viewControllers.first !== self, navigation.topViewController === self else {
            showOpenButton()
            present(controller, animated: true)
            return
        }
        navigation.present(controller, animated: true) { [weak self, weak navigation] in
            guard let self, let navigation else { return }
            navigation.setViewControllers(navigation.viewControllers.filter { $0 !== self }, animated: false)
        }
    }

    func showOpenButton() {
        guard openButton == nil else { return }
        var configuration = UIButton.Configuration.filled()
        configuration.title = Strings.ArtifactApp.open
        configuration.image = .icon(.ionicons("game-controller"), size: 18)
        configuration.imagePadding = 8
        configuration.cornerStyle = .capsule
        let button = UIButton(configuration: configuration, primaryAction: UIAction { [weak self] _ in self?.presentApp() })
        button.accessibilityIdentifier = "artifact-app-open"
        view.addSubview(button)
        openButton = button
        view.setNeedsLayout()
    }

    private func showBrowser(_ browser: BrowserViewController) {
        spinner.stopAnimating()
        browser.fileActions = filesMenu
        browser.finished = { [weak self] in self?.drawn?() }
        if vault == nil, opened == nil, !source.isTask {
            let subject = ShareSubject(.reference(.init(kind: .artifact, id: artifact.id, version: artifact.pinned ? artifact.version : nil)), title: artifact.title)
            browser.linkActions = { [weak self, weak browser] in
                guard let self, let browser else { return [] }
                return ShareActions.actions(subject, session: session, from: self)
            }
        }
        addChild(browser)
        view.addSubview(browser.view)
        browser.didMove(toParent: self)
        self.browser = browser
        view.setNeedsLayout()
    }

    /// The page's width: the screen's, less the safe area's sides.
    private var columnWidth: CGFloat {
        ChatColumn(rowWidth: view.bounds.width, sides: LayoutInsets(view.safeAreaInsets)).width
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scrollView.frame = view.bounds
        gallery?.frame = view.bounds
        browser?.view.frame = view.bounds
        waiting.frame = view.bounds
        model?.view.frame = view.bounds
        if let openButton {
            let size = openButton.sizeThatFits(view.bounds.size)
            let place = ChatColumn(rowWidth: view.bounds.width, maxContentWidth: size.width, sides: LayoutInsets(view.safeAreaInsets))
            openButton.frame = CGRect(x: place.x, y: (view.bounds.height - size.height) / 2, width: place.width, height: size.height)
        }
        spinner.setLayoutFrame(ArtifactMediaLayout.spinner(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets)))
        let width = scrollView.readableColumn(width: view.bounds.width, maxWidth: .greatestFiniteMagnitude)
        if documentText != nil, width > 0, plannedWidth != width {
            Task { await plan() }
        }
        let showsMessage = message.text != nil
        let body = showsMessage ? message.measurable : Measurable.fixed(width: width, height: documentPlan?.size.height ?? 0)
        let layout = SurfaceBodyLayout(width: width, body: body, inset: showsMessage ? 16 : 0)
        document?.setLayoutFrame(showsMessage ? .zero : layout.body)
        message.isHidden = !showsMessage
        message.frame = showsMessage ? layout.body : .zero
        scrollView.contentSize = CGSize(width: width, height: layout.contentHeight)
        if !showsMessage { layoutGenUI(width: width) }
        if let y = startOffset, showsContent, scrollView.contentSize.height > 0 {
            startOffset = nil
            let inset = scrollView.adjustedContentInset, most = max(0, scrollView.contentSize.height + inset.top + inset.bottom - scrollView.bounds.height)
            scrollView.contentOffset.y = min(y, most) - inset.top
        }
    }
}

private extension Error {
    /// The daemon has no such artifact, or no longer.
    var isNotFound: Bool { (self as? AgentClientError)?.status == 404 }
}
#endif
