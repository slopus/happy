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

    @Test
    fun aChatsServerIsReadOnEventsAndOnComingBackAndNeverOnATimer() {
        val scope = TestScope(StandardTestDispatcher())
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)
        // Its onboarding chat is on screen (the link runs), and it is not the open connection.
        val active = MutableStateFlow(false)
        val open = MutableStateFlow(false)
        var reads = 0
        // A Desktop handoff the open connection's walk would read every 5 s for.
        val waiting = CloudOnboarding(false, desktopHandoff = DesktopHandoff(DesktopHandoff.State.Waiting, required = false, expiresAt = Long.MAX_VALUE))
        val driver = OnboardingDriver({ reads++; waiting }, { null }, events, active, scope, open = open)
        scope.advanceTimeBy(60_000)
        scope.runCurrent()
        assertEquals(0, reads)
        // The chat shows: one read.
        active.value = true
        scope.runCurrent()
        assertEquals(1, reads)
        // No events: no reads, however long.
        scope.advanceTimeBy(120_000)
        scope.runCurrent()
        assertEquals(1, reads)
        // One read for each event that may move a gate, and for a reconnect's hello.
        events.tryEmit(event("onboarding.updated"))
        scope.runCurrent()
        assertEquals(2, reads)
        events.tryEmit(event(AgentEvent.HELLO))
        scope.runCurrent()
        assertEquals(3, reads)
        scope.advanceTimeBy(120_000)
        scope.runCurrent()
        assertEquals(3, reads)
        // Away and back in front: one read.
        active.value = false
        scope.runCurrent()
        active.value = true
        scope.runCurrent()
        assertEquals(4, reads)
        assertTrue(driver.answered.value!!.desktopHandoff!!.waiting)
        // Opened after Complete, the walk's own timed reads run as they always did.
        open.value = true
        scope.runCurrent()
        val opened = reads
        scope.advanceTimeBy(5_100)
        scope.runCurrent()
        assertTrue(reads > opened)
    }
}
