package com.slopus.happy.ui.connection

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import com.slopus.happy.ui.connection.HomeLanding.Shape
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The carried picture's forms, and the way from one to the next (iOS's SidebarCarryPoseTests). */
class HomeCarryPoseTest {
    private val row = HomeCarryPose.Lifted(Rect(16f, 300f, 374f, 348f), Offset(179f, 12f), 24f, Offset(31f, 24f), chip = 180f)

    private fun held(shape: Shape, x: Float, y: Float, offered: HomeLanding.Offered? = null) = HomeCarryPose.held(row, shape, Offset(x, y), offered, 390f)

    @Test fun aRowInTheHandIsWhereItWasLifted() {
        val pose = held(Shape.Whole, 195f, 312f)
        assertEquals(row.box, pose.frame)
        assertEquals(1f, pose.whole)
        assertEquals(0f, pose.title)
        assertEquals(324f, HomeCarryPose.middle(row, 312f))
    }

    @Test fun aShortRowKeepsUnderTheFingerAndClearOfTheForms() {
        assertEquals("taken at its middle: held at its middle", Rect(105f, 300f, 285f, 348f), held(Shape.Chip, 195f, 312f).frame)
        assertEquals(8f, held(Shape.Chip, 20f, 312f).frame.left)
        val offered = HomeLanding.Offered(
            Rect(186f, 100f, 374f, 164f),
            listOf(HomeLanding.Form(Shape.Icon, false, Rect(192f, 106f, 244f, 158f)), HomeLanding.Form(Shape.Avatar, false, Rect(248f, 106f, 312f, 158f))),
        )
        assertEquals("8 before them, as wide as there is room", Rect(8f, 108f, 178f, 156f), held(Shape.Chip, 195f, 120f, offered).frame)
        val large = held(Shape.Avatar, 260f, 120f, offered.copy(over = 1))
        assertEquals("on a form, in its place", Rect(248f, 106f, 312f, 158f), large.frame)
        assertEquals(Offset(32f, 26f), large.mark)
        assertEquals(44f, large.markSide)
        assertEquals("no room for its name", 0f, large.name)
    }

    @Test fun tilesStandAsTheirGridsDo() {
        val icon = held(Shape.Icon, 195f, 312f)
        assertEquals("56 square", Rect(167f, 296f, 223f, 352f), icon.frame)
        assertEquals(Offset(28f, 28f), icon.mark)
        assertEquals(16f, icon.radius)
        val avatar = held(Shape.Avatar, 195f, 312f)
        assertEquals(Size(90f, 90f), avatar.size)
        assertEquals("as a large tile's: 10 over a 44 avatar", Offset(45f, 32f), avatar.mark)
        assertEquals("6 under it", 60f, avatar.nameTop)
        assertEquals(1f, avatar.name)
        assertEquals(12f, avatar.radius)
    }

    /** From one form to the next with the finger still moving: no step of it is longer than the last, and it ends exactly under the finger. */
    @Test fun itGlidesBetweenFormsAndNeverJumps() {
        val motion = HomeCarryMotion(held(Shape.Whole, 195f, 312f))
        motion.go(held(Shape.Whole, 195f, 280f), glides = false)
        assertEquals("it follows exactly", 292f, motion.shown.center.y)
        motion.go(held(Shape.Chip, 195f, 278f), glides = true)
        assertEquals("it starts where it stood", 358f, motion.shown.size.width, 0.001f)
        assertEquals(292f, motion.shown.center.y, 0.001f)
        var last = motion.shown
        val steps = ArrayList<Float>()
        for (frame in 1..40) {
            motion.step(1f / 60)
            motion.go(held(Shape.Chip, 195f, 278f - frame), glides = false)
            steps += last.size.width - motion.shown.size.width
            last = motion.shown
        }
        // It starts softly, speeds up once and slows down once.
        assertTrue(steps[0] < 0.12f * 358)
        val fastest = steps.indexOf(steps.max())
        assertTrue("$fastest", fastest <= 3)
        steps.drop(fastest).zipWithNext { one, next -> assertTrue("$one, $next", next <= one + 0.1f) }
        assertTrue("never back", steps.min() >= 0)
        assertFalse(motion.gliding)
        assertEquals(held(Shape.Chip, 195f, 238f), motion.shown)
    }

    @Test fun nothingPalesBetweenTwoFormsAndTwoNamesNeverMeet() {
        val whole = held(Shape.Whole, 195f, 312f)
        val chip = held(Shape.Chip, 195f, 312f)
        val avatar = held(Shape.Avatar, 195f, 312f)
        fun between(one: HomeCarryPose, two: HomeCarryPose, part: Float) = one + (two - one) * part
        for (step in 1..19) {
            val part = step / 20f
            val shrinking = between(whole, chip, part)
            assertEquals(1f, shrinking.markShown)
            assertTrue("the words pale at $part", 1 - (1 - shrinking.whole) * (1 - shrinking.titleShown) > 0.95f)
            val turning = between(avatar, chip, part)
            assertEquals("both names at $part", 0f, minOf(turning.nameShown, turning.titleShown))
        }
        assertEquals(listOf(0f, 0f, 1f, 1f, 0f), listOf(whole.markShown, whole.titleShown, chip.titleShown, avatar.nameShown, avatar.titleShown))
    }

    /** Sent elsewhere on the way, it keeps its speed: it turns, never stops and starts. */
    @Test fun sentElsewhereOnTheWayItKeepsItsSpeed() {
        val motion = HomeCarryMotion(held(Shape.Whole, 195f, 312f))
        motion.go(held(Shape.Chip, 195f, 312f), glides = true)
        fun step(): Float {
            val was = motion.shown.size.width
            motion.step(1f / 60)
            return was - motion.shown.size.width
        }
        repeat(3) { step() }
        val before = step()
        motion.go(held(Shape.Icon, 195f, 312f), glides = true)
        val after = step()
        assertTrue("$before then $after", after >= before * 0.8f && after <= before * 2f)
        repeat(60) { step() }
        assertEquals(held(Shape.Icon, 195f, 312f), motion.shown)
    }

    /** A name is cut once for the avatar's card it becomes, not at every width on the way, and keeps that as it goes. */
    @Test fun aNameIsCutForTheWidthItComesDownAt() {
        val motion = HomeCarryMotion(held(Shape.Avatar, 195f, 312f))
        val wide = HomeCarryPose.tile(Offset(195f, 100f), Size(180f, 90f), avatar = true, 90f)
        motion.go(wide, glides = true)
        assertEquals(180f, motion.nameWidth)
        motion.step(1f / 60)
        assertTrue(motion.shown.size.width < 180f)
        assertEquals(180f, motion.nameWidth)
        motion.go(held(Shape.Chip, 195f, 312f), glides = true)
        assertEquals(180f, motion.nameWidth)
    }

    /** The list scrolls only near its top and foot, faster the nearer. */
    @Test fun theListScrollsUnderItNearItsEdges() {
        fun speed(top: Float) = homeCarryScroll(top, top + 48, 60f, 800f)
        assertEquals(0f, speed(300f))
        assertEquals(0f, speed(132f))
        assertEquals(-900f, speed(60f))
        assertEquals(-225f, speed(96f), 0.01f)
        assertEquals(900f, speed(752f))
        assertEquals(225f, speed(716f), 0.01f)
    }
}
