#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A Space runs only after this session has read an authorized edition.
/// All management is native. The WebKit origin can only see its own files
/// and app API, and is replaced on a live/preview or version change.
final class SpaceViewController: UIViewController {
    private typealias W = Strings.Spaces
    private let session: Session
    let id: String
    private let viewerID = UUID()
    private var remembered = false
    private var rememberWhenVisible = true
    private let preview: Bool
    private var edition: SpaceApp.Edition?
    private var browser: BrowserViewController?
    private var access: Watch?
    private var following: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    private let back = UIButton(type: .system)
    /// Share…, Share Link… and Edit, opposite Back.
    private let actions = UIButton(type: .system)
    /// Who else has this Space open (`ViewersSlotView`); while it is in the
    /// window, the viewers stream names the Space.
    private lazy var viewers = ViewersSlotView(session: session, target: .space(id), ground: UIColor(Palette.surface))
    private lazy var viewersShown = ViewersAvailability(session: session)
    private let spinner = UIActivityIndicatorView(style: .medium)
    /// Told once, before the Space was ever shown, that there is none to
    /// show: a share's push then leaves for home rather than say so here.
    var gone: (() -> Void)?
    /// Hears whether the server has Spaces at all, while `gone` waits.
    private var serving: Watch?
    private lazy var icons = EntityIconActions(session: session, controller: self)

