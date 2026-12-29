package com.slopus.happy.widgets

import com.slopus.happy.genui.Action
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** An interpreter that does what the test tells it, and keeps what it was asked. */
class FakeInterpreter : WidgetInterpreter {
    class Started(val script: WidgetScript, val listener: WidgetInterpreter.Listener) : WidgetInterpreter.Running {
        val asked = mutableListOf<String>()
        override fun tap(handler: Long) { asked += "tap $handler" }
        override fun setPaused(paused: Boolean) { asked += if (paused) "pause" else "resume" }
        override fun close() { asked += "close" }
    }

    val started = mutableListOf<Started>()

    override fun start(script: WidgetScript, listener: WidgetInterpreter.Listener): WidgetInterpreter.Running {
        return Started(script, listener).also { started += it }
    }

    companion object {
        /** A card of [text] and, with [handler], a button that taps it. */
        fun render(text: String, handler: Int? = null) =
            """{"genuiRender":1,"root":"c","elements":{"c":{"type":"box","props":{"role":"card"},"children":["t"${if (handler != null) ",\"b\"" else ""}]},
              "t":{"type":"text","props":{"spans":[{"text":"$text"}]}}
              ${if (handler != null) ""","b":{"type":"button","props":{"label":"Tap","action":{"type":"tool","name":"widget.tap","input":{"handler":$handler}},"variant":"primary"}}""" else ""}}}"""

        fun widget(id: String = "w1", version: String = "1", render: String? = render("Served"), script: String? = """{"code":"x = 1","ui":{"type":"card"}}""") = Widget.parse(
            Json.parseToJsonElement(
                """{"id":"$id","name":"W","version":"$version"${render?.let { ",\"render\":$it" } ?: ""}${script?.let { ",\"script\":$it" } ?: ""}}""",
            ),
        )!!
    }
}

/** A widget's `script` read, and its one run: started, shared, paused, closed, and what an error leaves. */
@OptIn(ExperimentalCoroutinesApi::class)
class WidgetScriptsTest {
    private val interpreter = FakeInterpreter()
    private fun TestScope.scripts(of: MutableStateFlow<WidgetsState?>, with: WidgetInterpreter = interpreter) =
        WidgetScripts(with, of, StandardTestDispatcher(testScheduler)) { _, _ -> }

    private fun held(vararg widgets: Widget) = MutableStateFlow<WidgetsState?>(WidgetsState(true, widgets.toList()))

    @Test fun aScriptIsReadWithItsTreeAndPictures() {
        val both = FakeInterpreter.widget(script = """{"code":"x = 1","ui":{"type":"card"},"images":{"a.png":{"file":"media/0","width":4,"height":2,"thumbhash":"h"}}}""")
        assertEquals("x = 1", both.script!!.code)
        assertEquals("""{"type":"card"}""", both.script!!.ui)
        assertEquals("media/0", Json.parseToJsonElement(both.script!!.images!!).jsonObject.getValue("a.png").jsonObject["file"].toString().trim('"'))
        assertFalse(both.codeOnly)
        val alone = FakeInterpreter.widget(render = null, script = """{"code":"x = 1","ui":null}""")
        assertTrue(alone.codeOnly)
        assertNull(alone.script!!.ui)
        assertFalse("a tree without its card isn't a script alone", FakeInterpreter.widget(render = null).codeOnly)
    }

    @Test fun aWidgetWithoutAWholeScriptIsReadAsBefore() {
        val before = FakeInterpreter.widget(script = null)
        assertNull(before.script)
        for (strange in listOf("null", "7", "\"x = 1\"", "{}", """{"code":""}""", """{"code":7}""", """{"code":"x = 1","ui":"card"}""", """{"code":"x = 1","images":[]}""")) {
            assertEquals(strange, before, FakeInterpreter.widget(script = strange))
        }
    }

    @Test fun onlyWidgetTapNamesAHandler() {
        fun input(json: String) = Json.parseToJsonElement(json) as JsonObject
        assertEquals(7L, WidgetScript.handler(Action.Tool("widget.tap", input("""{"handler":7}"""))))
        assertNull(WidgetScript.handler(Action.Tool("widget.tap", input("""{"handler":"7"}"""))))
        assertNull(WidgetScript.handler(Action.Tool("widget.tap", input("{}"))))
        assertNull(WidgetScript.handler(Action.Tool("deploy", input("""{"handler":7}"""))))
        assertNull(WidgetScript.handler(Action.Copy("7")))
    }

