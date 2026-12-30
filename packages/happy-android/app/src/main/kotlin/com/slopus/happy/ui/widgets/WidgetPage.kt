package com.slopus.happy.ui.widgets

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.HttpAuthHandler
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onVisibilityChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.browser.Browser
import com.slopus.happy.browser.BrowserPolicy
import com.slopus.happy.browser.BrowserProxy
import com.slopus.happy.browser.WidgetBridge
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.browser.WebViewProfiles
import com.slopus.happy.ui.browser.WebViewProxyOverride
import com.slopus.happy.ui.genui.HtmlPlaceholder
import com.slopus.happy.widgets.Widget
import java.io.ByteArrayInputStream
import java.io.IOException
import java.util.UUID
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

/** What a hold on a page asks of what it stands in (home's menu for the widget); null holds select text, as a page's do. */
val LocalWidgetHold = staticCompositionLocalOf<(() -> Unit)?> { null }

/** Whether cards here are pictures of ones that stand elsewhere, as a carried one is: their pages stay where they are, and a still of each shows. */
val LocalPageStills = staticCompositionLocalOf { false }

/**
 * The web page [file] of [widget], in the box it is given (happy-cluster's
 * RENDER.md, Web pages); [title] on the placeholder until it draws, and where
 * it can't. The page is untrusted: it runs in a WebView and a profile of its
 * own, on an origin only [BrowserProxy] answers ([BrowserProxy.Scope.Widget]),
 * and reaches the widget's page API there and nothing else. A link the person
 * taps goes to [onOpen]; it navigates nowhere by itself.
 *
 * It starts when first on screen, and from then on it is [WidgetPages]', not
 * this box's: this only borrows it while composed. [spot] is where the card
 * stands, one page running for each, and [twins] counts the card's own.
 */
@Composable
fun WidgetPage(widget: Widget, file: String, title: String, host: WidgetHost, spot: String, twins: PageTwins, onOpen: (String) -> Unit) {
    val digest = widget.pages[file]
    val pages = host.pages
    if (digest == null || pages == null || !pages.supported) return HtmlPlaceholder(title)
    // Asks until it has them, for the next page, also where this one was drawn with older ones.
    LaunchedEffect(pages, widget.pageStyle) { widget.pageStyle?.let { pages.styles.text(it) } }
    key(pages, widget.id, digest, spot) {
        val twin = remember { twins.take(digest) }
        DisposableEffect(Unit) { onDispose { twins.leave(digest, twin) } }
        if (LocalPageStills.current) {
            val still = remember { pages.running(WidgetPages.Key(widget.id, digest, spot, twin))?.still() }
            if (still == null) HtmlPlaceholder(title) else Image(still, null, Modifier.fillMaxSize(), Alignment.TopStart, ContentScale.None)
        } else {
            val page = remember { pages.page(WidgetPages.Key(widget.id, digest, spot, twin)) }
            if (page == null) HtmlPlaceholder(title) else Page(page, title, onOpen)
        }
    }
}

/** Which of a card's pages of the same file each one is, so that two of them are two. */
@Stable
class PageTwins {
    private val taken = HashSet<Pair<String, Int>>()
    internal fun take(digest: String): Int = generateSequence(0) { it + 1 }.first { taken.add(digest to it) }
    internal fun leave(digest: String, twin: Int) { taken -= digest to twin }
}

@Composable
private fun Page(page: WidgetPages.Kept, title: String, onOpen: (String) -> Unit) {
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    var onScreen by remember { mutableStateOf(false) }
    if (onScreen && lifecycle.isAtLeast(Lifecycle.State.STARTED)) LaunchedEffect(page) { page.start() }
    val hold = LocalWidgetHold.current
    Box(Modifier.fillMaxSize().onVisibilityChanged(minFractionVisible = 0f) { onScreen = it }) {
        AndroidView(
            factory = { PageSlot(it, page::enter, page::leave) },
            update = { it.onOpen = onOpen; it.hold = hold },
            modifier = Modifier.fillMaxSize().testTag(WidgetTags.PAGE_VIEW),
        )
        if (!page.drawn) HtmlPlaceholder(title)
    }
}

