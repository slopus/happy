#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyIcons
import HappyLayout
import SafariServices
import UIKit
import WebKit

/// The computer a link opens on, by the server's ID and name for it.
/// `agentID`: the conversation the link is in, whose agent it prefers to go through.
struct BrowserComputer {
    var id: String
    /// As a chat's card names it; else the server's list does.
    var name: String?
    var agentID: String?
}

/// A page from the person's computer, opened through the agent connection
/// (docs/browser-proxy.md). The page runs the full height of the screen
/// under the standard header, which holds back, forward, reload or stop and
/// share; a thin bar under the header shows loading (`BrowserProgress`),
/// and a page that doesn't open is replaced by the error page
/// (`BrowserFailureView`), whose Try Again loads the address that failed.
///
/// An artifact's page never ends on the error page for its connection: it
/// waits and loads again by itself for as long as it is on screen
/// (`PageRetry`), saying so once that takes a while (`ConnectionWaitView`).
/// A page that already shows stays as it is.
///
/// Embedded in another screen (an artifact), the buttons go in that
/// screen's header and its title stays.
///
/// There is no pull to refresh; the header's button reloads.
///
/// An app (`ArtifactPageMode`, in `AppPageViewController`) has no header
/// or loading bar: its page fills the view, never scrolls,
/// bounces or zooms, and runs with `AppPageScripts`.
final class BrowserViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, TakesBackSwipe {
    private let originalURL: URL
    private let session: Session?
    private let agentID: String?
    private let artifact: ArtifactSource?
    /// The computer a link names: its page opens through it, and the header says which it is.
    private let computer: BrowserComputer?
    private(set) var page: BrowserPage?
    private(set) var web: WKWebView?
    private var spaceInsets: LayoutInsets?
    private var loading: Task<Void, Never>?
    private var observations: [NSKeyValueObservation] = []
    private let progressView = BrowserProgressView()
    let failureView = BrowserFailureView()
    private(set) var progress = BrowserProgress()
    private var trickling: Task<Void, Never>?
    /// Why the error page shows, while it does.
    private(set) var problem: BrowserProblem?
    /// Whether that failure left the last page under it, still current.
    private var failedBeforeCommit = false
    /// The address that failed, which Try Again loads.
    private(set) var failedURL: URL?
    /// The main frame's address being loaded, for failures that don't say.
    private var pendingURL: URL?
    /// The web process stopped and the page was reloaded once for it; a
    /// second stop before another page finishes shows the error page.
    private var reloadedAfterCrash = false
    private var crashReload: WKNavigation?
    private var link: LinkState?
    private var linkWatch: Watch?
    /// An agent's page closes while its compute is gone and opens again
    /// when it is back (Happy Cloud), following `BrowserAgentCompute`.
    private var compute = BrowserComputeGate()
    /// What the compute last said, nil until it said anything.
    private var computeNow: BrowserCompute?
    private var computeWatch: Task<Void, Never>?
    private var computeProbe: Task<Void, Never>?
    /// Back with its compute, the page's server may still be starting.
    private var reopenRetry = BrowserReopenRetry()
    private var reopenRetrying: Task<Void, Never>?
    /// An artifact's page: when to load it again.
    private let retrier: PageRetrier
    var retryState: PageRetry { retrier.state }
    private lazy var waiting = ConnectionWaitView(dark: isApp && !isUnderBar)
    /// The document in the web view arrived and hasn't broken off: what
    /// fails after it leaves it there.
    private var showsDocument = false
    /// The first failure of this opening was counted.
    private var counted = false
    private var sceneWatches: [NSObjectProtocol] = []
    private let isApp: Bool
    /// An app under a screen's own bar (a task's artifact), which has the way
    /// out: the page starts below the bar, on the app's own ground.
    private let isUnderBar: Bool
    /// Where an app's close button is, as its page is told.
    var appClose = AppPageScripts.Close(corner: .topStart, box: 0, rightToLeft: false)
    /// An app's page finished loading.
    var appLoaded: (() -> Void)?
    /// The page finished loading, an app's or not.
    var finished: (() -> Void)?
    /// An app's page asked to close (`happyApp.close()`).
    var appClosed: (() -> Void)?
    /// Every value the loading bar takes, in order (tests).
    var progressChanged: ((BrowserProgress) -> Void)?

