package com.slopus.happy.clienttools

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException
import kotlin.coroutines.EmptyCoroutineContext

/** The calls' whole life over a server that answers as the contract says (happy-cluster docs/client-tools.md). */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
class ClientToolsTest {
    /** The server's side: the calls open, and what this client told it in order ("k1 running"). */
    private class Server : ClientToolsBackend {
        val registrations = mutableListOf<Pair<String, JsonObject>>()
        val open = LinkedHashMap<String, ClientToolCall>()
        val sent = HashSet<String>()
        val said = mutableListOf<String>()
        val outcomes = mutableListOf<Pair<String, ClientToolOutcome>>()
        var refuseRegistration = false
        /** Posts that arrive and are taken, but whose answers never come back. */
        var loseAnswersTo: String? = null
        /** Holds the answer to `running` until completed. */
        var holdRunning: CompletableDeferred<Unit>? = null
        /** Holds the answer to a registration until completed. */
        var holdRegistration: CompletableDeferred<Unit>? = null
        /** Fails this many posts before they arrive. */
        var failing = 0

        fun send(call: ClientToolCall): ClientToolCall = call.also { open[it.id] = it; sent += it.id }
        fun end(id: String) { open.remove(id) }

        override suspend fun register(streamId: String, registration: JsonObject): List<ClientToolCall>? {
            registrations += streamId to registration
            val calls = open.values.toList()
            holdRegistration?.await()
            return if (refuseRegistration) null else calls
        }

        private fun arrive(line: String) {
            if (failing > 0) { failing--; throw IOException("offline") }
            said += line
        }

        override suspend fun running(callId: String, clientId: String): ClientToolAnswer {
            arrive("$callId running")
            holdRunning?.await()
            return if (callId in open) ClientToolAnswer.Taken else ClientToolAnswer.Ended
        }

        override suspend fun result(callId: String, clientId: String, outcome: ClientToolOutcome): ClientToolAnswer {
            arrive("$callId ${outcome::class.simpleName}")
            outcomes += callId to outcome
            if (loseAnswersTo == callId) throw IOException("lost")
            if (open.remove(callId) == null) return ClientToolAnswer.Ended
            return ClientToolAnswer.Taken
        }
    }

    private class Screen : ClientToolsScreen {
        val did = mutableListOf<String>()
        var hang = false
        var stopped = false
        var shown = true
        var onAct: () -> Unit = {}
        override fun currentView() = ClientToolsView("conversation", "Fix login", "happy://agents/a1").also { did += "view" }
        override suspend fun openLink(url: String) { did += "link $url" }
        override suspend fun switchTab(tab: String) {
            onAct()
            if (hang) try { awaitCancellation() } finally { stopped = true }
            did += "tab $tab"
        }
        override suspend fun createDraft(text: String, agentId: String?): Boolean { did += "draft $agentId $text"; return shown }
        override suspend fun openWebPage(url: String) { did += "web $url" }
    }

    private val server = Server()
    private val screen = Screen()
    private val allowances = ClientToolAllowances(ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("client-tools-test", Context.MODE_PRIVATE).also { it.edit().clear().commit() })
    private val process = ClientToolsProcess(allowances) { ClientToolsDevice("device-1", tablet = false, name = "Pixel", appVersion = "1.2.3") }
        // Read on another thread the first time, which virtual time doesn't wait for.
        .also { runBlocking { it.device() } }
    private val tabs = listOf("home", "files", "settings")

    private fun TestScope.tools(connection: String = "c1") =
        ClientTools(backgroundScope, server, process, connection, main = EmptyCoroutineContext, now = { testScheduler.currentTime })

    /** Connected, on screen and registered. */
    private fun TestScope.ready(): ClientTools = tools().also {
        it.served(true)
        it.show(screen, tabs, active = true)
        it.opened("st1")
        advanceTimeBy(ClientTools.SETTLE_MILLIS + 1)
        runCurrent()
    }

