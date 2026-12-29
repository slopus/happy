package com.slopus.happy.ui.widgets

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.widgets.FakeInterpreter
import com.slopus.happy.widgets.FakeInterpreter.Companion.render
import com.slopus.happy.widgets.FakeInterpreter.Companion.widget
import com.slopus.happy.widgets.Widget
import com.slopus.happy.widgets.WidgetScripts
import com.slopus.happy.widgets.WidgetsState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** A widget's card and its script: what shows before it draws, its taps, where it runs, and its failure. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class WidgetScriptCardTest {
    @get:Rule val rule = createComposeRule()
    private val interpreter = FakeInterpreter()
    private val words = "This can’t be shown here yet."
    private val alone = widget(render = null, script = """{"code":"x"}""")

    private fun host(vararg widgets: Widget, runs: Boolean = true): WidgetHost {
        val state = MutableStateFlow<WidgetsState?>(WidgetsState(true, widgets.toList()))
        return WidgetHost(state, load = { _, _ -> null }, onOpenWeb = {}, scripts = if (runs) WidgetScripts(interpreter, state, { "" }, Dispatchers.Unconfined) { _, _ -> } else null)
    }

    @Test fun theServersCardThenTheScriptsWhoseTapsReachIt() {
        val widget = widget(render = render("Served", handler = 1))
        val host = host(widget)
        rule.setHappyContent { WidgetCard(widget, host = host) }
        rule.onNodeWithText("Served").assertIsDisplayed()
        // The server's own card can't tap a script that hasn't drawn.
        rule.onNodeWithText("Tap").assertIsNotEnabled()
        val started = interpreter.started.single()
        started.listener.rendered(render("Drawn", handler = 7))
        rule.waitForIdle()
        rule.onNodeWithText("Served").assertDoesNotExist()
        rule.onNodeWithText("Drawn").assertIsDisplayed()
        rule.onNodeWithText("Tap").assertIsEnabled().performClick()
        started.listener.rendered(render("Tapped", handler = 7))
        rule.waitForIdle()
        rule.onNodeWithText("Tap").performClick()
        assertEquals(listOf("tap 7", "tap 7"), started.asked)
    }

    @Test fun theSidebarsCardIsItsOwnAndTapsTheSameScript() {
        val widget = widget()
        val host = host(widget)
        rule.setHappyContent { Column { WidgetCard(widget, host = host); WidgetCard(widget, place = Widget.Place.Sidebar, host = host) } }
        val started = interpreter.started.single()
        started.listener.rendered(render("Whole"), render("Side", handler = 7))
        rule.waitForIdle()
        rule.onNodeWithText("Whole").assertIsDisplayed()
        rule.onNodeWithText("Side").assertIsDisplayed()
        rule.onNodeWithText("Tap").performClick()
        assertEquals(listOf("tap 7"), started.asked)
        started.listener.rendered(render("Both"))
        rule.waitForIdle()
        rule.onAllNodesWithText("Both").assertCountEquals(2)
    }

    @Test fun otherToolsAndATapWithoutAScriptStayRefused() {
        val widget = widget(script = null, render = render("Served", handler = 1))
        val scripted = widget(id = "w2")
        val host = host(widget, scripted)
        rule.setHappyContent {
            Column { WidgetCard(widget, host = host); WidgetCard(scripted, host = host) }
        }
        rule.onNodeWithText("Tap").assertIsNotEnabled()
        interpreter.started.single().listener.rendered(render("Drawn", handler = 7).replace("widget.tap", "deploy").replace("Tap", "Deploy"))
        rule.waitForIdle()
        rule.onNodeWithText("Deploy").assertIsNotEnabled()
    }

    @Test fun aScriptAloneIsAnEmptyCardUntilItDrawsOrSaysItCant() {
        val host = host(alone)
        rule.setHappyContent { WidgetCard(alone, host = host) }
        rule.node(WidgetTags.card("w1")).assertIsDisplayed()
        rule.onNodeWithText(words).assertDoesNotExist()
        interpreter.started.single().listener.failed("SyntaxError")
        rule.waitForIdle()
        rule.onNodeWithText(words).assertIsDisplayed()
    }

    @Test fun aScriptAloneSaysItCantWhereNoneRun() {
        val host = host(alone, runs = false)
        rule.setHappyContent { WidgetCard(alone, host = host) }
        rule.onNodeWithText(words).assertIsDisplayed()
    }

    @Test fun itRunsWhileOnScreenAndTheAppInFront() {
        val widget = widget()
        val owner = object : LifecycleOwner { override val lifecycle = LifecycleRegistry(this) }
        rule.runOnUiThread { owner.lifecycle.currentState = Lifecycle.State.RESUMED }
        val host = host(widget)
        val scroll = androidx.compose.foundation.ScrollState(0)
        rule.setHappyContent {
            CompositionLocalProvider(LocalLifecycleOwner provides owner) {
                Column(Modifier.height(300.dp).verticalScroll(scroll)) {
                    androidx.compose.foundation.layout.Spacer(Modifier.height(1000.dp))
                    WidgetCard(widget, host = host)
                    androidx.compose.foundation.layout.Spacer(Modifier.height(1000.dp))
                }
            }
        }
        rule.waitForIdle()
        assertTrue("below the screen it hasn't started", interpreter.started.isEmpty())
        fun to(y: Int) { rule.runOnIdle { kotlinx.coroutines.runBlocking { scroll.scrollTo(y) } }; rule.waitForIdle() }
        val at = with(rule.density) { 900.dp.roundToPx() }
        to(at)
        val started = interpreter.started.single()
        to(0)
        assertEquals(listOf("pause"), started.asked)
        to(at)
        rule.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.CREATED }
        rule.waitForIdle()
        assertEquals(listOf("pause", "resume", "pause"), started.asked)
        rule.runOnIdle { owner.lifecycle.currentState = Lifecycle.State.RESUMED }
        rule.waitForIdle()
        assertEquals("resume", started.asked.last())
    }

    @Test fun anOpenedChartStaysOpenThroughTheScriptsRenders() {
        val chart = ""","p":{"type":"plot","props":{"kind":"bar","x":["a","b"],"y":{"min":0,"max":2,"ticks":[{"value":0,"label":"0"}]},"series":[{"name":"s","values":[1,2],"labels":["1","2"],"color":1}],"maxHeight":"short"}}"""
        fun charted(text: String) = render(text).replace("[\"t\"]", "[\"t\",\"p\"]").let { it.trimEnd().removeSuffix("}}") + "$chart}}" }
        val widget = widget()
        val host = host(widget)
        rule.setHappyContent { WidgetCard(widget, host = host) }
        val started = interpreter.started.single()
        started.listener.rendered(charted("One"))
        rule.waitForIdle()
        fun height() = rule.node(WidgetTags.card("w1")).fetchSemanticsNode().size.height
        val capped = height()
        rule.node(com.slopus.happy.ui.genui.GenUiTags.EXPAND).performClick()
        rule.waitForIdle()
        val open = height()
        assertTrue("it opened", open > capped)
        started.listener.rendered(charted("Two"))
        rule.waitForIdle()
        rule.onNodeWithText("Two").assertIsDisplayed()
        assertEquals(open, height())
    }
}
