package com.slopus.happy.ui.browser

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.View
import android.view.ViewGroup
import android.webkit.HttpAuthHandler
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.viewinterop.AndroidView
import androidx.webkit.ProfileStore
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.slopus.happy.R
import com.slopus.happy.ui.components.ConnectionWait
import com.slopus.happy.ui.components.StartedEffect
import com.slopus.happy.ui.tablet.HoldsSidewaysDrags
import com.slopus.happy.spaces.visibleRetryDelay
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.browser.Browser
import com.slopus.happy.browser.BrowserCompute
import com.slopus.happy.browser.BrowserLink
import com.slopus.happy.browser.BrowserPolicy
import com.slopus.happy.browser.BrowserProblem
import com.slopus.happy.browser.BrowserProgress
import com.slopus.happy.browser.BrowserProxy
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.PageBackHandler
import com.slopus.happy.ui.components.pageStarted
import com.slopus.happy.ui.components.themedWebView
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import java.io.IOException
import java.util.UUID
import java.util.concurrent.Executor

object BrowserTags {
    const val BROWSER = "browser"
    const val WEB = "browser.web"
    const val PROGRESS = "browser.progress"
    const val ERROR = "browser.error"
    const val WAITING = "browser.waiting"
    const val ERROR_TITLE = "browser.error.title"
    const val ERROR_MESSAGE = "browser.error.message"
    const val RETRY = "browser.retry"
    const val BACK = "browser.back"
    const val FORWARD = "browser.forward"
    const val RELOAD = "browser.reload"
    const val SHARE = "browser.share"
    const val HISTORY_ITEM = "browser.history.item"
}

/**
 * One page to show: [url], reached through [scope] (iOS's `BrowserPage`).
 * [artifactId] marks an artifact's page: its origin is synthetic, sharing
 * shares the artifact's tag, and a link to another origin opens a browser of its own.
 */
@Stable
class BrowserPage(val url: String, val scope: BrowserProxy.Scope, val artifactId: String? = null) {
    /** A bundled artifact's own origin, which exists only inside this app. */
    val synthetic: Boolean get() = artifactId != null && (runCatching { Uri.parse(url).host }.getOrNull()?.endsWith(".invalid") == true)

    companion object {
        /**
         * A bundled artifact's page on an origin of its own (iOS's
         * `BrowserPage.artifact`): `http://a<uuid>.happy-artifact.invalid/<entry>`,
         * which only the proxy answers, from the version's files and the artifact's API.
         */
        fun artifact(scopeFor: (BrowserPolicy.Authority) -> BrowserProxy.Scope, id: String, entry: String): BrowserPage {
            val host = "a" + UUID.randomUUID().toString().replace("-", "") + ".happy-artifact.invalid"
            val path = entry.split('/').joinToString("/") { Uri.encode(it) }
            val url = "http://$host/$path"
            val authority = BrowserPolicy.Authority.of(url) ?: error("synthetic origin")
            return BrowserPage(url, scopeFor(authority), id)
        }
    }
}

/**
 * An agent's page following its compute (Happy Cloud): the compute as it
 * [changes] ([com.slopus.happy.browser.browserAgentCompute]), and whether a
 * tunnel to an address [answers] now, which a page closed for its compute
 * asks while the compute last said it was there.
 */
class BrowserComputeWatch(val changes: Flow<BrowserCompute>, val answers: suspend (url: String) -> Boolean)

/**
 * A WebView profile per browser page (androidx.webkit `MULTI_PROFILE`): its
 * own cookies, storage, cache and network context, so its proxy credential
 * is its page's alone, as iOS gives each page a nonpersistent data store.
 * Deleted with the page's WebView; one that couldn't be (still in use, the
 * process killed) goes at the next [assign]. Without profiles, pages share
 * the default profile and the proxy's shared credential. Main thread only.
 */
internal object WebViewProfiles {
    private const val PREFIX = "browser-"
    private var swept = false

    val supported: Boolean get() = runCatching { WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) }.getOrDefault(false)

    /** Puts [view], new and untouched, in a profile of its own. */
    fun assign(view: WebView) {
        val store = ProfileStore.getInstance()
        if (!swept) {
            swept = true
            store.allProfileNames.filter { it.startsWith(PREFIX) }.forEach { name -> runCatching { store.deleteProfile(name) } }
        }
        val name = PREFIX + UUID.randomUUID().toString().replace("-", "")
        store.getOrCreateProfile(name)
        WebViewCompat.setProfile(view, name)
    }

    /** [view]'s own profile, if it has one. */
    fun of(view: WebView): String? = if (!supported) null else runCatching { WebViewCompat.getProfile(view).name }.getOrNull()?.takeIf { it.startsWith(PREFIX) }

    fun delete(name: String) {
        if (!runCatching { ProfileStore.getInstance().deleteProfile(name) }.getOrDefault(false)) swept = false
    }
}