    private fun args(vararg values: Pair<String, String>) = JsonObject(values.toMap().mapValues { JsonPrimitive(it.value) })
    private fun tab(id: String, confirm: Boolean = false, attended: Boolean = true) =
        ClientToolCall(id, "a1", "switch_tab", args("tab" to "files"), confirm = confirm, attended = attended)

    private fun web(id: String, attended: Boolean = true, url: String = "https://example.com/a") = ClientToolCall(id, "a1", "open_web_page", args("url" to url), confirm = true, attended = attended)

    private fun TestScope.call(tools: ClientTools, call: ClientToolCall, times: Int = 1) {
        if (call.id !in server.sent) server.send(call)
        val data = data(call)
        repeat(times) { assertTrue(tools.frame(ClientTools.CALL, data)) }
        runCurrent()
    }

    /** By the stream there is now. */
    private fun ClientTools.frame(event: String, data: String) = stream().frame(event, data)

    private fun data(call: ClientToolCall) =
        """{"call":{"id":"${call.id}","agentId":"${call.agentId}","tool":"${call.tool}","arguments":${call.arguments},"confirm":${call.confirm},"attended":${call.attended},"confirmMs":${call.confirmMs},"timeoutMs":${call.timeoutMs},"createdAt":1}}"""

    private fun toolNames(registration: JsonObject) = (registration["tools"] as JsonArray).map { (it.jsonObject["name"] as JsonPrimitive).content }

    @Test
    fun nothingIsSentWithoutTheCapability() = runTest {
        val tools = tools()
        tools.show(screen, tabs, true)
        tools.opened("st1")
        advanceTimeBy(200_000)
        assertTrue(server.registrations.isEmpty())
        tools.served(false)
        advanceTimeBy(200_000)
        assertTrue(server.registrations.isEmpty())
        // Health may come after the hello: then it goes at once.
        tools.served(true)
        runCurrent()
        assertEquals("st1", server.registrations.single().first)
    }

    @Test
    fun registersAfterEachHelloOnChangesAndEveryMinute() = runTest {
        val tools = ready()
        val first = server.registrations.last().second
        assertEquals(JsonPrimitive(process.clientId), first["clientId"])
        assertEquals(listOf("device-1", "phone", "android", "Pixel", "1.2.3"), listOf("deviceId", "deviceKind", "platform", "name", "appVersion").map { (first[it] as JsonPrimitive).content })
        assertEquals(JsonPrimitive(true), first["active"])
        assertEquals(listOf("get_current_view", "open_link", "switch_tab", "create_draft", "open_web_page"), toolNames(first))
        var sent = server.registrations.size
        // Again a minute on, from the send.
        advanceTimeBy(ClientTools.RENEW_MILLIS + 1)
        assertEquals(++sent, server.registrations.size)
        // Other tabs, and losing the input, are changes; the same said again isn't.
        tools.show(screen, tabs, active = true)
        advanceTimeBy(1_000)
        assertEquals(sent, server.registrations.size)
        tools.show(screen, tabs + "memory", active = false)
        advanceTimeBy(1_000)
        assertEquals(++sent, server.registrations.size)
        assertTrue("memory" in server.registrations.last().second.toString())
        assertEquals(JsonPrimitive(false), server.registrations.last().second["active"])
        // A new stream is told at once, by the same client.
        tools.closed()
        advanceTimeBy(200_000)
        assertEquals("nothing goes without a stream", sent, server.registrations.size)
        tools.opened("st2")
        runCurrent()
        assertEquals("st2", server.registrations.last().first)
        assertEquals(first["clientId"], server.registrations.last().second["clientId"])
    }

    @Test
    fun aRefusedRegistrationWaitsForTheNextMinute() = runTest {
        server.refuseRegistration = true
        ready()
        val sent = server.registrations.size
        advanceTimeBy(ClientTools.RENEW_MILLIS - 2_000)
        assertEquals(sent, server.registrations.size)
        advanceTimeBy(3_000)
        assertEquals(sent + 1, server.registrations.size)
    }

