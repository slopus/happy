package com.slopus.happy.ui.browser

import android.net.Uri
import android.util.Log
import android.webkit.WebView
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.slopus.happy.browser.BrowserCompute
import com.slopus.happy.browser.BrowserComputeGate
import com.slopus.happy.browser.BrowserLink
import com.slopus.happy.browser.BrowserProblem
import com.slopus.happy.browser.BrowserProgress
import com.slopus.happy.browser.BrowserRefusals
import com.slopus.happy.connection.RetryPace
import com.slopus.happy.connection.linkReturned
import com.slopus.happy.connection.transientStatus
import com.slopus.happy.ui.connect.DeepLinks

/** An awaiting page's next try, [millis] from when it was set; [number] tells two alike apart. */
internal data class NextTry(val number: Int, val millis: Long)

/** One entry of a page's history, as the back and forward menus list it. */
data class BrowserHistoryItem(val steps: Int, val title: String, val host: String?)

/**
 * What the browser shows and what its buttons do (iOS's
 * `BrowserViewController` state, 34aa464e1): the loading bar, the error
 * page's problem and the address that failed, history and the page's title.
 * [BrowserView] draws the page from it and feeds it WebView's callbacks;
 * [BrowserControls] are its buttons, in whichever bar holds them. Main
 * thread only.
 */
@Stable
class BrowserState internal constructor() {
    var progress by mutableStateOf(BrowserProgress())
        private set
    /** Why the error page shows, while it does. */
    var problem by mutableStateOf<BrowserProblem?>(null)
        private set
    /** The address that failed, which Try Again loads. */
    var failedUrl by mutableStateOf<String?>(null)
        private set
    var canGoBack by mutableStateOf(false)
        private set
    var canGoForward by mutableStateOf(false)
        private set
    /** A main-frame load is under way: reload is stop. */
    var loading by mutableStateOf(false)
        private set
    /** The page's own title, when it has one. */
    var pageTitle by mutableStateOf<String?>(null)
        private set
    /** Where the page is now. */
    var url by mutableStateOf<String?>(null)
        private set
    /** The page being shown, once it was prepared. */
    var page by mutableStateOf<BrowserPage?>(null)
        internal set
    /** A link to an app nothing opens, asked about over the page. */
    var cantOpen by mutableStateOf<BrowserProblem.Unsupported?>(null)
        internal set

    /**
     * An artifact's page ([persistent]) that didn't open for its connection:
     * what it last failed for, from that failure until the page draws or an
     * answer says it can't, through every try between. While set the page is
     * covered by the wait ([com.slopus.happy.ui.components.ConnectionWait]),
     * never the error page.
     */
    var awaiting by mutableStateOf<BrowserProblem?>(null)
        private set
    /** When an awaiting page is tried next; [KeepsTrying] keeps it, only while the page shows. */
    internal var nextTry by mutableStateOf<NextTry?>(null)
        private set
    /** An artifact's page: what [BrowserProblem.waitsOut] is waited out however long it takes. Set before anything loads. */
    internal var persistent = false
    private val pace = RetryPace()
    private var tries = 0
    /** The load under way has its first answer, so what WebView says of an ending is about it. */
    private var committed by mutableStateOf(false)
    /** The page has drawn something: a lost connection never covers it. */
    private var content = false
    /** The page has drawn since it was opened: what it kept (its history, its storage) isn't thrown away for a new try. */
    private var everDrawn = false
    /** Failures in a row, by which tries turn to a new proxy page and WebView ([REBUILD_EVERY]). */
    private var streak = 0
    /** A load was dropped for another: WebView may still say the dropped one finished. */
    private var replaced = false
    /** The page went off screen before it had anything to show; its load goes on when it is back. */
    private var held = false
    /** Loads asked for, by which the page's client counts the proxy's challenges. */
    internal var loads by mutableIntStateOf(0)
        private set
    /** Bumped to open the page's proxy again when that is what failed. */
    internal var reopens by mutableIntStateOf(0)
        private set

    /** Closed while the agent's compute is gone ([computeChanged]); opened again when it is back. */
    var computeClosed by mutableStateOf(false)
        private set
    /** How long until a page opened again for its compute tries once more ([retryAfterReopen]); null when it won't. */
    internal var reopenRetryMillis by mutableStateOf<Long?>(null)
        private set
    /** Tries made since the compute came back, while its server may still be starting; null once the page loaded or anything else happened. */
    private var reopenTries: Int? = null

