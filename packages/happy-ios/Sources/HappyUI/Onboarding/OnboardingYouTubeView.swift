#if canImport(UIKit)
import HappyCore
import UIKit
import WebKit

/// A YouTube video under the agent's words (onboarding-chat-v2-spec.md §6):
/// YouTube's own embedded player, inline in a recording's tile, with all of
/// YouTube's branding (its title, channel, red play button and logo) and
/// nothing of ours over it. Its thumbnail stands in the same box, in the
/// app's own tile (`ChatMediaView`, cropped to fill), until the player has
/// loaded. Play goes to the system's full-screen player (`playsinline=0`).
/// YouTube's own links (its logo, its title) open in the app's browser
/// sheet (`onBrowse`), never outside the app. An error the player reports
/// (embedding turned off, the video removed) or a page that doesn't load
/// hands over to a link row (`onFail`). Nothing plays YouTube's stream
/// outside its player.
final class OnboardingYouTubeView: UIView, WKNavigationDelegate, WKUIDelegate {
    let video: OnboardingYouTube
    var onBrowse: ((URL) -> Void)?
    var onFail: (() -> Void)?
    /// The person played it, the first time only.
    var onPlay: (() -> Void)?
    private var played = false

    /// The page the player sits in, as a site embeds it: YouTube asks an
    /// embed for its page's origin (a page without one gets error 153).
    static let origin = URL(string: "https://happy.engineering/")!

    private let web: WKWebView
    private let placeholder = ChatMediaView()
    private var failed = false

    init(_ video: OnboardingYouTube, title: String?, media: OnboardingChatMedia?) {
        self.video = video
        let configuration = WKWebViewConfiguration()
        // Play opens the system's full-screen player, which turns with the phone.
        configuration.allowsInlineMediaPlayback = false
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.preferences.isElementFullscreenEnabled = true
        configuration.websiteDataStore = .nonPersistent()
        let messages = WKUserContentController()
        configuration.userContentController = messages
        PageGeolocation.deny(in: messages)
        web = WKWebView(frame: .zero, configuration: configuration)
        super.init(frame: .zero)
        messages.add(YouTubeMessages(self), name: "youtube")
        clipsToBounds = true
        layer.cornerRadius = ChatMediaView.radius
        layer.cornerCurve = .continuous
        backgroundColor = .black
        web.isOpaque = false
        web.backgroundColor = .black
        web.scrollView.backgroundColor = .black
        web.scrollView.isScrollEnabled = false
        web.scrollView.bounces = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.navigationDelegate = self
        web.uiDelegate = self
        web.alpha = 0
        addSubview(web)
        accessibilityValue = "loading"
        if let media {
            placeholder.apply(media.media(OnboardingChatImage(.url(video.thumbnail)), label: title ?? Strings.media(isVideo: true, name: "YouTube"), covers: true))
        }
        placeholder.isUserInteractionEnabled = false
        addSubview(placeholder)
        web.loadHTMLString(Self.page(video), baseURL: Self.origin)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        web.setLayoutFrame(bounds)
        placeholder.setLayoutFrame(bounds)
    }

    /// YouTube's embed (`OnboardingYouTube.embed`) and its iframe API, which
    /// says when the player is ready and when it can't play.
    private static func page(_ video: OnboardingYouTube) -> String {
        let source = video.embed.absoluteString + "&enablejsapi=1&origin=" + origin.absoluteString.dropLast()
        return """
        <!doctype html><html><head>
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
        <meta name="referrer" content="strict-origin-when-cross-origin">
        <style>html,body{margin:0;padding:0;height:100%;background:#000;overflow:hidden}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}</style>
        </head><body>
        <iframe id="player" src="\(source)" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen
          referrerpolicy="strict-origin-when-cross-origin" onload="post('loaded')"></iframe>
        <script>
        function post(m) { window.webkit.messageHandlers.youtube.postMessage(m) }
        function onYouTubeIframeAPIReady() {
          new YT.Player('player', { events: { onReady: function () { post('ready') }, onError: function (e) { post('error:' + e.data) },
            onStateChange: function (e) { if (e.data === 1) post('playing') } } })
        }
        </script>
        <script src="https://www.youtube.com/iframe_api"></script>
        </body></html>
        """
    }

    fileprivate func received(_ message: String) {
        if message == "loaded" || message == "ready" {
            reveal()
        } else if message.hasPrefix("error") {
            fail()
        } else if message == "playing", !played {
            played = true
            onPlay?()
        }
    }

    /// The player in, its thumbnail out.
    private func reveal() {
        guard web.alpha == 0 else { return }
        accessibilityValue = "ready"
        let change = { self.web.alpha = 1; self.placeholder.alpha = 0 }
        guard window != nil, !UIAccessibility.isReduceMotionEnabled else { return change() }
        UIView.animate(withDuration: 0.25, animations: change)
    }

    private func fail() {
        guard !failed else { return }
        failed = true
        onFail?()
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        // Our own page, and whatever the player loads inside it.
        if action.targetFrame?.isMainFrame == false || url == Self.origin || url?.scheme == "about" {
            if action.navigationType == .linkActivated, let url, url.scheme == "https" {
                decisionHandler(.cancel)
                return browse(url)
            }
            return decisionHandler(.allow)
        }
        // Anything else that would take the page over (YouTube's logo, its title) opens in the sheet.
        decisionHandler(.cancel)
        if let url, url.scheme == "https" { browse(url) }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) { fail() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) { fail() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.loadHTMLString(Self.page(video), baseURL: Self.origin) }

    // MARK: WKUIDelegate

    /// A link the player opens in a new window (its logo, its title, "Watch on YouTube").
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, url.scheme == "https" { browse(url) }
        return nil
    }

    private func browse(_ url: URL) { onBrowse?(url) }
}

/// The page's messages, without the web view's content controller keeping the view alive.
private final class YouTubeMessages: NSObject, WKScriptMessageHandler {
    weak var view: OnboardingYouTubeView?
    init(_ view: OnboardingYouTubeView) { self.view = view }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let text = message.body as? String else { return }
        MainActor.assumeIsolated { view?.received(text) }
    }
}
#endif