    @Test
    fun withoutAScreenItOffersNoTools() = runTest {
        val tools = ready()
        tools.hide(screen)
        advanceTimeBy(ClientTools.SETTLE_MILLIS + 1)
        assertEquals(emptyList<String>(), toolNames(server.registrations.last().second))
        assertEquals(JsonPrimitive(false), server.registrations.last().second["active"])
        // One that was already on its way is refused, not left waiting.
        call(tools, tab("k1"))
        assertEquals(listOf("k1 Failed"), server.said)
        assertTrue(screen.did.isEmpty())
        // A turn of the phone takes the screen away and brings another at once: nothing is said.
        tools.show(screen, tabs, true)
        advanceTimeBy(1_000)
        val sent = server.registrations.size
        tools.hide(screen); tools.show(Screen(), tabs, true)
        advanceTimeBy(1_000)
        assertTrue(server.registrations.drop(sent).all { toolNames(it.second).size == 5 })
    }

    @Test
    fun aCallActsAtOnceAndPostsOnlyItsResult() = runTest {
        val tools = ready()
        screen.onAct = { assertTrue("nothing is posted before it acts", server.said.isEmpty()) }
        call(tools, tab("k1"))
        assertEquals(listOf("tab files"), screen.did)
        assertEquals(listOf("k1 Completed"), server.said)
        assertEquals(ClientToolOutcome.Completed(args("tab" to "files")), server.outcomes.single().second)
    }

    /** An act needs nothing of the server: with it unreachable, only the result waits. */
    @Test
    fun aCallActsWhileNothingReachesTheServer() = runTest {
        val tools = ready()
        server.failing = 3
        call(tools, tab("k1"))
        call(tools, web("k2"))
        tools.decide(tools.prompts.value.single(), ClientToolDecision.AllowOnce)
        runCurrent()
        assertEquals(listOf("tab files", "web https://example.com/a"), screen.did)
        assertTrue(server.said.isEmpty())
        advanceTimeBy(20_000)
        assertEquals("a lost running is not sent again", setOf("k1 Completed", "k2 Completed"), server.said.toSet())
        assertEquals(2, screen.did.size)
    }

    @Test
    fun allowActsWithoutWaitingForRunningsAnswer() = runTest {
        val tools = ready()
        server.holdRunning = CompletableDeferred()
        call(tools, web("k1"))
        assertTrue("a prompt alone says nothing", server.said.isEmpty())
        tools.decide(tools.prompts.value.single(), ClientToolDecision.AllowOnce)
        runCurrent()
        assertEquals(listOf("web https://example.com/a"), screen.did)
        assertEquals(setOf("k1 running", "k1 Completed"), server.said.toSet())
        // Always allow, chosen now and passed over later, is the same.
        call(tools, web("k2"))
        tools.decide(tools.prompts.value.single(), ClientToolDecision.AlwaysAllow)
        runCurrent()
        call(tools, web("k3"))
        assertEquals(3, screen.did.size)
        assertEquals(setOf("k1", "k2", "k3").flatMap { listOf("$it running", "$it Completed") }.toSet(), server.said.toSet())
    }

    /** `409 call_ended` to `running` is a cancel: what is unfinished stops and says nothing. */
    @Test
    fun runningToldThatItIsOverStopsTheAct() = runTest {
        val tools = ready()
        val gate = CompletableDeferred<Unit>().also { server.holdRunning = it }
        screen.hang = true
        call(tools, tab("k1", confirm = true))
        tools.decide(tools.prompts.value.single(), ClientToolDecision.AllowOnce)
        runCurrent()
        server.end("k1")
        gate.complete(Unit)
        advanceTimeBy(60_000)
        assertTrue("it was stopped", screen.stopped)
        assertEquals(listOf("k1 running"), server.said)
    }