    lazy var backItem = UIBarButtonItem(primaryAction: UIAction(image: .icon(.ionicons("chevron-back"), size: 22)) { [weak self] _ in self?.goBack() }, menu: historyMenu(forward: false))
    lazy var forwardItem = UIBarButtonItem(primaryAction: UIAction(image: .icon(.ionicons("chevron-forward"), size: 22)) { [weak self] _ in self?.goForward() }, menu: historyMenu(forward: true))
    lazy var reloadItem = UIBarButtonItem(primaryAction: UIAction(image: .icon(.ionicons("refresh"), size: 22)) { [weak self] _ in self?.reloadOrStop() })
    /// What it shares in place of the page's address: the artifact it
    /// shows, as its viewer's Share shares it.
    var linkActions: (@MainActor () -> [UIMenuElement])?
    lazy var shareItem = UIBarButtonItem(image: .icon(.ionicons("share-outline"), size: 22), menu: UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in done(self?.shareActions() ?? []) }]))

    init(url: URL, session: Session? = nil, agentID: String? = nil, artifact: ArtifactSource? = nil, computer: BrowserComputer? = nil, page: BrowserPage? = nil, app: Bool = false, underBar: Bool = false) {
        originalURL = url; self.session = session; self.agentID = agentID; self.artifact = artifact; self.computer = computer; self.page = page
        isApp = app
        isUnderBar = app && underBar
        retrier = PageRetrier()
        super.init(nibName: nil, bundle: nil)
        title = Self.isSynthetic(url) ? nil : BrowserPolicy.Loopback.shown(url).host
        navigationItem.largeTitleDisplayMode = .never
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// An artifact's page, which waits out its connection. An agent's dev
    /// server and a Space have their own ways.
    private var waits: Bool { artifact != nil || page?.isArtifact == true }

    private var computerName: String { session?.computerName ?? Strings.agentConnection }
    /// A bundled artifact's made-up origin, which means nothing outside.
    /// A loopback alias is not: it shows as the address it stands for.
    private static func isSynthetic(_ url: URL) -> Bool { BrowserPolicy.Loopback.shown(url).host?.hasSuffix(".invalid") == true }
    /// The host and any port, as the error page names a server: a dev
    /// server is told apart by its port. Nothing for a made-up origin.
    private static func address(_ url: URL) -> String? {
        guard !isSynthetic(url), let host = BrowserPolicy.Loopback.shown(url).host else { return nil }
        return url.port.map { "\(host):\($0)" } ?? host
    }
    /// In another screen rather than a navigation stack of its own.
    private var isEmbedded: Bool { parent != nil && !(parent is UINavigationController) }
    private var header: UIViewController { isEmbedded ? parent ?? self : self }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "browser"
        failureView.isHidden = true
        failureView.retried = { [weak self] in self?.retry() }
        progressView.faded = { [weak self] in self?.setProgress { $0.hide() } }
        backItem.accessibilityLabel = Strings.Browser.back
        backItem.accessibilityIdentifier = "browser-back"
        forwardItem.accessibilityLabel = Strings.Browser.forward
        forwardItem.accessibilityIdentifier = "browser-forward"
        reloadItem.accessibilityIdentifier = "browser-reload"
        shareItem.accessibilityLabel = Strings.Browser.share
        shareItem.accessibilityIdentifier = "browser-share"
        for child in [waiting, failureView, progressView] { view.addSubview(child) }
        retrier.retry = { [weak self] in self?.loadAgain() }
        retrier.changed = { [weak self] in self?.updateWaiting() }
        progressView.isHidden = isApp || page?.isSpace == true
        installHeader()
        if let session {
            linkWatch = session.watchHeader { [weak self] state in self?.linkChanged(state) }
        }
        open()
        if let session, let agentID, !agentID.isEmpty, artifact == nil {
            let changes = BrowserAgentCompute(client: session.client, store: session.store).changes(agentID: agentID)
            computeWatch = Task { [weak self] in
                for await change in changes {
                    guard let self else { return }
                    computeChanged(change)
                }
            }
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        retrier.appeared(in: view)
        guard sceneWatches.isEmpty, let scene = view.window?.windowScene else { return }
        // Back in front, the proxy may have lost its listener: what the page
        // asks for next, itself still showing, needs it.
        sceneWatches = [NotificationCenter.default.addObserver(forName: UIScene.willEnterForegroundNotification, object: scene, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let page = self?.page else { return }
                Task { try? await page.revive() }
            }
        }, NotificationCenter.default.addObserver(forName: UIScene.didEnterBackgroundNotification, object: scene, queue: .main) { [weak self] _ in
            // The system may take the web process each time the app is
            // away: that is never the page stopping again and again.
            MainActor.assumeIsolated { self?.reloadedAfterCrash = false }
        }]
    }

    override func didMove(toParent parent: UIViewController?) {
        super.didMove(toParent: parent)
        if isViewLoaded { installHeader() }
    }

    /// Back and forward, then reload and share, at the header's right in
    /// two glass groups; the system back button keeps the left.
    private func installHeader() {
        guard !isApp, page?.isSpace != true else { return }
        let item = header.navigationItem
        item.rightBarButtonItems = [shareItem, reloadItem, .fixedSpace(0), forwardItem, backItem]
        updateHeader()
    }

    // MARK: Loading

    /// Connects (when no page was handed in) and loads the page.
    private func open() {
        loading?.cancel()
        if waits { retrier.start() }
        setProgress { $0.begin() }
        loading = Task { [weak self] in await self?.load() }
    }

    private func load() async {
        do {
            if page == nil {
                guard let session else { throw BrowserError.unavailable }
                if let artifact {
                    // A live artifact opens where it was made, never in a workspace guessed for it; a task's is never live.
                    guard case .catalog(let id) = artifact else { throw BrowserError.unavailable }
                    page = try await BrowserPage.live(client: session.client, url: originalURL, artifactID: id)
                } else if let computer {
                    // Asked for on every open: it goes through an agent on the computer now.
                    let network = BrowserAgentNetwork(client: session.client, computerID: computer.id, agentID: computer.agentID)
                    computeWatch?.cancel()
                    computeWatch = Task { [store = session.store] in await network.follow(store) }
                    _ = try await network.current()
                    try Task.checkCancellation()
                    page = try await BrowserPage.agent(client: session.client, url: originalURL, network: network)
                } else if let agentID, !agentID.isEmpty {
                    // The agent's own network, which is where it ran the server.
                    let network = BrowserAgentNetwork(client: session.client, agentID: agentID)
                    _ = try await network.current()
                    try Task.checkCancellation()
                    let page = try await BrowserPage.agent(client: session.client, url: originalURL, network: network)
                    page.refusals.onComputeGone { [weak self] in Task { @MainActor [weak self] in self?.computeGone() } }
                    self.page = page
                } else {
                    let workspace = try await session.client.browserWorkspace()
                    try Task.checkCancellation()
                    page = try await BrowserPage.workspace(client: session.client, url: originalURL, workspaceID: workspace)
                }
            }
            try Task.checkCancellation()
            guard let page else { return }
            let web = web ?? makeWeb(page)
            load(failedURL ?? page.url, in: web)
        } catch {
            guard !Task.isCancelled, waits || !(error is CancellationError) else { return }
            fail(BrowserProblem.opening(error, link: link), url: failedURL ?? originalURL, beforeCommit: false, passes: session?.mayPass(error) ?? PageAnswer.passes(error))
        }
    }

    private func makeWeb(_ page: BrowserPage) -> WKWebView {
        let web = WKWebView(frame: view.bounds, configuration: page.configuration)
        web.accessibilityIdentifier = "browser-web"
        web.navigationDelegate = self; web.uiDelegate = self
        self.web = web
        if isApp { makeApp(web) } else { makePage(web) }
        view.insertSubview(web, at: 0)
        observations = [
            web.observe(\.estimatedProgress) { [weak self] web, _ in
                MainActor.assumeIsolated { self?.setProgress { $0.estimate(web.estimatedProgress) } }
            },
            web.observe(\.isLoading) { [weak self] web, _ in
                MainActor.assumeIsolated { self?.loadingChanged(web.isLoading) }
            },
            web.observe(\.canGoBack) { [weak self] _, _ in MainActor.assumeIsolated { self?.updateHeader() } },
            web.observe(\.canGoForward) { [weak self] _, _ in MainActor.assumeIsolated { self?.updateHeader() } },
            web.observe(\.title) { [weak self] _, _ in MainActor.assumeIsolated { self?.updateHeader() } },
            web.observe(\.url) { [weak self] _, _ in MainActor.assumeIsolated { self?.updateHeader() } },
        ]
        view.setNeedsLayout()
        return web
    }

    private func makePage(_ web: WKWebView) {
        web.allowsBackForwardNavigationGestures = true
        if page?.isSpace == true {
            web.scrollView.contentInsetAdjustmentBehavior = .never
            web.scrollView.automaticallyAdjustsScrollIndicatorInsets = false
        }
        // Until the page paints, the screen's own surface shows through:
        // no white flash in dark mode.
        web.isOpaque = false
        web.backgroundColor = UIColor(Palette.surface)
        web.scrollView.backgroundColor = UIColor(Palette.surface)
        if page?.isSpace != true { HeaderBar.edge(web.scrollView, in: header) }
    }

    /// The page is there: its ground is its own from here. WebKit lays a
    /// page that doesn't ask for the whole screen out above the home
    /// indicator, and gives the band under it the page's background only in
    /// a web view that is opaque. A Space and an app fill the screen.
    private func takeGround() {
        guard let web, showsDocument, !web.isOpaque, !isApp, page?.isSpace != true else { return }
        web.isOpaque = true
        // One of ours stays; without one WebKit keeps it the page's.
        web.scrollView.backgroundColor = nil
        // Under the header it stays ours: its words and buttons are drawn
        // for that, whatever the page's colour is.
        let head = UIView(frame: CGRect(x: -Self.beyond, y: -Self.beyond, width: web.bounds.width + Self.beyond * 2, height: Self.beyond))
        head.autoresizingMask = .flexibleWidth
        head.backgroundColor = UIColor(Palette.surface)
        head.isUserInteractionEnabled = false
        web.scrollView.insertSubview(head, at: 0)
    }

    /// Farther than a page is ever pulled past its edge.
    private static let beyond: CGFloat = 4000

    /// Only the main frame of this private Space gets numeric offsets. No
    /// script message handler or grant channel is exposed to the page.
    /// A new document needs the current values before its first script.
    func setSpaceInsets(_ insets: LayoutInsets) {
        guard let page, page.isSpace, spaceInsets != insets else { return }
        spaceInsets = insets
        let script = Self.spaceInsetScript(insets)
        let controller = page.configuration.userContentController
        controller.removeAllUserScripts()
        PageGeolocation.deny(in: controller)
        controller.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web?.evaluateJavaScript(script, completionHandler: nil)
    }

    private static func spaceInsetScript(_ insets: LayoutInsets) -> String {
        func px(_ n: CGFloat) -> String { String(Double(n.isFinite ? max(0, n) : 0)) }
        return """
        (() => {
            const detail = {top:\(px(insets.top)),right:\(px(insets.right)),bottom:\(px(insets.bottom)),left:\(px(insets.left))};
            const style = document.documentElement?.style;
            if (!style) return;
            let changed = false;
            for (const [side, value] of Object.entries(detail)) {
                const name = '--happy-inset-' + side;
                if (style.getPropertyValue(name) === value + 'px') continue;
                style.setProperty(name, value + 'px');
                changed = true;
            }
            if (changed) window.dispatchEvent(new CustomEvent('happy:insetschange', {detail}));
        })();
        """
    }

    /// Nothing of the browser's: no swipe back or forward, no link
    /// previews, and a page that stays where it is under the finger.
    private func makeApp(_ web: WKWebView) {
        view.backgroundColor = isUnderBar ? UIColor(Palette.surface) : .black
        let content = web.configuration.userContentController
        content.removeScriptMessageHandler(forName: AppPageScripts.modeMessage)
        content.add(AppPageScripts.Modes { [weak self] app in self?.appDeclared(app) }, name: AppPageScripts.modeMessage)
        content.removeScriptMessageHandler(forName: AppPageScripts.appMessage)
        content.add(AppPageScripts.Requests { [weak self] in self?.appClosed?() }, name: AppPageScripts.appMessage)
        AppPageScripts.install(in: content, close: appClose)
        web.allowsBackForwardNavigationGestures = false
        web.allowsLinkPreview = false
        web.isOpaque = false
        web.backgroundColor = view.backgroundColor
        web.scrollView.backgroundColor = view.backgroundColor
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.keyboardDismissMode = .none
        appDeclared(true)
    }

    /// A document in the app's frame said what it is: an app stays put;
    /// one that isn't (a link inside it) scrolls as a page would.
    private func appDeclared(_ app: Bool) {
        guard let scrollView = web?.scrollView else { return }
        scrollView.isScrollEnabled = !app
        scrollView.bounces = !app
        scrollView.alwaysBounceVertical = false
        scrollView.alwaysBounceHorizontal = false
        scrollView.pinchGestureRecognizer?.isEnabled = !app
    }

    private func load(_ url: URL, in web: WKWebView) {
        if waits, !retrier.isTrying { retrier.start() }
        setProgress { $0.begin() }
        pendingURL = url
        web.load(URLRequest(url: url))
    }

    private func loadingChanged(_ isLoading: Bool) {
        updateHeader()
        if isLoading { setProgress { $0.begin() }; return }
        takeGround()
        // A failure says so in its own callback, which may come just after:
        // only a load that ended without one fills the bar.
        DispatchQueue.main.async { [weak self] in
            guard let self, self.web?.isLoading == false, self.problem == nil, !self.retrier.isWaiting else { return }
            self.setProgress { $0.finish() }
        }
    }

    private func setProgress(_ change: (inout BrowserProgress) -> Void) {
        var next = progress
        change(&next)
        guard next != progress else { return }
        progress = next
        progressView.apply(next, animated: true)
        progressChanged?(next)
        if next.phase == .loading, trickling == nil {
            trickling = Task { [weak self] in
                while !Task.isCancelled {
                    try? await Task.sleep(for: .milliseconds(300))
                    guard let self, self.progress.phase == .loading, !Task.isCancelled else { break }
                    self.setProgress { $0.trickle() }
                }
                self?.trickling = nil
            }
        }
    }

    // MARK: Failing

    /// `passes`: it may pass on its own, so an artifact's page waits
    /// instead of showing the error page.
    private func fail(_ problem: BrowserProblem, url: URL?, beforeCommit: Bool, passes: Bool = false) {
        // A computer's page follows no agent: only trying again finds another way to it.
        let problem = computer != nil && problem == .computeDisconnected ? .computer(.changed) : problem
        if waits {
            if passes { return wait(for: problem, url: url) }
            retrier.end()
        }
        // Gone for its compute: the page closes until the compute is back.
        if problem == .computeDisconnected, computeWatch != nil, !compute.closed {
            computeGone(at: url)
            return
        }
        self.problem = problem
        Analytics.shared.browserLoadFailed(problem)
        failedURL = url ?? failedURL ?? originalURL
        failedBeforeCommit = beforeCommit
        setProgress { $0.hide() }
        failureView.show(problem, computer: computerName, host: failedURL.flatMap(Self.address))
        if failureView.isHidden {
            failureView.alpha = 0
            failureView.isHidden = false
            UIView.animate(withDuration: 0.2) { self.failureView.alpha = 1 }
        }
        updateHeader()
        reopenRetrying?.cancel()
        if let wait = reopenRetry.failed(problem) {
            reopenRetrying = Task { [weak self] in
                try? await Task.sleep(for: wait)
                guard let self, !Task.isCancelled else { return }
                // Try Again's load, the tries so far kept.
                let kept = reopenRetry
                retry()
                reopenRetry = kept
            }
        }
    }

    /// The address is loaded again when it is time (`retrier`), what the
    /// page shows left alone; the bar goes on meanwhile.
    private func wait(for problem: BrowserProblem, url: URL?) {
        if !counted { Analytics.shared.browserLoadFailed(problem); counted = true }
        failedURL = url ?? failedURL ?? originalURL
        // Its web process going meanwhile is no crash of the page's.
        reloadedAfterCrash = false
        setProgress { $0.begin() }
        retrier.failed()
        updateHeader()
    }

    /// The next try, in place of any still on its way. The proxy may have
    /// lost its listener while the app was away, so that is seen to first.
    /// Every third time in a row an artifact's page that never showed gets
    /// a new listener and web view, whatever may be wrong with the old.
    private func loadAgain() {
        loading?.cancel()
        let anew = waits && !showsDocument && retrier.state.rebuilds
        if anew, let web, web.backForwardList.currentItem == nil {
            observations = []
            web.navigationDelegate = nil
            web.stopLoading()
            web.removeFromSuperview()
            self.web = nil
        }
        loading = Task { [weak self] in
            if let page = self?.page {
                do { try await page.revive(anew: anew) } catch {
                    guard !Task.isCancelled else { return }
                    guard let self else { return }
                    if waits { retrier.failed() } else { fail(BrowserProblem.opening(error, link: link), url: failedURL, beforeCommit: false) }
                    return
                }
            }
            guard !Task.isCancelled, let self else { return }
            guard let web, let page else { return await load() }
            page.refusals.clear()
            load(failedURL ?? pendingURL ?? page.url, in: web)
        }
    }

    private func updateWaiting() {
        let text = waits && !showsDocument ? retrier.text : nil
        waiting.show(text)
        progressView.isHidden = isApp || page?.isSpace == true || text != nil
    }

    private func clearFailure() {
        retrier.end()
        // Tried again by hand: the compute closes it again if still gone.
        if compute.closed { compute = BrowserComputeGate(); computeProbe?.cancel() }
        reopenRetry.end(); reopenRetrying?.cancel()
        problem = nil
        failureView.isHidden = true
        page?.refusals.clear()
        updateHeader()
    }

    /// Try Again: the address that failed, not the last one that worked.
    func retry() {
        let url = failedURL
        clearFailure()
        reloadedAfterCrash = false
        guard web != nil, page != nil else { open(); return }
        failedURL = url ?? web?.url
        if waits { retrier.start() }
        loadAgain()
    }

    func linkChanged(_ state: LinkState) {
        let before = link
        link = state
        retrier.linkChanged(state)
        // The computer is back: what failed for want of it opens by itself.
        if state == .online, before != .online, problem == .computerUnreachable || problem == .noNetwork { retry() }
    }

    // MARK: Compute

    private func computeChanged(_ change: BrowserCompute) {
        computeNow = change
        switch compute.apply(change) {
        case .close?: closeForCompute()
        case .reopen?: reopenForCompute()
        case nil: break
        }
    }

    /// A tunnel was refused for the compute being gone: as its own news.
    private func computeGone(at url: URL? = nil) {
        if compute.apply(.detached) == .close { closeForCompute(at: url) }
    }

    /// The page goes, so nothing in it keeps knocking, and the error page
    /// says why; its address is kept to open again.
    private func closeForCompute(at failed: URL? = nil) {
        let url = failed ?? (problem != nil ? failedURL : web?.url ?? pendingURL)
        loading?.cancel()
        web?.stopLoading(); web?.removeFromSuperview(); web = nil; page = nil; observations = []
        fail(.computeDisconnected, url: url ?? originalURL, beforeCommit: false)
        probeCompute()
    }

    private func reopenForCompute() {
        computeProbe?.cancel()
        clearFailure()
        reloadedAfterCrash = false
        reopenRetry.reopened()
        open()
    }

    /// A compute back within its grace sends no news of having gone or
    /// come back: while it last said it was there, or said nothing, the
    /// page asks now and then whether a tunnel opens.
    private func probeCompute() {
        computeProbe?.cancel()
        guard let session, let agentID else { return }
        let network = BrowserAgentNetwork(client: session.client, agentID: agentID)
        let url = failedURL ?? originalURL
        computeProbe = Task { [weak self] in
            var delay = 3.0
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(delay))
                delay = min(delay * 2, 30)
                guard let self, !Task.isCancelled, compute.closed else { return }
                if computeNow == .detached { continue }
                if await network.answers(url), !Task.isCancelled { computeChanged(.attached) }
            }
        }
    }

    // MARK: Header

    private var canGoBack: Bool {
        // A load that failed before it began leaves the last page current:
        // back first returns to it.
        if problem != nil, failedBeforeCommit, web?.url != nil { return true }
        return web?.canGoBack == true
    }

    var takesBackSwipe: Bool { problem == nil && web?.canGoBack == true }

    private func updateHeader() {
        backItem.isEnabled = canGoBack
        forwardItem.isEnabled = problem == nil && web?.canGoForward == true
        let stops = problem == nil && (web?.isLoading == true || retrier.isWaiting && showsDocument)
        reloadItem.image = .icon(.ionicons(stops ? "close" : "refresh"), size: 22)
        reloadItem.accessibilityLabel = stops ? Strings.Browser.stop : Strings.Browser.reload
        guard !isEmbedded else { return }
        let url = problem != nil ? failedURL : web?.url ?? originalURL
        let host = url.flatMap { Self.isSynthetic($0) ? nil : BrowserPolicy.Loopback.shown($0).host }
        let pageTitle = problem == nil ? web?.title.flatMap { $0.isEmpty ? nil : $0 } : nil
        navigationItem.title = pageTitle ?? host ?? title
        navigationItem.subtitle = pageTitle != nil && host != pageTitle ? host : nil
        if let computer { navigationItem.subtitle = [computer.name ?? session?.home.computers?[computer.id], url.flatMap(Self.address)].compactMap { $0 }.joined(separator: " · ") }
    }

    func goBack() {
        if problem != nil, failedBeforeCommit, web?.url != nil { clearFailure(); return }
        clearFailure()
        web?.goBack()
    }

    func goForward() {
        clearFailure()
        web?.goForward()
    }

    func reloadOrStop() {
        guard let web else { retry(); return }
        // Covered by the wait, the button tries now; over a page, it gives up.
        if problem != nil || retrier.isWaiting && !showsDocument { retry(); return }
        if web.isLoading || retrier.isWaiting {
            retrier.end()
            loading?.cancel()
            failedURL = nil
            web.stopLoading()
            updateHeader()
            setProgress { $0.hide() }
            return
        }
        if web.url == nil { load(failedURL ?? page?.url ?? originalURL, in: web) } else { setProgress { $0.begin() }; web.reload() }
    }

    /// Long press on back or forward: the history that way, nearest first.
    private func historyMenu(forward: Bool) -> UIMenu {
        UIMenu(children: [UIDeferredMenuElement.uncached { [weak self] done in
            guard let list = self?.web?.backForwardList else { done([]); return }
            let items = forward ? list.forwardList : list.backList.reversed()
            done(items.map { item in
                let url = BrowserPolicy.Loopback.shown(item.url)
                let action = UIAction(title: item.title.flatMap { $0.isEmpty ? nil : $0 } ?? url.host ?? url.absoluteString) { [weak self] _ in
                    self?.clearFailure()
                    self?.web?.go(to: item)
                }
                action.subtitle = url.host
                return action
            })
        }])
    }

    // MARK: Share

    /// The page as it is now: where it went, or the address that failed.
    private var currentURL: URL { BrowserPolicy.Loopback.shown((problem != nil ? failedURL : nil) ?? web?.url ?? originalURL) }
    /// An artifact's page goes as the artifact's own link, which opens from
    /// anywhere (`CopyLinkItem`: the server's web address, or a share
    /// link): never the page's own origin, which only this phone serves.
    /// A task's artifact goes as its task's link.
    private var artifactLink: URL? {
        guard let artifact, let session else { return nil }
        return CopyLinkItem.link(.reference(.init(kind: artifact.isTask ? .agent : .artifact, id: artifact.id)), in: session).flatMap(URL.init(string:))
    }
    private var shareURL: URL { artifactLink ?? (artifact == nil ? currentURL : originalURL) }

    /// An artifact's files, each to share or save, after the link: what
    /// the artifact's screen offers (`ArtifactViewController`).
    var fileActions: (() -> [UIMenuElement])?

    func shareActions() -> [UIMenuElement] {
        let files = fileActions?() ?? []
        // An artifact's page: its Share… (Share's sheet with the
        // artifact's link), then its files.
        if let linked = linkActions?(), !linked.isEmpty {
            return linked + (files.isEmpty ? [] : [UIMenu(options: .displayInline, children: files)])
        }
        // A page only this phone serves has no address to give anyone.
        guard !Self.isSynthetic(shareURL) else { return files }
        // A computer's own address opens nothing outside: there it is that device's.
        let outside = computer == nil || BrowserPolicy.opensLocally(shareURL)
        var actions: [UIMenuElement] = !outside ? [] : [UIAction(title: Strings.Browser.shareLink, image: .icon(.ionicons("share-outline"), size: 20)) { [weak self] _ in self?.presentShare() }]
        let url = shareURL
        actions.append(UIAction(title: Strings.Browser.copyLink, image: .icon(.ionicons("copy-outline"), size: 20)) { _ in UIPasteboard.general.url = url })
        if outside { actions.append(UIAction(title: Strings.Browser.openInSafari, image: .icon(.ionicons("globe-outline"), size: 20)) { _ in UIApplication.shared.open(url) }) }
        if !files.isEmpty { actions.append(UIMenu(options: .displayInline, children: files)) }
        return actions
    }

    private func presentShare() {
        let controller = UIActivityViewController(activityItems: [shareURL], applicationActivities: nil)
        controller.popoverPresentationController?.sourceItem = shareItem
        present(controller, animated: true)
    }

    // MARK: Layout

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        waiting.frame = view.bounds
        let layout = BrowserLayout(size: view.bounds.size, top: view.safeAreaInsets.top, sides: LayoutInsets(view.safeAreaInsets))
        web?.frame = isUnderBar ? layout.underBar : layout.web
        // An app has no header: its page runs under nothing.
        if !isApp && page?.isSpace != true { web?.obscuredContentInsets = UIEdgeInsets(layout.obscured) }
        progressView.frame = layout.progress
        if isApp, let scrollView = web?.scrollView, !scrollView.isScrollEnabled {
            // WebKit gives the pinch back with each new page.
            scrollView.pinchGestureRecognizer?.isEnabled = false
        }
        failureView.frame = layout.failure
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        retrier.disappeared()
        for watch in sceneWatches { NotificationCenter.default.removeObserver(watch) }
        sceneWatches = []
        if isMovingFromParent || isBeingDismissed || navigationController?.isBeingDismissed == true || parent?.isMovingFromParent == true || parent?.isBeingDismissed == true {
            loading?.cancel(); trickling?.cancel(); linkWatch = nil
            computeWatch?.cancel(); computeProbe?.cancel(); reopenRetrying?.cancel()
            retrier.close()
            web?.stopLoading(); web?.removeFromSuperview(); web = nil; page = nil; observations = []
        }
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if navigation !== crashReload { reloadedAfterCrash = false }
        crashReload = nil
        if isApp, !webView.scrollView.isScrollEnabled { webView.scrollView.pinchGestureRecognizer?.isEnabled = false }
        if isApp { appLoaded?() }
        takeGround()
        finished?()
        if waits, !retrier.isWaiting { retrier.end(); counted = false }
        updateHeader()
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        // A navigation can start while WebKit still counts the last one as
        // loading, so `isLoading` never changes: the bar starts here too.
        setProgress { $0.begin() }
        // The page's own (a link in it) takes a waiting try's place.
        if waits, !retrier.isTrying { failedURL = nil; retrier.start() }
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        // A rotation may have overlapped a provisional navigation.
        if let spaceInsets { webView.evaluateJavaScript(Self.spaceInsetScript(spaceInsets), completionHandler: nil) }
        // A page arrived: whatever failed before it is behind it now.
        if problem != nil { clearFailure() }
        showsDocument = true
        if waits { retrier.arrived() }
        reopenRetry.end()
        failedURL = nil
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error, beforeCommit: true)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        // Broke off part way: what came of it isn't the page.
        if !BrowserProblem.isCancellation(error) { showsDocument = false }
        failed(error, beforeCommit: false)
    }

    private func failed(_ error: Error, beforeCommit: Bool) {
        let url = (error as NSError).userInfo[NSURLErrorFailingURLErrorKey] as? URL ?? pendingURL
        let refusal = url.flatMap { page?.refusals.last(for: $0) }
        guard let problem = BrowserProblem.navigation(error, refusal: refusal, link: link) else {
            // Stopped, or a download: over, unless the next try is to come.
            if web?.isLoading != true, !retrier.isWaiting {
                setProgress { $0.hide() }
                if waits, retrier.isTrying { retrier.end() }
            }
            return
        }
        fail(problem, url: url, beforeCommit: beforeCommit && web?.url != nil, passes: PageAnswer.passes(problem, error: error, refusal: refusal))
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        let url = webView.url ?? pendingURL ?? page?.url
        showsDocument = false
        guard !reloadedAfterCrash else { fail(.crashed, url: url, beforeCommit: false); return }
        reloadedAfterCrash = true
        if waits { retrier.start() }
        setProgress { $0.begin() }
        // What took the process while the app was away took the proxy's
        // listener as well, as a rule: a reload before it listens fails.
        loading?.cancel()
        loading = Task { [weak self] in
            do { try await self?.page?.revive() } catch {
                guard !Task.isCancelled, let self else { return }
                return fail(BrowserProblem.opening(error, link: link), url: url, beforeCommit: false, passes: PageAnswer.passes(error))
            }
            guard !Task.isCancelled, let self, let web else { return }
            crashReload = web.reload() ?? url.map { web.load(URLRequest(url: $0)) } ?? nil
        }
    }

    // The completion-handler forms, not the async ones: a load stopped while
    // its decision is pending must not leave a continuation behind.
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(policy(for: response, in: webView))
    }

    private func policy(for response: WKNavigationResponse, in webView: WKWebView) -> WKNavigationResponsePolicy {
        guard response.isForMainFrame, let http = response.response as? HTTPURLResponse else { return .allow }
        let problem = BrowserProblem.response(
            status: http.statusCode,
            proxyError: http.value(forHTTPHeaderField: "X-Happy-Proxy-Error"),
            hasBody: http.expectedContentLength != 0,
            link: link
        )
        guard let problem else {
            // Whatever a gateway says of being busy, an artifact's page isn't it.
            // A bundled page's files come from Happy alone, so its 500 is
            // Happy's; a live page's may be the site's own words.
            let live = page.map { !Self.isSynthetic($0.url) } ?? true
            let busy = live ? [408, 429, 502, 503, 504].contains(http.statusCode) : PageAnswer.passes(status: http.statusCode)
            guard waits, busy else { return .allow }
            fail(.http(status: http.statusCode), url: http.url, beforeCommit: webView.url != nil, passes: true)
            return .cancel
        }
        fail(problem, url: http.url, beforeCommit: webView.url != nil, passes: PageAnswer.passes(problem))
        return .cancel
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        decisionHandler(policy(for: action, in: webView))
    }

    private func policy(for action: WKNavigationAction, in webView: WKWebView) -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        let mainFrame = action.targetFrame?.isMainFrame != false
        // A Happy Cloud invite is never a page here: its token would be in
        // the web view's address and its history. Wherever the page was
        // going with it (a tap, a redirect, a script), the invite opens in
        // the app instead; a frame's load of one just stops.
        if let invite = CloudInviteLink(url: url) {
            if mainFrame { openCloudInvite(invite) }
            return .cancel
        }
        if BrowserPolicy.isInPage(url) { return .allow }
        if mainFrame, action.navigationType == .linkActivated,
           HappyShareLink.parse(url.absoluteString) != nil || CloudWebLink.parse(url.absoluteString) != nil {
            openHappyLink(url.absoluteString)
            return .cancel
        }
        if BrowserPolicy.route(url) == .system {
            guard mainFrame, action.navigationType == .linkActivated || webView.backForwardList.currentItem == nil else { return .cancel }
            let nothingShown = webView.backForwardList.currentItem == nil
            UIApplication.shared.open(url, options: [:]) { [weak self] opened in
                if !opened { self?.cantOpen(url, nothingShown: nothingShown) }
            }
            return .cancel
        }
        if mainFrame, let page,
           BrowserPolicy.Authority(url: BrowserPolicy.Loopback.alias(url) ?? url) != BrowserPolicy.Authority(url: page.url),
           artifact != nil || page.isSpace, action.navigationType == .linkActivated {
            openBrowser(url, session: session, agentID: agentID)
            return .cancel
        }
        // WebKit would go to the phone's own loopback: the computer's
        // opens instead, on its alias. Frames and fetches there are blocked.
        if mainFrame, let alias = BrowserPolicy.Loopback.alias(url) {
            DispatchQueue.main.async { [weak self, weak webView] in if let webView { self?.load(alias, in: webView) } }
            return .cancel
        }
        if mainFrame { pendingURL = url }
        return .allow
    }

    /// A link to an app nothing on the phone opens: the error page when it
    /// was all there was to show, else an alert over the page.
    private func cantOpen(_ url: URL, nothingShown: Bool) {
        let problem = BrowserProblem.unsupported(scheme: url.scheme ?? "")
        guard !nothingShown else { fail(problem, url: url, beforeCommit: false); return }
        let words = Strings.Browser.failure(problem, computer: computerName, host: nil)
        let alert = UIAlertController(title: words.title, message: words.message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if action.targetFrame == nil, let url = action.request.url { openBrowser(url, session: session, agentID: agentID, computer: computer, proxied: true) }
        return nil
    }
}

