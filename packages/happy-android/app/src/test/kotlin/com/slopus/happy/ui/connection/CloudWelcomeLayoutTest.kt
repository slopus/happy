package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudLastSignIn
import com.slopus.happy.connection.PasswordSignIn
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartGalleryTags
import com.slopus.happy.ui.start.StartScreen
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.start.StartTags
import com.slopus.happy.ui.start.StartWay
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.hasTestTag
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Happy Cloud's sign-in against the first screen, in one window (iOS's
 * CloudWelcomeLayout, Steve): its four buttons are the first screen's
 * group, Google's (first on Android) where Start is (its 50, its width) and email's where Scan
 * QR code is, 12 apart; the slides start where the first screen's do.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudWelcomeLayoutTest {
    @get:Rule val rule = createComposeRule()

    private var cloud by mutableStateOf(false)
    private var remembered by mutableStateOf<CloudLastSignIn.Label?>(null)

    private fun screens() = rule.setHappyContent {
        if (!cloud) {
            StartScreen(connecting = false, onStart = {}, onScan = {}, initialWay = StartWay.Cloud, onClose = {})
        } else {
            CloudScreen(
                state = CloudAccountState.SignedOut(), servers = null, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
                onOpenBrowser = {}, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> PasswordSignIn.Wrong },
                onReload = {}, onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {}, remembered = remembered,
            )
        }
    }

    private class Start(val slides: DpRect, val start: DpRect, val scan: DpRect, val toggle: DpRect)

    private fun start(): Start {
        cloud = false
        rule.waitForIdle()
        return Start(rule.node(StartGalleryTags.GALLERY).bounds, rule.node(StartTags.CONNECT).bounds, rule.node(StartTags.SCAN).bounds, rule.node(StartTags.TOGGLE).bounds)
    }

    private val order = listOf(CloudTags.GOOGLE, CloudTags.PRIMARY, CloudTags.SECONDARY, CloudTags.EMAIL_SIGN_IN)

    @Test
    fun theFourAreTheFirstScreensGroupInItsPlace() {
        screens()
        val first = start()
        cloud = true
        rule.waitForIdle()
        val pills = order.map { rule.node(it).bounds }
        for ((i, pill) in pills.withIndex()) {
            assertDp("${order[i]}: Start's height", first.start.height, pill.height)
            assertDp("${order[i]}: Start's width", first.start.width, pill.width)
            assertDp("${order[i]}: Start's x", first.start.left, pill.left)
            if (i > 0) assertDp("${order[i]}: 12 under the one over it", pills[i - 1].bottom + StartSpec.buttonGap, pill.top)
        }
        assertDp("email where Scan QR code is", first.scan.bottom, pills.last().bottom)
        assertDp("24 over the bottom inset", rule.onRoot().getUnclippedBoundsInRoot().bottom - StartSpec.cloudBottomPadding, pills.last().bottom)
        assertDp("the slides where the first screen's are", first.slides.top, rule.node(CloudTags.SLIDES).bounds.top)
        assertTrue("the slides clear of the first", rule.node(CloudTags.SLIDES).bounds.bottom + 16.dp <= pills.first().top + 0.5.dp)
    }

    /** The last sign-in only marks its pill "Last used": no row, no Forget, nothing moved. */
    @Test
    fun theLastSignInOnlyMarksItsPill() {
        screens()
        val first = start()
        cloud = true
        rule.waitForIdle()
        val before = order.map { rule.node(it).bounds }
        remembered = CloudLastSignIn.Label("ada@example.com", CloudLastSignIn.Method.Email)
        rule.waitForIdle()
        rule.onNodeWithText("Forget").assertDoesNotExist()
        rule.onNodeWithText("ada@example.com").assertDoesNotExist()
        rule.onNode(hasTestTag(CloudTags.LAST_USED), useUnmergedTree = true).assertExists()
        assertEquals(before, order.map { rule.node(it).bounds })
        assertDp("the slides still where the first screen's are", first.slides.top, rule.node(CloudTags.SLIDES).bounds.top)
    }

    /** A short phone on its side: the slides rise as far as the group needs, never under the bar's row, and the whole scrolls. */
    @Test
    @Config(qualifiers = "w891dp-h411dp-xxhdpi")
    fun onASmallWindowTheSlidesRiseAndItScrolls() {
        cloud = true
        screens()
        val slides = rule.node(CloudTags.SLIDES).bounds
        assertTrue("under the bar's row", slides.top >= StartSpec.controlsPadding + StartSpec.control + 16.dp - 0.5.dp)
        assertTrue("clear of the first", slides.bottom + 16.dp <= rule.node(CloudTags.GOOGLE).bounds.top + 0.5.dp)
    }
}
