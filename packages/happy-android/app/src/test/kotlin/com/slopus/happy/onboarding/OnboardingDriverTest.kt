package com.slopus.happy.onboarding

import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Onboarding is read again on every event that may move a gate and each time the app comes back, never latching; every finish is answered. */
@OptIn(ExperimentalCoroutinesApi::class)
class OnboardingDriverTest {
    private fun event(type: String) = AgentEvent(null, type, JsonObject(emptyMap()))

    private fun chatFirst(done: Boolean, started: Boolean, binding: String = "a".repeat(43)): CloudOnboarding {
        val state = if (done) "complete" else "none"
        return CloudOnboarding.parse(kotlinx.serialization.json.Json.parseToJsonElement("""{
          "finished":true,"gates":[],"person":{"finished":$done},
          "chatFirst":{"version":4,"model":"astra_6_3","prompt":"show"},
          "desktopHandoff":{"state":"$state","required":false,"sessionBinding":"$binding"},
          "steps":{"chiefOfStaff":{"agentId":"chief","started":$started}}
        }""") as JsonObject)
    }

    @Test
    fun directOwnerLandsOnChiefWithoutPairingOrIntroWithALostReplyOrRequest() = kotlinx.coroutines.test.runTest {
        for (committed in listOf(false, true)) {
            var snapshot = chatFirst(false, false)
            assertEquals(4, snapshot.chatFirst?.version)
            val posts = mutableListOf<OnboardingGrant>()
            val driver = OnboardingDriver({ snapshot }, { grant ->
                posts += grant
                if (committed || posts.size > 1) snapshot = chatFirst(true, true)
                if (posts.size == 1) throw java.io.IOException("lost")
                OnboardingCompletion("chief", true, snapshot.chatFirst)
            }, MutableSharedFlow(), MutableStateFlow(false), backgroundScope)
            driver.send(Event.Opened(joined = true))
            driver.send(Event.Shown(Top.Home))
            driver.check()
            runCurrent()
            assertEquals(Screen.Finishing(1), driver.flow.value.screen)
            assertTrue(driver.flow.value.covered)
            assertTrue(driver.flow.value.plan!!.gates.isEmpty())
            advanceTimeBy(1_001)
            runCurrent()
            assertEquals(Screen.Landing("chief"), driver.flow.value.screen)
            driver.send(Event.Landed)
            driver.check()
            assertEquals(Screen.Away, driver.flow.value.screen)
            assertEquals(if (committed) 1 else 2, posts.size)
            assertTrue(posts.all { !it.chiefIntro && it.binding == "a".repeat(43) })
        }
    }

    @Test
    fun returningOwnersDoNotReplayUnlessTheFirstTurnIsStillOwed() = kotlinx.coroutines.test.runTest {
        for (started in listOf(true, false)) {
            val answer = chatFirst(true, started)
            var posts = 0
            val driver = OnboardingDriver({ answer }, { posts++; OnboardingCompletion("chief") }, MutableSharedFlow(), MutableStateFlow(false), backgroundScope)
            driver.send(Event.Opened(joined = true))
            driver.send(Event.Shown(Top.Home))
            driver.check()
            runCurrent()
            assertEquals(if (started) 0 else 1, posts)
            assertEquals(if (started) Screen.Away else Screen.Landing("chief"), driver.flow.value.screen)
        }
    }