    /** The page paints no background of its own and asks for no dark one: it was made on white ([BARE_PAGE]). */
    internal var bare by mutableStateOf(false)

    /** Bumped to make a new WebView, after the renderer stopped. */
    internal var generation by mutableIntStateOf(0)
        private set
    /** Bumped to open the page again when it never opened. */
    internal var attempt by mutableIntStateOf(0)
        private set
    internal var web: WebView? = null
        set(value) {
            field = value
            navigation()
        }
    internal var link: BrowserLink? = null
    internal var artifactLink: (String) -> String? = { null }
    /** The server's edge refuses tunnels (edge SSO): nothing would load, so reloading does nothing. */
    internal var blocked = false
    internal var refusals: BrowserRefusals? = null
    /** The page follows its agent's compute (Happy Cloud), so a page gone for it closes until it is back. */
    internal var followsCompute = false
    /** What the compute last said, null until it said anything. */
    internal var computeNow: BrowserCompute? = null
        private set
    private var compute = BrowserComputeGate()
    internal val start: String? get() = page?.url
    /** The main frame's address being loaded, for failures that don't say. */
    private var pending: String? = null
    /** The renderer stopped and the page was reloaded once for it; a second stop shows the error page. */
    private var reloadedAfterCrash = false
    /** The quiet reload's load is still to start: its start isn't another page's. */
    private var crashReloading = false

    /** Whether a page is on screen, which is what share and copy work on. */
    val hasPage: Boolean get() = page != null

    /** The page as it is now: where it went, or the address that failed. */
    val currentUrl: String? get() = (if (problem != null) failedUrl else null) ?: url ?: start

    /** System back goes back a page while the page has somewhere to go and no error shows; otherwise it closes the screen. */
    val takesBack: Boolean get() = problem == null && awaiting == null && canGoBack

    // Actions.

    fun goBack() {
        clearFailure()
        web?.goBack()
        navigation()
    }

    fun goForward() {
        clearFailure()
        web?.goForward()
        navigation()
    }

    /** Goes to a history entry from the back or forward menu. */
    fun go(item: BrowserHistoryItem) {
        clearFailure()
        web?.goBackOrForward(item.steps)
        navigation()
    }

    /** Reload, or stop while loading; Try Again over the error page. */
    fun reloadOrStop() {
        if (blocked) return
        val view = web
        if (view == null || problem != null || awaiting != null) return retry()
        if (loading) {
            view.stopLoading()
            loading = false
            progress = progress.hide()
            return
        }
        reload(view)
    }

    /** Try Again: the address that failed, not the last one that worked. */
    fun retry() {
        if (blocked) return
        if (awaiting != null) return tryNow()
        // A Space can only recover to the verified entry document. Never replay a failed navigation
        // or app API request, including when the connection itself comes back online.
        val failed = page?.takeIf { it.scope is com.slopus.happy.browser.BrowserProxy.Scope.Space }?.url ?: failedUrl
        if (page?.scope is com.slopus.happy.browser.BrowserProxy.Scope.Space) failedUrl = failed
        clearFailure()
        reloadedAfterCrash = false
        val view = web
        if (view == null) return openAgain()
        load(failed ?: view.url ?: start ?: return, view)
    }

    /** There is no WebView to load in: preparing the page or its proxy is what failed. */
    private fun openAgain() {
        progress = progress.begin()
        attempt++
        if (page != null) reopens++
    }

    /** An awaiting page's next try is now, and the ones after it quick again. */
    private fun tryNow() {
        pace.reset()
        nextTry = NextTry(++tries, SETTLE_MILLIS)
    }

    /** The number of the load under way while it has no answer; null otherwise. What [KeepsTrying] times. */
    internal val unanswered: Int? get() = if (persistent && loading && !committed) loads else null

    /** How long [unanswered] may stay so. */
    internal val patience: Long get() = pace.patience()

    /** The load under way still has no answer after [SLOW_MILLIS]: the page says it is connecting, and the load goes on. */
    internal fun slow() {
        if (unanswered != null && awaiting == null) awaiting = BrowserProblem.TimedOut
    }

