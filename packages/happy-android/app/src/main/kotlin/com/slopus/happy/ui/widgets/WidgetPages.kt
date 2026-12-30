package com.slopus.happy.ui.widgets

import android.app.Activity
import android.content.ComponentCallbacks
import android.content.Context
import android.content.MutableContextWrapper
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.browser.WidgetBridge
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.withNightMode
import com.slopus.happy.ui.widgets.PageHolder.Companion.moveTo
import com.slopus.happy.widgets.WidgetTexts
import com.slopus.happy.widgets.WidgetsState
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.launch

/** What runs a page ([WebPageEngine]). Main thread only, but for [Route.shut]. */
internal interface PageEngine {
    /** Whether this phone can run one. */
    val supported: Boolean

    /** A page's way to its server: the only one it has. */
    interface Route {
        /** Nothing more goes through it, at once, from any thread. */
        fun shut()
        fun release()
    }

    interface Events {
        fun drawn()
        /** It couldn't load, or its renderer is [gone]. */
        fun failed(gone: Boolean)
        fun open(url: String)
        fun hold(): (() -> Unit)?
    }

    interface Drawing {
        val view: View
        fun load()
        /** In front, or behind with the app: no frames, slow timers. */
        fun run(running: Boolean)
        /** Its context has another base or theme; [onKept] says whether the running page took it up. */
        fun contextChanged(dark: Boolean, onKept: (Boolean) -> Unit)
        fun release()
    }

    /** Null where the phone's WebView can't take one. */
    suspend fun route(client: AgentClient, id: String, html: ByteArray): Route?
    /** Makes sure of what the routes stand on, before a page is drawn again. */
    suspend fun check()
    fun view(context: Context, route: Route, events: Events): Drawing
}

/**
 * A server's widgets' web pages that run, one [WidgetPages] per
 * [com.slopus.happy.agent.AgentSession]. A page once started belongs here and
 * not to the card that shows it: a list that lets go of the card, a card
 * moved, another screen over it, all leave the same WebView
 * running with everything it holds, parked in the window ([PageParking])
 * until its spot draws it again.
 *
 * It ends when its widget is deleted, the widget no longer has the file, or
 * the session closes (signed out, removed); nothing else ends one, and there
 * is no limit on how many run. One whose renderer the system took is loaded
 * again in its place.
 */
