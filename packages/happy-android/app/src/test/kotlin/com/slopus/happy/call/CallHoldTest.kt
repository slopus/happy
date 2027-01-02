package com.slopus.happy.call

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** When a live call is held up off screen ([CallHoldService]) and when leaving the screen still ends it. */
class CallHoldTest {
    private var allowed = true
    private var starts = true
    private var running = false
    private val log = mutableListOf<String>()
    private val hold = CallHold(
        allowed = { allowed },
        hold = { log += "hold"; running = starts; starts },
        release = { log += "release"; running = false },
        inForeground = { running },
        keep = { log += "keep $it" },
    )
    private val active = CallState.Active(CallActivity.Listening, muted = false, since = 0)

    /** Held once from connecting to the end, the link kept meanwhile; the call outlasts the screen. */
    @Test
    fun heldWhileLive() {
        hold.follow(CallState.Connecting)
        hold.follow(active)
        assertTrue(hold.outlastsScreen(active))
        hold.follow(CallState.Ended(CallProblem.Connection))
        assertFalse(hold.held)
        assertEquals(listOf("hold", "keep true", "release", "keep false"), log)
        assertFalse(hold.outlastsScreen(CallState.Ended(CallProblem.Connection)))
    }

    /** Connecting while the microphone is still being asked for holds nothing; connected with it allowed does. */
    @Test
    fun waitsForTheMicrophone() {
        allowed = false
        hold.follow(CallState.Connecting)
        assertFalse(hold.held)
        assertFalse(hold.outlastsScreen(CallState.Connecting))
        allowed = true
        hold.follow(active)
        assertTrue(hold.held)
        assertEquals(listOf("hold", "keep true"), log)
    }

    /** A call that never connected releases nothing and keeps nothing. */
    @Test
    fun refusedMicrophoneHoldsNothing() {
        allowed = false
        hold.follow(CallState.Connecting)
        hold.follow(CallState.Ended(CallProblem.MicrophonePermission))
        hold.follow(CallState.Idle)
        assertEquals(emptyList<String>(), log)
    }

    /** Android refused the service: the call ends with the screen, as before. */
    @Test
    fun refusedServiceEndsWithTheScreen() {
        starts = false
        hold.follow(active)
        assertFalse(hold.held)
        assertFalse(hold.outlastsScreen(active))
        assertEquals(listOf("hold"), log)
    }

    /** Asked for but not yet in the foreground (or stopped by the system): leaving the screen still ends the call. */
    @Test
    fun serviceNotYetInTheForeground() {
        hold.follow(active)
        running = false
        assertFalse(hold.outlastsScreen(active))
    }
}