    /** It had none in its time either: nobody may ever say it failed, so another takes its place. */
    internal fun overdue() {
        if (unanswered == null) return
        pace.ranOut()
        replaced = true
        web?.stopLoading()
        fail(BrowserProblem.TimedOut, pending)
    }

    /**
     * [nextTry]'s time came: the address that failed, once more, in place of
     * any load still under way. Every [REBUILD_EVERY]th failure in a row the
     * try starts from nothing: the page's proxy, its credentials, connections
     * and network lookup, and its WebView with its own network stack.
     */
    internal fun tryAgain() {
        nextTry = null
        held = false
        if (blocked) return
        problem = null
        refusals?.clear()
        reloadedAfterCrash = false
        val view = web ?: return openAgain()
        if (streak >= REBUILD_EVERY && !everDrawn) {
            streak = 0
            // Under way from now, and timed as any try; the old WebView's last words aren't its.
            loading = true
            committed = false
            replaced = true
            reopens++
            return
        }
        load(failedUrl ?: pending ?: start ?: return, view)
    }

    /** The page is on screen, the app in front: what waits is tried at once. */
    internal fun shown() {
        if (awaiting != null || held) tryNow()
    }

    /** The page left the screen, the app the front or the screen went off: no try is due, and a load with nothing to show yet stops. */
    internal fun hidden() {
        nextTry = null
        if (!persistent || !loading || content) return
        held = true
        replaced = true
        committed = false
        failedUrl = pending ?: failedUrl
        loading = false
        progress = progress.hide()
        web?.stopLoading()
    }

    /** The history that way, nearest first. */
    fun history(forward: Boolean): List<BrowserHistoryItem> {
        val list = web?.copyBackForwardList() ?: return emptyList()
        val current = list.currentIndex
        val indices = if (forward) (current + 1 until list.size) else (current - 1 downTo 0)
        return indices.map { index ->
            val item = list.getItemAtIndex(index)
            val host = hostOf(item.url)
            BrowserHistoryItem(index - current, item.title?.takeIf { it.isNotBlank() && it != item.url } ?: host ?: item.url, host)
        }
    }

    // What the screen and WebView report.

    internal fun begin() {
        progress = progress.begin()
    }

    internal fun trickle() {
        progress = progress.trickle()
    }

    /** The bar finished fading after a load. */
    internal fun faded() {
        if (progress.phase == BrowserProgress.Phase.Finishing) progress = progress.hide()
    }

    internal fun load(url: String, view: WebView) {
        // A Happy Cloud invite is its invite screen's, never a page: nothing is loaded, shown as loading or kept.
        if (DeepLinks.offerCloudInvite(url)) return
        if (loading) replaced = true
        committed = false
        content = false
        loads++
        // WebView says a load started only once its first answer is in, after the tunnel: it is under way from now.
        loading = true
        progress = progress.begin()
        pending = url
        view.loadUrl(url)
    }

    private fun reload(view: WebView) {
        if (view.url == null) return load(failedUrl ?: start ?: return, view)
        loads++
        loading = true
        progress = progress.begin()
        view.reload()
    }

    internal fun estimate(fraction: Float) {
        progress = progress.estimate(fraction)
    }

    internal fun started(url: String?) {
        // WebView commits its own error document for the address that failed: that is no new load.
        if (problem != null && url == failedUrl) return
        committed = true
        replaced = false
        // Another page than the quiet reload's: a stop there gets its own quiet reload. (WebView may finish one load twice, so not on finishing.)
        if (crashReloading) crashReloading = false else reloadedAfterCrash = false
        if (url != null) pending = url
        loading = true
        progress = progress.begin()
        navigation()
    }

    /** The page's first frame is up. */
    internal fun drawn() {
        if (problem != null || !committed) return
        content = true
        everDrawn = true
        streak = 0
        awaiting = null
    }

    internal fun finished() {
        // The end of a load dropped for the one under way, or for the page going off screen.
        if (persistent && replaced && !committed) {
            replaced = false
            return
        }
        loading = false
        navigation()
        // A failure says so before WebView finishes: only a load that ended without one fills the bar.
        if (problem == null) {
            progress = progress.finish()
            failedUrl = null
            reopenTries = null
            awaiting = null
            nextTry = null
            streak = 0
            pace.reset()
        } else {
            progress = progress.hide()
        }
    }

