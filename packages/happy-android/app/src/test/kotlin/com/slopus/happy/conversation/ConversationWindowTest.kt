package com.slopus.happy.conversation

import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A conversation opened at one message (happy-cluster's §3.5 and §9): one held is brought on screen
 * at once; one further back is read as the window around it, which reads on as the reader comes down
 * and is the newest again once it reaches it.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ConversationWindowTest {
    private val signals = MutableSharedFlow<ConversationSignal>(extraBufferCapacity = 64)
    private val jobs = ArrayList<Job>()
    private val requests = ArrayList<String>()

    @After fun cancel() = jobs.forEach { it.cancel() }

    private companion object {
        const val MODE = """{"providerId":"codex","modelId":"openai/gpt-5.6-sol","effort":"medium","serviceTier":null,"permissionMode":"auto"}"""
    }

    /** Runs r1..r50 of two messages each, m1..m100, oldest first. */
    private fun run(n: Int) = """{"id":"r$n","status":"completed","startedAt":$n,"endedAt":$n,"messages":[${message(2 * n - 1)},${message(2 * n)}]}"""
    private fun message(n: Int) = """{"id":"m$n","role":"user","createdAt":$n,"content":[{"type":"text","text":"Message $n"}],"metadata":{},"status":"accepted","delivery":"queue","mode":$MODE,"runId":null}"""
    private fun runs(range: IntRange) = range.joinToString(",") { run(it) }

    /** A message waiting when the chat opened, and whether the agent has taken it since, into a run after the fiftieth. */
    private var waiting = false
    private var taken = false
    private val u1 get() = """{"id":"u1","role":"user","createdAt":101,"content":[{"type":"text","text":"Go"}],"metadata":{},"status":"${if (taken) "accepted" else "pending"}","delivery":"queue","mode":$MODE,"runId":${if (taken) "\"r51\"" else "null"}}"""
    private val newest get() = if (taken) """,{"id":"r51","status":"running","startedAt":51,"messages":[$u1]}""" else ""
    private val started = ConversationSignal.Event("run.started", kotlinx.serialization.json.Json.parseToJsonElement("""{"agentId":"a1","run":{"id":"r51","status":"running","startedAt":51},"acceptedMessageIds":["u1"]}""") as kotlinx.serialization.json.JsonObject)

    private val request: AgentRequest = { method, path, _, _ ->
        requests += "$method $path"
        val query = path.substringAfter('?', "")
        fun ok(text: String) = TransportResponse(200, body = text.toByteArray())
        when {
            path.endsWith("/bootstrap") -> ok("""{"agent":{"id":"a1","workspaceId":"w1","status":"idle","title":"Long"},"draft":{"value":null,"updatedAt":null},"pending":[${if (waiting && !taken) u1 else ""}]}""")
            "around=gone" in query -> TransportResponse(404, body = """{"error":"Not found.","code":"not_found"}""".toByteArray())
            "around=m10" in query -> ok("""{"runs":[${runs(3..8)}],"hasMore":true,"hasMoreBefore":true,"hasMoreAfter":true}""")
            "around=m80" in query -> ok("""{"runs":[${runs(37..43)}],"hasMore":true,"hasMoreBefore":true,"hasMoreAfter":true}""")
            "around=m79" in query -> ok("""{"runs":[${runs(40..50)}$newest],"hasMore":true,"hasMoreBefore":true,"hasMoreAfter":false}""")
            "after=m16" in query -> ok("""{"runs":[${runs(9..12)}],"hasMore":true}""")
            "after=m24" in query -> ok("""{"runs":[${runs(13..50)}$newest],"hasMore":false}""")
            "after=m100" in query -> ok("""{"runs":[${newest.removePrefix(",")}],"hasMore":false}""")
            "/messages" in path -> ok("""{"runs":[${runs(41..50)}$newest],"hasMore":true}""")
            path.endsWith("/send") -> TransportResponse(202, body = "{}".toByteArray())
            else -> ok("{}")
        }
    }

    private fun TestScope.conversation() = Conversation(
        api = ConversationApi(request),
        signals = signals,
        scope = CoroutineScope(StandardTestDispatcher(testScheduler) + SupervisorJob().also { jobs += it }),
        agentId = "a1",
        lane = StandardTestDispatcher(testScheduler),
        io = StandardTestDispatcher(testScheduler),
        disk = StandardTestDispatcher(testScheduler),
        now = { 1000L },
        record = {},
        errorShown = { _, _ -> },
    ).also { it.start() }

    private fun ConversationState.ids() = rows.mapNotNull { (it as? ConversationRow.User)?.messageId }

    /** Every state shown on the way, not only the last: a key twice in one of them ends the app. */
    private fun TestScope.shown(chat: Conversation): List<List<String>> = ArrayList<List<String>>().also { seen ->
        CoroutineScope(kotlinx.coroutines.test.UnconfinedTestDispatcher(testScheduler) + Job().also { jobs += it })
            .launch { chat.state.collect { state -> seen += state.rows.map { it.key } } }
    }

    private fun assertOnce(shown: List<List<String>>) {
        assertEquals("u1:user", shown.last().first())
        for (keys in shown) assertEquals(keys.distinct(), keys)
    }

    @Test fun `a message taken while the reader was at a window shows once as they come down to it`() = runTest {
        waiting = true
        val chat = conversation()
        val shown = shown(chat)
        chat.goTo("m10")
        advanceUntilIdle()
        taken = true
        signals.emit(started)
        repeat(2) { chat.loadNewer(); advanceUntilIdle() }
        assertOnce(shown)
    }

    @Test fun `a window that brings the run a message was taken into, before its event, shows it once`() = runTest {
        waiting = true
        val chat = conversation()
        advanceUntilIdle()
        val shown = shown(chat)
        taken = true
        chat.goTo("m79")
        advanceUntilIdle()
        signals.emit(started)
        advanceUntilIdle()
        assertOnce(shown)
    }

    @Test fun `a message sent and taken before its copy is read stays on screen`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        assertTrue(chat.sendAs("u1", "Go"))
        advanceUntilIdle()
        val shown = shown(chat)
        signals.emit(started)
        advanceUntilIdle()
        assertOnce(shown)
        for (keys in shown) assertTrue("u1:user" in keys)
    }

    @Test fun `a message held is brought on screen at once`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        chat.goTo("m95")
        advanceUntilIdle()
        assertEquals(MessageFocus("m95", 1), chat.state.value.focus)
        assertTrue(requests.none { "around=" in it })
        assertFalse(chat.state.value.newerHidden)
    }

    @Test fun `opened at an older message, nothing newer is read meanwhile`() = runTest {
        val chat = conversation()
        chat.setVisible(true)
        chat.goTo("m10")
        advanceUntilIdle()
        assertEquals("m10", chat.state.value.focus?.messageId)
        assertTrue("the newest wasn't on screen: ${requests}", requests.none { it.startsWith("POST") && it.endsWith("/read") })
    }

    @Test fun `opened at a held message below which more wait, nothing is read until the newest is in sight`() = runTest {
        val chat = conversation()
        chat.setVisible(true)
        chat.goTo("m95")
        advanceUntilIdle()
        assertEquals("m95", chat.state.value.focus?.messageId)
        assertEquals(0, requests.count { it.startsWith("POST") && it.endsWith("/read") })
        chat.setVisible(true)
        advanceUntilIdle()
        assertEquals(1, requests.count { it.startsWith("POST") && it.endsWith("/read") })
    }

    @Test fun `opened at the newest message, it is read`() = runTest {
        val chat = conversation()
        chat.setVisible(true)
        chat.goTo("m100")
        advanceUntilIdle()
        assertEquals(1, requests.count { it.startsWith("POST") && it.endsWith("/read") })
    }

    @Test fun `a message further back is read as its window, joined to what is held where they meet`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        chat.goTo("m80")
        advanceUntilIdle()
        val state = chat.state.value
        assertEquals((73..100).map { "m$it" }.reversed(), state.ids())
        assertFalse("it meets the newest runs", state.newerHidden)
        assertEquals("m80", state.focus?.messageId)
    }

    @Test fun `a window apart from the newest stands alone, and what is new waits outside it`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        chat.goTo("m10")
        advanceUntilIdle()
        assertEquals((5..16).map { "m$it" }.reversed(), chat.state.value.ids())
        assertTrue(chat.state.value.newerHidden)
        assertTrue(chat.state.value.hasMore)
        signals.emit(ConversationSignal.Event("message.created", Json.parseToJsonElement("""{"runId":"r51","message":${message(101)}}""").jsonObject))
        advanceUntilIdle()
        assertEquals((5..16).map { "m$it" }.reversed(), chat.state.value.ids())
    }

    @Test fun `coming down a window reads on, and past its last page it is the newest again`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        chat.goTo("m10")
        advanceUntilIdle()
        chat.loadNewer()
        advanceUntilIdle()
        assertEquals("m24", chat.state.value.ids().first())
        assertTrue(chat.state.value.newerHidden)
        chat.loadNewer()
        advanceUntilIdle()
        val state = chat.state.value
        assertFalse(state.newerHidden)
        assertEquals((5..100).map { "m$it" }.reversed(), state.ids())
        assertTrue("caught up from its newest", requests.any { "after=m100" in it })
    }

    @Test fun `the way down from a window reads the newest whole`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        chat.goTo("m10")
        advanceUntilIdle()
        chat.jumpToLatest()
        advanceUntilIdle()
        assertFalse(chat.state.value.newerHidden)
        assertEquals((81..100).map { "m$it" }.reversed(), chat.state.value.ids())
    }

    @Test fun `sending from a window goes down to the newest, where the message is`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        chat.goTo("m10")
        advanceUntilIdle()
        chat.send("Hello")
        advanceUntilIdle()
        val state = chat.state.value
        assertFalse(state.newerHidden)
        assertEquals("Hello", (state.rows.first() as ConversationRow.User).text)
        assertEquals("m100", state.ids()[1])
    }

    @Test fun `a message that isn't there says so and nothing moves`() = runTest {
        val chat = conversation()
        advanceUntilIdle()
        chat.goTo("gone")
        advanceUntilIdle()
        assertEquals(Problem.MessageUnavailable, chat.state.value.alert)
        assertNull(chat.state.value.focus)
        assertEquals((81..100).map { "m$it" }.reversed(), chat.state.value.ids())
    }
}
