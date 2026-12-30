#if canImport(UIKit)
import HappyCore
import UIKit
import WebKit

/// The web pages of one server's widgets that have started, each for as long
/// as its widget holds its file and the session lasts: never ended for being
/// out of sight, for its card's view going, or for how many there are. One
/// that no card shows waits on a shelf in the window, its web view still in
/// a view, so it runs on and is back as it was. They are the session's, so
/// none is ever another account's.
@MainActor
final class WidgetRunningPages {
    /// A web view has one parent, so each place a widget shows has a page of its own.
    private struct Key: Hashable {
        var widgetId: String
        var digest: String
        var agentId: String?
        var spot: String
        var element: String
    }

    private var pages: [Key: WidgetRunningPage] = [:]
    /// The server's widgets as last heard; nil before that.
    private var widgets: WidgetLibrary.State?
    private var stopped = false
    private var observers: [any NSObjectProtocol] = []
    private weak var window: UIWindow?
    /// Beside the window's screen, so nothing shows of it, behind everything in it.
    private lazy var shelf: UIView = {
        let shelf = UIView(frame: CGRect(x: -20_000, y: 0, width: 1, height: 1))
        shelf.isUserInteractionEnabled = false
        shelf.accessibilityElementsHidden = true
        return shelf
    }()

    nonisolated init() {}

    var all: [WidgetRunningPage] { Array(pages.values) }

    /// The page `source` names for the card in `agentId`'s conversation, or
    /// in none; one not started yet is made where `starting`.
    func page(for source: WidgetPageSource, at agentId: String?, with drawn: WidgetPages, starting: Bool) -> WidgetRunningPage? {
        let key = Key(widgetId: source.widgetId, digest: source.digest, agentId: agentId, spot: source.spot, element: source.element)
        if let page = pages[key] {
            page.source = source
            return page
        }
        guard starting, !stopped, holds(source) else { return nil }
        watchApp()
        let page = WidgetRunningPage(source, pages: drawn, owner: self)
        pages[key] = page
        return page
    }

    /// Whether the server's widget still has the page's file.
    fileprivate func holds(_ source: WidgetPageSource) -> Bool {
        guard let widgets, widgets.loaded else { return true }
        guard let widget = widgets.widget(source.widgetId) else { return false }
        return widget.pages.keys.contains { widget.digests[$0] == source.digest }
    }

    /// The server's widgets now: a deleted one's pages end, and those whose
    /// file another took the place of, once their card has the new one.
    func follow(_ state: WidgetLibrary.State?) {
        guard let state, state.loaded, state != widgets else { return }
        widgets = state
        for page in all where state.widget(page.source.widgetId) == nil || !page.isSeen { page.settle() }
    }

    /// Every page ends: whose they were is signed out here.
    func endAll() {
        for page in all { end(page) }
    }

    /// The session is over: every page ends and none starts again.
    func stop() {
        stopped = true
        endAll()
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers = []
        shelf.removeFromSuperview()
    }

    fileprivate func end(_ page: WidgetRunningPage) {
        for (key, held) in pages where held === page { pages[key] = nil }
        page.end()
    }

    /// In the window its cards are in.
    fileprivate func seat(in window: UIWindow) { self.window = window }

    fileprivate func shelve(_ web: WKWebView) {
        guard let window else { return web.removeFromSuperview() }
        if shelf.superview !== window { window.insertSubview(shelf, at: 0) }
        guard web.superview !== shelf else { return }
        // No keyboard for a page out of reach.
        web.endEditing(true)
        web.frame.origin = .zero
        shelf.addSubview(web)
    }

    private func watchApp() {
        guard observers.isEmpty else { return }
        observers = [(UIApplication.didEnterBackgroundNotification, true), (UIApplication.willEnterForegroundNotification, false)].map { name, away in
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    for page in self?.all ?? [] { if away { page.rest() } else { page.wake() } }
                }
            }
        }
    }
}