/**
 * Points every WebView of the app at [BrowserProxy] while any page is open
 * (`ProxyController` is app-wide), with no exclusions, not even localhost:
 * the computer's localhost is the one a page means. While only widgets'
 * pages are open, which may stand beside anything for as long as the app is
 * used, it takes their made-up origins alone, and leaves the app's other
 * WebViews the phone's network. Cleared when the last page goes. Main thread only.
 */
internal object WebViewProxyOverride {
    private var users = 0
    /** Of them, widgets' pages. */
    private var widgets = 0
    private var onlyWidgets = false
    private var port = -1
    private var applied: CompletableDeferred<Boolean>? = null
    private val direct = Executor { it.run() }

    /** Every widget page's origin is a name of its own under this one, which exists only inside the app. */
    const val WIDGET_ORIGINS = "happy-widget.invalid"

    val supported: Boolean get() = runCatching { WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE) }.getOrDefault(false)

    /** Whether it can take widgets' origins alone. */
    val takesWidgets: Boolean get() = supported && runCatching { WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE_REVERSE_BYPASS) }.getOrDefault(false)

    /** Applies the override for [port], a [widget]'s page or any other; false when this WebView can't, and then nothing is to be released. */
    suspend fun acquire(port: Int, widget: Boolean = false): Boolean {
        if (if (widget) !takesWidgets else !supported) return false
        users++
        if (widget) widgets++
        try {
            return apply(port)
        } catch (e: CancellationException) {
            release(widget)
            throw e
        }
    }

    /** The override for what is open now: the one that stands, unless it is [again] to be said anew. */
    private suspend fun apply(port: Int, again: Boolean = false): Boolean {
        val narrow = users == widgets
        applied?.let { if (!again && this.port == port && onlyWidgets == narrow) return it.await() }
        return set(port, narrow).await()
    }

    private fun set(port: Int, narrow: Boolean): CompletableDeferred<Boolean> {
        val done = CompletableDeferred<Boolean>()
        applied = done
        this.port = port
        onlyWidgets = narrow
        val builder = ProxyConfig.Builder().addProxyRule("${BrowserProxy.LOOPBACK.hostAddress}:$port")
        // Reversed, the bypass rules name what goes through the proxy.
        if (narrow) builder.setReverseBypassEnabled(true).addBypassRule("*.$WIDGET_ORIGINS")
        else runCatching { builder.removeImplicitRules() }
        ProxyController.getInstance().setProxyOverride(builder.build(), direct) { done.complete(true) }
        return done
    }

    /** The listener is on [port] now: the override of the pages already open follows it, said again if [stopped] is what WebView found it. */
    suspend fun follow(port: Int, stopped: Boolean) {
        if (users > 0 && (stopped || this.port != port)) apply(port, again = true)
    }

    fun release(widget: Boolean = false) {
        users = (users - 1).coerceAtLeast(0)
        if (widget) widgets = (widgets - 1).coerceAtLeast(0)
        if (users > 0) {
            if (users == widgets && !onlyWidgets) set(port, narrow = true)
            return
        }
        port = -1
        applied = null
        runCatching { ProxyController.getInstance().clearProxyOverride(direct) {} }
    }
}


