package com.slopus.happy.presence

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class PeopleNowTest {
    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
    private val asked = mutableListOf<List<String>>()
    private var answer: suspend (List<String>) -> Map<String, PersonNow> = { ids -> ids.associateWith { PersonNow(Presence(false, 10)) } }
    private var served = true

    private fun TestScope.store() = PeopleNow(backgroundScope, events, { served }, { ids -> asked += ids; answer(ids) }).also { runCurrent() }

    private fun TestScope.said(type: String, data: String) {
        events.tryEmit(AgentEvent(null, type, AgentClient.json.parseToJsonElement(data) as JsonObject))
        runCurrent()
    }

    @Test
    fun aPersonIsReadAsAPageFollowsThemAndTheirPresenceAppliedAsItComes() = runTest {
        val people = store()
        assertEquals("nobody is read unasked", emptyList<Any>(), asked)
        backgroundScope.launch { people.follow("u1") }
        runCurrent()
        assertEquals(PersonNow(Presence(false, 10)), people.people.value["u1"])
        said(PeopleNow.UPDATED, """{"userId":"u1","online":true,"lastSeenAt":20}""")
        assertEquals(Presence(true, 20), people.people.value["u1"]?.presence)
        assertEquals("the event is enough", 1, asked.size)
        said(PeopleNow.UPDATED, """{"userId":"u9","online":true,"lastSeenAt":20}""")
        assertNull("nobody else is kept", people.people.value["u9"])
    }

    @Test
    fun aPresenceSaidWhileTheyAreReadStandsOverTheOlderAnswer() = runTest {
        val gate = CompletableDeferred<Unit>()
        val status = UserStatus("🌴", "Away")
        answer = { ids -> gate.await(); ids.associateWith { PersonNow(Presence(false, 10), status) } }
        val people = store()
        backgroundScope.launch { people.follow("u1") }
        runCurrent()
        said(PeopleNow.UPDATED, """{"userId":"u1","online":true,"lastSeenAt":20}""")
        gate.complete(Unit)
        runCurrent()
        assertEquals(PersonNow(Presence(true, 20), status), people.people.value["u1"])
    }

    @Test
    fun aChangedProfileAndAGapReadAgainOnlyWhoIsFollowed() = runTest {
        val people = store()
        val job = backgroundScope.launch { people.follow("u1") }
        runCurrent()
        said("profile.updated", """{"userId":"u2"}""")
        assertEquals(1, asked.size)
        said("profile.updated", """{"userId":"u1"}""")
        assertEquals(2, asked.size)
        said(AgentEvent.HELLO, """{"streamId":"st2","resumed":true,"gap":false}""")
        assertEquals("a resumed stream missed nothing", 2, asked.size)
        said(AgentEvent.HELLO, """{"streamId":"st3","resumed":false}""")
        assertEquals(listOf("u1"), asked.last())
        assertEquals(3, asked.size)
        said(AgentEvent.HELLO, """{"streamId":"st4","resumed":true,"gap":true}""")
        assertEquals(4, asked.size)
        job.cancel()
        runCurrent()
        said("profile.updated", """{"userId":"u1"}""")
        assertEquals("nobody follows them now", 4, asked.size)
    }

    @Test
    fun aFailedReadIsTriedAgainWhileFollowed() = runTest {
        val good = answer
        answer = { error("offline") }
        val people = store()
        backgroundScope.launch { people.follow("u1") }
        runCurrent()
        assertNull(people.people.value["u1"])
        answer = good
        advanceTimeBy(PeopleNow.RETRY_MILLIS + 1)
        assertEquals(PersonNow(Presence(false, 10)), people.people.value["u1"])
        assertEquals(2, asked.size)
    }

    @Test
    fun aServerWithNeitherIsAskedNothing() = runTest {
        served = false
        val people = store()
        backgroundScope.launch { people.follow("u1") }
        advanceTimeBy(60_000)
        assertEquals(emptyList<Any>(), asked)
    }
}