    /** Frozen with the app, a call waits unread in the old stream: it is not handled from there, only as the next registration lists it. */
    @Test
    fun aCallLeftUnreadInASuspendedStreamIsNotRun() = runTest {
        val tools = ready()
        val old = tools.stream()
        tools.suspended()
        tools.hide(screen)
        server.send(tab("k1")); server.send(tab("k2"))
        assertTrue(old.frame(ClientTools.CALL, data(tab("k1"))))
        assertTrue("one opened behind another app too", tools.stream().frame(ClientTools.CALL, data(tab("k1"))))
        tools.returned()
        tools.show(screen, tabs, true)
        old.frame(ClientTools.CALL, data(tab("k1")))
        old.frame(ClientTools.CALL, data(tab("k2")))
        runCurrent()
        assertTrue(screen.did.isEmpty())
        assertTrue("and nothing is said of it", server.said.isEmpty())
        // The first was over meanwhile, the second is still open.
        server.end("k1")
        tools.closed()
        tools.opened("st2")
        advanceTimeBy(1_000)
        assertEquals(listOf("k2 Completed"), server.said)
        assertEquals(1, screen.did.size)
        tools.stream().frame(ClientTools.CALL, data(server.send(tab("k3"))))
        runCurrent()
        assertEquals(2, screen.did.size)
    }

    /** A cancel is true however long it waited, so the prompt that was up goes. */
    @Test
    fun aCancelFromASuspendedStreamStillCounts() = runTest {
        val tools = ready()
        val old = tools.stream()
        old.frame(ClientTools.CALL, data(server.send(web("k1"))))
        runCurrent()
        tools.suspended()
        tools.returned()
        old.frame(ClientTools.CANCEL, """{"callId":"k1","reason":"timeout"}""")
        runCurrent()
        assertTrue(tools.prompts.value.isEmpty())
    }

    /** The answer to a registration can wait unread as a frame can. */
    @Test
    fun aRegistrationAnsweredBeforeTheAppWasSuspendedBringsNoCalls() = runTest {
        val tools = ready()
        val gate = CompletableDeferred<Unit>().also { server.holdRegistration = it }
        server.send(tab("k1"))
        advanceTimeBy(ClientTools.RENEW_MILLIS)
        tools.suspended()
        tools.returned()
        server.end("k1")
        gate.complete(Unit)
        runCurrent()
        assertTrue(screen.did.isEmpty())
        assertTrue(server.said.isEmpty())
    }

    /** The phone slept with the prompt up: its timer stood still, but the time is over. */
    @Test
    fun aPromptWhoseTimeRanOutInSleepIsGoneOnReturn() = runTest {
        var slept = 0L
        val tools = ClientTools(backgroundScope, server, process, "c1", main = EmptyCoroutineContext, now = { testScheduler.currentTime + slept })
        tools.served(true); tools.show(screen, tabs, true); tools.opened("st1")
        advanceTimeBy(1_000)
        call(tools, web("k1"))
        call(tools, web("k2").copy(confirmMs = 600_000))
        tools.suspended()
        slept = ClientToolCall.CONFIRM_MILLIS
        tools.returned()
        runCurrent()
        assertEquals(listOf("k2"), tools.prompts.value.map { it.call.id })
        // Even a tap that comes first starts nothing.
        slept = 700_000
        tools.decide(tools.prompts.value.single(), ClientToolDecision.AllowOnce)
        runCurrent()
        assertTrue(screen.did.isEmpty())
        assertTrue(server.said.isEmpty())
    }