/** The app's own way to run a page: a WebView of its own over a route of its own through [Browser.proxy]. */
internal object WebPageEngine : PageEngine {
    private const val OPEN_RETRY_MILLIS = 5_000L

    override val supported: Boolean get() = WidgetPageView.supported

    private class Route(val page: BrowserProxy.Page, val origin: String) : PageEngine.Route {
        override fun shut() = page.close()
        override fun release() {
            page.close()
            WebViewProxyOverride.release(widget = true)
        }
    }

    override suspend fun route(client: AgentClient, id: String, html: ByteArray): PageEngine.Route? {
        val origin = "http://w${UUID.randomUUID().toString().replace("-", "")}.${WebViewProxyOverride.WIDGET_ORIGINS}"
        val scope = BrowserProxy.Scope.Widget(client, checkNotNull(BrowserPolicy.Authority.of(origin)), id, html)
        // No listener can be had (out of descriptors, say): its title stands until one can.
        var opened: BrowserProxy.Page? = null
        while (opened == null) {
            opened = try {
                Browser.proxy.open(scope, isolated = true)
            } catch (_: IOException) {
                delay(OPEN_RETRY_MILLIS)
                null
            }
        }
        // Applied before the page loads: its origin is nowhere else.
        val acquired = try {
            WebViewProxyOverride.acquire(Browser.proxy.port, widget = true)
        } catch (e: Throwable) {
            opened.close()
            throw e
        }
        if (acquired) return Route(opened, origin)
        opened.close()
        return null
    }

    override suspend fun check() {
        // The proxy may have had to listen again, on another port.
        runCatching { Browser.proxy.port }.getOrNull()?.let { WebViewProxyOverride.follow(it, stopped = false) }
    }

    override fun view(context: Context, route: PageEngine.Route, events: PageEngine.Events): PageEngine.Drawing =
        WidgetPageView(context, (route as Route).origin, route.page.username to route.page.password, events)
}

/**
 * One widget page's WebView, which holds it to its origin by this app's own
 * means, whatever policy the page came with: every request elsewhere is
 * answered here, or refused by the policy it is served under
 * ([WidgetBridge]) where a WebView doesn't ask, its [origin] is only the
 * app's proxy, and nothing it asks of the app (a dialog, a window, a download, a
 * permission) is given. No interface of the app's is in it.
 */