/**
 * The in-app browser's page (iOS's `BrowserViewController`, 34aa464e1): a
 * page that reaches everything through the computer, never the phone's
 * network. It fills its place, the loading bar ([BrowserProgressBar]) on
 * its top edge. Nothing of the app's sits between the page and its
 * touches or its frames: no pull to reload (a page that never scrolls, a
 * map, a sheet, would lose every downward drag to it), no glass over it
 * ([com.slopus.happy.ui.artifacts.PlaceScaffold]'s `solid`) and no swipe
 * back from inside ([HoldsSidewaysDrags]): a map's pan stays the map's. A page that doesn't open is
 * covered by the error page ([BrowserFailurePage]), whose Try Again loads
 * the address that failed; with no way to route it (no connection, a
 * WebView without proxy support) no page is made at all. Its buttons are
 * [BrowserControls] over the same [state], in whichever bar holds them.
 *
 * Not built yet: Telegram's minimised mini
 * app. Swiped down, the page would fold to a strip over the conversation's
 * composer, its WebView alive, and open again as it was; until then a page
 * closed is gone, its profile with it.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun BrowserView(
    state: BrowserState,
    prepare: suspend () -> BrowserPage,
    computer: String,
    modifier: Modifier = Modifier,
    /** The agent connection's link, so a page that failed for want of it opens again when it is back. */
    agentStatus: AgentLinkStatus? = null,
    /** A page to open on a screen of its own: a link from an artifact's page to another origin, or a new window. */
    onOpenElsewhere: (String) -> Unit = {},
    /**
     * An artifact's share link (`https://link.happy.page/#1/<instanceId>/artifacts/<id>`,
     * [com.slopus.happy.agent.HappyShareLinks]), what sharing a bundled
     * artifact's page shares and copies; null where its server has no
     * instance id, and then neither is offered.
     */
    artifactLink: (artifactId: String) -> String? = { null },
    /**
     * The page runs as an app ([BrowserAppMode]): edge to edge, never
     * pulled to reload, and back is its host's, never the page's history.
     */
    app: BrowserAppMode? = null,
    /** An agent's page: closed while its compute is gone, opened again when it is back. */
    compute: BrowserComputeWatch? = null,
    /** A Space fills its own window with only its host's Back button. */
    spaceInsets: SpaceInsets? = null,
    /**
     * An artifact's page: it never ends on the error page for its
     * connection. It waits, saying so, and tries again for as long as it
     * shows ([KeepsTrying]).
     */
    persistent: Boolean = false,
) {
    val embedded = app == null && spaceInsets == null
    // A page's sideways drags are its own: the shell's swipe back never takes them.
    HoldsSidewaysDrags()
    val recoveringSpace = spaceInsets != null && SpaceLoadRecovery(state, spaceInsets)
    state.artifactLink = artifactLink
    state.persistent = persistent
    if (persistent) KeepsTrying(state) { stopped ->
        // No page's listener yet: opening one is what the try does.
        val port = runCatching { Browser.proxy.port }.getOrNull()
        if (port != null) WebViewProxyOverride.follow(port, stopped)
    }
    val colors = HappyTheme.colors
    var pageSession by remember { mutableStateOf<BrowserProxy.Page?>(null) }
    var unsupported by remember { mutableStateOf(false) }
    val unsupportedText = stringResource(R.string.browser_unsupported)
    val elsewhere by rememberUpdatedState(onOpenElsewhere)
    val device = remember { BrowserDevice() }
    BrowserDeviceHost(device)
    val link = BrowserLink.of(agentStatus, rememberNetworkAvailable())
    LaunchedEffect(link) { state.linkChanged(link) }
    // A load that waits on a network the phone hasn't got would only time out a minute later.
    val waitsOnNoNetwork = link == BrowserLink.NoNetwork && state.progress.phase == BrowserProgress.Phase.Loading
    LaunchedEffect(waitsOnNoNetwork) {
        if (!waitsOnNoNetwork) return@LaunchedEffect
        delay(BrowserState.OFFLINE_GRACE_MILLIS)
        state.offline()
    }

    LaunchedEffect(compute) {
        state.followsCompute = compute != null
        compute?.changes?.collect { state.computeChanged(it) }
    }
    // A compute back within its grace sends no news of having gone or come back: while it last said it was there, or said nothing, ask now and then.
    LaunchedEffect(state.computeClosed) {
        val watch = compute ?: return@LaunchedEffect
        var wait = BrowserSpec.COMPUTE_PROBE_FIRST_MILLIS
        while (state.computeClosed) {
            delay(wait)
            wait = (wait * 2).coerceAtMost(BrowserSpec.COMPUTE_PROBE_MAX_MILLIS)
            if (state.computeNow == BrowserCompute.Detached) continue
            val url = state.failedUrl ?: continue
            if (watch.answers(url) && state.computeClosed) state.computeChanged(BrowserCompute.Attached)
        }
    }

    // Opened again for its compute while its server is still starting: tried again a few times, then left to Try Again.
    LaunchedEffect(state.reopenRetryMillis) {
        delay(state.reopenRetryMillis ?: return@LaunchedEffect)
        state.retryAfterReopen()
    }

    LaunchedEffect(state.attempt) {
        if (state.page != null) {
            if (unsupported) state.fail(BrowserProblem.Other(unsupportedText), null)
            return@LaunchedEffect
        }
        // The connect is part of the load: the bar starts now.
        state.begin()
        state.page = try {
            prepare()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            state.fail(BrowserProblem.opening(e, state.link), null)
            null
        }
    }
    val shown = state.page
    // A server whose edge refuses tunnels (edge SSO): no page can load through it; say why instead.
    val noTunnels = stringResource(R.string.browser_tunnels_blocked)
    LaunchedEffect(shown) {
        // A bundled artifact's page needs no tunnel: only what it takes from the web goes without.
        if (shown?.scope is BrowserProxy.Scope.Artifact) return@LaunchedEffect
        shown?.scope?.client?.tunnelsBlocked?.collect { blocked ->
            state.blocked = blocked
            if (blocked) state.fail(BrowserProblem.Other(noTunnels), null)
        }
    }
    LaunchedEffect(shown, state.reopens) {
        shown ?: return@LaunchedEffect
        // A profile of its own where WebView has them: its own cookies, storage and proxy credential.
        // Keep viewer credentials and storage separate between live and preview. Insets can also
        // be applied on commit and finish when document-start scripting is unavailable.
        // One computer's localhost must not show what another's kept for the same address.
        val computer = (shown.scope as? BrowserProxy.Scope.Web)?.computer == true
        if ((shown.scope is BrowserProxy.Scope.Space && spaceInsets == null) || ((computer || shown.scope is BrowserProxy.Scope.Space) && !WebViewProfiles.supported)) {
            unsupported = true
            state.fail(BrowserProblem.Other(unsupportedText), null)
            return@LaunchedEffect
        }
        val opened = try {
            Browser.proxy.open(shown.scope, isolated = WebViewProfiles.supported)
        } catch (_: IOException) {
            state.fail(BrowserProblem.ProxyStopped, null)
            return@LaunchedEffect
        }
        var acquired = false
        try {
            // Applied before the page loads: nothing may go direct, even once.
            acquired = WebViewProxyOverride.acquire(Browser.proxy.port)
            if (acquired) {
                state.refusals = opened.refusals
                if (compute != null) {
                    // Told on the proxy's thread: closed here, on the main one.
                    val gone = Channel<Unit>(Channel.CONFLATED)
                    opened.refusals.onComputeGone { gone.trySend(Unit) }
                    launch { for (refused in gone) state.computeGone() }
                }
                pageSession = opened
            } else {
                unsupported = true
                state.fail(BrowserProblem.Other(unsupportedText), null)
            }
            awaitCancellation()
        } finally {
            pageSession = null
            opened.refusals.onComputeGone(null)
            state.refusals = null
            opened.close()
            if (acquired) WebViewProxyOverride.release()
            if (shown.synthetic) {
                val origin = Uri.parse(shown.url).let { "${it.scheme}://${it.host}" }
                runCatching { WebStorage.getInstance().deleteOrigin(origin) }
            }
        }
    }
    LaunchedEffect(state.progress.phase == BrowserProgress.Phase.Loading) {
        if (state.progress.phase != BrowserProgress.Phase.Loading) return@LaunchedEffect
        while (true) {
            delay(BrowserProgress.TRICKLE_MILLIS)
            state.trickle()
        }
    }

    val started = pageStarted()
    DisposableEffect(pageSession, state.generation, started) {
        val view = state.web
        if (started) view?.onResume() else view?.onPause()
        onDispose { view?.onPause() }
    }

    PageBackHandler(enabled = embedded && state.takesBack && started) { state.goBack() }

    // The WebView is see-through: WebView takes its background only once, so what is under the page is drawn here.
    Box(modifier.fillMaxSize().background(if (state.bare) Color.White else colors.surface).testTag(BrowserTags.BROWSER)) {
        val session = pageSession
        if (shown != null && session != null) {
            // A page opened again has credentials of its own, which its WebView takes only once.
            key(state.generation, session) {
                AndroidView(
                    factory = { ctx ->
                        // Before anything else touches it: the profile is fixed at first use.
                        val web = themedWebView(ctx, Color.Transparent, colors.dark) { if (session.isolated) WebViewProfiles.assign(this) }.apply {
                            settings.javaScriptEnabled = true
                            settings.domStorageEnabled = true
                            settings.allowFileAccess = false
                            settings.allowContentAccess = false
                            // New windows become screens of their own (onCreateWindow).
                            settings.setSupportMultipleWindows(true)
                            webChromeClient = BrowserChromeClient(state, device) { elsewhere(it) }
                            webViewClient = BrowserClient(
                                page = shown,
                                state = state,
                                credentials = if (session.isolated) session.username to session.password else Browser.proxy.webUsername to Browser.proxy.webPassword,
                                onElsewhere = { elsewhere(it) },
                                app = app,
                                spaceInsets = spaceInsets,
                            )
                            app?.prepare(this, shown.url)
                            if (shown.scope is BrowserProxy.Scope.Space) spaceInsets?.prepare(this, shown.url)
                        }
                        // Matching its parent, never wrapping its content: WebView gives a page whose height wraps no viewport, so vh, svh and dvh are 0.
                        web.layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                        state.web = web
                        state.load(state.opening() ?: shown.url, web)
                        web
                    },
                    onRelease = { view ->
                        view.stopLoading()
                        val profile = WebViewProfiles.of(view)
                        if (state.web === view) state.web = null
                        app?.released(view)
                        spaceInsets?.released(view)
                        view.destroy()
                        profile?.let(WebViewProfiles::delete)
                    },
                    modifier = Modifier.fillMaxSize().then(if (embedded) Modifier.windowInsetsPadding(WindowInsets.navigationBars) else Modifier).testTag(BrowserTags.WEB),
                )
            }
        }
        val problem = state.problem
        val failure = remember { arrayOf<BrowserProblem?>(null) }
        if (problem != null && state.awaiting == null) failure[0] = problem
        AnimatedVisibility(
            visible = problem != null && state.awaiting == null,
            enter = fadeIn(tween(BrowserSpec.FAILURE_FADE_MILLIS)),
            exit = ExitTransition.None,
        ) {
            failure[0]?.let {
                if (spaceInsets != null) {
                    Box(Modifier.fillMaxSize().background(colors.surface), contentAlignment = Alignment.Center) {
                        com.slopus.happy.ui.artifacts.PlaceMessage(stringResource(if (recoveringSpace) R.string.spaces_retrying else R.string.spaces_unavailable))
                    }
                } else BrowserFailurePage(
                    problem = it,
                    computer = computer,
                    host = BrowserState.address(state.failedUrl),
                    onRetry = state::retry,
                    modifier = Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.navigationBars),
                )
            }
        }
        if (state.awaiting != null) {
            // Over WebView's own error document, and its touches.
            ConnectionWait(
                waiting = true,
                offline = link == BrowserLink.NoNetwork,
                modifier = Modifier.background(colors.surface).pointerInput(Unit) {}.testTag(BrowserTags.WAITING),
            )
        } else if (spaceInsets == null) BrowserProgressBar(state.progress, onFaded = state::faded, modifier = Modifier.align(Alignment.TopStart))
        state.cantOpen?.let { refused ->
            val (title, message) = browserProblemWords(refused, computer, null)
            HappyAlert(Alert(title, message, listOf(AlertButton(stringResource(R.string.common_ok)))), onDismiss = { state.cantOpen = null })
        }
    }
}