@Stable
class WidgetPages internal constructor(
    private val client: AgentClient,
    internal val styles: WidgetTexts,
    private val widgets: StateFlow<WidgetsState?>,
    /** The bytes with a digest ([WidgetHost.load]). */
    private val load: suspend (path: String, digest: String) -> ByteArray?,
    private val engine: PageEngine,
) {
    constructor(client: AgentClient, styles: WidgetTexts, widgets: StateFlow<WidgetsState?>, load: suspend (path: String, digest: String) -> ByteArray?) :
        this(client, styles, widgets, load, WebPageEngine)

    /** One page: a widget's file, the card's [spot], and which of that card's it is. The server is this [WidgetPages]. */
    internal data class Key(val widget: String, val digest: String, val spot: String, val twin: Int)

    // Not the session's: what a page holds is let go on the main thread after the session has ended. Never at once: a WebView is not destroyed inside its own callback.
    private val scope by lazy { CoroutineScope(Dispatchers.Main + SupervisorJob()) }
    private val kept = ConcurrentHashMap<Key, Kept>()
    @Volatile private var closed = false

    internal val supported: Boolean get() = engine.supported

    /** The page at [key], as it was left or to be started; null once the session has closed. */
    internal fun page(key: Key): Kept? = if (closed) null else kept.getOrPut(key) { Kept(key) }

    /** The page at [key] if there is one, starting none. */
    internal fun running(key: Key): Kept? = kept[key]

    /** Ends the pages [widgets] no longer has, and every page when cancelled. */
    internal suspend fun follow() {
        try {
            widgets.collect { state ->
                // A list not read yet says nothing of what is gone.
                if (state == null || state.loaded) kept.values.filter { state?.widget(it.key.widget)?.pages?.containsValue(it.key.digest) != true }.forEach(Kept::end)
            }
        } finally {
            close()
        }
    }

    /** Ends every page for good: their way to the server at once, their views on the main thread. From any thread. */
    fun close() {
        closed = true
        kept.values.toList().forEach(Kept::end)
    }

    @Stable
    internal inner class Kept(val key: Key) : PageEngine.Events, PageWindow.Resident {
        /** Whether there is something of its own to show. */
        var drawn by mutableStateOf(false)
            private set
        /** The cards showing it, the latest last, which has it: a chat open twice in the stack, or home under the drawer. */
        private val slots = ArrayList<PageSlot>()
        private val shown = MutableStateFlow(false)
        @Volatile private var job: Job? = null
        @Volatile private var ended = false
        @Volatile private var route: PageEngine.Route? = null
        private var drawing: PageEngine.Drawing? = null
        private var context: PageContext? = null
        /** How the current drawing came to its end. */
        private var over = CompletableDeferred<Over>()
        private var drawnAt = 0L

        fun start() {
            if (job != null || ended || closed) return
            job = scope.launch {
                try {
                    PageWindow.add(this@Kept)
                    run()
                } finally {
                    PageWindow.remove(this@Kept)
                    drop()
                    route?.release()
                    route = null
                }
            }
        }

        fun end() {
            ended = true
            kept.remove(key, this)
            route?.shut()
            job?.cancel()
        }

        fun enter(slot: PageSlot) {
            slots.remove(slot)
            slots += slot
            shown.value = true
            place()
        }

        fun leave(slot: PageSlot) {
            if (!slots.remove(slot)) return
            shown.value = slots.isNotEmpty()
            place()
        }

        /** What it shows now, for a picture of its card. */
        fun still(): ImageBitmap? {
            val view = drawing?.view?.takeIf { drawn && it.width > 0 && it.height > 0 } ?: return null
            return runCatching { Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888).also { bitmap ->
                val canvas = Canvas(bitmap)
                canvas.translate(-view.scrollX.toFloat(), -view.scrollY.toFloat())
                view.draw(canvas)
            }.asImageBitmap() }.getOrNull()
        }

        private fun place() {
            drawing?.view?.moveTo(slots.lastOrNull()?.holder ?: PageWindow.now?.parking)
        }

        private suspend fun run() {
            val html = html() ?: return
            val route = engine.route(client, key.widget, html) ?: awaitCancellation()
            this.route = route
            // The session may have closed on another thread meanwhile.
            if (ended || closed) return
            var attempt = 0
            while (true) {
                val window = PageWindow.current.first { it != null }!!
                engine.check()
                draw(window, route)
                val why = over.await()
                val steady = drawn && SystemClock.elapsedRealtime() - drawnAt >= STEADY_MILLIS
                drop()
                if (why == Over.Themed) continue
                if (steady) attempt = 0
                if (attempt == ATTEMPTS) {
                    // Its title stands until the person comes to it again.
                    shown.first { !it }
                    attempt = 0
                } else if (!steady) {
                    delay(1_000L shl attempt++)
                }
                // One the system took while out of sight is loaded as it is next seen, not to be taken again.
                shown.first { it }
            }
        }

        /** The file under the base styles, once both are here. */
        @OptIn(ExperimentalCoroutinesApi::class)
        private suspend fun html(): ByteArray? {
            var wait = 1_000L
            var bytes: ByteArray?
            while (true) {
                // Closed as it started: nothing cancelled it, as it had no job yet.
                if (ended || closed) return null
                val now = widgets.value?.widget(key.widget)
                // Another version may have it elsewhere.
                bytes = now?.pages?.entries?.firstOrNull { it.value == key.digest }?.key?.let(now::mediaPath)?.let { load(it, key.digest) }
                if (bytes != null) break
                delay(wait)
                wait = (wait * 2).coerceAtMost(30_000)
                PageWindow.started.first { it }
            }
            val sheet = widgets.map { it?.widget(key.widget)?.pageStyle }.distinctUntilChanged().mapLatest { hash -> hash?.let { styles.textOrNewest(it) }.orEmpty() }.first()
            return WidgetBridge.html(sheet, bytes)
        }

        private fun draw(window: PageWindow, route: PageEngine.Route) {
            over = CompletableDeferred()
            val context = PageContext(window.context.withNightMode(window.dark)).also { context = it }
            val mine = over
            drawing = engine.view(context, route, object : PageEngine.Events by this {
                // One already dropped says nothing.
                override fun drawn() { if (over === mine) this@Kept.drawn() }
                override fun failed(gone: Boolean) { mine.complete(if (gone) Over.Gone else Over.Failed) }
            })
            place()
            drawing?.run(PageWindow.started.value)
            drawing?.load()
        }

        private fun drop() {
            drawn = false
            val old = drawing ?: return
            drawing = null
            old.view.moveTo(null)
            old.release()
            context = null
        }

        override fun drawn() {
            if (!drawn) drawnAt = SystemClock.elapsedRealtime()
            drawn = true
        }

        override fun failed(gone: Boolean) = Unit
        override fun open(url: String) { slots.lastOrNull()?.onOpen?.invoke(url) }
        override fun hold(): (() -> Unit)? = slots.lastOrNull()?.hold

        override fun windowChanged(window: PageWindow?, last: PageWindow) {
            val drawing = drawing ?: return
            // Out of the old window on its own context, and into the new one on that one's.
            if (window == null || window.parking.rootView !== drawing.view.rootView) drawing.view.moveTo(null)
            // Without a window, nothing of the activity that had it is held on to.
            context?.baseContext = (window?.context ?: last.context.applicationContext).withNightMode((window ?: last).dark)
            place()
            val mine = over
            if (window != null) drawing.contextChanged(window.dark) { kept -> if (!kept && over === mine && PageWindow.now?.dark == window.dark) mine.complete(Over.Themed) }
        }

        override fun run(running: Boolean) { drawing?.run(running) }
    }

    /** [Themed]: its WebView can't change its theme, so another draws it. */
    private enum class Over { Failed, Gone, Themed }

    private companion object {
        const val ATTEMPTS = 3
        /** One that ran this long is no page that fails as it starts. */
        const val STEADY_MILLIS = 10_000L
    }
}