    /** Held up past its time before it could start, a call is dropped, not failed. */
    @Test
    fun aCallThatCouldNotStartInTimeIsDropped() = runTest {
        var late = 0L
        val tools = ClientTools(backgroundScope, server, process, "c1", main = EmptyCoroutineContext, now = { testScheduler.currentTime + late })
        tools.served(true); tools.show(screen, tabs, true); tools.opened("st1")
        advanceTimeBy(1_000)
        tools.frame(ClientTools.CALL, data(server.send(tab("k1"))))
        late = ClientToolCall.TIMEOUT_MILLIS
        runCurrent()
        assertTrue(screen.did.isEmpty())
        assertTrue(server.said.isEmpty())
    }

    @Test
    fun aDuplicateCallActsOnce() = runTest {
        val tools = ready()
        call(tools, tab("k1"), times = 3)
        call(tools, tab("k1"), times = 2)
        assertEquals(listOf("tab files"), screen.did)
        assertEquals("one that has ended is answered the same again", setOf("k1 Completed"), server.said.toSet())
        assertEquals(1, server.outcomes.toSet().size)
    }

    @Test
    fun allowingRunsItAndDenyingDoesNot() = runTest {
        val tools = ready()
        call(tools, web("k1"))
        val prompt = tools.prompts.value.single()
        assertEquals("open_web_page", prompt.tool.name)
        assertEquals("https://example.com/a", prompt.details.single().value)
        assertTrue(server.said.isEmpty())
        tools.decide(prompt, ClientToolDecision.AllowOnce)
        runCurrent()
        assertEquals(listOf("web https://example.com/a"), screen.did)
        assertTrue(tools.prompts.value.isEmpty())
        server.said.clear()
        call(tools, web("k2"))
        tools.decide(tools.prompts.value.single(), ClientToolDecision.DontAllow)
        runCurrent()
        assertEquals(listOf("k2 Denied"), server.said)
        assertEquals(1, screen.did.size)
        // Allow once covered that call alone.
        call(tools, web("k3"))
        assertEquals(1, tools.prompts.value.size)
    }

    @Test
    fun aCancelTakesThePromptAwayAndNothingIsDone() = runTest {
        val tools = ready()
        call(tools, web("k1"))
        val prompt = tools.prompts.value.single()
        server.end("k1")
        assertTrue(tools.frame(ClientTools.CANCEL, """{"callId":"k1","reason":"aborted"}"""))
        runCurrent()
        assertTrue(tools.prompts.value.isEmpty())
        // A tap already on its way changes nothing.
        tools.decide(prompt, ClientToolDecision.AllowOnce)
        advanceTimeBy(10_000)
        assertTrue(screen.did.isEmpty())
        assertTrue(server.said.isEmpty())
        // Cancelled before it came, it never starts.
        tools.frame(ClientTools.CANCEL, """{"callId":"k2","reason":"timeout"}""")
        call(tools, tab("k2"))
        assertTrue(screen.did.isEmpty())
        assertTrue(server.said.isEmpty())
    }

    @Test
    fun aCancelStopsWhatIsRunning() = runTest {
        val tools = ready()
        screen.hang = true
        call(tools, tab("k1"))
        tools.frame(ClientTools.CANCEL, """{"callId":"k1","reason":"aborted"}""")
        advanceTimeBy(60_000)
        assertTrue(screen.stopped)
        assertTrue(server.said.isEmpty())
    }

    @Test
    fun promptsQueueAndTheTimeOfEachRuns() = runTest {
        val tools = ready()
        call(tools, web("k1"))
        call(tools, web("k2", url = "https://example.org/b"))
        assertEquals(listOf("k1", "k2"), tools.prompts.value.map { it.call.id })
        tools.decide(tools.prompts.value.first(), ClientToolDecision.DontAllow)
        runCurrent()
        assertEquals(listOf("k2"), tools.prompts.value.map { it.call.id })
        // The second's time counted while it waited.
        advanceTimeBy(ClientToolCall.CONFIRM_MILLIS + 1)
        assertTrue(tools.prompts.value.isEmpty())
        assertTrue(screen.did.isEmpty())
    }