    init(session: Session, id: String, preview: Bool, title: String? = nil) {
        self.session = session
        self.id = id
        self.preview = preview
        super.init(nibName: nil, bundle: nil)
        self.title = title ?? W.title
        modalPresentationStyle = .fullScreen
        isModalInPresentation = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    deinit { reading?.cancel(); following?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "space-viewer"
        icons.changed = { [weak self] _ in self?.read() }
        view.addSubview(spinner)
        spinner.hidesWhenStopped = true
        spinner.startAnimating()
        var configuration = UIButton.Configuration.glass()
        configuration.cornerStyle = .capsule
        configuration.image = UIImage(systemName: "chevron.backward", withConfiguration: UIImage.SymbolConfiguration(pointSize: 19, weight: .semibold))
        configuration.baseForegroundColor = .label
        back.configuration = configuration
        back.accessibilityLabel = Strings.Browser.back
        back.accessibilityIdentifier = "space-back"
        back.addAction(UIAction { [weak self] _ in self?.goBack() }, for: .touchUpInside)
        view.addSubview(back)
        var actionsLook = UIButton.Configuration.glass()
        actionsLook.cornerStyle = .capsule
        actionsLook.image = UIImage(systemName: "ellipsis", withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold))
        actionsLook.baseForegroundColor = .label
        actions.configuration = actionsLook
        actions.accessibilityLabel = W.controls
        actions.accessibilityIdentifier = "space-actions"
        actions.showsMenuAsPrimaryAction = true
        actions.menu = UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in done(self?.actionItems() ?? []) }])
        actions.isHidden = true
        view.addSubview(actions)
        viewers.translatesAutoresizingMaskIntoConstraints = true
        viewers.isHidden = !viewersShown.shown
        viewersShown.changed = { [weak self] in
            guard let self else { return }
            viewers.isHidden = !viewersShown.shown
        }
        view.addSubview(viewers)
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
        if gone != nil {
            serving = session.watchHome { [weak self] home in
                guard home.live, !home.serves("spaces") else { return }
                self?.leaveGone()
            }
        }
        following = Task { [store = session.store, weak self] in
            let events = await store.events(matching: SpaceApp.refreshEvents, onResume: true)
            guard !Task.isCancelled else { return }
            self?.read()
            for await _ in events {
                guard !Task.isCancelled else { return }
                self?.read()
            }
        }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if isBeingDismissed {
            access = nil
            following?.cancel()
            reading?.cancel()
            Task { [engine = session.engine, viewerID] in await engine.endedSpaceViewing(viewerID) }
            close()
        }
    }

    override var prefersStatusBarHidden: Bool { true }
    override var canBecomeFirstResponder: Bool { true }

    /// As in the artifact viewer, keep the host's close commands available
    /// even while WebKit has focus.
    override var keyCommands: [UIKeyCommand]? {
        let escape = UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(goBack))
        let close = UIKeyCommand(title: Strings.ArtifactApp.close, action: #selector(goBack), input: "w", modifierFlags: .command)
        for command in [escape, close] { command.wantsPriorityOverSystemBehavior = true }
        return [escape, close]
    }

    override func accessibilityPerformEscape() -> Bool {
        goBack()
        return true
    }

    /// The published Space `id` is what this shows.
    func shows(_ id: String) -> Bool { self.id == id && !preview && !isBeingDismissed }

    /// True when `gone` was told, once this has finished coming up.
    @discardableResult
    private func leaveGone() -> Bool {
        guard let gone, edition == nil else { return false }
        self.gone = nil
        serving = nil
        // Never within the watch or the view load that found it out, nor
        // while this still comes up, when it can't be dismissed.
        Task { @MainActor in
            if isBeingPresented, let transition = transitionCoordinator {
                transition.animate(alongsideTransition: nil) { _ in gone() }
            } else {
                gone()
            }
        }
        return true
    }

    @objc private func goBack() {
        guard !isBeingDismissed, presentingViewController != nil else { return }
        dismiss(animated: true)
    }

    private var layout: SpacePageLayout {
        SpacePageLayout(width: view.bounds.width, safe: LayoutInsets(view.safeAreaInsets), rightToLeft: view.effectiveUserInterfaceLayoutDirection == .rightToLeft)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let placement = layout
        back.frame = placement.back
        actions.frame = placement.actions
        viewers.frame = placement.viewers
        browser?.view.frame = view.bounds
        browser?.setSpaceInsets(placement.insets)
        spinner.setLayoutFrame(ArtifactMediaLayout.spinner(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets)))
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        becomeFirstResponder()
        remember()
        // Shared with the person: open, it is new no longer.
        Task { [engine = session.engine, id] in await engine.markShareSeen(.space(id)) }
    }

    /// Share… where the person may share this Space, its link, and Edit,
    /// greyed for whoever may not change it.
    func actionItems() -> [UIMenuElement] {
        guard let edition, !isBeingDismissed else { return [] }
        let space = edition.space
        let shares = ShareActions.actions(.space(id), title: space.title, canShare: space.canShare, preview: preview, session: session, from: self)
        guard EntityIconActions.offersSpace(space, session: session) else { return shares }
        return shares + [UIMenu(options: .displayInline, children: icons.menuActions(EntityIconActions.spaceSubject(space, session: session)))]
    }

    /// The actions button shows once there is something in it.
    private func updateActions() {
        actions.isHidden = edition == nil || actionItems().isEmpty
    }

    /// Only the initial open affects recency. Recovery may restore this
    /// viewer's existing place if the person hasn't removed it.
    private func remember() {
        guard rememberWhenVisible, let edition, !isBeingDismissed, viewIfLoaded?.window != nil else { return }
        rememberWhenVisible = false
        let restoring = remembered
        remembered = true
        Task { [engine = session.engine, preview, viewerID] in
            await engine.openedSpace(edition, preview: preview, viewer: viewerID, restoring: restoring)
        }
    }

    private func close() {
        browser?.willMove(toParent: nil)
        browser?.web?.stopLoading()
        browser?.view.removeFromSuperview()
        browser?.removeFromParent()
        browser = nil
        edition = nil
        updateActions()
    }

    private func unavailable(_ text: String) {
        close()
        rememberWhenVisible = true
        title = W.title
        spinner.stopAnimating()
        var notice = UIContentUnavailableConfiguration.empty()
        notice.text = text
        contentUnavailableConfiguration = notice
        // Move VoiceOver off the vanished document and read the reason with
        // its way out. Don't steal focus again on each retry of the same state.
        if back.accessibilityValue != text {
            back.accessibilityValue = text
            UIAccessibility.post(notification: .screenChanged, argument: back)
        }
    }

    private func read() {
        reading?.cancel()
        guard session.snapshot.references.servesSpaces else {
            // Just launched by a share's push, the server's word may not be in yet.
            if gone != nil { return }
            return unavailable(W.removed)
        }
        if edition == nil { contentUnavailableConfiguration = nil; spinner.startAnimating() }
        reading = Task { [client = session.client, id, preview, weak self] in
            var attempt = 0
            while !Task.isCancelled {
                do {
                    let edition = try await client.spaceEdition(id, preview: preview)
                    guard !Task.isCancelled, let self else { return }
                    try await show(edition)
                    return
                } catch {
                    guard !Task.isCancelled else { return }
                    if SpaceApp.lostAccess(error) {
                        let missingDraft = preview && (error as? AgentClientError)?.status == 404
                        if self?.leaveGone() != true { self?.unavailable(missingDraft ? W.draftGone : W.removed) }
                        await self?.session.engine.recheckOpenedSpace(id)
                        return
                    }
                    guard SpaceApp.shouldRetry(error) else {
                        // A bad answer doesn't revoke the running edition.
                        // Wait for the next event without retrying or reloading.
                        if self?.edition == nil { self?.unavailable(W.unsupported) }
                        return
                    }
                    // Keep the authorized page and any unsaved input alive.
                    // A change, reconnect, dismissal or revocation cancels
                    // this sleep and supersedes the whole attempt.
                    if self?.edition == nil { self?.unavailable(W.retrying) }
                    try? await Task.sleep(for: SpaceApp.retryDelay(attempt))
                    attempt += 1
                }
            }
        }
    }

    private func show(_ edition: SpaceApp.Edition) async throws {
        if self.edition?.version.number != edition.version.number {
            let page = try await BrowserPage.space(client: session.client, edition: edition, preview: preview)
            try Task.checkCancellation()
            close()
            let browser = BrowserViewController(url: page.url, session: session, page: page)
            addChild(browser)
            browser.setSpaceInsets(layout.insets)
            browser.view.frame = view.bounds
            view.insertSubview(browser.view, belowSubview: back)
            view.bringSubviewToFront(viewers)
            view.bringSubviewToFront(actions)
            browser.didMove(toParent: self)
            self.browser = browser
            view.setNeedsLayout()
        }
        self.edition = edition
        gone = nil
        serving = nil
        updateActions()
        back.accessibilityValue = nil
        contentUnavailableConfiguration = nil
        remember()
        // The Space's name now: a rename makes no version, whose title
        // stays the one it was made with.
        title = edition.space.title
        spinner.stopAnimating()
    }
}
#endif