extension UIViewController {
    /// `proxied`: a window a page in the in-app browser opened, which stays
    /// on that page's network wherever it goes.
    func openBrowser(_ url: URL, session: Session? = nil, agentID: String? = nil, computer: BrowserComputer? = nil, proxied: Bool = false) {
        // A Happy Cloud invite opens on its invite, in the app, before any
        // browser is made for it: its token is in no web view, no history
        // and no other app.
        if let invite = CloudInviteLink(url: url) { return openCloudInvite(invite) }
        // A share link or a server's web link is a Happy link, opened in
        // the app and never in a browser.
        if HappyShareLink.parse(url.absoluteString) != nil || CloudWebLink.parse(url.absoluteString) != nil {
            return openHappyLink(url.absoluteString)
        }
        // A web page opens in Safari over the app, on the phone's network,
        // so it needs no computer to be connected; only a loopback address
        // names the agent's computer and goes through it.
        if !proxied, BrowserPolicy.opensLocally(url) { return present(SFSafariViewController(url: url), animated: true) }
        let session = session ?? browserConnection()
        guard BrowserPolicy.route(url, connected: session != nil) != .system else { UIApplication.shared.open(url); return }
        let browser = BrowserViewController(url: url, session: session, agentID: agentID, computer: computer)
        if let navigationController { navigationController.pushViewController(browser, animated: true) }
        else {
            let navigation = UINavigationController(rootViewController: browser)
            HeaderBar.apply(to: navigation.navigationBar)
            browser.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak navigation] _ in navigation?.dismiss(animated: true) })
            present(navigation, animated: true)
        }
    }

    /// Opens a link the server keeps, on the person's tap: a web page as any
    /// is, a computer's through that computer, never on the phone. `agentID`:
    /// the conversation it is in.
    func open(_ link: PlaceLink, computerName: String? = nil, session: Session, agentID: String? = nil) {
        switch link {
        case .web(let url): openBrowser(url, session: session)
        case .computer(let page):
            openBrowser(page.url, session: session, computer: BrowserComputer(id: page.computerId, name: computerName, agentID: agentID))
        case .unknown: break
        }
    }

    private func browserConnection() -> Session? {
        func findContext(_ controller: UIViewController) -> AppContext? {
            if let navigation = controller as? BrowserNavigationController { return navigation.browserContext }
            for child in controller.children { if let context = findContext(child) { return context } }
            return nil
        }
        let context = (navigationController as? BrowserNavigationController)?.browserContext
            ?? viewIfLoaded?.window?.rootViewController.flatMap(findContext)
        guard let context, let id = context.account.agentConnections.activeID else { return nil }
        return Session.session(for: id, context: context)
    }
}

