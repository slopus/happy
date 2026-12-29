package com.slopus.happy.ui.widgets

import android.app.Activity
import android.app.Application
import android.content.ComponentCallbacks
import android.content.Context
import android.content.ContextWrapper
import android.content.res.Configuration
import android.graphics.Canvas
import android.view.View
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.data.WriteSeal
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import com.slopus.happy.widgets.FakeInterpreter
import com.slopus.happy.widgets.Widget
import com.slopus.happy.widgets.WidgetTexts
import com.slopus.happy.widgets.WidgetsState
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** A page once started: what it stays through, what ends it, and that it never leaves its window meanwhile. */
@RunWith(AndroidJUnit4::class)
class WidgetPagesTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    /** Stands in for a WebView: what it was told, and each time it left a window. */
    private class Fake(context: Context, val events: PageEngine.Events) : View(context), PageEngine.Drawing {
        var departures = 0
        var loads = 0
        var drawn = 0
        var released = false
        var running: Boolean? = null
        val themes = mutableListOf<Boolean>()
        var follows = true
        override val view: View get() = this
        /** As a WebView does while it is in a window. */
        private val callbacks = object : ComponentCallbacks {
            override fun onConfigurationChanged(configuration: Configuration) { heard++ }
            @Deprecated("Deprecated in Java") override fun onLowMemory() = Unit
        }
        var heard = 0
        override fun onAttachedToWindow() { super.onAttachedToWindow(); context.registerComponentCallbacks(callbacks) }
        override fun load() { loads++; events.drawn() }
        override fun run(running: Boolean) { this.running = running }
        override fun contextChanged(dark: Boolean, onKept: (Boolean) -> Unit) { themes += dark; onKept(follows) }
        override fun release() { released = true }
        override fun draw(canvas: Canvas) { super.draw(canvas); if (!canvas.isHardwareAccelerated) drawn++ }
        override fun onDetachedFromWindow() { super.onDetachedFromWindow(); context.unregisterComponentCallbacks(callbacks); departures++ }
        val parked get() = parent is PageParking
        val inCard get() = parent is PageHolder && !parked
    }

    private class Engine : PageEngine {
        val made = mutableListOf<Fake>()
        var shut = 0
        var released = 0
        override val supported = true
        override suspend fun route(client: AgentClient, id: String, html: ByteArray) = object : PageEngine.Route {
            override fun shut() { shut++ }
            override fun release() { released++ }
        }
        override suspend fun check() = Unit
        override fun view(context: Context, route: PageEngine.Route, events: PageEngine.Events) = Fake(context, events).also { made += it }
    }

    private val engine = Engine()
    private val state = MutableStateFlow<WidgetsState?>(null)
    private val client = AgentClient(object : Transport {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory) = TransportResponse(404)
        override suspend fun close() = Unit
    }, "token")
    private val pages = WidgetPages(client, WidgetTexts(WidgetTexts.PAGE_STYLES, null, WriteSeal(), { ByteArray(0) }, {}), state, { _, _ -> "<p>".toByteArray() }, engine)
    private val host = WidgetHost(state, { _, _ -> null }, {}, pages = pages)

    private fun widget(id: String, digest: String = "d", version: String = "1", files: Int = 1): Widget = FakeInterpreter.widget(
        id, version = version, script = null, preamble = null,
        render = """{"genuiRender":1,"root":"c","elements":{"c":{"type":"box","props":{"role":"card"},"children":[${List(files) { "\"h$it\"" }.joinToString()}]},
            ${List(files) { "\"h$it\":{\"type\":\"html\",\"props\":{\"file\":\"media/0\",\"title\":\"Page\"}}" }.joinToString()}}}""",
        more = ""","pages":[{"file":"media/0","digest":"$digest"}]""",
    )

    private var order by mutableStateOf((0 until 12).map { "w$it" })
    private var dark by mutableStateOf(false)
    private var spots by mutableStateOf(listOf("page"))
    private var picture by mutableStateOf(false)
    private val list = LazyListState()

    private fun show(vararg widgets: Widget) {
        state.value = WidgetsState(true, widgets.toList())
        rule.setContent {
            HappyTheme(if (dark) ThemePreference.Dark else ThemePreference.Light) {
                HoldsWidgetPages()
                if (picture) CompositionLocalProvider(LocalPageStills provides true) { WidgetCard(widgets[0], host = host) }
                Column {
                    for (spot in spots) Box(Modifier.weight(1f)) {
                        LazyColumn(state = if (spot == "page") list else LazyListState()) {
                            items(order, key = { it }) { id ->
                                val widget = widgets.firstOrNull { it.id == id }
                                if (widget != null) WidgetCard(widget, spot = spot, host = host) else Box(Modifier.fillMaxWidth().height(400.dp))
                            }
                        }
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    private fun scroll(index: Int) {
        rule.runOnIdle { runBlocking { list.scrollToItem(index) } }
        rule.waitForIdle()
    }

    @Test fun itStaysInTheWindowThroughScrollingReorderingAndLeaving() {
        show(widget("w0"))
        val page = engine.made.single()
        assertTrue(page.inCard)
        val size = page.width to page.height
        assertTrue("laid out", page.width > 0 && page.height > 0)

        scroll(9)
        assertTrue("parked, its card let go of", page.parked)
        assertTrue("still in the window", page.isAttachedToWindow)
        assertEquals("as large as it was", size, page.width to page.height)
        assertEquals("running", true, page.running)
        rule.mainClock.advanceTimeBy(60_000)
        assertTrue(page.isAttachedToWindow)

        scroll(0)
        assertTrue(page.inCard)
        rule.runOnIdle { order = order.reversed() }
        scroll(11)
        assertTrue("where it was moved to", page.inCard)

        rule.runOnIdle { spots = emptyList() }
        rule.waitForIdle()
        assertTrue("another screen", page.parked)
        rule.runOnIdle { spots = listOf("page") }
        rule.waitForIdle()
        assertTrue(page.inCard)

        assertSame("one, all along", page, engine.made.single())
        assertEquals("loaded once", 1, page.loads)
        assertEquals("never out of its window, which would blank it", 0, page.departures)
        assertEquals(0, engine.shut)
    }

    @Test fun eachSpotAndEachOfACardsOwnRunsItsOwn() {
        spots = listOf("page", "sidebar")
        show(widget("w0", files = 2))
        assertEquals(4, engine.made.size)
        assertTrue(engine.made.all { it.inCard })
        rule.runOnIdle { spots = listOf("page") }
        rule.waitForIdle()
        assertEquals("the other spot's wait for it", 2, engine.made.count { it.parked })
    }

    @Test fun aPictureOfACardLeavesItsPageWhereItIs() {
        show(widget("w0"))
        val page = engine.made.single()
        val slot = page.parent
        rule.runOnIdle { picture = true }
        rule.waitForIdle()
        assertSame("not taken for the picture", slot, page.parent)
        assertEquals("drawn for it", 1, page.drawn)
        rule.runOnIdle { picture = false }
        rule.waitForIdle()
        assertSame(slot, page.parent)
        assertEquals(1, engine.made.size)
    }

    @Test fun onlyADeletedWidgetAnotherFileOrTheSessionsEndEndsIt() {
        Thread { runBlocking { runCatching { pages.follow() } } }.apply { isDaemon = true; start() }
        show(widget("w0"), widget("w1", "e"), widget("w2", "f"))
        scroll(1)
        scroll(2)
        rule.waitUntil { engine.made.size == 3 }
        scroll(9)
        fun released() = engine.made.map { it.released }

        // A new version with the same file, and a list being read again.
        rule.runOnIdle { state.value = WidgetsState(true, listOf(widget("w0", version = "2"), widget("w1", "e"), widget("w2", "f"))) }
        rule.runOnIdle { state.value = WidgetsState(false) }
        Thread.sleep(200)
        rule.waitForIdle()
        assertEquals(listOf(false, false, false), released())

        rule.runOnIdle { state.value = WidgetsState(true, listOf(widget("w0"), widget("w1", "new"))) }
        rule.waitUntil { rule.runOnIdle { released() } == listOf(false, true, true) }
        assertEquals(2, engine.released)

        // As a session closes: its way out goes at once, on whatever thread, and no page starts again.
        val shut = engine.shut
        Thread { pages.close() }.apply { start(); join() }
        assertEquals(shut + 1, engine.shut)
        rule.waitUntil { rule.runOnIdle { released() } == listOf(true, true, true) }
        assertNull(pages.page(WidgetPages.Key("w0", "d", "page", 0)))
        scroll(0)
        assertEquals(3, engine.made.size)
    }

    @Test fun aThemeReachesARunningPageAndOneThatCantFollowIsDrawnAnew() {
        show(widget("w0"))
        val first = engine.made.single()
        scroll(9)
        rule.runOnIdle { dark = true }
        rule.waitForIdle()
        assertEquals("parked too", listOf(true), first.themes)
        assertFalse(first.released)
        first.follows = false
        rule.runOnIdle { dark = false }
        rule.waitUntil { rule.runOnIdle { engine.made.size } == 2 }
        assertTrue(first.released)
        assertEquals("over the same way to the server", 0, engine.released)
    }

    @Test fun oneWhoseRendererWentIsLoadedAgainInItsPlace() {
        show(widget("w0"))
        rule.runOnIdle { engine.made[0].events.failed(gone = true) }
        rule.waitUntil(5_000) { rule.runOnIdle { engine.made.size } == 2 }
        rule.waitForIdle()
        assertTrue(engine.made[0].released)
        assertTrue(engine.made[1].inCard)

        // Out of sight it waits to be seen.
        scroll(9)
        rule.runOnIdle { engine.made[1].events.failed(gone = true) }
        Thread.sleep(3_000)
        rule.waitForIdle()
        assertEquals(2, engine.made.size)
        scroll(0)
        rule.waitUntil(8_000) { rule.runOnIdle { engine.made.size } == 3 }
        rule.waitForIdle()
        assertTrue(engine.made[2].inCard)
    }

    @Test fun anActivityMadeAnewTakesItOverAndTheOldOneIsLetGo() {
        show(widget("w0"))
        val page = engine.made.single()
        val old = rule.activity
        assertSame(old, page.activity())
        rule.activityRule.scenario.recreate()
        rule.waitForIdle()
        assertNull("nothing of the old activity", page.activity())
        assertFalse(page.released)
        assertNotNull(page.context.applicationContext)
        assertEquals(1, engine.made.size)

        // Another activity's window, as the app's next one is.
        val application = page.context.applicationContext as Application
        ActivityScenario.launch(ComponentActivity::class.java).use { next ->
            next.onActivity { PageWindow.show(it, it, dark = false) }
            next.onActivity { assertSame(it, page.activity()); assertTrue(page.isAttachedToWindow); PageWindow.gone(it) }
        }
        val heard = page.heard
        rule.runOnUiThread { application.onConfigurationChanged(Configuration()) }
        assertEquals("on no list of anyone's", heard, page.heard)
    }

    private fun View.activity(): Activity? {
        var context: Context? = context
        while (context != null) {
            if (context is Activity) return context
            context = (context as? ContextWrapper)?.baseContext?.takeIf { it !== context }
        }
        return null
    }
}
