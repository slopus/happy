package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.connection.CloudName
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.home.LocalHomeAnnouncements
import com.slopus.happy.ui.home.waitlistAnnouncement
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Home and the two states of the waitlist-to-profile transition, using the shipping Compose screens. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudAdmissionShots {
    @get:Rule val rule = createComposeRule()

    private fun save(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun admitNoticeIsInlineAndDismissesIndependentlyOfItsAction() {
        var visible by mutableStateOf(true)
        var opens = 0
        rule.setHappyContent {
            val notice = waitlistAnnouncement("acme", "@acme", open = { opens++ }, dismiss = { visible = false })
            CompositionLocalProvider(LocalHomeAnnouncements provides listOf(notice).filter { visible }) {
                AgentHomeScreen(
                    "Studio", AgentFeed.derive(AgentHomeLayoutTest.catalog(AgentHomeLayoutTest.sample)),
                    AgentLinkStatus.Connected, AccountMenu(listOf(AccountMenuEntry("studio", "Studio", agent = true, active = true))),
                    AgentHomeActions({}, {}, {}, {}, {}, {}),
                )
            }
        }
        rule.onNodeWithText("You're in!", substring = true).assertIsDisplayed()
        save("01-home-admission-notice")
        rule.onNodeWithText("Continue setting up @acme", substring = true).performClick()
        rule.runOnIdle { assertEquals(1, opens) }
        rule.onNodeWithContentDescription("Dismiss").performClick()
        rule.onNodeWithText("Continue setting up @acme", substring = true).assertDoesNotExist()
        rule.runOnIdle { assertEquals(1, opens) }
    }

    @Test fun aVisibleWaitlistContinuesToProfileAfterAdmission() {
        // The fake server in TeamServerTest covers the actual wire transition. Here the
        // polling effect supplies the updated answer and the next screen is rendered.
        var admitted by mutableStateOf(false)
        var replyActive = false
        rule.setHappyContent {
            if (!admitted) {
                PollWhileShown { if (replyActive) admitted = true }
                CloudWaitlistScreen(
                    CloudWaitlist.Joined, "alex@example.com", "acme", CloudName.Available, false, {},
                    joining = false, failed = false, {}, {}, {}, {}, {}, connected = true,
                )
            } else {
                CloudProfileScreen("@acme", "acme", "Alex", photo = null, saving = false, failed = false,
                    onChoosePhoto = {}, onSubmit = {}, onBack = {})
            }
        }
        rule.onNodeWithText("You’re on the waitlist!").assertIsDisplayed()
        rule.mainClock.advanceTimeBy(4_000)
        save("02-joined-waitlist")
        rule.runOnIdle { replyActive = true }
        rule.mainClock.advanceTimeBy(ServerAccessSpec.POLL_MILLIS)
        rule.onNodeWithText("Create your profile").assertIsDisplayed()
        save("03-profile-after-admission")
    }
}