/// Context is resolved when a link opens, so account switches cannot retain a
/// stale computer. This is otherwise an ordinary system navigation controller.
class BrowserNavigationController: UINavigationController {
    let browserContext: AppContext
    init(context: AppContext) { browserContext = context; super.init(nibName: nil, bundle: nil) }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    /// The screen on top's: the first screen and Happy Cloud pushed on it
    /// are held upright on a phone (`portraitOnPhone`).
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        topViewController?.supportedInterfaceOrientations ?? super.supportedInterfaceOrientations
    }
}

extension UIView {
    func openBrowserLink(_ url: URL) {
        var responder: UIResponder? = self
        while let current = responder {
            if let controller = current as? UIViewController { controller.openBrowser(url); return }
            responder = current.next
        }
    }
}

extension UIViewController {
    /// A Happy link, `happy://<instanceId>/…`, a link.happy.page share
    /// link or a Happy Cloud server's web link, opened as one from outside
    /// the app opens (`InstanceLinkRoute`): on the connection to the server
    /// it names, or not at all.
    func openHappyLink(_ text: String) {
        NotificationCenter.default.post(name: AppCoordinator.openLinkRequested, object: view.window, userInfo: ["link": text])
    }

    /// A Happy Cloud invite link met inside the app (a message, a
    /// document, a page in the app's browser), opened as one from outside
    /// the app is: on its invite, by the coordinator. The link goes there
    /// as it was read, in memory, and nowhere else.
    func openCloudInvite(_ invite: CloudInviteLink) {
        NotificationCenter.default.post(name: AppCoordinator.openLinkRequested, object: view.window, userInfo: ["invite": invite])
    }
}
#endif