    @Test
    fun aLostSkipReplyAdvancesOnlyWhenTheServerConfirmsThatGateWasSkipped() = kotlinx.coroutines.test.runTest {
        for (committed in listOf(false, true)) {
            val ai = OnboardingGate("inference", OnboardingGate.Scope.Server, OnboardingGate.Requirement.Optional, OnboardingGate.Status.Open, kind = OnboardingGate.Kind.Inference(emptyList(), false))
            val card = OnboardingGate("paymentMethod", OnboardingGate.Scope.Server, OnboardingGate.Requirement.Required, OnboardingGate.Status.Open, blocking = true, kind = OnboardingGate.Kind.PaymentMethod)
            var snapshot = CloudOnboarding(false, gates = listOf(ai, card))
            val driver = OnboardingDriver({ snapshot }, { null }, MutableSharedFlow(), MutableStateFlow(false), backgroundScope)
            driver.check()
            driver.send(Event.Opened(joined = true))
            driver.send(Event.Shown(Top.Home))
            driver.send(Event.Shown(Top.Walk))
            assertEquals(ai.id, driver.flow.value.pinned)
            var posts = 0
            val result = runCatching {
                driver.skip(ai.id) {
                    posts++
                    if (committed) snapshot = snapshot.copy(gates = listOf(ai.copy(status = OnboardingGate.Status.Skipped), card))
                    throw java.io.IOException("reply lost")
                }
            }
            assertEquals(1, posts)
            assertEquals(committed, result.isSuccess)
            assertEquals(if (committed) card.id else ai.id, driver.flow.value.pinned)
        }
    }

    @Test
    fun itIsReadOnTheContractsEventsAndOnReturning() {
        val scope = TestScope(StandardTestDispatcher())
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val active = MutableStateFlow(false)
        var reads = 0
        var finished = false
        val source = OnboardingDriver({ reads++; CloudOnboarding(finished) }, { null }, events, active, scope)
        scope.runCurrent()
        assertEquals(0, reads)
        active.value = true
        scope.runCurrent()
        assertEquals(1, reads)
        for (type in listOf("onboarding.updated", "profile.updated", "bot.updated", "config.updated", "plugins.changed", "invite.created", "member.updated", "member.removed", AgentEvent.HELLO)) {
            events.tryEmit(event(type))
            scope.runCurrent()
        }
        assertEquals(10, reads)
        events.tryEmit(event("message.created"))
        scope.runCurrent()
        assertEquals(10, reads)
        // Back from the background: read again; a finished flow turns unfinished when a gate changes.
        finished = true
        active.value = false
        scope.runCurrent()
        active.value = true
        scope.runCurrent()
        assertTrue(source.flow.value.onboarding!!.finished)
        finished = false
        events.tryEmit(event("onboarding.updated"))
        scope.runCurrent()
        assertFalse(source.flow.value.onboarding!!.finished)
    }

    /** ✕ over a step that blocks puts the walk away; the app back in front brings that step back. */
    @Test
    fun aWalkClosedOverABlockerComesBackWithTheApp() {
        val scope = TestScope(StandardTestDispatcher())
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val active = MutableStateFlow(true)
        val blocked = CloudOnboarding(false, gates = listOf(
            OnboardingGate("inference", OnboardingGate.Scope.Server, OnboardingGate.Requirement.Required, OnboardingGate.Status.Open, blocking = true, kind = OnboardingGate.Kind.Inference(emptyList(), freeModel = false)),
        ))
        val source = OnboardingDriver({ blocked }, { null }, events, active, scope, initial = blocked)
        scope.runCurrent()
        source.send(Event.Opened())
        source.send(Event.Shown(Top.Home))
        source.send(Event.Shown(Top.Walk))
        assertEquals(Screen.Walking, source.flow.value.screen)
        source.send(Event.Exit)
        source.send(Event.Shown(Top.Home))
        scope.runCurrent()
        assertEquals(Screen.Away, source.flow.value.screen)
        assertTrue(source.flow.value.closed)
        active.value = false
        scope.runCurrent()
        active.value = true
        scope.runCurrent()
        assertFalse(source.flow.value.closed)
        assertEquals(Screen.Walking, source.flow.value.screen)
        assertEquals("inference", source.flow.value.pinned)
    }

