package com.slopus.happy.ui.connection

import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** No stuck turns: a wait on nothing this phone can answer offers the field once it has stalled. */
class OnboardingChatStallTest {
    private val asked = listOf(ChatItem("a1", ChatRole.Agent, "One moment.", null, "t"))

    @Test fun aWaitOnNothingOffersTheFieldOnceStalled() {
        val waiting = OnboardingChatState(items = asked, status = ChatStatus.Waiting, input = ChatInput.None, awaiting = "a1", steady = true)
        assertTrue(waiting.offersNothing)
        assertNull(waiting.textReplyTo)
        assertEquals("a1", waiting.copy(stalled = true).textReplyTo)
    }

    @Test fun aStepDoneElsewhereStallsButOneThisPhoneDoesNever() {
        val elsewhere = OnboardingChatState(items = asked, status = ChatStatus.Waiting, input = ChatInput.Step("mobileApp"), awaiting = "a1", steady = true)
        assertTrue(elsewhere.offersNothing)
        assertEquals("a1", elsewhere.copy(stalled = true).textReplyTo)
        val here = elsewhere.copy(input = ChatInput.Step("computer"))
        assertFalse(here.offersNothing)
        assertNull(here.copy(stalled = true).textReplyTo)
    }

    @Test fun aTextInputOrAnAnswerOnItsWayIsNoStall() {
        val text = OnboardingChatState(items = asked, status = ChatStatus.Waiting, input = ChatInput.Text(null), awaiting = "a1", steady = true)
        assertFalse(text.offersNothing)
        val working = text.copy(status = ChatStatus.Working, input = ChatInput.None)
        assertFalse(working.offersNothing)
    }
}