/**
 * An awaiting page's tries, one at a time as they fall due, only while the
 * page is started: on screen, the app in front, the screen on. [reconnect]
 * comes before each, told whether the app's proxy was what failed.
 */
@Composable
internal fun KeepsTrying(state: BrowserState, reconnect: suspend (proxyStopped: Boolean) -> Unit) {
    StartedEffect(state) {
        state.shown()
        try {
            coroutineScope {
                launch {
                    snapshotFlow { state.unanswered }.collectLatest { load ->
                        load ?: return@collectLatest
                        delay(BrowserState.SLOW_MILLIS)
                        state.slow()
                        delay(state.patience - BrowserState.SLOW_MILLIS)
                        state.overdue()
                    }
                }
                snapshotFlow { state.nextTry }.collectLatest { next ->
                    next ?: return@collectLatest
                    delay(next.millis)
                    reconnect(state.awaiting == BrowserProblem.ProxyStopped)
                    state.tryAgain()
                }
            }
        } finally {
            state.hidden()
        }
    }
}

/** An entry that immediately navigates away is not proof that the broken secondary page recovered. */
internal class SpaceRecoveryBudget {
    private var entryFailures by mutableIntStateOf(0)
    private var secondaryFailures by mutableIntStateOf(0)

    // An identical failure may arrive again before Compose draws the intervening load.
    val attempts get() = entryFailures + secondaryFailures

