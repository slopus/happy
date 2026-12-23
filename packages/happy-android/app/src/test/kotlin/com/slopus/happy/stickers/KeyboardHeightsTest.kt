package com.slopus.happy.stickers

import android.content.Context
import android.content.SharedPreferences
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.stickers.KeyboardHeights.Shape
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** What the composer's panel keeps on the phone: the keyboard's height by shape of window, and its tab. */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
class KeyboardHeightsTest {
    private val prefs: SharedPreferences = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("panel-test", Context.MODE_PRIVATE)
    private val upright = Shape(412, 892)

    @Before fun clear() { prefs.edit().clear().commit() }

    private fun TestScope.heights() = KeyboardHeights({ prefs }, backgroundScope)

    @Test fun eachShapeKeepsItsLastAndTheNextRunHasThem() = runTest {
        val heights = heights()
        assertNull(heights.height(upright))
        heights.learn(upright, 336f)
        heights.learn(upright.copy(bent = true), 420f)
        heights.learn(Shape(892, 412), 200f)
        heights.learn(Shape(412, 440), 250f)
        heights.learn(upright, 291.5f)
        runCurrent()
        val next = heights()
        assertEquals("the last, shorter too", 291.5f, next.height(upright))
        assertEquals(420f, next.height(upright.copy(bent = true)))
        assertEquals(200f, next.height(Shape(892, 412)))
        assertEquals("split", 250f, next.height(Shape(412, 440)))
        assertNull(next.height(Shape(840, 892)))
    }

    @Test fun whatIsNoKeyboardIsNotLearned() = runTest {
        val heights = heights()
        heights.learn(upright, 336f)
        heights.learn(upright, 60f)
        heights.learn(Shape(892, 412), 380f)
        assertEquals(336f, heights.height(upright))
        assertNull("taller than its window leaves room for", heights.height(Shape(892, 412)))
    }

    @Test fun oneSeenBeforeTheReadIsNewer() = runTest {
        prefs.edit().putFloat(upright.key, 300f).putFloat("892x412", 190f).commit()
        val heights = heights()
        heights.learn(upright, 310f)
        assertEquals(310f, heights.height(upright))
        assertEquals(190f, heights.height(Shape(892, 412)))
    }

    private fun TestScope.emoji() = EmojiKeyboard({ emptyList() }, { prefs }, { true }, backgroundScope)

    @Test fun itOpensOnStickersUntilATabIsChosenAndEitherIsKept() = runTest {
        val first = emoji()
        assertNull("neither tab until it is known", first.state.value.tab)
        first.loadKept()
        runCurrent()
        assertEquals(PanelTab.Stickers, first.state.value.tab)
        for (tab in listOf(PanelTab.Emoji, PanelTab.Stickers, PanelTab.Emoji)) {
            emoji().choose(tab)
            runCurrent()
            assertEquals(tab, emoji().also { it.loadKept(); runCurrent() }.state.value.tab)
        }
    }

    @Test fun aTabChosenWhileTheKeptOneIsReadStays() = runTest {
        prefs.edit().putString("tab", PanelTab.Emoji.name).commit()
        val emoji = emoji()
        emoji.loadKept()
        emoji.choose(PanelTab.Stickers)
        runCurrent()
        assertEquals(PanelTab.Stickers, emoji.state.value.tab)
    }
}