/// A widget's `html` (RENDER.md, Web pages) running: one file from an agent,
/// which nothing here trusts. It runs in a web view and an origin of its own
/// whose store is never kept, its only network the page API of its own
/// widget, through a proxy that adds the person's token
/// (`BrowserProxy.Scope.widget`). It goes nowhere, opens no window, asks
/// nothing and has no bridge to the app; a link the person taps opens as an
/// `open` action does. It stays the same page through its widget's versions
/// and its card's changes, for as long as its file does.
@MainActor
final class WidgetRunningPage: NSObject, WKNavigationDelegate, WKUIDelegate {
    var source: WidgetPageSource
    private let client: AgentClient
    private let files: WidgetBytes
    private let styles: WidgetPageStyles
    private weak var owner: WidgetRunningPages?
    /// The card's view that shows it; nil on the shelf.
    private(set) weak var view: WidgetPageView?
    /// Those still in a window that it was taken from, to go back to.
    private let waiting = NSHashTable<WidgetPageView>.weakObjects()
    private var page: BrowserPage?
    private(set) var web: WKWebView?
    private var loading: Task<Void, Never>?
    /// It is drawn, in place of its title.
    private(set) var isShown = false
    /// Its web view is gone to a crash or couldn't load: how often in a row.
    private var failures = 0
    private var ended = false
    private let touch = LastTouch()

    fileprivate init(_ source: WidgetPageSource, pages: WidgetPages, owner: WidgetRunningPages) {
        self.source = source
        client = pages.client
        files = pages.files
        styles = pages.styles
        self.owner = owner
    }

    deinit { loading?.cancel() }

    var isSeen: Bool { view?.isSeen == true }
    var proxy: BrowserProxy? { page?.proxy }

    // MARK: Where it shows

    /// In `next`, in place of the view that showed it: a list makes a row's
    /// next view before it lets go of the last.
    func show(in next: WidgetPageView) {
        guard !ended, let window = next.window else { return }
        if view !== next {
            let last = view
            view = next
            waiting.remove(next)
            if let last { last.attach(nil); waiting.add(last) }
            next.attach(self)
        }
        owner?.seat(in: window)
        place()
        if next.isSeen, web == nil { load() }
    }

    /// `last` left its window.
    func leave(_ last: WidgetPageView) {
        guard view === last else { return }
        view = nil
        last.attach(nil)
        settle()
        guard !ended else { return }
        if let back = waiting.allObjects.first(where: { $0.window != nil && $0.source.isSamePage(source) }) { show(in: back) } else { place() }
    }

    /// It ends if its widget no longer has it.
    func settle() {
        if owner?.holds(source) == false { owner?.end(self) }
    }

    /// Its view is out of sight: one its widget no longer has needn't wait for it to go.
    func unseen() { settle() }

    private func place() {
        guard let web else { return }
        guard let view, view.window != nil else { owner?.shelve(web); return }
        if web.superview !== view { view.addSubview(web) }
        fit()
    }

    /// The view's size; the last one stands until that has any.
    func fit() {
        guard let web, let view, web.superview === view, !view.bounds.isEmpty, web.frame != view.bounds else { return }
        web.frame = view.bounds
    }

    // MARK: Its life

    /// Gone for good, and its way to the server with it.
    fileprivate func end() {
        guard !ended else { return }
        ended = true
        loading?.cancel()
        loading = nil
        drop()
        let view = view
        self.view = nil
        view?.attach(nil)
    }

    private func drop() {
        web?.navigationDelegate = nil
        web?.uiDelegate = nil
        web?.stopLoading()
        web?.removeFromSuperview()
        web = nil
        isShown = false
        if let proxy = page?.proxy { Task { await proxy.stop() } }
        page = nil
    }

    /// The app went to the background: nothing plays on there.
    fileprivate func rest() { web?.pauseAllMediaPlayback(completionHandler: nil) }

    /// The app is back: the system may have taken its proxy's listener meanwhile.
    fileprivate func wake() {
        guard let page else { return }
        Task { try? await page.revive() }
    }

    // MARK: Loading

    private func load() {
        guard loading == nil, web == nil, !ended else { return }
        loading = Task { [weak self] in
            while !Task.isCancelled {
                if let failures = self?.failures, failures > 0 { try? await Task.sleep(for: WidgetTexts.wait(failures)) }
                // Off screen it waits to be seen again.
                guard !Task.isCancelled, let self, isSeen else { break }
                if await draw() { break }
                failures += 1
            }
            guard !Task.isCancelled else { return }
            self?.loading = nil
        }
    }

    private func draw() async -> Bool {
        let source = source
        guard let file = await files.read(source.widgetId, index: source.index, digest: source.digest),
              let styles = await styles(styles),
              let page = try? await BrowserPage.widget(client: client, id: source.widgetId, document: WidgetPageStyles.document(file, styles: styles)),
              !Task.isCancelled, !ended else { return false }
        show(page)
        return true
    }