    fun nextDelay(secondary: Boolean): Long? = when {
        !secondary -> visibleRetryDelay(entryFailures)
        secondaryFailures < 2 -> visibleRetryDelay(secondaryFailures)
        else -> null
    }

    fun retried(secondary: Boolean) {
        if (secondary) secondaryFailures++ else entryFailures++
    }

    /** The caller cancels this wait on navigation, another failure, or leaving the foreground. */
    suspend fun loaded() {
        entryFailures = 0
        if (secondaryFailures == 0) return
        delay(10_000)
        secondaryFailures = 0
    }
}

/** Retry only while the exact failed document is current. Never replay an SDK request. */
@Composable
private fun SpaceLoadRecovery(state: BrowserState, insets: SpaceInsets): Boolean {
    val budget = remember(state) { SpaceRecoveryBudget() }
    val problem = state.problem
    val address = state.failedUrl
    val generation = state.generation
    val view = state.web
    val entry = state.page?.url
    val secondary = address != null && entry != null && address != entry
    val wait = if (problem?.recoverSpaceDocument(address, entry) == true) budget.nextDelay(secondary) else null
    StartedEffect(state, problem, address, generation, view, state.loading, entry, state.currentUrl, budget.attempts) {
        if (problem == null && !state.loading && view != null) budget.loaded()
        if (problem is BrowserProblem.Http && problem.status in setOf(401, 403, 404, 410) && address == entry) {
            insets.documentRefused(problem.status)
            return@StartedEffect
        }
        if (wait == null) return@StartedEffect
        delay(wait)
        if (state.web === view && state.problem == problem && state.failedUrl == address && state.generation == generation &&
            state.page?.url == entry && !state.loading) {
            budget.retried(secondary)
            state.retry()
        }
    }
    return wait != null
}

