package com.slopus.happy.ui.conversation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The composer's words as its card opens: nothing of them until their first line has its whole room. */
class ComposerWordsTest {
    @Test fun theFirstLineIsNeverSeenCut() {
        val alphas = (0..180).map { composerWordsAlpha(it, line = 95, whole = 158) }
        assertTrue(alphas.take(95).all { it == 0f })
        assertTrue("one way", alphas.zipWithNext().all { (a, b) -> b >= a })
        assertEquals(1f, alphas[158])
        assertEquals("no room past the line to come in over", 1f, composerWordsAlpha(95, line = 95, whole = 95))
    }
}
