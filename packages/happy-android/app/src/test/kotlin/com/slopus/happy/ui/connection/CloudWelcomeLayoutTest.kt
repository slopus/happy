package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudLastSignIn
import com.slopus.happy.connection.PasswordSignIn
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartSpec
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** The sign-in's own layout; where it stands against the other onboarding screens is IntroScreenTest's. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudWelcomeLayoutTest {
    @get:Rule val rule = createComposeRule()

    private var remembered by mutableStateOf<CloudLastSignIn.Label?>(null)

    private fun screen() = rule.setHappyContent {
        CloudWelcome(CloudAccountState.SignedOut(), {}, {}, {}, { _, _ -> PasswordSignIn.Wrong }, onBack = {}, remembered = remembered)
    }

    private val order = listOf(CloudTags.GOOGLE, CloudTags.PRIMARY, CloudTags.SECONDARY, CloudTags.EMAIL_SIGN_IN)

    /** The last sign-in only marks its pill "Last used": no row, no Forget, nothing moved. */
    @Test
    fun theLastSignInOnlyMarksItsPill() {
        screen()
        val before = (order + CloudTags.SLIDES).map { rule.node(it).bounds }
        for ((above, below) in before.take(order.size).zipWithNext()) assertDp("12 apart", above.bottom + StartSpec.buttonGap, below.top)
        remembered = CloudLastSignIn.Label("ada@example.com", CloudLastSignIn.Method.Email)
        rule.waitForIdle()
        rule.onNodeWithText("Forget").assertDoesNotExist()
        rule.onNodeWithText("ada@example.com").assertDoesNotExist()
        rule.onNode(hasTestTag(CloudTags.LAST_USED), useUnmergedTree = true).assertExists()
        assertEquals(before, (order + CloudTags.SLIDES).map { rule.node(it).bounds })
    }

    /** A short phone on its side: the slide rises as far as the group needs, never under the bar's row, and the whole scrolls. */
    @Test
    @Config(qualifiers = "w891dp-h411dp-xxhdpi")
    fun onASmallWindowTheSlideRisesAndItScrolls() {
        screen()
        val slide = rule.node(CloudTags.SLIDES).bounds
        assertTrue("in the window", slide.top >= 0.dp)
        assertTrue("clear of the first", slide.bottom <= rule.node(CloudTags.GOOGLE).bounds.top)
    }
}