    internal fun title(text: String?) {
        pageTitle = text?.takeIf { it.isNotBlank() && !it.startsWith("http") }
    }

    internal fun navigation() {
        val view = web
        canGoBack = view?.canGoBack() == true
        canGoForward = view?.canGoForward() == true
        if (view != null) {
            view.url?.let { url = it }
            title(view.title)
        }
    }

    /** A main-frame load failed; [code] and [description] are WebView's. */
    internal fun failed(code: Int, description: String, failing: String?) {
        Log.i(TAG, "Page load failed: $code ${description.substringAfter("net::", description)}")
        val address = failing ?: pending
        val refusal = address?.let { refusals?.last(it) }
        val problem = BrowserProblem.navigation(code, description, address, refusal, link)
        if (problem == null) {
            if (!loading) progress = progress.hide()
            return
        }
        fail(problem, address)
    }

    /** The main frame answered [status]; whether that is a page or the error page is [BrowserProblem.response]'s call. */
    internal fun answered(status: Int, proxyError: String?, hasBody: Boolean, reason: String?, address: String?) {
        val problem = BrowserProblem.response(status, proxyError, hasBody, link, reason) ?: passing(status) ?: return
        fail(problem, address ?: pending)
    }

    /**
     * An artifact's page answered with a status that passes, whatever came
     * with it: not the page. A bundled one's is always the computer's; a
     * live one's own 500 may be a dev server saying what broke, and shows.
     */
    private fun passing(status: Int): BrowserProblem? {
        val bundled = page?.scope is com.slopus.happy.browser.BrowserProxy.Scope.Artifact
        val passes = status == 429 || status in 502..504 || (bundled && transientStatus(status))
        return if (persistent && passes) BrowserProblem.Http(status) else null
    }

    /** The renderer stopped: one quiet new WebView, then the error page if it stops again before a page finishes. */
    internal fun crashed() {
        val address = url ?: pending ?: start
        web = null
        if (reloadedAfterCrash) {
            generation++
            fail(BrowserProblem.Crashed, address)
            return
        }
        reloadedAfterCrash = true
        crashReloading = true
        progress = progress.begin()
        failedUrl = address
        generation++
    }

    /**
     * The phone lost its network while a load waited on it: the computer's
     * connection would only time out, so stop and say so now. The network's
     * return opens it again ([linkChanged]). An artifact's page only says
     * what it waits for, and never over a page that shows: the phone's check
     * of its network can be wrong, and the load may yet get through.
     */
    internal fun offline() {
        if (persistent) {
            if (loading && !content && awaiting == null) awaiting = BrowserProblem.NoNetwork
            return
        }
        if (problem != null || progress.phase != BrowserProgress.Phase.Loading) return
        web?.stopLoading()
        fail(BrowserProblem.NoNetwork, pending ?: start)
    }

    /** The address a new WebView opens: the page that failed or was showing, else the first. */
    internal fun opening(): String? = failedUrl ?: start

    internal fun fail(problem: BrowserProblem, address: String?) {
        // Gone for its compute: the page closes until the compute is back.
        if (problem == BrowserProblem.ComputeDisconnected && followsCompute && !compute.closed) return computeGone(address)
        if (persistent && problem.waitsOut) return await(problem, address)
        awaiting = null
        nextTry = null
        this.problem = problem
        failedUrl = address ?: failedUrl ?: start
        progress = progress.hide()
        loading = false
        navigation()
        // Back with its compute, the page's server may still be starting: a few more tries, then Try Again.
        val tries = reopenTries
        if (problem == BrowserProblem.ServerNotResponding && tries != null && tries < BrowserSpec.REOPEN_RETRY_MILLIS.size) {
            reopenTries = tries + 1
            reopenRetryMillis = BrowserSpec.REOPEN_RETRY_MILLIS[tries]
        } else {
            reopenTries = null
            reopenRetryMillis = null
        }
    }