/** A missing secondary page is recoverable via the known entry. An unavailable entry is terminal. */
internal fun BrowserProblem.recoverSpaceDocument(address: String?, entry: String?): Boolean =
    retrySpaceDocument() || (this is BrowserProblem.Http && entry != null && address != null && address != entry)

internal fun BrowserProblem.retrySpaceDocument() = when (this) {
    is BrowserProblem.Http -> status in 500..599 || status == 408 || status == 429
    BrowserProblem.NoNetwork, BrowserProblem.ComputerUnreachable, BrowserProblem.ServerNotResponding,
    BrowserProblem.TimedOut, BrowserProblem.HostNotFound -> true
    else -> false
}

/** Whether the phone has a network at all (iOS's `LinkState.waitingForNetwork`, inverted), following changes. */
@Composable
internal fun rememberNetworkAvailable(): Boolean {
    val context = LocalContext.current
    val manager = remember(context) { context.getSystemService(ConnectivityManager::class.java) }
    fun reaches(capabilities: NetworkCapabilities?) = capabilities != null &&
        capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    var available by remember(manager) {
        mutableStateOf(manager == null || runCatching { reaches(manager.getNetworkCapabilities(manager.activeNetwork)) }.getOrDefault(true))
    }
    DisposableEffect(manager) {
        // A network that is up but reaches nothing (the radio on, no data) is no network.
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                available = reaches(capabilities)
            }

            override fun onLost(network: Network) {
                available = false
            }
        }
        val registered = manager != null && runCatching { manager.registerDefaultNetworkCallback(callback, Handler(Looper.getMainLooper())) }.isSuccess
        onDispose { if (registered) runCatching { manager?.unregisterNetworkCallback(callback) } }
    }
    return available
}

/** [url] as the bar shows it: `https://` and a lone trailing slash dropped; plain `http://` kept, so it shows. */
fun displayUrl(url: String): String = url.removePrefix("https://").let { if (it.count { c -> c == '/' } == 1 && it.endsWith("/")) it.dropLast(1) else it }

/**
 * Hands [url] to whatever on the phone opens it (a `mailto:`, `tel:`, or
 * the outside browser on request); false when nothing does. A Happy Agent
 * URL ([HappyUrls]) never leaves the app: it is the app's own to open, or nothing's.
 * Nor does a Happy Cloud invite, which opens its invite screen: its token
 * goes to no other app.
 */
internal fun openOutside(context: Context, url: String): Boolean = if (DeepLinks.offerCloudInvite(url) || com.slopus.happy.agent.HappyUrls.owns(url)) true else try {
    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    true
} catch (_: ActivityNotFoundException) {
    false
} catch (_: SecurityException) {
    false
}

/**
 * The page's client: the proxy's challenge answered with the page's
 * [credentials] (its own in a profile of its own, else the WebViews' shared
 * one) and nothing else's; a scheme that isn't web handed to the system on
 * a tap; on an artifact's page, a tapped link to another origin opened in a
 * browser of its own, as iOS does; and every load's start, end and failure
 * told to [state]. A Happy URL tapped on an artifact's page opens in the app,
 * and a link.happy.page share link tapped on any page does too.
 */