/**
 * What a page's WebView has for its context, whose base follows its window.
 * It is told of changes through the application whatever the base: a WebView
 * takes itself off where its context is then, and one still on an earlier
 * activity's or the application's list would be held for good.
 */
private class PageContext(base: Context) : MutableContextWrapper(base) {
    private val application = base.applicationContext
    override fun registerComponentCallbacks(callback: ComponentCallbacks) = application.registerComponentCallbacks(callback)
    override fun unregisterComponentCallbacks(callback: ComponentCallbacks) = application.unregisterComponentCallbacks(callback)
    /** A WebView keeps the autofill manager of the context it is made in, and that keeps its activity: these pages, untrusted, go without autofill. */
    override fun getSystemService(name: String): Any? = if (name == "autofill") application.getSystemService(name) else super.getSystemService(name)
}

/**
 * The app's window as the running pages know it: the activity's [context],
 * the theme's [dark], and where the pages no card shows are kept. An activity
 * made anew (font size, density, language) takes the pages over from the last
 * one; with none they stay, paused and on the application's context.
 */
internal class PageWindow private constructor(private val activity: ComponentActivity, val context: Context, val dark: Boolean, val parking: PageParking) {
    /** A page that runs. */
    interface Resident {
        fun windowChanged(window: PageWindow?, last: PageWindow)
        fun run(running: Boolean)
    }

    /** Main thread only. */
    companion object {
        private val residents = LinkedHashSet<Resident>()
        private val state = MutableStateFlow<PageWindow?>(null)
        val current: StateFlow<PageWindow?> get() = state
        val now: PageWindow? get() = state.value
        /** Whether that window's activity is started: the app is in front. */
        val started = MutableStateFlow(false)

        fun add(resident: Resident) { residents += resident }
        fun remove(resident: Resident) { residents -= resident }

        fun show(activity: ComponentActivity, context: Context, dark: Boolean) {
            val last = now
            if (last != null && last.activity === activity && last.context === context && last.dark == dark) return
            val parking = last?.takeIf { it.activity === activity }?.parking ?: PageParking(activity).also {
                activity.findViewById<ViewGroup>(android.R.id.content).addView(it, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            }
            val next = PageWindow(activity, context, dark, parking)
            change(next, last ?: next)
            started(activity, activity.lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED))
        }

        fun started(activity: Activity, value: Boolean) {
            if (now?.activity !== activity || started.value == value) return
            started.value = value
            residents.toList().forEach { it.run(value) }
        }

        fun gone(activity: Activity) {
            val last = now?.takeIf { it.activity === activity } ?: return
            started(activity, false)
            change(null, last)
        }

        private fun change(next: PageWindow?, last: PageWindow) {
            state.value = next
            residents.toList().forEach { it.windowChanged(next, last) }
        }
    }
}

/** Gives the widgets' pages this activity's window, for as long as it lives. The app's root has it, inside the theme. */
@Composable
fun HoldsWidgetPages() {
    val activity = LocalActivity.current as? ComponentActivity ?: return
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    SideEffect { if (activity.lifecycle.currentState != Lifecycle.State.DESTROYED) PageWindow.show(activity, context, dark) }
    DisposableEffect(activity) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_START -> PageWindow.started(activity, true)
                Lifecycle.Event.ON_STOP -> PageWindow.started(activity, false)
                Lifecycle.Event.ON_DESTROY -> PageWindow.gone(activity)
                else -> Unit
            }
        }
        activity.lifecycle.addObserver(observer)
        // Not removed as this leaves: a window goes with its activity, whose lifecycle lets go of this then.
        onDispose {}
    }
}
