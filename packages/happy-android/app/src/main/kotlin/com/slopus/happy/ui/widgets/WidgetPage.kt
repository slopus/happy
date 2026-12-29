package com.slopus.happy.ui.widgets

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.view.MotionEvent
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
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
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
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.withNightMode
import com.slopus.happy.widgets.Widget
import com.slopus.happy.widgets.WidgetTexts
import java.io.ByteArrayInputStream
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.mapLatest

/** What a server's widgets need to draw their web pages: whom their page API asks, and the base styles. */
class WidgetPages(val client: AgentClient, val styles: WidgetTexts)

/** What a hold on a page asks of what it stands in (home's menu for the widget); null holds select text, as a page's do. */
val LocalWidgetHold = staticCompositionLocalOf<(() -> Unit)?> { null }

/**
 * The web page [file] of [widget], in the box it is given (happy-cluster's
 * RENDER.md, Web pages); [title] on the placeholder until it draws, and where
 * it can't. The page is untrusted: it runs in a WebView and a profile of its
 * own, on an origin only [BrowserProxy] answers ([BrowserProxy.Scope.Widget]),
 * and reaches the widget's page API there and nothing else. A link the person
 * taps goes to [onOpen]; it navigates nowhere by itself.
 *
 * It is drawn once for its digest: neither a new version that keeps the file
 * nor new base styles load it again. It is paused off screen and gone with
 * what it stands in. Another theme draws it anew, as a WebView's is fixed.
 */
@Composable
fun WidgetPage(widget: Widget, file: String, title: String, host: WidgetHost, onOpen: (String) -> Unit) {
    val digest = widget.pages[file]
    val pages = host.pages
    if (digest == null || pages == null || !WidgetPageView.supported) return HtmlPlaceholder(title)
    key(digest) {
        val html = pageHtml(widget, file, digest, host, pages)
        if (html == null) HtmlPlaceholder(title) else key(HappyTheme.colors.dark) { Page(widget.id, html, title, pages.client, onOpen) }
    }
}

/** The file under the base styles, once both are here. */
@OptIn(ExperimentalCoroutinesApi::class)
@Composable
private fun pageHtml(widget: Widget, file: String, digest: String, host: WidgetHost, pages: WidgetPages): ByteArray? {
    val now by rememberUpdatedState(widget)
    // Asks until it has them, for the next page, also where this one was drawn with older ones.
    LaunchedEffect(pages, widget.pageStyle) { widget.pageStyle?.let { pages.styles.text(it) } }
    return produceState<ByteArray?>(null, host) {
        if (value != null) return@produceState
        var wait = 1_000L
        var bytes: ByteArray?
        while (true) {
            // Another version may have it elsewhere.
            bytes = now.mediaPath(now.pages.entries.firstOrNull { it.value == digest }?.key ?: file)?.let { host.load(it, digest) }
            if (bytes != null) break
            delay(wait)
            wait = (wait * 2).coerceAtMost(30_000)
        }
        val styles = snapshotFlow { now.pageStyle }.mapLatest { hash -> hash?.let { pages.styles.textOrNewest(it) }.orEmpty() }.first()
        value = WidgetBridge.html(styles, bytes)
    }.value
}

@Composable
private fun Page(id: String, html: ByteArray, title: String, client: AgentClient, onOpen: (String) -> Unit) {
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    var onScreen by remember { mutableStateOf(false) }
    val visible = onScreen && lifecycle.isAtLeast(Lifecycle.State.STARTED)
    var wanted by remember { mutableStateOf(false) }
    if (visible) wanted = true
    val open by rememberUpdatedState(onOpen)
    val hold by rememberUpdatedState(LocalWidgetHold.current)
    val dark = HappyTheme.colors.dark
    var session by remember { mutableStateOf<Pair<BrowserProxy.Page, String>?>(null) }
    if (wanted) LaunchedEffect(Unit) {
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
        var acquired = false
        try {
            // Applied before the page loads: its origin is nowhere else.
            acquired = WebViewProxyOverride.acquire(Browser.proxy.port, widget = true)
            if (acquired) session = opened to origin
            awaitCancellation()
        } finally {
            session = null
            opened.close()
            if (acquired) WebViewProxyOverride.release(widget = true)
        }
    }
    // One that failed or whose renderer stopped is made again, a few times.
    var attempt by remember { mutableIntStateOf(0) }
    var failed by remember { mutableStateOf(false) }
    var drawn by remember(attempt) { mutableStateOf(false) }
    LaunchedEffect(failed) {
        if (!failed || attempt == ATTEMPTS) return@LaunchedEffect
        delay(1_000L shl attempt)
        // The proxy may have had to listen again, on another port.
        runCatching { Browser.proxy.port }.getOrNull()?.let { WebViewProxyOverride.follow(it, stopped = false) }
        attempt++
        failed = false
    }
    Box(Modifier.fillMaxSize().onVisibilityChanged(minFractionVisible = 0f) { onScreen = it }) {
        val (proxied, origin) = session ?: (null to "")
        if (proxied != null && !failed) key(attempt) {
            var web by remember { mutableStateOf<WebView?>(null) }
            DisposableEffect(web, visible) {
                if (visible) web?.onResume() else web?.onPause()
                onDispose {}
            }
            AndroidView(
                factory = { context ->
                    WidgetPageView(context.withNightMode(dark), origin, proxied.username to proxied.password, { open(it) }, { hold }, { drawn = true }) { failed = true }
                        .also { web = it; it.loadUrl(origin + WidgetBridge.PAGE) }
                },
                onRelease = WidgetPageView::release,
                modifier = Modifier.fillMaxSize().testTag(WidgetTags.PAGE_VIEW),
            )
        }
        if (!drawn || failed) HtmlPlaceholder(title)
    }
}

private const val ATTEMPTS = 3
private const val OPEN_RETRY_MILLIS = 5_000L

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
    private val onOpen: (String) -> Unit,
    private val hold: () -> (() -> Unit)?,
    private val onDrawn: () -> Unit,
    private val onFailed: () -> Unit,
) : WebView(context) {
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
        setOnLongClickListener { hold()?.let { it(); true } ?: false }
        webViewClient = Client()
        webChromeClient = Chrome()
    }

    fun release() {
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
            if (request.isForMainFrame && request.hasGesture() && !DeepLinks.offerCloudInvite(url)) onOpen(url)
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) { broken = false }

        override fun onPageCommitVisible(view: WebView, url: String?) {
            if (broken) return
            WebViewCompat.postVisualStateCallback(view, 0) { if (!broken) onDrawn() }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) = fail(request, "${error.description}")

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) = fail(request, "HTTP ${response.statusCode}")

        private fun fail(request: WebResourceRequest, why: String) {
            if (!request.isForMainFrame) return
            android.util.Log.w("Widgets", "Couldn't draw a widget's page: $why")
            broken = true
            onFailed()
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            onFailed()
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