private class BrowserClient(
    private val page: BrowserPage,
    private val state: BrowserState,
    private val credentials: Pair<String, String>,
    private val onElsewhere: (String) -> Unit,
    private val app: BrowserAppMode? = null,
    private val spaceInsets: SpaceInsets? = null,
) : WebViewClient() {
    private var answered = 0
    private var answeredLoad = 0

    override fun onReceivedHttpAuthRequest(view: WebView, handler: HttpAuthHandler, host: String?, realm: String?) {
        val loopback = host == "127.0.0.1" || host == "localhost" || host?.startsWith("127.0.0.1:") == true
        // The bound is on one load's: a page that waits a day out may load, and be asked, any number of times.
        if (answeredLoad != state.loads) {
            answeredLoad = state.loads
            answered = 0
        }
        if (loopback && realm == "Happy" && answered < 8) {
            answered++
            handler.proceed(credentials.first, credentials.second)
        } else {
            handler.cancel()
        }
    }

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val url = request.url.toString()
        if (BrowserPolicy.isInPage(url)) return false
        // A Happy Cloud invite is never loaded here, in any frame: its token stays out of the page, its history and its
        // storage. Followed in the page itself (a tap, a redirect, or all there was to show), it opens its invite screen.
        if (cloudInviteNavigation(url) { request.isForMainFrame && (request.hasGesture() || request.isRedirect || view.copyBackForwardList().size == 0) }) return true
        // A share link tapped on any page opens in the app as the Happy URL it carries (desktop 5a4c075c).
        if (request.isForMainFrame && com.slopus.happy.agent.HappyShareLinks.parse(url) != null) {
            if (request.hasGesture()) onElsewhere(url)
            return true
        }
        // So does a Happy Cloud server's web app link to what it holds, from any page but that web app's own.
        if (request.isForMainFrame && com.slopus.happy.agent.CloudWebLinks.parse(url) != null &&
            BrowserPolicy.Authority.of(url) != BrowserPolicy.Authority.of(page.url)
        ) {
            if (request.hasGesture()) onElsewhere(url)
            return true
        }
        // A Happy URL followed in an artifact's page opens in the app (desktop 1ff04853, c6e1caad);
        // a scripted navigation to one, or one on any other page, opens nothing.
        if (com.slopus.happy.agent.HappyUrls.owns(url)) {
            if (page.artifactId != null && request.hasGesture()) onElsewhere(url)
            return true
        }
        if (BrowserPolicy.route(url) == BrowserPolicy.Route.System) {
            val nothingShown = view.copyBackForwardList().size == 0
            if (request.isForMainFrame && (request.hasGesture() || nothingShown) && !openOutside(view.context, url)) {
                // A link to an app nothing opens: the error page when it was all there was to show, else asked over the page.
                val problem = BrowserProblem.Unsupported(request.url.scheme.orEmpty())
                if (nothingShown) state.fail(problem, url) else state.cantOpen = problem
            }
            return true
        }
        if (page.artifactId != null && request.isForMainFrame && request.hasGesture() &&
            BrowserPolicy.Authority.of(url) != BrowserPolicy.Authority.of(page.url)
        ) {
            onElsewhere(url)
            return true
        }
        return false
    }

    override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) = state.started(url)

    /** Once the page's first frame is up: what shows under it ([ground]). */
    override fun onPageCommitVisible(view: WebView, url: String?) {
        if (state.web === view) state.drawn()
        app?.loaded(view)
        spaceInsets?.loaded(view)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.VISUAL_STATE_CALLBACK)) {
            WebViewCompat.postVisualStateCallback(view, 0) { ground(view) }
        } else {
            ground(view)
        }
    }

    override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) = state.navigation()

    override fun onPageFinished(view: WebView, url: String?) {
        app?.loaded(view)
        spaceInsets?.loaded(view)
        state.finished()
        ground(view)
    }

    /**
     * What shows under the page ([BrowserState.bare]). Until it has drawn,
     * the theme's colour, never WebView's white. A page that paints its own
     * background, or takes a dark one from `color-scheme`, covers it either
     * way; one with neither was made on white, so it gets white, as in any
     * browser. Only a page done loading is judged ([BARE_PAGE] says null
     * before): one still waiting for its styles reads as bare, and the
     * ground swapped white and dark under it with each answer.
     */
    private fun ground(view: WebView) {
        view.evaluateJavascript(BARE_PAGE) { bare -> if (state.web === view && bare != "null") state.bare = bare == "true" }
    }

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
        if (request.isForMainFrame && (spaceInsets == null || state.web === view)) state.failed(error.errorCode, error.description?.toString().orEmpty(), request.url.toString())
    }

    /**
     * An error status for the page itself. Its body can't be read here; as
     * Telegram's BotWebViewContainer (onReceivedHttpError) reads it, a
     * response with no type has nothing to show, and neither has one whose
     * length is 0.
     */
    override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
        if (!request.isForMainFrame) return
        val headers = response.responseHeaders.orEmpty().mapKeys { it.key.lowercase() }
        if (spaceInsets != null) {
            // Do not treat a daemon's JSON or HTML error as a successfully loaded Space.
            if (state.web === view) state.fail(BrowserProblem.Http(response.statusCode), request.url.toString())
            return
        }
        val hasBody = !response.mimeType.isNullOrEmpty() && headers["content-length"]?.trim() != "0"
        state.answered(response.statusCode, headers["x-happy-proxy-error"], hasBody, response.reasonPhrase, request.url.toString())
    }

    /**
     * The renderer stopped. Telegram's BotWebViewContainer (onRenderProcessGone)
     * keeps the app alive by answering true; the dead WebView is replaced by
     * a new one, quietly once, as iOS reloads once.
     */
    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        if (state.web === view) state.crashed()
        return true
    }
}