@SuppressLint("ViewConstructor", "SetJavaScriptEnabled")
private class WidgetPageView(
    context: Context,
    private val origin: String,
    private val credentials: Pair<String, String>,
    private val events: PageEngine.Events,
) : WebView(context), PageEngine.Drawing {
    init {
        // Before anything else touches it: the profile is fixed at first use.
        WebViewProfiles.assign(this)
        WebViewCompat.getProfile(this).cookieManager.setAcceptCookie(false)
        setBackgroundColor(Color.Transparent.toArgb())
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        isVerticalScrollBarEnabled = false
        isHorizontalScrollBarEnabled = false
        overScrollMode = OVER_SCROLL_NEVER
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = false
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.cacheMode = WebSettings.LOAD_NO_CACHE
        settings.setGeolocationEnabled(false)
        settings.setSupportZoom(false)
        // A window it opens is a navigation of its own, which goes nowhere (below).
        settings.setSupportMultipleWindows(false)
        settings.javaScriptCanOpenWindowsAutomatically = false
        WebViewCompat.addDocumentStartJavaScript(this, WidgetBridge.START, setOf("*"))
        setOnLongClickListener { events.hold()?.let { it(); true } ?: false }
        webViewClient = Client()
        webChromeClient = Chrome()
    }

    override val view: View get() = this
    override fun load() = loadUrl(origin + WidgetBridge.PAGE)
    override fun run(running: Boolean) = if (running) onResume() else onPause()

    /** What a new WebView would have read from its context, which is another now; the page hears of a theme through `prefers-color-scheme`. */
    override fun contextChanged(dark: Boolean, onKept: (Boolean) -> Unit) {
        val configuration = resources.configuration
        dispatchConfigurationChanged(configuration)
        settings.textZoom = (configuration.fontScale * 100).roundToInt()
        // A WebView reads its theme only as it applies its settings, which it does for one that changed.
        val size = settings.defaultFixedFontSize
        settings.defaultFixedFontSize = size + 1
        settings.defaultFixedFontSize = size
        postDelayed({ if (!released) evaluateJavascript("matchMedia('(prefers-color-scheme: dark)').matches") { onKept(it == "$dark") } }, THEME_MILLIS)
    }

    private var released = false

    override fun release() {
        released = true
        stopLoading()
        val profile = WebViewProfiles.of(this)
        destroy()
        profile?.let(WebViewProfiles::delete)
    }

    /** A drag scrolls what the page stands in, unless it starts on something of the page's that scrolls or takes drags itself. */
    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            touch = event.downTime
            val (x, y) = resources.displayMetrics.density.let { event.x / it to event.y / it }
            evaluateJavascript("($TAKES_DRAGS)($x,$y)") { if (it == "true" && touch == event.downTime) parent?.requestDisallowInterceptTouchEvent(true) }
        } else if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) {
            touch = 0
        }
        return super.onTouchEvent(event)
    }

    private var touch = 0L

    private inner class Client : WebViewClient() {
        private var answered = 0
        private var broken = false

        override fun onReceivedHttpAuthRequest(view: WebView, handler: HttpAuthHandler, host: String?, realm: String?) {
            if (realm == "Happy" && host?.substringBefore(':') == BrowserProxy.LOOPBACK.hostAddress && answered++ < 8) handler.proceed(credentials.first, credentials.second)
            else handler.cancel()
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (BrowserPolicy.isInPage(url.toString()) || "${url.scheme}://${url.authority}" == origin) return null
            return WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            if (request.isForMainFrame && request.hasGesture() && !DeepLinks.offerCloudInvite(url)) events.open(url)
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) { broken = false }

        override fun onPageCommitVisible(view: WebView, url: String?) {
            if (broken) return
            WebViewCompat.postVisualStateCallback(view, 0) { if (!broken) events.drawn() }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) = fail(request, "${error.description}")

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) = fail(request, "HTTP ${response.statusCode}")

        private fun fail(request: WebResourceRequest, why: String) {
            if (!request.isForMainFrame) return
            android.util.Log.w("Widgets", "Couldn't draw a widget's page: $why")
            broken = true
            events.failed(gone = false)
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            android.util.Log.w("Widgets", "A widget's page lost its renderer (${if (detail.didCrash()) "crashed" else "killed by the system"})")
            events.failed(gone = true)
            return true
        }
    }

    /** Every dialog is dismissed unseen; what else a page may ask is refused where nothing answers. */
    private class Chrome : WebChromeClient() {
        private fun refuse(result: JsResult): Boolean {
            result.cancel()
            return true
        }

        override fun onJsAlert(view: WebView, url: String?, message: String?, result: JsResult) = refuse(result)
        override fun onJsConfirm(view: WebView, url: String?, message: String?, result: JsResult) = refuse(result)
        override fun onJsPrompt(view: WebView, url: String?, message: String?, defaultValue: String?, result: JsPromptResult) = refuse(result)
        override fun onJsBeforeUnload(view: WebView, url: String?, message: String?, result: JsResult) = refuse(result)
    }

    companion object {
        /** How long a page has to take another theme up before it is drawn anew. */
        private const val THEME_MILLIS = 500L

        /** Whether this phone's WebView can hold a page to all of it; an older one shows the title. */
        val supported: Boolean by lazy {
            WebViewProfiles.supported && WebViewProxyOverride.takesWidgets &&
                listOf(WebViewFeature.DOCUMENT_START_SCRIPT, WebViewFeature.VISUAL_STATE_CALLBACK).all { WebViewFeature.isFeatureSupported(it) }
        }

        /** Whether what is at a point, or anything around it, scrolls or says `touch-action: none`. */
        private const val TAKES_DRAGS = """(x, y) => {
  for (let e = document.elementFromPoint(x, y); e; e = e.parentElement) {
    const s = getComputedStyle(e);
    if (s.touchAction === 'none') return true;
    if (/auto|scroll/.test(s.overflowY) && e.scrollHeight > e.clientHeight) return true;
    if (/auto|scroll/.test(s.overflowX) && e.scrollWidth > e.clientWidth) return true;
  }
  return false;
}"""
    }
}