    /** An artifact's page failed for its connection: it waits and is tried again, with no last try. */
    private fun await(problem: BrowserProblem, address: String?) {
        // WebView can tell one load's failure twice.
        val told = this.problem != null && nextTry != null
        this.problem = problem
        awaiting = problem
        failedUrl = address ?: failedUrl ?: start
        progress = progress.hide()
        loading = false
        content = false
        navigation()
        if (told) return
        streak++
        nextTry = NextTry(++tries, pace.next())
    }

    /** [reopenRetryMillis] passed: the page that failed, once more. */
    internal fun retryAfterReopen() {
        if (reopenRetryMillis == null) return
        val tries = reopenTries
        retry()
        reopenTries = tries
    }

    internal fun linkChanged(next: BrowserLink?) {
        val before = link
        link = next
        if (persistent) {
            // One whose answer is already coming is left to come.
            if (awaiting != null && linkReturned(before, next) && !(problem == null && committed)) tryNow()
            return
        }
        // The computer is back: what failed for want of it opens by itself.
        // Space recovery has its own foreground-only retry budget, including after a network change.
        if (page?.scope !is com.slopus.happy.browser.BrowserProxy.Scope.Space &&
            next == BrowserLink.Online && before != BrowserLink.Online &&
            (problem == BrowserProblem.ComputerUnreachable || problem == BrowserProblem.NoNetwork)
        ) {
            retry()
        }
    }

    private fun clearFailure() {
        // Tried again by hand: the compute closes it again if still gone.
        if (compute.closed) {
            compute = BrowserComputeGate()
            computeClosed = false
        }
        problem = null
        awaiting = null
        nextTry = null
        refusals?.clear()
        reopenTries = null
        reopenRetryMillis = null
    }

    /** The agent's compute changed ([com.slopus.happy.browser.browserAgentCompute], or a probe found it back). */
    internal fun computeChanged(change: BrowserCompute) {
        computeNow = change
        when (compute.apply(change)) {
            BrowserComputeGate.Action.Close -> closeForCompute(null)
            BrowserComputeGate.Action.Reopen -> {
                // The gate is open again already, so clearFailure() wouldn't say so: the probe stops here.
                computeClosed = false
                clearFailure()
                reloadedAfterCrash = false
                progress = progress.begin()
                attempt++
                reopenTries = 0
            }
            null -> {}
        }
    }

    /** A tunnel was refused for the compute being gone: as its own news. */
    internal fun computeGone(address: String? = null) {
        if (compute.apply(BrowserCompute.Detached) == BrowserComputeGate.Action.Close) closeForCompute(address)
    }

    /** The page goes, so nothing in it keeps knocking, and the error page says why; its address is kept to open again. */
    private fun closeForCompute(address: String?) {
        val at = address ?: (if (problem != null) failedUrl else null) ?: url ?: pending ?: start
        web?.stopLoading()
        // No page: its WebView and its proxy page go, and [attempt] prepares a new one.
        page = null
        computeClosed = true
        fail(BrowserProblem.ComputeDisconnected, at)
    }

    companion object {
        private const val TAG = "Browser"
        /** How long a load waits with no network before it gives up: a blip passes, a lost network doesn't. */
        internal const val OFFLINE_GRACE_MILLIS = 1_000L
        /** "At once" after a failure: WebView has first to be done with its own error document. */
        internal const val SETTLE_MILLIS = 250L
        /** How long an artifact's load goes unanswered before the page says it is connecting. */
        internal const val SLOW_MILLIS = 4_000L
        /** Failures in a row that turn an artifact's next try to a new proxy page and WebView. */
        internal const val REBUILD_EVERY = 3

        internal fun hostOf(url: String?): String? = url?.let { runCatching { Uri.parse(it).host }.getOrNull() }?.takeIf { it.isNotEmpty() }

        /** The host and any port, as the error page names a server: a dev server is told apart by its port. Nothing for a made-up origin. */
        internal fun address(url: String?): String? {
            val uri = url?.let { runCatching { Uri.parse(it) }.getOrNull() } ?: return null
            val host = uri.host?.takeIf { it.isNotEmpty() && !it.endsWith(".invalid") } ?: return null
            return if (uri.port != -1) "$host:${uri.port}" else host
        }
    }
}

@Composable
fun rememberBrowserState(): BrowserState = remember { BrowserState() }