/**
 * The page's chrome client: progress and title to [state], and a window
 * the page opens from a tap ([onWindow]) as a browser screen of its own, as
 * iOS's `createWebViewWith` pushes one. WebView needs a WebView to put the
 * window in; as Telegram's BotWebViewContainer (onCreateWindow) does, a
 * throwaway one takes its first navigation's address and loads nothing.
 */
private class BrowserChromeClient(private val state: BrowserState, private val device: BrowserDevice, private val onWindow: (String) -> Unit) : WebChromeClient() {
    override fun onProgressChanged(view: WebView, newProgress: Int) = state.estimate(newProgress / 100f)

    override fun onReceivedTitle(view: WebView, title: String?) = state.title(title)

    override fun onShowFileChooser(webView: WebView, filePathCallback: ValueCallback<Array<Uri>>, fileChooserParams: FileChooserParams): Boolean =
        device.choose(filePathCallback, fileChooserParams)

    override fun onPermissionRequest(request: PermissionRequest) = device.permission(request)

    override fun onPermissionRequestCanceled(request: PermissionRequest) = device.canceled(request)

    override fun onShowCustomView(view: View, callback: CustomViewCallback) {
        device.fullscreen?.second?.onCustomViewHidden()
        device.fullscreen = view to callback
    }

    override fun onHideCustomView() {
        device.fullscreen = null
    }

    override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
        if (!isUserGesture) return false
        val window = WebView(view.context)
        // A window must be in its opener's profile.
        WebViewProfiles.of(view)?.let { runCatching { WebViewCompat.setProfile(window, it) } }
        var done = false
        fun close() {
            if (done) return
            done = true
            window.post { window.destroy() }
        }
        window.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                // A Happy Cloud invite opened as a window is its invite screen, not a page.
                if (!DeepLinks.offerCloudInvite(url) && BrowserPolicy.route(url) == BrowserPolicy.Route.Web) onWindow(url)
                close()
                return true
            }
        }
        // A window that never navigates (window.open() and a script) is dropped.
        view.postDelayed({ close() }, 10_000)
        (resultMsg.obj as WebView.WebViewTransport).webView = window
        resultMsg.sendToTarget()
        return true
    }
}

/**
 * True when the page paints no background of its own (the root and body
 * transparent) and asks for no dark one (`color-scheme`, as CSS or meta):
 * a page made on white. Null while it is still loading, its stylesheets and
 * scripts maybe not in yet.
 */
internal const val BARE_PAGE = """(function() {
  if (document.readyState !== 'complete') return null;
  var root = document.documentElement, body = document.body;
  function clear(e) { var c = e ? getComputedStyle(e).backgroundColor : ''; return !c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)'; }
  var meta = document.querySelector('meta[name="color-scheme"]');
  var scheme = getComputedStyle(root).colorScheme + ' ' + (meta ? meta.content : '');
  return clear(root) && clear(body) && scheme.indexOf('dark') < 0;
})()"""
