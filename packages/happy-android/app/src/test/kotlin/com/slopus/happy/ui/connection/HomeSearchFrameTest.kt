package com.slopus.happy.ui.connection

import org.junit.Assert.assertEquals
import org.junit.Test

/** Home's search on its way from the list to the header, as numbers ([homeSearchFrame]). */
class HomeSearchFrameTest {
    /** A pill 380 wide and 48 tall resting at 120, 8 in the header's row; 100 of magnifier and words. */
    private val metrics = HomeSearchMetrics(width = 380f, height = 48f, restTop = 120f, openTop = 8f, group = 100f, lead = 14f, gap = 8f)

    @Test
    fun atRestThePillIsWholeItsWordsCentredAndThereIsNoClose() =
        assertEquals(HomeSearchFrame(top = 120f, width = 380f, glyphStart = 140f, closeScale = 0f, closeCenter = 380f, closeAlpha = 0f), homeSearchFrame(0f, metrics))

    @Test
    fun halfwayEverythingIsHalfway() =
        assertEquals(HomeSearchFrame(top = 64f, width = 352f, glyphStart = 77f, closeScale = 0.5f, closeCenter = 368f, closeAlpha = 1f), homeSearchFrame(0.5f, metrics))

    @Test
    fun openThePillLeadsWithItsGlyphAndTheCloseEndsWhereThePillDid() =
        assertEquals(HomeSearchFrame(top = 8f, width = 324f, glyphStart = 14f, closeScale = 1f, closeCenter = 356f, closeAlpha = 1f), homeSearchFrame(1f, metrics))

    @Test
    fun theRoomBeforeTheCloseOpensWithItAndItsEndNeverMoves() {
        for (i in 0..20) {
            val p = i / 20f
            val frame = homeSearchFrame(p, metrics)
            val radius = metrics.height * frame.closeScale / 2
            assertEquals(380f, frame.closeCenter + radius, 0.001f)
            assertEquals(metrics.gap * p, frame.closeCenter - radius - frame.width, 0.001f)
        }
    }

    @Test
    fun aSpringPastItsEndsMovesNothing() {
        assertEquals(homeSearchFrame(0f, metrics), homeSearchFrame(-0.02f, metrics))
        assertEquals(homeSearchFrame(1f, metrics), homeSearchFrame(1.02f, metrics))
        assertEquals(0f, homeSearchShift(-0.1f, 120f, 8f), 0f)
        assertEquals(112f, homeSearchShift(1.1f, 120f, 8f), 0f)
    }

    @Test
    fun theHeaderAndListGoThePillsWayUpAndNeverDown() {
        assertEquals(0f, homeSearchShift(0f, 120f, 8f), 0f)
        assertEquals(56f, homeSearchShift(0.5f, 120f, 8f), 0f)
        // Scrolled past the header's row the pill comes down into it; the header stays.
        assertEquals(0f, homeSearchShift(0.5f, -30f, 8f), 0f)
    }

    @Test
    fun theHeaderGoesBeforeTheResultsHaveCome() {
        assertEquals(listOf(1f, 1f, 0f, 0f), listOf(0f, 0.2f, 0.75f, 1f).map(::homeSearchHeaderAlpha))
        assertEquals(listOf(0f, 0f, 0.5f, 1f), listOf(0f, 0.25f, 0.625f, 1f).map(::homeSearchResultsAlpha))
    }
}