    @Test
    fun alwaysAllowCoversTheToolOnThisServerForAttendedRunsUntilRevoked() = runTest {
        val tools = ready()
        call(tools, web("k1"))
        call(tools, web("k2"))
        call(tools, web("k3", attended = false))
        tools.decide(tools.prompts.value.first(), ClientToolDecision.AlwaysAllow)
        runCurrent()
        assertEquals("the one waiting behind it is covered, the unattended one isn't", listOf("k3"), tools.prompts.value.map { it.call.id })
        assertEquals(2, screen.did.size)
        tools.decide(tools.prompts.value.single(), ClientToolDecision.DontAllow)
        call(tools, web("k4"))
        assertEquals(3, screen.did.size)
        // An unattended run is always asked about, whichever tool.
        call(tools, ClientToolCall("k5", "a1", "get_current_view", confirm = true, attended = false))
        assertEquals(listOf("k5"), tools.prompts.value.map { it.call.id })
        tools.decide(tools.prompts.value.single(), ClientToolDecision.AllowOnce)
        runCurrent()
        call(tools, ClientToolCall("k6", "a1", "get_current_view", confirm = true, attended = false))
        assertEquals(listOf("k6"), tools.prompts.value.map { it.call.id })
        assertFalse(allowances.allows("c2", "open_web_page"))
        allowances.revoke("c1", "open_web_page")
        call(tools, web("k7"))
        assertEquals(listOf("k6", "k7"), tools.prompts.value.map { it.call.id })
    }

    /** Always allow never covers an unattended run, so there it is no answer: nothing is kept, and the person is still asked. */
    @Test
    fun anUnattendedRunCannotBeAlwaysAllowed() = runTest {
        val tools = ready()
        call(tools, web("k1", attended = false))
        val prompt = tools.prompts.value.single()
        assertFalse(prompt.canAlwaysAllow)
        tools.decide(prompt, ClientToolDecision.AlwaysAllow)
        runCurrent()
        assertEquals(listOf(prompt), tools.prompts.value)
        assertTrue(screen.did.isEmpty())
        assertFalse(allowances.allows("c1", "open_web_page"))
        tools.decide(prompt, ClientToolDecision.AllowOnce)
        runCurrent()
        assertEquals(listOf("web https://example.com/a"), screen.did)
        // The tool was not allowed for attended runs on the way.
        call(tools, web("k2"))
        assertTrue(tools.prompts.value.single().canAlwaysAllow)
    }

    /** The server says to ask always, but the tool's own word holds even if it doesn't. */
    @Test
    fun aWebPageIsAskedAboutWhateverTheServerSays() = runTest {
        val tools = ready()
        call(tools, web("k1").copy(confirm = false))
        assertEquals(1, tools.prompts.value.size)
        assertTrue(screen.did.isEmpty())
    }

    @Test
    fun aReconnectFindsTheCallThatWasSentMeanwhile() = runTest {
        val tools = ready()
        tools.closed()
        server.send(tab("k1"))
        tools.opened("st2")
        runCurrent()
        assertEquals(listOf("tab files"), screen.did)
        // Its frame, late, is the same call.
        call(tools, tab("k1"))
        assertEquals(1, screen.did.size)
    }

    @Test
    fun aPromptOutlivesAReconnectWhileItsCallIsOpen() = runTest {
        val tools = ready()
        call(tools, web("k1"))
        tools.closed()
        tools.opened("st2")
        runCurrent()
        assertEquals(listOf("k1"), tools.prompts.value.map { it.call.id })
        // Ended while the stream was down, so no cancel came: the next answer doesn't list it.
        tools.closed()
        server.end("k1")
        tools.opened("st3")
        runCurrent()
        assertTrue(tools.prompts.value.isEmpty())
        assertTrue(screen.did.isEmpty())
    }

