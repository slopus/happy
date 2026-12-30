package com.slopus.happy.ui.content

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Where the stack goes back to as a task with content is lost ([belowLost]). */
class ContentClosingTest {
    @Test fun itGoesWithEverythingOverIt() {
        val stack = listOf("home" to null, "page" to "a", "history" to "a", "tool" to null)
        assertEquals("home", belowLost(stack, setOf("a")))
        assertNull("another's", belowLost(stack, setOf("b")))
    }

    @Test fun oneOverAnotherTakesOnlyWhatIsOverIt() {
        val stack = listOf("home" to null, "one" to "a", "two" to "b", "under" to "child")
        assertEquals("one", belowLost(stack, setOf("b", "child")))
        assertEquals("a page of what works under it goes too", "two", belowLost(stack, setOf("child")))
    }

    @Test fun theFirstPageHasNothingToGoBackTo() = assertNull(belowLost(listOf("page" to "a"), setOf("a")))
}