    @Test
    fun aFailedReadKeepsWhatWasShown() {
        val scope = TestScope(StandardTestDispatcher())
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        var fail = false
        val source = OnboardingDriver({ if (fail) error("offline") else CloudOnboarding(false) }, { null }, events, MutableStateFlow(true), scope)
        scope.runCurrent()
        assertFalse(source.flow.value.onboarding!!.finished)
        fail = true
        events.tryEmit(event("onboarding.updated"))
        scope.runCurrent()
        assertFalse(source.flow.value.onboarding!!.finished)
        source.send(Event.Read(CloudOnboarding(true)))
        assertTrue(source.flow.value.onboarding!!.finished)
    }

    @Test
    fun aFinishIsAnsweredWithinItsLimitWhateverTheServerDoes() {
        val scope = TestScope(StandardTestDispatcher())
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val joined = CloudOnboarding(false)
        // A server that never answers the complete: the landing still ends, home.
        val source = OnboardingDriver({ joined }, { kotlinx.coroutines.awaitCancellation() }, events, MutableStateFlow(true), scope, initial = joined, completeLimit = 1_000)
        source.send(Event.Opened(joined = true))
        source.send(Event.Shown(Top.Home))
        assertTrue(source.flow.value.screen is Screen.Finishing)
        scope.advanceTimeBy(999)
        scope.runCurrent()
        assertTrue(source.flow.value.screen is Screen.Finishing)
        scope.advanceTimeBy(2)
        scope.runCurrent()
        assertEquals(Screen.Away, source.flow.value.screen)
        assertFalse(source.flow.value.covered)
        // A failure is answered at once, and so is a landing.
        val failing = OnboardingDriver({ joined }, { error("offline") }, events, MutableStateFlow(true), scope, initial = joined)
        failing.send(Event.Opened(joined = true))
        failing.send(Event.Shown(Top.Home))
        scope.runCurrent()
        assertEquals(Screen.Away, failing.flow.value.screen)
        val cancelled = OnboardingDriver({ joined }, { throw kotlinx.coroutines.CancellationException() }, events, MutableStateFlow(true), scope, initial = joined)
        cancelled.send(Event.Opened(joined = true))
        cancelled.send(Event.Shown(Top.Home))
        scope.runCurrent()
        assertEquals(Screen.Away, cancelled.flow.value.screen)
        assertFalse(cancelled.flow.value.covered)
        val landing = OnboardingDriver({ joined }, { OnboardingCompletion("chief") }, events, MutableStateFlow(true), scope, initial = joined)
        landing.send(Event.Opened(joined = true))
        landing.send(Event.Shown(Top.Home))
        scope.runCurrent()
        assertEquals(Screen.Landing("chief"), landing.flow.value.screen)
    }

    /** What the next launch is told: a walk under way while it is, nothing left once the server says so, untouched while unknown. */
    @Test
    fun theWalkUnderWayIsKeptForTheNextLaunch() {
        val scope = TestScope(StandardTestDispatcher())
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        val profile = OnboardingGate("profile", OnboardingGate.Scope.Member, OnboardingGate.Requirement.Optional, OnboardingGate.Status.Open, kind = OnboardingGate.Kind.Profile)
        var answer = CloudOnboarding(false, gates = listOf(profile))
        val kept = mutableListOf<Boolean>()
        val source = OnboardingDriver({ answer }, { null }, events, MutableStateFlow(true), scope, keepWalking = { kept += it })
        source.send(Event.Opened(resumed = true))
        source.send(Event.Shown(Top.Home))
        assertEquals("nothing read: nothing kept", emptyList<Boolean>(), kept)
        assertTrue(source.flow.value.covered)
        scope.runCurrent()
        assertEquals(Screen.Walking, source.flow.value.screen)
        assertEquals(true, kept.last())
        answer = CloudOnboarding(true, gates = listOf(profile.copy(status = OnboardingGate.Status.Done)))
        source.send(Event.Exit)
        events.tryEmit(event("onboarding.updated"))
        scope.runCurrent()
        assertEquals(false, kept.last())
    }
}
