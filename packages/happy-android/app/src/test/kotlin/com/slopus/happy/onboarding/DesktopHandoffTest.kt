package com.slopus.happy.onboarding

import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.onboarding.DesktopHandoff.State
import com.slopus.happy.onboarding.OnboardingGate.Companion.CONTINUE_ON_COMPUTER
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Status
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class DesktopHandoffTest {
    private val blocked = OnboardingGate("inference", requirement = Requirement.Required, kind = Kind.Inference(listOf("openai"), false))
    // Any optional gate the walk shows (notifications is the chat's alone).
    private val mobile = OnboardingGate("plugins", kind = Kind.Plugins(emptyList(), emptyList()))
    private val gates = listOf(blocked, OnboardingGate("teammates", kind = Kind.Teammates(false, 1)), mobile)
    private val required = CloudOnboarding(false, gates = gates, desktopHandoff = DesktopHandoff(State.None, true))
    private val optional = required.copy(gates = listOf(mobile), desktopHandoff = DesktopHandoff(State.None, false))
    private val waiting = required.copy(desktopHandoff = DesktopHandoff(State.Waiting, false, handoffId = "grant"), finished = true)
    private val completed = waiting.copy(desktopHandoff = DesktopHandoff(State.Complete, false))
    private val binding = "a".repeat(43)
    private val redeemed = CloudOnboarding(true, desktopHandoff = DesktopHandoff(State.None, false, pairRedeemed = true, sessionBinding = binding))

    @Test fun cachedFinishedJoinCannotSkipFreshStepsOnARecentlyUpgradedServer() = runTest {
        val snapshot = optional.copy(desktopHandoff = optional.desktopHandoff!!.copy(sessionBinding = binding))
        var calls = 0
        val driver = OnboardingDriver({ snapshot }, { calls++; null }, MutableSharedFlow(), MutableStateFlow(false),
            backgroundScope, initial = CloudOnboarding(finished = true))
        driver.send(Event.Opened(joined = true))
        driver.send(Event.Shown(Top.Home))
        runCurrent()
        assertEquals(Screen.Walking, driver.flow.value.screen)
        assertEquals("plugins", driver.flow.value.pinned)
        assertEquals(0, calls)
    }

    @Test fun aChangedBindingInvalidatesASkipEvenIfTheSameGateShowsAgain() = runTest {
        var snapshot = optional.copy(desktopHandoff = optional.desktopHandoff!!.copy(sessionBinding = binding))
        val driver = OnboardingDriver({ snapshot }, { null }, MutableSharedFlow(), MutableStateFlow(true), backgroundScope)
        driver.send(Event.Shown(Top.Home))
        runCurrent()
        driver.skip("plugins") { request ->
            assertEquals(binding, request.binding)
            snapshot = snapshot.copy(desktopHandoff = snapshot.desktopHandoff!!.copy(sessionBinding = "b".repeat(43)))
            snapshot
        }
        runCurrent()
        assertEquals("plugins", driver.flow.value.pinned)
        assertTrue(driver.flow.value.passed.isEmpty())
    }

    @Test fun aRedeemedPairRecoversAfterRestartOnlyOnThisPhoneAndWithNothingBlocking() = runTest {
        for (snapshot in listOf(
            completed, waiting, redeemed.copy(desktopHandoff = DesktopHandoff(State.Paired, false)),
            redeemed.copy(desktopHandoff = DesktopHandoff(State.None, false)),
            redeemed.copy(desktopHandoff = DesktopHandoff(State.None, true, pairRedeemed = true)),
            redeemed.copy(blocking = listOf("payment")), redeemed.copy(gates = listOf(blocked.copy(blocking = true))),
            CloudOnboarding(true, legacy = true),
        )) {
            var calls = 0
            val driver = OnboardingDriver({ snapshot }, { calls++; null }, MutableSharedFlow(), MutableStateFlow(true), backgroundScope)
            driver.send(Event.Shown(Top.Home))
            runCurrent()
            assertEquals(snapshot.toString(), 0, calls)
        }
        var calls = 0
        val driver = OnboardingDriver({ redeemed }, { grant -> assertEquals(binding, grant.binding); calls++; OnboardingCompletion("chief") },
            MutableSharedFlow(), MutableStateFlow(true), backgroundScope)
        driver.send(Event.Shown(Top.Home))
        runCurrent()
        driver.check()
        driver.send(Event.Opened(joined = true))
        advanceTimeBy(30_001)
        assertEquals(1, calls)
        assertEquals(Screen.Away, driver.flow.value.screen)
    }

    @Test fun droppedCompletionResponseReadsBackBeforeRetryAndNeverReplaysADurableCompletion() = runTest {
        for (committed in listOf(true, false)) {
            var snapshot = redeemed
            var calls = 0
            val driver = OnboardingDriver({ snapshot }, {
                if (committed || calls > 0) snapshot = completed.copy(desktopHandoff = completed.desktopHandoff!!.copy(sessionBinding = binding))
                if (++calls == 1) error("reply lost")
                null
            }, MutableSharedFlow(), MutableStateFlow(true), backgroundScope, now = { testScheduler.currentTime })
            driver.send(Event.Shown(Top.Home))
            runCurrent()
            advanceTimeBy(4_999)
            assertEquals(1, calls)
            advanceTimeBy(60_001)
            assertEquals(if (committed) 1 else 2, calls)
            assertEquals(State.Complete, driver.answered.value?.desktopHandoff?.state)
            assertEquals(Screen.Away, driver.flow.value.screen)
        }
    }

    @Test fun aCachedWalkOfflineAtStartupRecoversEvenAfterATwelveHourDisconnectAndAMissedEvent() = runTest {
        var snapshot = waiting
        var offline = true
        var calls = 0
        var reads = 0
        val driver = OnboardingDriver({ reads++; if (offline) error("offline") else snapshot }, { calls++; null },
            MutableSharedFlow(), MutableStateFlow(true), backgroundScope, initial = CloudOnboarding(true), now = { testScheduler.currentTime })
        driver.send(Event.Shown(Top.Home))
        runCurrent()
        advanceTimeBy(12L * 3_600_000)
        assertTrue(reads in 2..8641)
        assertNull(driver.answered.value)
        offline = false
        advanceTimeBy(5_001)
        assertTrue(driver.answered.value!!.desktopHandoff!!.waiting)
        repeat(5) { offline = !offline; advanceTimeBy(5_001) }
        snapshot = completed
        assertTrue(driver.answered.value!!.desktopHandoff!!.waiting)
        offline = false
        advanceTimeBy(5_001)
        assertEquals(State.Complete, driver.answered.value!!.desktopHandoff!!.state)
        assertEquals(0, calls)
    }

    @Test fun partialAnswersCannotEraseAnActiveHandoffOrAuthorizeACompletion() = runTest {
        var next = waiting
        val driver = OnboardingDriver({ next }, { error("unexpected completion") }, MutableSharedFlow(), MutableStateFlow(true), backgroundScope)
        runCurrent()
        for (body in listOf("{}", """{"finished":true,"gates":[]}""")) {
            next = CloudOnboarding.parse(Json.parseToJsonElement(body).jsonObject)
            assertTrue(runCatching { driver.check() }.isFailure)
            assertTrue(driver.answered.value!!.desktopHandoff!!.waiting)
        }
        for (body in listOf(
            """{"desktopHandoff":{"state":"complete","required":false}}""",
            """{"gates":[],"desktopHandoff":null}""",
            """{"gates":[],"desktopHandoff":{"state":"unknown","required":false}}""",
            """{"gates":[],"desktopHandoff":{"state":"none","required":"false"}}""",
            """{"gates":[],"desktopHandoff":{"state":"pending","required":true,"expiresAt":1.5}}""",
            """{"gates":[],"desktopHandoff":{"state":"none","required":false,"pairRedeemed":"true"}}""",
            """{"gates":[],"desktopHandoff":{"state":"none","required":false,"sessionBinding":"bad"}}""",
            """{"gates":[null],"desktopHandoff":{"state":"none","required":false,"pairRedeemed":true}}""",
        )) assertTrue(body, runCatching { CloudOnboarding.parse(Json.parseToJsonElement(body).jsonObject) }.isFailure)
    }

    @Test fun staleCancelAndAnInFlightLandingCannotTouchTheNextSignIn() = runTest {
        var generation = 1L
        val reply = CompletableDeferred<String?>()
        var calls = 0
        val driver = OnboardingDriver({ if (generation == 1L) optional else waiting }, { calls++; reply.await()?.let(::OnboardingCompletion) },
            MutableSharedFlow(), MutableStateFlow(true), backgroundScope, generation = { generation })
        driver.send(Event.Shown(Top.Home))
        runCurrent()
        driver.send(Event.Leave("plugins"))
        driver.send(Event.Leave(CONTINUE_ON_COMPUTER))
        runCurrent()
        assertEquals(1, calls)
        generation++
        driver.grantChanged()
        reply.complete("old-chief")
        runCurrent()
        driver.cancel(1L) { calls++ }
        assertEquals(1, calls)
        assertEquals(Screen.Away, driver.flow.value.screen)
        assertTrue(driver.answered.value!!.desktopHandoff!!.waiting)
        assertEquals(0, driver.flow.value.tickets)
    }

    @Test fun readsAllStatesAndTheServerGateSupersedesProviderCountsAndLocalMarks() {
        for (state in State.entries) {
            val answer = CloudOnboarding.parse(Json.parseToJsonElement("""{"gates":[],"desktopHandoff":{"state":"${state.wire}","required":true,"expiresAt":23456,"handoffId":"one"}}""").jsonObject)
            assertEquals(DesktopHandoff(state, true, 23456L, "one"), answer.desktopHandoff)
        }
        for (mark in ComputerStepMark.entries) {
            val last = required.withComputerStep(mark).gates.last()
            assertEquals(CONTINUE_ON_COMPUTER, last.id)
            assertEquals(Status.Open, last.status)
            assertEquals(Requirement.Required, last.requirement)
        }
        assertEquals(Requirement.Optional, optional.withComputerStep(null).gates.last().requirement)
    }

    @Test fun deferWalkSkipAndWaitNeverCompleteOnThePhone() = runTest {
        var snapshot = required
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 2)
        var completes = 0
        val driver = OnboardingDriver({ snapshot }, { completes++; null }, events, MutableStateFlow(true), backgroundScope)
        driver.send(Event.Shown(Top.Home))
        runCurrent()
        assertEquals("inference", driver.flow.value.pinned)
        driver.send(Event.Leave("inference"))
        assertEquals("teammates", driver.flow.value.pinned)
        driver.send(Event.Leave("teammates"))
        assertEquals("plugins", driver.flow.value.pinned)
        snapshot = required.copy(gates = gates.dropLast(1) + mobile.copy(status = Status.Skipped))
        driver.skip("plugins") { snapshot }
        assertEquals(CONTINUE_ON_COMPUTER, driver.flow.value.pinned)
        assertFalse(driver.flow.value.plan!!.skippable)
        driver.send(Event.Leave(CONTINUE_ON_COMPUTER))
        assertEquals(CONTINUE_ON_COMPUTER, driver.flow.value.pinned)
        snapshot = required.copy(desktopHandoff = DesktopHandoff(State.Pending, true, 1234))
        driver.pending(0L, snapshot.desktopHandoff!!)
        runCurrent()
        assertEquals(Screen.Away, driver.flow.value.screen)
        // Even a finished onboarding and a provider, before completion, leave the phone waiting.
        snapshot = waiting
        events.tryEmit(AgentEvent(null, "onboarding.updated", JsonObject(emptyMap())))
        runCurrent()
        driver.send(Event.Opened(joined = true))
        assertTrue(driver.answered.value!!.desktopHandoff!!.waiting)
        assertEquals(Screen.Away, driver.flow.value.screen)
        assertFalse(driver.flow.value.covered)
        snapshot = completed
        advanceTimeBy(5001)
        assertEquals(State.Complete, driver.answered.value!!.desktopHandoff?.state)
        driver.send(Event.Opened(joined = true))
        runCurrent()
        assertEquals(0, completes)
    }

    @Test fun expiryRechecksAtTheDeadlineWhileOfflineAndRevocationAreDifferent() = runTest {
        var snapshot = required.copy(desktopHandoff = DesktopHandoff(State.Pending, true, 1234))
        var offline = false
        val events = MutableSharedFlow<AgentEvent>()
        val front = MutableStateFlow(true)
        val driver = OnboardingDriver({ if (offline) error("offline") else snapshot }, { error("must not complete") },
            events, front, backgroundScope, now = { testScheduler.currentTime })
        driver.send(Event.Shown(Top.Home))
        runCurrent()
        assertTrue(driver.answered.value!!.desktopHandoff!!.waiting)
        snapshot = required
        advanceTimeBy(1233)
        assertEquals(Screen.Away, driver.flow.value.screen)
        advanceTimeBy(2)
        assertEquals("inference", driver.flow.value.pinned)
        snapshot = waiting
        driver.check()
        offline = true
        advanceTimeBy(5100)
        assertTrue(driver.answered.value!!.desktopHandoff!!.waiting)
        front.value = false
        runCurrent()
        snapshot = required
        offline = false
        advanceTimeBy(5100)
        assertTrue(driver.answered.value!!.desktopHandoff!!.waiting)
        front.value = true
        runCurrent()
        assertEquals("inference", driver.flow.value.pinned)
    }

    @Test fun lastGateCanFinishBeforeOptionalPairingAndThePhoneStillCompletesExactlyOnce() = runTest {
        var snapshot = optional
        var count = 0
        val driver = OnboardingDriver({ snapshot }, { count++; snapshot = completed; OnboardingCompletion("chief") }, MutableSharedFlow(), MutableStateFlow(true), backgroundScope)
        driver.send(Event.Shown(Top.Home))
        runCurrent()
        snapshot = optional.copy(finished = true, gates = listOf(mobile.copy(status = Status.Done)))
        driver.check()
        driver.send(Event.Leave("plugins"))
        assertTrue(driver.flow.value.plan!!.skippable)
        driver.send(Event.Leave(CONTINUE_ON_COMPUTER))
        driver.send(Event.Leave(CONTINUE_ON_COMPUTER))
        runCurrent()
        assertEquals(Screen.Landing("chief"), driver.flow.value.screen)
        driver.send(Event.Landed)
        driver.send(Event.Opened(joined = true))
        driver.check()
        runCurrent()
        assertEquals(Screen.Away, driver.flow.value.screen)
        assertEquals(1, count)
    }

    @Test fun aReusedConnectionDiscardsOldReadEvenWhenTheServerAndMemberAreTheSame() = runTest {
        var generation = 1L
        val old = CompletableDeferred<CloudOnboarding>()
        val driver = OnboardingDriver({ if (generation == 1L) old.await() else optional }, { null }, MutableSharedFlow(),
            MutableStateFlow(true), backgroundScope, generation = { generation })
        driver.send(Event.Shown(Top.Home))
        runCurrent()
        generation++
        driver.grantChanged()
        old.complete(waiting)
        runCurrent()
        assertEquals(State.None, driver.answered.value!!.desktopHandoff!!.state)
        assertEquals("plugins", driver.flow.value.pinned)
        assertNull(driver.answered.value!!.desktopHandoff!!.handoffId)
    }

    @Test fun anOldCachedJoinCannotCompleteAFreshHandoffOrACompletedSession() = runTest {
        for (snapshot in listOf(waiting, completed)) {
            var count = 0
            val driver = OnboardingDriver({ snapshot }, { count++; null }, MutableSharedFlow(), MutableStateFlow(false),
                backgroundScope, initial = CloudOnboarding(finished = true))
            driver.send(Event.Opened(joined = true))
            driver.send(Event.Shown(Top.Home))
            runCurrent()
            assertEquals(Screen.Away, driver.flow.value.screen)
            assertEquals(0, count)
        }
    }

    /** The kept answer is from before the sign-in's handoff: the first live one starts the flow over, still from the chat. */
    @Test fun theFirstLiveAnswerKeepsThatTheServerOpenedFromItsChat() = runTest {
        val owed = completed.copy(finished = true, gates = emptyList(), chiefOfStaff = CloudOnboarding.ChiefOfStaff("chief", canTalk = true, started = false))
        val driver = OnboardingDriver({ owed }, { error("the server finished already") }, MutableSharedFlow(), MutableStateFlow(true),
            backgroundScope, initial = CloudOnboarding(finished = false))
        driver.send(Event.Opened(joined = true, chatted = true))
        driver.send(Event.Shown(Top.Home))
        runCurrent()
        assertTrue(driver.flow.value.startsChief)
        driver.startChief { "chief" }
        assertEquals(Screen.Landing("chief"), driver.flow.value.screen)
    }
}
