package com.slopus.happy.ui.stickers

import android.content.res.Configuration
import android.graphics.Insets
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsAnimation
import android.view.animation.LinearInterpolator
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.SoftwareKeyboardController
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.conversation.KeyboardLift
import com.slopus.happy.ui.conversation.KeyboardMotion
import com.slopus.happy.ui.conversation.rememberKeyboardLift
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import kotlin.math.abs

/**
 * Where the composer stands on every frame ([KeyboardLift.now], over the
 * navigation bar) as the panel and the keyboard take each other's place,
 * with a keyboard that answers as the platform's does: some frames after it
 * is asked, then prepare, the end state's insets, start, progress, end.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE, sdk = [35])
class PanelSwapTest {
    @get:Rule val rule = createComposeRule()

    private lateinit var view: View
    private lateinit var lift: KeyboardLift
    private lateinit var panel: ComposerPanel
    private val bar = 63

    /** The window's keyboard, [height] over the bar where it is up. */
    private inner class Ime {
        var height = 780
        /** Frames from an ask to the first of the motion. */
        var latency = 3
        var asks = ArrayDeque<Pair<Int, Boolean>>()
        /** It never comes: a hardware keyboard types. */
        var absent = false
        private var now = 0
        private var up = false
        private var from = 0
        private var frame = 0
        private var animation: WindowInsetsAnimation? = null
        /** The window is told where it ends, at once, and of no motion. */
        var silent = false
        private val frames = 17

        fun ask(show: Boolean) {
            if (!(show && absent)) asks.addLast(latency to show)
        }

        private fun insets(over: Int): WindowInsets = WindowInsets.Builder()
            .setInsets(WindowInsets.Type.navigationBars(), Insets.of(0, 0, 0, bar))
            .setInsets(WindowInsets.Type.ime(), Insets.of(0, 0, 0, if (over > 0) over + bar else 0))
            .setVisible(WindowInsets.Type.ime(), over > 0)
            .build()

        private val target get() = if (up) height else 0

        /** The keyboard's own height changes while it is up (its row of suggestions), without a motion. */
        fun grow(to: Int) {
            height = to
            now = to
            view.rootView.dispatchApplyWindowInsets(insets(to))
        }

        fun reset() = view.rootView.dispatchApplyWindowInsets(insets(0))

        fun step() {
            asks = ArrayDeque(asks.map { (left, show) -> left - 1 to show })
            while (asks.isNotEmpty() && asks.first().first <= 0) {
                val show = asks.removeFirst().second
                if (show == up) continue
                animation?.let { view.rootView.dispatchWindowInsetsAnimationEnd(it) }
                up = show
                if (silent) {
                    animation = null
                    now = target
                    view.rootView.dispatchApplyWindowInsets(insets(target))
                    continue
                }
                from = now
                frame = 0
                animation = WindowInsetsAnimation(WindowInsets.Type.ime(), LinearInterpolator(), 285).also {
                    view.rootView.dispatchWindowInsetsAnimationPrepare(it)
                    view.rootView.dispatchApplyWindowInsets(insets(target))
                    view.rootView.dispatchWindowInsetsAnimationStart(it, WindowInsetsAnimation.Bounds(Insets.NONE, Insets.of(0, 0, 0, height + bar)))
                }
            }
            val running = animation ?: return
            frame++
            if (frame > frames) {
                now = target
                animation = null
                view.rootView.dispatchWindowInsetsAnimationEnd(running)
                return
            }
            running.fraction = frame / frames.toFloat()
            now = (from + (target - from) * running.interpolatedFraction).toInt()
            view.rootView.dispatchWindowInsetsAnimationProgress(insets(now.coerceAtLeast(1)), mutableListOf(running))
        }
    }

    private val ime = Ime()

    private fun show(hardware: Boolean = false) {
        rule.setHappyContent {
            val soft = object : SoftwareKeyboardController {
                override fun show() = ime.ask(true)
                override fun hide() = ime.ask(false)
            }
            val configuration = Configuration(LocalConfiguration.current)
            if (hardware) {
                configuration.keyboard = Configuration.KEYBOARD_QWERTY
                configuration.hardKeyboardHidden = Configuration.HARDKEYBOARDHIDDEN_NO
            }
            CompositionLocalProvider(LocalSoftwareKeyboardController provides soft, LocalConfiguration provides configuration) {
                view = LocalView.current
                lift = rememberKeyboardLift()
                panel = rememberComposerPanel(lift)
                Box(Modifier.fillMaxSize()) { ComposerPanelHost(panel, offered = true) {} }
            }
        }
        rule.waitForIdle()
        rule.runOnUiThread {
            ime.reset()
            panel.field = object : PanelField {
                override fun insert(emoji: String) = Unit
                override fun erase() = Unit
                override fun type() = ime.ask(true)
            }
        }
        rule.waitForIdle()
        rule.mainClock.autoAdvance = false
    }

    /** The composer's height on each of [count] frames after [act]. */
    private fun frames(count: Int = 120, act: () -> Unit = {}): List<Int> {
        val places = arrayListOf(lift.now)
        rule.runOnUiThread(act)
        repeat(count) {
            rule.runOnUiThread {
                ime.step()
                // What was written since the last frame reaches this one, as the main looper has it do.
                Snapshot.sendApplyNotifications()
            }
            rule.mainClock.advanceTimeByFrame()
            // The phone's own clock goes with the frames.
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(16))
            places += lift.now
            assertTrue("drawn at ${lift.now}, under its layout at ${lift.rest}", lift.now >= lift.rest)
        }
        return places
    }

    private fun List<Int>.steps() = zipWithNext { a, b -> b - a }
    private fun report(name: String, places: List<Int>) {
        val steps = places.steps()
        val moving = steps.indices.filter { steps[it] != 0 }
        println("SWAP $name: ${places.first()} -> ${places.last()}, largest step ${steps.maxOf { abs(it) }}, travelled ${steps.sumOf { abs(it) }}, moving frames ${moving.firstOrNull()}..${moving.lastOrNull()} (${moving.size})")
    }

    private fun typing(at: Int = ime.height) {
        ime.height = at
        frames { ime.ask(true) }
        assertEquals(at, lift.now)
    }

    private fun places(name: String, count: Int = 120, act: () -> Unit) = frames(count, act).also { report(name, it) }

    /** One move, from the first to the last without a turn or a stop, by the frame the keyboard rests; its quickest frame [pace] times an even one. */
    private fun oneMove(places: List<Int>, to: Int, by: Int, pace: Int = 2) {
        assertEquals(to, places.last())
        val steps = places.steps()
        val moving = steps.indices.filter { steps[it] != 0 }
        assertTrue("one way: $steps", steps.all { it >= 0 } || steps.all { it <= 0 })
        assertTrue("no stop on the way: $steps", moving.zipWithNext { a, b -> b - a }.all { it <= 2 })
        assertTrue("over by $by: $moving", moving.last() <= by)
        val even = abs(to - places.first()) / 15f
        assertTrue("no frame jumps: $steps", steps.maxOf { abs(it) } <= even * pace + 2)
    }

    private fun still(places: List<Int>) = assertEquals("nothing moves", setOf(places.first()), places.toSet())

    @Test fun asTallAsTheKeyboardNothingMoves() {
        show()
        typing(780)
        still(places("same height, to the panel") { panel.open() })
        assertEquals(0, lift.typingTo)
        assertTrue(panel.open)
        still(places("same height, to the keyboard") { panel.type() })
        assertEquals(780, lift.typingTo)
        assertEquals("the panel is gone from under it", 0, lift.panel)
    }

    /** The last keyboard's height, not the tallest's. */
    @Test fun aTallerKeyboardBeforeIsForgotten() {
        show()
        typing(900)
        rule.runOnUiThread { ime.grow(780) }
        frames(10)
        still(places("keyboard was once 900, to the panel") { panel.open() })
        still(places("keyboard was once 900, to the keyboard") { panel.type() })
    }

    @Test fun aKeyboardOfAnotherHeightIsMetInOneMoveAlongItsOwn() {
        show()
        typing(780)
        frames { panel.open() }
        ime.height = 1000
        oneMove(places("780 to a keyboard of 1000") { panel.type() }, to = 1000, by = 24)
        frames { panel.open() }
        ime.height = 700
        oneMove(places("1000 to a keyboard of 700") { panel.type() }, to = 700, by = 24)
    }

    @Test fun aSlowKeyboardMovesNothingWhileItIsAwaited() {
        show()
        typing(780)
        frames { panel.open() }
        ime.latency = 90
        still(places("slow keyboard, to the keyboard", 200) { panel.type() })
        assertEquals(780, lift.typingTo)
        still(places("slow keyboard, to the panel", 200) { panel.open() })
        assertTrue(panel.open)
        assertEquals(0, lift.typingTo)
    }

    /** However fast the smiley is tapped, nothing moves and the last tap decides. */
    @Test fun quickTapsMoveNothingAndTheLastOneCounts() {
        show()
        typing(780)
        for (gap in listOf(1, 2, 4, 6, 10, 20)) for (taps in listOf(10, 11)) {
            val places = ArrayList<Int>()
            repeat(taps) { places += frames(gap) { if (panel.open) panel.type() else panel.open() } }
            places += frames(200)
            report("$taps switches, $gap frames apart", places)
            still(places)
            val keyboard = taps % 2 == 0
            assertEquals("$taps taps, $gap apart", if (keyboard) 780 else 0, lift.typingTo)
            assertEquals(!keyboard, panel.open)
            if (!keyboard) frames(200) { panel.type() }
        }
    }

    /** With no keyboard to come (a hardware one types), the panel goes by itself, once. */
    @Test fun withoutAKeyboardThePanelGoesDown() {
        show()
        frames { panel.open() }
        val up = lift.now
        assertTrue(up > 0)
        ime.absent = true
        val places = places("no keyboard comes", 260) { panel.type() }
        assertEquals(0, places.last())
        assertTrue(places.steps().all { it <= 0 })
        assertFalse(panel.open)
    }

    /** A keyboard closing in jumps, as a hardware key has it, was at rest at none of them. */
    @Test fun aHeightPassedOnTheWayDownIsNotLearned() {
        show()
        typing(780)
        rule.runOnUiThread { ime.grow(439) }
        frames(8)
        rule.runOnUiThread { ime.grow(0) }
        frames(8)
        assertEquals(780, places("after a close in jumps") { panel.open() }.last())
    }

    /** One that stays there was, and is known without the panel having asked. */
    @Test fun aHeightItStaysAtIsLearned() {
        show()
        typing(780)
        rule.runOnUiThread { ime.grow(660) }
        frames((KeyboardMotion.RESTS_MS / 16).toInt() + 4)
        rule.runOnUiThread { ime.grow(0) }
        frames(8)
        assertEquals(660, places("after it stood at 660") { panel.open() }.last())
    }

    /** A software keyboard beside a hardware one may be as slow as any. */
    @Test fun withAHardwareKeyboardASlowOneIsAwaitedToo() {
        show(hardware = true)
        typing(780)
        frames { panel.open() }
        ime.latency = 90
        still(places("hardware attached, slow keyboard", 200) { panel.type() })
        assertEquals(780, lift.typingTo)
    }

    /** Once none came, the next wait is short; one coming ends that. */
    @Test fun withAHardwareKeyboardAloneOnlyTheFirstWaitIsLong() {
        show(hardware = true)
        ime.absent = true
        fun left(): Int {
            frames { panel.open() }
            val steps = places("hardware alone", 260) { panel.type() }.steps()
            assertFalse(panel.open)
            return steps.indexOfFirst { it != 0 }
        }
        val first = left()
        val next = left()
        assertTrue("first after $first frames, then $next", first > 140 && next in 30..45)
        ime.absent = false
        frames { ime.ask(true) }
        frames { panel.open() }
        ime.latency = 90
        still(places("it came again", 200) { panel.type() })
    }

    @Test fun backClosesItWhereTheKeyboardWas() {
        show()
        typing(780)
        frames { panel.open() }
        val places = places("closed") { panel.close() }
        assertEquals(0, places.last())
        assertTrue(places.steps().all { it <= 0 })
    }

    /** A split's lower half: the system slides the window itself, which hears of the 53 px left over it. */
    @Test fun aKeyboardThatHardlyReachesTheWindowIsMetInOneMove() {
        show()
        for (silent in listOf(false, true)) {
            ime.silent = silent
            typing(53)
            val name = if (silent) "split, no motion told" else "split"
            val open = places("$name, to the panel") { panel.open() }
            val height = open.last()
            assertTrue("a whole panel: $height", height > 500)
            oneMove(open, to = height, by = 24, pace = 3)
            assertTrue(panel.open)
            oneMove(places("$name, to the keyboard") { panel.type() }, to = 53, by = 24, pace = 3)
            assertEquals(0, lift.panel)
            for (taps in listOf(10, 11)) {
                repeat(taps) { frames(6) { if (panel.open) panel.type() else panel.open() } }
                assertEquals("$taps taps", if (taps == 10) 53 else height, frames(200).last())
                assertEquals(taps == 11, panel.open)
                if (panel.open) frames(200) { panel.type() }
            }
            frames { ime.ask(false) }
        }
    }

    /** The composer tapped: its keyboard comes by itself in the panel's place. */
    @Test fun theFieldTakingTheKeyboardClosesIt() {
        show()
        typing(780)
        frames { panel.open() }
        still(places("the field tapped") { ime.ask(true) })
        assertFalse(panel.open)
        assertEquals(0, lift.panel)
        // And the keyboard then goes as ever.
        assertEquals(0, frames { ime.ask(false) }.last())
    }

    /** The bar over a hardware keyboard is met, and not learned. */
    @Test fun aHardwareKeyboardsBarIsNoHeight() {
        show()
        typing(780)
        frames { ime.ask(false) }
        ime.height = 100
        frames { ime.ask(true) }
        assertEquals(100, lift.now)
        assertEquals(780, places("from a bar of 100") { panel.open() }.last())
    }
}
