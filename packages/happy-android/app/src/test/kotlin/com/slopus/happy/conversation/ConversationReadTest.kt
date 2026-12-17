package com.slopus.happy.conversation

import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/** Reading a chat says how far (happy-cluster's §5): the newest message held when a turn ends, at most every 2 s. */
@OptIn(ExperimentalCoroutinesApi::class)
class ConversationReadTest {
    private val signals = MutableSharedFlow<ConversationSignal>(extraBufferCapacity = 64)
    private val jobs = ArrayList<Job>()
    private val reads = ArrayList<Pair<Long, String>>()

    @After fun cancel() = jobs.forEach { it.cancel() }

    private companion object {
        const val MODE = """{"providerId":"codex","modelId":"openai/gpt-5.6-sol","effort":"medium","serviceTier":null,"permissionMode":"auto"}"""
    }

    private fun message(id: String) =
        """{"id":"$id","role":"user","createdAt":1,"content":[{"type":"text","text":"Hi"}],"metadata":{},"status":"accepted","delivery":"queue","mode":$MODE,"runId":null}"""

    @Test fun theNewestHeldIsReadAtMostEveryTwoSeconds() = runTest {
        lateinit var now: () -> Long
        val request: AgentRequest = { _, path, body, _ ->
            if (path.endsWith("/read")) reads += now() to body.toString()
            fun ok(text: String) = TransportResponse(200, body = text.toByteArray())
            when {
                path.endsWith("/bootstrap") -> ok("""{"agent":{"id":"a1","workspaceId":"w1","status":"idle","title":"Chat"},"draft":{"value":null,"updatedAt":null},"pending":[]}""")
                "/messages" in path -> ok("""{"runs":[{"id":"r1","status":"completed","startedAt":1,"endedAt":1,"messages":[${message("m1")},${message("m2")}]}],"hasMore":false}""")
                else -> ok("{}")
            }
        }
        now = { currentTime }
        val finished = ConversationSignal.Event("run.finished", Json.parseToJsonElement("""{"run":{"id":"r2","status":"completed"}}""").jsonObject)
        val chat = Conversation(
            api = ConversationApi(request),
            signals = signals,
            scope = CoroutineScope(StandardTestDispatcher(testScheduler) + SupervisorJob().also { jobs += it }),
            agentId = "a1",
            lane = StandardTestDispatcher(testScheduler),
            io = StandardTestDispatcher(testScheduler),
            disk = StandardTestDispatcher(testScheduler),
            now = { currentTime },
            record = {},
            errorShown = { _, _ -> },
        ).also { it.start() }
        advanceUntilIdle()
        chat.setVisible(true)
        runCurrent()
        signals.emit(ConversationSignal.Event("message.created", Json.parseToJsonElement("""{"runId":"r2","message":${message("m3")}}""").jsonObject))
        signals.emit(finished)
        advanceTimeBy(500)
        signals.emit(ConversationSignal.Event("message.created", Json.parseToJsonElement("""{"runId":"r2","message":${message("m4")}}""").jsonObject))
        signals.emit(finished)
        advanceUntilIdle()
        val asked = reads
        assertEquals(listOf("""{"messageId":"m2"}""", """{"messageId":"m4"}"""), asked.map { it.second })
        assertEquals(2_000L, asked[1].first - asked[0].first)
    }
}