    /// The styles its widget names; the newest held where those can't be had
    /// now. A server that names none has none.
    private func styles(_ styles: WidgetPageStyles) async -> String? {
        guard let hash = source.style else { return "" }
        if case .text(let text) = await styles.read(hash) { return text }
        // Its widget was read again, and names others now.
        if let next = source.style, next != hash, case .text(let text) = await styles.read(next) { return text }
        guard let newest = await styles.newest() else { return nil }
        await styles.pursue(source.style ?? hash)
        return newest
    }

    private func show(_ page: BrowserPage) {
        let configuration = page.configuration
        // WebRTC goes by no policy and no proxy, and a frame's first empty
        // document, which no user script reaches, would give it back to the
        // page. Lockdown Mode has none anywhere. A page goes without
        // WebAssembly, WebGL, Web Audio and FileReader too.
        configuration.defaultWebpagePreferences.isLockdownModeEnabled = true
        configuration.allowsInlineMediaPlayback = true
        configuration.allowsPictureInPictureMediaPlayback = false
        configuration.allowsAirPlayForMediaPlayback = false
        configuration.dataDetectorTypes = []
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.userContentController.addUserScript(WKUserScript(source: Self.sealed, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        let size = view.map(\.bounds.size) ?? .zero
        let web = WKWebView(frame: CGRect(origin: .zero, size: size), configuration: configuration)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isOpaque = false
        web.backgroundColor = .clear
        web.underPageBackgroundColor = .clear
        web.allowsLinkPreview = false
        web.allowsBackForwardNavigationGestures = false
        web.scrollView.backgroundColor = .clear
        web.scrollView.isScrollEnabled = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.pinchGestureRecognizer?.isEnabled = false
        web.accessibilityLabel = source.title
        web.alpha = 0
        web.addGestureRecognizer(touch)
        self.page = page
        self.web = web
        place()
        web.load(URLRequest(url: page.url))
    }

    /// The page's own window has no peer connection even without Lockdown Mode.
    private static let sealed = """
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate', 'RTCSessionDescription', 'WebTransport'])
      try { Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false }); } catch {}
    """

    private func drawn() {
        guard let web, !isShown else { return }
        isShown = true
        failures = 0
        web.alpha = 1
        view?.changed()
    }

    /// The system ended its process, or it couldn't load: it starts again in
    /// its place, at once where it is seen, else when it next is, so a
    /// process ended for memory isn't asked back into the same shortage.
    private func lost() {
        drop()
        view?.changed()
        failures += 1
        if isSeen { load() }
    }

    // MARK: What it may do

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.scrollView.pinchGestureRecognizer?.isEnabled = false
        drawn()
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        // One still waiting on its data shows what it has.
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self, weak webView] in
            guard let self, let webView, web === webView else { return }
            drawn()
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { if webView === web { drawn() } }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if webView === web, !isShown { lost() }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { if webView === web { lost() } }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        decisionHandler(goes(action) ? .allow : .cancel)
    }

    private func goes(_ action: WKNavigationAction) -> Bool {
        guard let url = action.request.url, let own = page?.url, action.targetFrame?.isMainFrame != false else { return false }
        // The page itself, once; then only places within it.
        if !isShown, web?.backForwardList.currentItem == nil, url == own, action.navigationType == .other, action.targetFrame != nil { return !action.shouldPerformDownload }
        if url.fragment != nil, action.targetFrame != nil, url.absoluteString.prefix(while: { $0 != "#" }) == own.absoluteString { return true }
        // A script can click a link too: only a finger's opens.
        if action.navigationType == .linkActivated, touch.isRecent, GenUIMessage.opens(url.absoluteString) {
            touch.spend()
            view?.open(.open(url.absoluteString))
        }
        return false
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.isForMainFrame && response.response.url == page?.url && response.canShowMIMEType ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void) { completionHandler() }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void) { completionHandler(false) }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (String?) -> Void) { completionHandler(nil) }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) { completionHandler(nil) }
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) { decisionHandler(.deny) }
    func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) { decisionHandler(.deny) }
}

/// When a finger or a pointer was last on the page. It takes no touch from it.
@MainActor
private final class LastTouch: UIGestureRecognizer, UIGestureRecognizerDelegate {
    private var at: CFTimeInterval = 0
    private var down = false

    init() {
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesEnded = false
        delegate = self
    }

    /// WebKit can take a second to say which link a tap was on.
    var isRecent: Bool { down || CACurrentMediaTime() - at < 3 }
    /// One tap opens one link.
    func spend() { at = 0; down = false }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) { down = true }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lift() }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lift() }
    private func lift() {
        at = CACurrentMediaTime()
        down = false
        state = .failed
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
}
#endif