    @Test fun placesShareOneRunThatPausesWhenNoneShowsIt() = runTest {
        val widget = FakeInterpreter.widget()
        val scripts = scripts(held(widget))
        val run = scripts.of(widget)!!
        assertSame(run, scripts.of(widget))
        runCurrent()
        assertTrue("nothing starts before it is shown", interpreter.started.isEmpty())
        run.show(); run.show()
        runCurrent()
        val started = interpreter.started.single()
        run.hide()
        runCurrent()
        assertEquals(emptyList<String>(), started.asked)
        run.hide()
        run.show()
        run.tap(7)
        runCurrent()
        assertEquals(listOf("pause", "resume", "tap 7"), started.asked)
        assertEquals(1, interpreter.started.size)
    }

    @Test fun aNewVersionADeleteAndTheEndClose() = runTest {
        val widget = FakeInterpreter.widget()
        val other = FakeInterpreter.widget(id = "w2")
        val state = held(widget, other)
        val scripts = scripts(state)
        val job = launch { scripts.follow() }
        val run = scripts.of(widget)!!.also { it.show() }
        scripts.of(other)!!.show()
        runCurrent()
        val (first, second) = interpreter.started
        first.listener.rendered(FakeInterpreter.render("Drawn"))

        val newer = FakeInterpreter.widget(version = "2")
        state.value = WidgetsState(true, listOf(newer, other))
        assertNull("the old version starts nothing more", scripts.of(widget))
        runCurrent()
        assertEquals(listOf("close"), first.asked)
        first.listener.rendered(FakeInterpreter.render("Late"))
        assertEquals("a closed script draws nothing", listOf("Drawn"), texts(run))
        val next = scripts.of(newer)!!.also { it.show() }
        assertNotSame(run, next)
        runCurrent()
        assertEquals(3, interpreter.started.size)

        state.value = WidgetsState(true, listOf(newer))
        runCurrent()
        assertEquals(listOf("close"), second.asked)

        job.cancel()
        runCurrent()
        assertEquals(listOf("close"), interpreter.started[2].asked)
        assertNull("the session is over", scripts.of(newer))
    }

    @Test fun anErrorKeepsTheLastRender() = runTest {
        val widget = FakeInterpreter.widget()
        val run = scripts(held(widget)).of(widget)!!
        run.show()
        runCurrent()
        val started = interpreter.started.single()
        started.listener.rendered(FakeInterpreter.render("Drawn"))
        for (bad in listOf("nonsense", "{}", """{"genuiRender":1,"root":"i","elements":{"i":{"type":"image","props":{"alt":"","file":"media/9","width":1,"height":1}}}}""")) {
            started.listener.rendered(bad)
            assertEquals(bad, listOf("Drawn"), texts(run))
            assertTrue(run.state.value.failed)
        }
        started.listener.failed("KeyError")
        runCurrent()
        assertEquals(listOf("Drawn"), texts(run))
        assertEquals("it may still be tapped", emptyList<String>(), started.asked)
        started.listener.rendered(FakeInterpreter.render("Again"))
        assertEquals(listOf("Again"), texts(run))
        assertFalse(run.state.value.failed)
    }

    @Test fun theSidebarDrawsItsOwnRenderOnlyWhereTheLastHadOne() = runTest {
        val widget = FakeInterpreter.widget()
        val run = scripts(held(widget)).of(widget)!!
        run.show()
        runCurrent()
        val listener = interpreter.started.single().listener
        fun shown() = listOf(null, Widget.Place.Sidebar).map { place -> texts(run.state.value.document(place)!!).single() }
        listener.rendered(FakeInterpreter.render("Whole"), FakeInterpreter.render("Side"))
        assertEquals(listOf("Whole", "Side"), shown())
        listener.failed("KeyError")
        assertEquals("an error keeps both", listOf("Whole", "Side"), shown())
        listener.rendered(FakeInterpreter.render("Next"))
        assertEquals("not the one before", listOf("Next", "Next"), shown())
        listener.rendered(FakeInterpreter.render("Last"), "nonsense")
        assertEquals(listOf("Last", "Last"), shown())
        assertFalse(run.state.value.failed)
    }

    @Test fun oneThatNeverStartsIsLetGo() = runTest {
        val widget = FakeInterpreter.widget(render = null, script = """{"code":"x"}""")
        val run = scripts(held(widget)).of(widget)!!
        run.show()
        runCurrent()
        interpreter.started.single().listener.failed("SyntaxError")
        run.hide(); run.show()
        runCurrent()
        assertEquals(WidgetRun.State(failed = true), run.state.value)
        assertEquals("closed, and never started again", listOf("close"), interpreter.started.single().asked)

        val without = scripts(held(widget), { _, _ -> error("no core in this build") }).of(widget)!!
        without.show()
        runCurrent()
        assertTrue(without.state.value.failed)
    }

    private fun texts(run: WidgetRun) = texts(run.state.value.document!!)

    private fun texts(document: com.slopus.happy.genui.RenderDocument) = document.elements.values.filterIsInstance<com.slopus.happy.genui.Element.Text>().flatMap { t -> t.spans.map { it.text } }
}
