package com.slopus.happy.ui.connection

import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.IntRect
import org.junit.Assert.assertEquals
import org.junit.Test

/** Where a grid's tiles stand (iOS's SidebarTilesLayoutTests): every line fills the whole width, however few it holds. */
class HomeTilesTest {
    private fun frames(count: Int, width: Int = 358, large: Boolean = false) = HomeTiles.frames(count, width, large, Density(1f))

    @Test fun aFullLineOfIconsIsFourTiles() = assertEquals(
        listOf(IntRect(0, 0, 85, 56), IntRect(91, 0, 176, 56), IntRect(182, 0, 267, 56), IntRect(273, 0, 358, 56)), frames(4),
    )

    @Test fun aShortLineSharesTheWholeWidth() {
        assertEquals("one is the line", listOf(IntRect(0, 0, 358, 56)), frames(1))
        assertEquals("two are half of it each", listOf(IntRect(0, 0, 176, 56), IntRect(182, 0, 358, 56)), frames(2))
        assertEquals(listOf(IntRect(0, 0, 115, 56), IntRect(121, 0, 237, 56), IntRect(243, 0, 358, 56)), frames(3))
        assertEquals("under a full one too", listOf(IntRect(0, 62, 176, 118), IntRect(182, 62, 358, 118)), frames(6).drop(4))
    }

    @Test fun soDoLargeAvatars() {
        assertEquals(listOf(0 to 358), frames(1, large = true).map { it.left to it.right })
        assertEquals(listOf(0 to 176, 182 to 358), frames(2, large = true).map { it.left to it.right })
        assertEquals(listOf(0 to 115, 121 to 237, 243 to 358), frames(3, large = true).map { it.left to it.right })
    }

    /** At any width a line starts and ends with the cards, its tiles as wide as each other to a pixel. */
    @Test fun aLineIsNeverShortOfTheWidth() {
        for (width in 300..1100 step 7) for (large in listOf(false, true)) for (count in 1..9) {
            for (line in frames(count, width, large).groupBy { it.top }.values) {
                assertEquals(0, line.first().left)
                assertEquals("$count in $width", width, line.last().right)
                line.zipWithNext { one, next -> assertEquals(6, next.left - one.right, 1) }
                assertEquals(0, line.maxOf { it.width } - line.minOf { it.width }, 1)
            }
        }
    }

    private fun assertEquals(expected: Int, actual: Int, within: Int) = org.junit.Assert.assertEquals(expected.toFloat(), actual.toFloat(), within.toFloat())
}
