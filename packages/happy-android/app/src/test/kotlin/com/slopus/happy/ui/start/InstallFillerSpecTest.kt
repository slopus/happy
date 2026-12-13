package com.slopus.happy.ui.start

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** How a still filler takes its room on "Open Happy on your computer": whole, smaller, or not at all. */
class InstallFillerSpecTest {
    private fun fit(top: Float, bottom: Float, aim: Float) =
        InstallFillerSpec.fit(top, bottom, aim, size = 62f, least = 44f, tilt = InstallFillerSpec.ROBOT_TILT, clearance = 12f)

    private val spread = InstallFillerSpec.spread(InstallFillerSpec.ROBOT_TILT)

    @Test
    fun aTiltedSquareIsWiderAndTallerThanItself() {
        assertEquals(1f, InstallFillerSpec.spread(0f), 0.0001f)
        assertEquals(1.1860f, spread, 0.0001f)
        assertEquals(InstallFillerSpec.spread(11f), InstallFillerSpec.spread(-11f), 0.0001f)
    }

    @Test
    fun inARoomThatHoldsItTheFillerIsWholeAndWhereItAims() {
        assertEquals(InstallFillerSpec.Fit(62f, 120f), fit(0f, 200f, 120f))
    }

    @Test
    fun itsCentreKeepsTheTiltedBoxClearOfBothEnds() {
        val half = 62f * spread / 2
        assertEquals(12f + half, fit(0f, 200f, 5f)!!.centre, 0.001f)
        assertEquals(200f - 12f - half, fit(0f, 200f, 199f)!!.centre, 0.001f)
    }

    @Test
    fun inAShortRoomItIsSmallerDownToTheLeast() {
        // 12 off both ends leaves 66 for the tilted box: a 55.6 square.
        val short = fit(100f, 190f, 120f)!!
        assertEquals(66f / spread, short.size, 0.001f)
        assertEquals(145f, short.centre, 0.001f)
        // The least: 44 tilted is 52.2, with 24 clear.
        assertEquals(44f, fit(0f, 44f * spread + 24f + 0.01f, 0f)!!.size, 0.01f)
    }

    @Test
    fun inARoomTooShortItIsLeftOut() {
        assertNull(fit(0f, 44f * spread + 24f - 0.5f, 0f))
        assertNull(fit(76f, 114f, 100f))
        assertNull(fit(50f, 40f, 45f))
    }
}
