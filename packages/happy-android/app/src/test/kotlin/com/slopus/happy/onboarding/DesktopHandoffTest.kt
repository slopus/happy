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
    private val mobile = OnboardingGate("mobileApp", kind = Kind.MobileApp(false, null, null))
    private val gates = listOf(blocked, OnboardingGate("teammates", kind = Kind.Teammates(false, 1)), mobile)
    private val required = CloudOnboarding(false, gates = gates, desktopHandoff = DesktopHandoff(State.None, true))
    private val optional = required.copy(gates = listOf(mobile), desktopHandoff = DesktopHandoff(State.None, false))
    private val waiting = required.copy(desktopHandoff = DesktopHandoff(State.Waiting, false, handoffId = "grant"), finished = true)
    private val completed = waiting.copy(desktopHandoff = DesktopHandoff(State.Complete, false))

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
        assertEquals("mobileApp", driver.flow.value.pinned)
        snapshot = required.copy(gates = gates.dropLast(1) + mobile.copy(status = Status.Skipped))
        driver.skip("mobileApp") { snapshot }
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
        val driver = OnboardingDriver({ snapshot }, { count++; snapshot = completed; "chief" }, MutableSharedFlow(), MutableStateFlow(true), backgroundScope)
        driver.send(Event.Shown(Top.Home))
        runCurrent()
        snapshot = optional.copy(finished = true, gates = listOf(mobile.copy(status = Status.Done)))
        driver.check()
        driver.send(Event.Leave("mobileApp"))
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
        assertEquals("mobileApp", driver.flow.value.pinned)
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
}