    /** `calls` lists what this client has already, on every renewal: a running one is left alone, an answered one answered again. */
    @Test
    fun aListedCallIsIgnoredUnlessItsAnswerWasLost() = runTest {
        val tools = ready()
        screen.hang = true
        call(tools, tab("k1").copy(timeoutMs = 100_000))
        advanceTimeBy(ClientTools.RENEW_MILLIS + 1)
        assertTrue(server.said.isEmpty())
        screen.hang = false
        server.loseAnswersTo = "k2"
        call(tools, web("k2"))
        tools.decide(tools.prompts.value.single(), ClientToolDecision.AllowOnce)
        advanceTimeBy(ClientTools.GIVE_UP_MILLIS + 1_000)
        val before = server.outcomes.filter { it.first == "k2" }
        assertEquals("the same answer each time", 1, before.map { it.second }.toSet().size)
        // Given up on; the server still lists it, so it is told again at the next renewal.
        server.loseAnswersTo = null
        advanceTimeBy(ClientTools.RENEW_MILLIS + 1)
        val after = server.outcomes.filter { it.first == "k2" }
        assertTrue(after.size > before.size)
        assertEquals(before.first().second, after.last().second)
        assertFalse("k2" in server.open)
        assertEquals("done once", 1, screen.did.count { it.startsWith("web") })
    }

    /** Opening a page puts the app behind the browser: the stream ends and the screen goes, and the answer still goes. */
    @Test
    fun anAnswerOutlivesTheStream() = runTest {
        val tools = ready()
        call(tools, web("k1"))
        server.failing = 4
        tools.decide(tools.prompts.value.single(), ClientToolDecision.AllowOnce)
        runCurrent()
        assertEquals(1, screen.did.size)
        tools.closed()
        tools.suspended()
        tools.hide(screen)
        assertTrue(server.said.isEmpty())
        advanceTimeBy(10_000)
        assertEquals(listOf("k1 Completed"), server.said)
        assertFalse("k1" in server.open)
    }

    @Test
    fun lostPostsAreSentAgainAndActOnce() = runTest {
        val tools = ready()
        server.failing = 3
        call(tools, tab("k1"))
        advanceTimeBy(20_000)
        assertEquals(listOf("k1 Completed"), server.said)
        assertEquals(1, screen.did.size)
    }

    /** Saved either way, so it is completed; the model is told whether the person sees it. */
    @Test
    fun aDraftSaysWhetherItIsShown() = runTest {
        val tools = ready()
        fun draft(id: String) = ClientToolCall(id, "a1", "create_draft", args("text" to "Hi", "agentId" to "a2"), confirm = false)
        call(tools, draft("k1"))
        screen.shown = false
        call(tools, draft("k2"))
        fun result(shown: Boolean) = ClientToolOutcome.Completed(JsonObject(mapOf("saved" to JsonPrimitive(true), "shown" to JsonPrimitive(shown), "sent" to JsonPrimitive(false))))
        assertEquals(listOf(result(true), result(false)), server.outcomes.map { it.second })
    }

    @Test
    fun badArgumentsUnknownToolsAndSlowOnesFail() = runTest {
        val tools = ready()
        call(tools, ClientToolCall("k1", "a1", "open_window", confirm = false))
        call(tools, ClientToolCall("k2", "a1", "switch_tab", args("tab" to "nowhere"), confirm = false))
        call(tools, ClientToolCall("k3", "a1", "open_web_page", args("url" to "http://example.com"), confirm = true))
        assertEquals(listOf("k1", "k2", "k3"), server.outcomes.filter { it.second is ClientToolOutcome.Failed }.map { it.first })
        assertTrue(tools.prompts.value.isEmpty())
        screen.hang = true
        call(tools, tab("k4"))
        advanceTimeBy(ClientToolCall.TIMEOUT_MILLIS + 1)
        assertTrue(server.outcomes.last().second is ClientToolOutcome.Failed)
        assertTrue(screen.did.isEmpty())
    }
}
