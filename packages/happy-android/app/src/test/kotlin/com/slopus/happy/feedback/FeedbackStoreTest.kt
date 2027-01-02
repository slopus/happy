package com.slopus.happy.feedback

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

private const val INSTANCE = "tz4a98xxat96iws9zmbrgj3a"
private val onCloud = FeedbackContext("0.4.87", FeedbackPlace(FeedbackPlaceKind.Chat, "happy://agents/a1", "acme", INSTANCE))

/**
 * The report as the intake takes it (feedback contract: one host in every
 * mode, an unknown or bad field refuses it whole), its id, and the draft:
 * desktop's `feedbackStore` rules.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class FeedbackStoreTest {
    private class Kept(var draft: FeedbackDraft? = null) : FeedbackDrafts {
        var saves = 0
        override fun load() = draft
        override fun save(draft: FeedbackDraft?) {
            saves++
            this.draft = draft
        }
    }

    private val sent = mutableListOf<FeedbackReport>()
    private val kept = Kept()
    private var answer: suspend () -> FeedbackAnswer = { FeedbackAnswer(204) }
    private var made = 0

    private fun TestScope.store(appVersion: String? = "2027.1.1", os: String? = "Android 16") = FeedbackStore(
        appVersion, os, { report -> sent += report; answer() }, kept, backgroundScope, StandardTestDispatcher(testScheduler),
        newId = { "00000000-0000-4000-8000-00000000000${++made}" },
    )

    private fun FeedbackReport.json(): JsonObject = Json.parseToJsonElement(body().decodeToString()).jsonObject

    private fun TestScope.send(store: FeedbackStore, text: String, from: FeedbackContext = FeedbackContext()) {
        store.edit(text)
        store.send(from)
        runCurrent()
    }

    // The body, by mode.

    @Test
    fun onHappyCloudTheServerAndTheOpenPageGoAlong() = runTest {
        send(store(), "  The bar flickers \n", onCloud)
        assertEquals(
            """{"id":"00000000-0000-4000-8000-000000000001","text":"The bar flickers","appVersion":"2027.1.1","os":"Android 16","agentVersion":"0.4.87","sentFrom":{"serverName":"acme","serverId":"$INSTANCE","link":"happy://agents/a1"},"client":"android"}""",
            sent.single().body().decodeToString(),
        )
    }

    @Test
    fun onAnyOtherHappyAgentOnlyTheLinkNamesThePlace() = runTest {
        send(store(), "Hi", FeedbackContext("0.4.87", FeedbackPlace(FeedbackPlaceKind.Page, "happy://settings/general")))
        val body = sent.single().json()
        assertEquals("0.4.87", body.getValue("agentVersion").jsonPrimitive.content)
        val from = body.getValue("sentFrom").jsonObject
        assertEquals(setOf("serverName", "serverId", "link"), from.keys)
        assertEquals(JsonNull, from["serverName"])
        assertEquals(JsonNull, from["serverId"])
    }

    @Test
    fun onHappyCliAndSignedOutNothingOfAnAccountGoesAlong() = runTest {
        send(store(), "Hi")
        val body = sent.single().json()
        assertEquals(setOf("id", "text", "client", "appVersion", "os", "agentVersion", "sentFrom"), body.keys)
        assertEquals("android", body.getValue("client").jsonPrimitive.content)
        assertEquals(JsonNull, body["agentVersion"])
        assertEquals(JsonNull, body["sentFrom"])
    }

    /** One bad field refuses the report for good, so it goes without it. */
    @Test
    fun whatTheIntakeWouldRefuseIsLeftOut() = runTest {
        fun checked(link: String = "happy://agents/a1", name: String? = null, id: String? = null) =
            FeedbackContext("1", FeedbackPlace(FeedbackPlaceKind.Chat, link, name, id)).checked().place
        // The UUID the server list gives is not the instance id.
        assertNull(checked(id = "4b7f7a52-5d5e-4f3a-9a51-0a8c3d1f2b6e")!!.serverId)
        assertEquals(INSTANCE, checked(id = INSTANCE)!!.serverId)
        for (bad in listOf("ab", "-acme", "acme-", "Acme", "acme.happy-clusters.com", "a".repeat(33))) assertNull(bad, checked(name = bad)!!.serverName)
        for (good in listOf("abc", "a-b", "a".repeat(32))) assertEquals(good, checked(name = good)!!.serverName)
        for (bad in listOf("happy://", "https://example.com/a", "file:///a", "happy://agents/a b", "happy://agents/é", "happy://" + "a".repeat(493))) assertNull(bad, checked(bad))
        for (good in listOf("https://link.happy.page/a", "happy://" + "a".repeat(492))) assertEquals(good, checked(good)!!.link)

        send(store(appVersion = "v".repeat(140), os = " "), "Hi", FeedbackContext("😀".repeat(101)))
        assertEquals("v".repeat(100), sent.single().appVersion)
        assertNull(sent.single().os)
        assertEquals("😀".repeat(100), sent.single().agentVersion)
    }

    @Test
    fun theLimitCountsCharactersAndTheBodyIsPlainUtf8() = runTest {
        val store = store()
        send(store, "😀".repeat(10_000) + "\u0000 ")
        assertEquals("😀".repeat(10_000), sent.single().text)
        assertTrue("fits the intake's 64 KiB", sent.single().body().size < 64 * 1024)
        store.restart()
        store.edit("a".repeat(10_001))
        assertTrue(store.state.value.tooLong)
        assertFalse(store.state.value.sendable)
        store.send(FeedbackContext())
        runCurrent()
        assertEquals("nothing too long is sent", 1, sent.size)
    }

    @Test
    fun anIdIsALowercaseUuid() = runTest {
        val store = FeedbackStore("1", null, { sent += it; FeedbackAnswer(204) }, kept, backgroundScope, StandardTestDispatcher(testScheduler))
        send(store, "Hi")
        assertTrue(Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}").matches(sent.single().id))
    }

    // The id.

    @Test
    fun aRetryIsTheSameReportWhereverThePersonIsNow() = runTest {
        answer = { throw IOException("offline") }
        val store = store()
        send(store, "It broke", onCloud)
        assertEquals(FeedbackFailure.Unreachable, store.state.value.failure)
        assertEquals("It broke", store.state.value.text)
        assertEquals("the form says what the first send took", onCloud, store.state.value.context)
        // Sent again from elsewhere, even after an edit taken back.
        store.edit("It broke, badly")
        assertNull("an edit takes the error away", store.state.value.failure)
        assertNull(store.state.value.context)
        store.edit("It broke ")
        store.send(FeedbackContext())
        runCurrent()
        assertEquals(2, sent.size)
        assertEquals(sent[0], sent[1])
    }

    @Test
    fun anEditAfterAFailureIsAnotherReport() = runTest {
        answer = { FeedbackAnswer(503) }
        val store = store()
        send(store, "It broke", onCloud)
        send(store, "It broke again")
        assertNotEquals(sent[0].id, sent[1].id)
        assertNull("with where it was sent from now", sent[1].sentFrom)
    }

    @Test
    fun theNextReportAfterOneStoredHasItsOwnId() = runTest {
        val store = store()
        send(store, "Same words")
        assertEquals(FeedbackPhase.Sent, store.state.value.phase)
        assertEquals("", store.state.value.text)
        store.restart()
        assertEquals(FeedbackPhase.Writing, store.state.value.phase)
        send(store, "Same words")
        assertEquals(listOf("1", "2"), sent.map { it.id.takeLast(1) })
    }

    // Answers.

    @Test
    fun everyAnswerKeepsTheTextAndSaysWhatToDo() = runTest {
        val store = store()
        store.edit("It broke")
        for ((answered, failure) in listOf(
            FeedbackAnswer(400) to FeedbackFailure.Refused,
            FeedbackAnswer(413) to FeedbackFailure.TooLong,
            FeedbackAnswer(429, 3_600) to FeedbackFailure.Busy(60),
            FeedbackAnswer(429, 61) to FeedbackFailure.Busy(2),
            FeedbackAnswer(429, 0) to FeedbackFailure.Busy(1),
            FeedbackAnswer(429) to FeedbackFailure.Busy(1),
            FeedbackAnswer(302) to FeedbackFailure.Refused,
            FeedbackAnswer(503) to FeedbackFailure.Refused,
        )) {
            answer = { answered }
            store.send(FeedbackContext())
            runCurrent()
            assertEquals("$answered", failure, store.state.value.failure)
            assertEquals("It broke", store.state.value.text)
            assertTrue("it can be sent again", store.state.value.sendable)
        }
        advanceTimeBy(3_600_000)
        assertEquals("nothing sends itself again", 8, sent.size)
        assertEquals(1, sent.map { it.id }.toSet().size)
    }

    @Test
    fun whileItIsSentItTakesNoEditAndNoSecondSend() = runTest {
        val answered = CompletableDeferred<FeedbackAnswer>()
        answer = { answered.await() }
        val store = store()
        send(store, "Hi")
        assertEquals(FeedbackPhase.Sending, store.state.value.phase)
        store.edit("Hi there")
        store.send(FeedbackContext())
        runCurrent()
        assertEquals("Hi", store.state.value.text)
        assertEquals(1, sent.size)
        answered.complete(FeedbackAnswer(204))
        runCurrent()
        assertEquals(FeedbackPhase.Sent, store.state.value.phase)
    }

    // The draft.

    @Test
    fun theDraftOutlivesTheProcess() = runTest {
        store().edit("Half a thought")
        advanceTimeBy(1_000)
        assertEquals("Half a thought", store().state.value.text)
    }

    @Test
    fun aReportWhoseAnswerNeverCameKeepsItsIdAcrossTheProcess() = runTest {
        answer = { CompletableDeferred<FeedbackAnswer>().await() }
        send(store(), "It broke", onCloud)
        assertEquals("kept before it went", sent.single(), kept.draft!!.attempt!!.report)
        // The process died there. The next one shows the text, and sends the same report.
        answer = { FeedbackAnswer(204) }
        val next = store()
        assertEquals(FeedbackPhase.Writing, next.state.value.phase)
        assertNull("nothing failed that this one saw", next.state.value.failure)
        next.send(FeedbackContext())
        runCurrent()
        assertEquals(sent[0], sent[1])
        assertNull("nothing is kept of a report that was stored", kept.draft)
    }

    @Test
    fun anEmptiedOrClearedDraftLeavesNothing() = runTest {
        val store = store()
        store.edit("Hi")
        advanceTimeBy(1_000)
        store.edit("  ")
        advanceTimeBy(1_000)
        assertNull(kept.draft)
        store.edit("Hi again")
        store.clear()
        advanceTimeBy(1_000)
        assertNull(kept.draft)
        assertEquals("", store.state.value.text)
    }
}
