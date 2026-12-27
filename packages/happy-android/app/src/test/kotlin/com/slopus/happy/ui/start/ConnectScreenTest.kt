package com.slopus.happy.ui.start

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ConnectScreenTest {
    @get:Rule val rule = createComposeRule()

    @Test fun firstLaunchHasOnlyScanAndMore() {
        val taps = mutableListOf<String>()
        rule.setHappyContent { ConnectScreen(false, { taps += "scan" }, { taps += "setup" }) }
        rule.onNodeWithText("Connect to Happy").assertIsDisplayed()
        rule.onNodeWithText("Scan the QR code on your computer or open an invitation link on this phone.").assertIsDisplayed()
        rule.node(HeroStepTags.ART).assertHasNoClickAction()
        rule.node(StartGalleryTags.GALLERY).assertDoesNotExist()
        rule.node(StartTags.TOGGLE).assertDoesNotExist()
        rule.node(StartTags.OR).assertDoesNotExist()
        rule.node(StartTags.CLOSE).assertDoesNotExist()
        rule.onAllNodes(hasClickAction()).assertCountEquals(2)
        rule.assertActionsLabelled()
        val scan = rule.node(StartTags.SCAN).bounds
        assertDp("pill width", 280, scan.width)
        assertDp("pill height", 50, scan.height)
        assertDp("centred", (PHONE_WIDTH / 2f).dp, (scan.left + scan.right) / 2)
        rule.onNodeWithText("Scan QR code").performClick()
        rule.node(StartTags.MORE).performClick()
        rule.onNodeWithText("Get help").assertIsDisplayed()
        for (tag in listOf(StartTags.RESTORE, StartTags.SERVER, StartTags.ENTER_LINK)) rule.node(tag).assertDoesNotExist()
        rule.onNodeWithText("Set up a server").performClick()
        assertEquals(listOf("scan", "setup"), taps)
    }

    @Test fun addKeepsCloseAndSharesTheHeroAnchorsWithInstallDesktop() {
        var install by mutableStateOf(false)
        rule.setHappyContent(dark = true) {
            if (install) InstallDesktopScreen(false, null, {}, {}, {}, {}, {}, {})
            else ConnectScreen(false, {}, {}, onClose = { install = true })
        }
        assertBox("close", rule.node(StartTags.CLOSE).bounds, 4.dp, 8.dp, 48.dp, 48.dp)
        val more = rule.node(StartTags.MORE).bounds
        val art = rule.node(HeroStepTags.ART).bounds
        val title = rule.node(HeroStepTags.TITLE).bounds
        val scan = rule.node(StartTags.SCAN).bounds
        rule.node(StartTags.CLOSE).performClick()
        assertEquals(more, rule.node(InstallDesktopTags.MORE).bounds)
        assertEquals(art, rule.node(InstallDesktopTags.ART).bounds)
        assertDp("title", title.top, rule.node(InstallDesktopTags.TITLE).bounds.top)
        assertEquals(scan, rule.node(InstallDesktopTags.SCAN).bounds)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun theButtonScrollsIntoViewAtLargeText() {
        rule.setHappyContent {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, fontScale = 2f)) {
                ConnectScreen(false, {}, {})
            }
        }
        rule.node(StartTags.SCAN).performScrollTo().assertIsDisplayed()
        rule.node(StartTags.MORE).assertIsDisplayed()
    }
}
