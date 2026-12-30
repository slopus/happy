package com.slopus.happy.ui.layout

import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.slopus.happy.model.settings.LocalSettingsValues
import com.slopus.happy.ui.tablet.TabletShellSpec
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** [PanelRules] on the windows people have. */
class PanelRulesTest {
    private fun window(width: Int, height: Int) = WindowLayout.of(width.dp, height.dp)
    /** The home list as it comes in the shell, or none below 840. */
    private fun list(width: Int): Dp? = PanelRules.homePreferred(width.dp, null).takeIf { TabletBreakpoint.isTablet(width.dp) }
    private fun fits(width: Int, height: Int) = PanelRules.fits(window(width, height), list(width))
    private fun paired(width: Int, height: Int) = PanelRules.home(window(width, height), list(width)!!, pair = true)

    @Test fun contentAndConversationStandSideBySideWhereBothAreUsable() {
        assertTrue("a Galaxy Z Fold7 on its side", fits(832, 750))
        assertTrue("and upright", fits(750, 832))
        assertTrue("a Pixel Fold", fits(841, 701))
        assertTrue("a Pixel 9 Pro Fold", fits(883, 852))
        assertTrue("a small tablet upright", fits(800, 1280))
        assertTrue("a tablet", fits(1280, 800))
        assertFalse("a Pixel Fold upright", fits(674, 841))
        assertFalse("folded", fits(411, 960))
        assertFalse("a phone on its side keeps its list, and the chat over the content", fits(891, 411))
        assertFalse(fits(740, 360))
        assertTrue("as before with the list hidden", PanelRules.fits(window(891, 411), null))
        assertFalse("half a tablet", fits(640, 800))
    }

    @Test fun theListGivesWayOnlyWhereAllThreeDontFit() {
        assertNull(paired(841, 701))
        assertNull(paired(1024, 768))
        assertEquals(340.dp, paired(1040, 768))
        assertEquals(360.dp, paired(1280, 800))
        assertEquals("a wider one gets narrower first", 380.dp, PanelRules.home(window(1080, 800), 480.dp, pair = true))
        assertEquals("one made narrow stays", 280.dp, PanelRules.home(window(980, 800), 280.dp, pair = true))
        assertEquals("a chat alone leaves it be", 340.dp, PanelRules.home(window(841, 701), 340.dp, pair = false))
        assertEquals("over the content too", 340.dp, PanelRules.home(window(891, 411), 340.dp, pair = true))
    }

    @Test fun aWidthIsHeldToWhatTheWindowHas() {
        assertEquals("as it comes", TabletShellSpec.sidebarWidth(1280.dp), PanelRules.homePreferred(1280.dp, null))
        assertEquals(480.dp, PanelRules.homePreferred(1280.dp, 900.dp))
        assertEquals("the main panel keeps its own", 440.dp, PanelRules.homePreferred(840.dp, 480.dp))
        assertEquals(280.dp, PanelRules.homePreferred(840.dp, 10.dp))
        assertEquals(340.dp..560.dp, PanelRules.conversationRange(920.dp))
        assertEquals(340.dp..340.dp, PanelRules.conversationRange(700.dp))
        for (width in 700..1600 step 7) for (dragged in listOf(null, 1, 300, 500, 2000)) {
            val home = list(width)?.let { PanelRules.homePreferred(width.dp, dragged?.dp) }
            val window = window(width, 800)
            if (!PanelRules.fits(window, home)) continue
            val room = window.width - (home?.let { PanelRules.home(window, it, pair = true) } ?: 0.dp)
            val chat = PanelRules.place(PanelRules.conversationPreferred(window.width, dragged?.dp), PanelRules.conversationRange(room), null, false, room).width
            assertTrue("$width, $dragged: $room, $chat", chat >= PanelRules.conversationMin && room - chat >= PanelRules.contentMin)
        }
    }

    private fun chat(room: Int, hinge: Hinge?, width: Dp? = null, direction: LayoutDirection = LayoutDirection.Ltr) =
        PanelRules.place(PanelRules.conversationPreferred(room.dp, width), PanelRules.conversationRange(room.dp), hinge?.fromEnd(room.dp, direction), hinge?.separating == true, room.dp)

    @Test fun nothingLiesUnderTheHinge() {
        val flat = Hinge(375.dp, 375.dp, separating = false)
        for (dragged in 300..450 step 5) {
            val place = chat(750, flat, dragged.dp)
            assertTrue("$dragged: $place", kotlin.math.abs((750.dp - place.width - 375.dp).value) >= 24 && !place.held)
        }
        assertEquals("half open each has its half", PanelPlace(420.dp, 2.dp, held = true), chat(841, Hinge(419.dp, 421.dp, separating = true)))
        assertEquals(PanelPlace(441.dp, 0.dp, held = true), chat(841, Hinge(400.dp, 400.dp, separating = true)))
        assertEquals("mirrored", PanelPlace(400.dp, 0.dp, held = true), chat(841, Hinge(400.dp, 400.dp, separating = true), direction = LayoutDirection.Rtl))
        assertEquals("no usable half there", 340.dp, chat(841, Hinge(700.dp, 700.dp, separating = true)).width)
        assertEquals("the home list too", PanelPlace(420.dp, 0.dp, held = true), PanelRules.place(340.dp, PanelRules.homeRange(841.dp, false), Hinge(420.dp, 420.dp, true).fromStart(841.dp, LayoutDirection.Ltr), true, 841.dp))
    }

    @Test fun theWidthsAreKeptAndABadOneIsWorthNothing() {
        val kept = LocalSettingsValues(zenMode = true, homePanelWidth = 300f, conversationPanelWidth = 420.5f)
        assertEquals(kept, LocalSettingsValues.parse(kept.toJson()))
        assertEquals(LocalSettingsValues.Defaults, LocalSettingsValues.parse(LocalSettingsValues.Defaults.toJson()))
        val bad = LocalSettingsValues.parse(JsonObject(mapOf("zenMode" to JsonPrimitive(true), "homePanelWidth" to JsonPrimitive("wide"), "conversationPanelWidth" to JsonPrimitive(-4))))
        assertEquals("the rest stays", LocalSettingsValues(zenMode = true), bad)
    }
}
