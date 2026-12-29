#if canImport(UIKit)
import HappyCore
import UIKit
import WebKit

/// What a server's widgets' web pages are drawn with.
struct WidgetPages: Sendable {
    let client: AgentClient
    let files: WidgetBytes
    let styles: WidgetPageStyles
}

/// A web page of a widget's: which, and how it is reached.
struct WidgetPageSource {
    var widgetId: String
    var index: Int
    var digest: String
    var title: String
    /// The styles it is drawn with, as its widget names them now.
    var style: String?
}

/// A widget's `html` (RENDER.md, Web pages): one file from an agent, which
/// nothing here trusts. It runs in a web view and an origin of its own whose
/// store is never kept, its only network the page API of its own widget,
/// through a proxy that adds the person's token (`BrowserProxy.Scope.widget`).
/// It goes nowhere, opens no window, asks nothing and has no bridge to the
/// app; a link the person taps opens as an `open` action does. Until it is
/// drawn, or where it can't be, its box is its title on the tinted ground.
/// It is held while it can't be seen, and stays the same page through its
/// widget's versions and its card's changes, for as long as its file does.
@MainActor
final class WidgetPageView: UIView, Seeable, WKNavigationDelegate, WKUIDelegate {
    private(set) var source: WidgetPageSource
    /// What reads it, once it is in a window that has one.
    private let pages: () -> WidgetPages?
    private let open: (GenUIAction) -> Void
    private let label = UILabel()
    private var page: BrowserPage?
    private(set) var web: WKWebView?
    private var loading: Task<Void, Never>?
    private var isSeen = false
    /// It is drawn, in place of its title.
    private(set) var isShown = false
    /// Its web view is gone to a crash or couldn't load: how often in a row.
    private var failures = 0
    private let touch = LastTouch()

    init(_ source: WidgetPageSource, title: NSAttributedString, pages: @escaping () -> WidgetPages?, open: @escaping (GenUIAction) -> Void) {
        self.source = source
        self.pages = pages
        self.open = open
        super.init(frame: .zero)
        backgroundColor = UIColor(GenUITone.neutral.fill)
        clipsToBounds = true
        label.attributedText = title
        label.textAlignment = .center
        label.numberOfLines = 1
        addSubview(label)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { loading?.cancel() }

    /// The same file under a newer widget: a page drawn already keeps its styles.
    func update(_ source: WidgetPageSource) { self.source = source }

    override func layoutSubviews() {
        super.layoutSubviews()
        label.frame = bounds.insetBy(dx: 12, dy: 0)
        web?.frame = bounds
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        SeenWatch.shared.look(at: self)
    }

    func seen(_ seen: Bool) {
        isSeen = seen
        if seen {
            if let web { attach(web) } else { load() }
        } else {
            // Out of any window WebKit holds its timers, frames and scripts' animation.
            web?.pauseAllMediaPlayback(completionHandler: nil)
            web?.removeFromSuperview()
        }
    }

    private func attach(_ web: WKWebView) {
        web.frame = bounds
        addSubview(web)
    }

    // MARK: Loading

    private func load() {
        guard loading == nil, web == nil, let pages = pages() else { return }
        loading = Task { [weak self] in
            while !Task.isCancelled {
                if let failures = self?.failures, failures > 0 { try? await Task.sleep(for: WidgetTexts.wait(failures)) }
                // Off screen it waits to be seen again.
                guard !Task.isCancelled, let self, isSeen else { break }
                if await draw(pages) { break }
                failures += 1
            }
            self?.loading = nil
        }
    }

    private func draw(_ pages: WidgetPages) async -> Bool {
        let source = source
        guard let file = await pages.files.read(source.widgetId, index: source.index, digest: source.digest),
              let styles = await styles(pages.styles),
              let page = try? await BrowserPage.widget(client: pages.client, id: source.widgetId, document: WidgetPageStyles.document(file, styles: styles)),
              !Task.isCancelled else { return false }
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
        let web = WKWebView(frame: bounds, configuration: configuration)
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
        if isSeen { attach(web) }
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
        label.isHidden = true
        backgroundColor = nil
    }

    private func lost() {
        web?.removeFromSuperview()
        web = nil
        page = nil
        isShown = false
        label.isHidden = false
        backgroundColor = UIColor(GenUITone.neutral.fill)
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
            open(.open(url.absoluteString))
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
