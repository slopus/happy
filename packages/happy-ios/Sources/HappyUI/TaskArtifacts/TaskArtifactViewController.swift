#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// The artifact a task holds under its task's bar (`ServerDocumentPage`),
/// its conversation beside it: its newest version in the artifact viewer.
/// A version made while it is open is drawn behind the one shown, which
/// goes once the new one has something to show, so nothing blinks and
/// nobody asks for it. One of a type this app doesn't know is the plain
/// task; out of the person's reach, all of it goes.
final class TaskArtifactViewController: UIViewController {
    private let session: Session
    private let ref: ServerDocument.Ref
    private let name: String
    let server: ServerDocumentPage?
    /// The version shown, and the one being drawn behind it.
    private(set) var viewer: ArtifactViewController?
    private(set) var coming: ArtifactViewController?
    private var following: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    private var patience: Task<Void, Never>?
    /// Its conversation, read while a card of it shows: what was done with
    /// the card's buttons is said there, open or not.
    private var chat: Watch?
    private let retrier: PageRetrier
    private let waiting = ConnectionWaitView()
    private let spinner = UIActivityIndicatorView(style: .medium)

    /// How long the version before stays over one that has nothing to show yet.
    static let patience: Duration = .seconds(8)

    init(session: Session, ref: ServerDocument.Ref, name: String, page: ServerDocumentPage) {
        self.session = session
        self.ref = ref
        self.name = name
        server = page
        retrier = PageRetrier(session: session)
        super.init(nibName: nil, bundle: nil)
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit {
        following?.cancel()
        reading?.cancel()
        patience?.cancel()
        let retrier = retrier, viewers = [viewer, coming].compactMap { $0 }
        Task { @MainActor in
            retrier.close()
            for viewer in viewers { viewer.end() }
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "task-artifact"
        spinner.hidesWhenStopped = true
        spinner.startAnimating()
        view.addSubview(spinner)
        view.addSubview(waiting)
        minimalBackButton()
        server?.menu = { [weak self] in self?.viewer?.fileItems ?? [] }
        server?.listen { [weak self] in self?.changed() }
        server?.start(in: self)
        retrier.retry = { [weak self] in self?.read() }
        retrier.changed = { [weak self] in self?.updateWaiting() }
        read()
        following = Task { [weak self, store = session.store, id = ref.id] in
            for await _ in await TaskArtifact.news(of: id, in: store) {
                guard let self else { return }
                read()
            }
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        retrier.appeared(in: view)
        server?.appeared()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        retrier.disappeared()
    }

    /// Its task said something: out of reach, nothing of it stays.
    private func changed() {
        let writes = server?.edits == true
        viewer?.writes = writes
        coming?.writes = writes
        guard server?.closed == true else { return }
        following?.cancel()
        reading?.cancel()
        patience?.cancel()
        retrier.close()
        spinner.stopAnimating()
        waiting.show(nil)
        // An app or a picture of it over the screen, but never what says
        // that changes were not saved.
        if let over = viewer?.presentedViewController, !(over is UIAlertController) { over.dismiss(animated: true) }
        remove(viewer)
        remove(coming)
        viewer = nil
        coming = nil
        chat = nil
        GenUIAnswers.forget(session.client, .task(ref.id))
    }

    /// Nothing to show yet, it says it waits as every page does; over a
    /// version shown, it only tries again.
    private func updateWaiting() { waiting.show(viewer == nil ? retrier.text : nil) }

    // MARK: Its newest version

    /// Which version is the newest, and of what type.
    private func read() {
        guard server?.closed != true else { return }
        reading?.cancel()
        retrier.start()
        reading = Task { [weak self, client = session.client, source = ArtifactSource.task(ref.id)] in
            do {
                let object = try await client.artifact(source)
                guard !Task.isCancelled, let self else { return }
                retrier.end()
                show(version: object["latestVersion"]?.numberValue.flatMap(Int.init(exactly:)) ?? 1, type: object["type"]?.stringValue ?? "")
            } catch {
                guard !Task.isCancelled, let self else { return }
                if session.mayPass(error) { return retrier.failed() }
                retrier.end()
                refused()
            }
        }
    }

    /// Its files or itself weren't there for the person: whether the task
    /// still is, is asked; while it is, a line says it can't be shown.
    private func refused() {
        server?.check()
        guard viewer == nil else { return }
        spinner.stopAnimating()
        var line = UIContentUnavailableConfiguration.empty()
        line.text = Strings.artifactUnavailable
        contentUnavailableConfiguration = line
    }

    private func show(version: Int, type: String) {
        guard server?.closed != true else { return }
        guard TaskArtifact.types.contains(type) else {
            // Of a type made after this app: the plain task it is.
            Task { [engine = session.engine, ref] in await engine.contentUnknown(ref) }
            return
        }
        // Versions only grow: an answer that overtook a newer one says nothing.
        guard version > (coming ?? viewer)?.artifact.version ?? .min else { return }
        contentUnavailableConfiguration = nil
        if type == "gen_ui", chat == nil {
            let held = session.warm.hold(ref.id)
            chat = Watch { [session] in session.warm.release(held.chat, token: held.token, opened: false) }
        }
        remove(coming)
        let made = ArtifactViewController(session: session, taskArtifact: ref.id, type: type, version: version, title: server?.shownTitle ?? name)
        made.refused = { [weak self] in self?.server?.check() }
        made.writes = server?.edits == true
        made.says = { [weak self] in self?.server?.say($0) }
        coming = made
        if let viewer {
            // An app open over everything gives way to its new version; one the person closed stays closed.
            made.opensApp = !viewer.offersApp
            viewer.appPage?.dismiss(animated: false)
            made.startOffset = viewer.readOffset
        }
        made.drawn = { [weak self, weak made] in
            guard let self, let made, coming === made else { return }
            settle()
        }
        addChild(made)
        made.view.frame = contentFrame
        if let viewer { view.insertSubview(made.view, belowSubview: viewer.view) } else { view.insertSubview(made.view, belowSubview: spinner) }
        made.didMove(toParent: self)
        // The first is there at once, saying what it waits for itself.
        guard viewer != nil else { return settle() }
        patience?.cancel()
        patience = Task { [weak self] in
            try? await Task.sleep(for: Self.patience)
            guard !Task.isCancelled else { return }
            self?.settle()
        }
    }

    /// `coming` is the one shown from now on.
    private func settle() {
        guard let coming else { return }
        patience?.cancel()
        self.coming = nil
        let before = viewer
        viewer = coming
        remove(before)
        spinner.stopAnimating()
        updateWaiting()
        if let scroll = coming.contentScrollView(for: .top) { setContentScrollView(scroll, for: .top) }
        view.setNeedsLayout()
    }

    private func remove(_ viewer: ArtifactViewController?) {
        guard let viewer else { return }
        viewer.drawn = nil
        viewer.refused = nil
        viewer.end()
        viewer.willMove(toParent: nil)
        viewer.viewIfLoaded?.removeFromSuperview()
        viewer.removeFromParent()
    }

    // MARK: Layout

    private var contentFrame: CGRect { server?.contentFrame(view.bounds) ?? view.bounds }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let room = contentFrame
        for shown in [viewer, coming].compactMap({ $0?.viewIfLoaded }) where shown.frame != room { shown.frame = room }
        waiting.frame = room
        let spot = ArtifactMediaLayout.spinner(size: room.size, safeArea: LayoutInsets(view.safeAreaInsets))
        spinner.setLayoutFrame(spot.offsetBy(dx: room.minX, dy: room.minY))
        server?.laidOut()
    }
}
#endif
