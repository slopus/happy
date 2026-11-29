package com.slopus.happy.ui.connection

import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertActionsLabelled
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** Connect: desktop's Welcome chooser, Happy Cloud filled over Local Happy outlined, each going its way. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ConnectChoiceScreenTest {
    @get:Rule
    val rule = createComposeRule()

    private val taps = mutableListOf<String>()

    @Test
    fun happyCloudOverLocalHappyInDesktopsWords() {
        rule.setHappyContent { ConnectChoiceScreen(onCloud = { taps += "cloud" }, onLocal = { taps += "local" }, onBack = { taps += "back" }) }
        rule.onNodeWithText("Welcome to Happy").assertExists()
        rule.onNodeWithText("Choose how you want to start.").assertExists()
        rule.onNodeWithText("Your team and its agents, in one workspace", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Beta", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Your agents, on your own computer", useUnmergedTree = true).assertExists()
        val cloud = rule.node(ConnectChoiceTags.CLOUD).bounds
        val local = rule.node(ConnectChoiceTags.LOCAL).bounds
        assertTrue("Local Happy sits under Happy Cloud", local.top > cloud.bottom)
        assertEquals(cloud.right - cloud.left, local.right - local.left)
        rule.assertActionsLabelled()

        rule.onNodeWithContentDescription("Connect to Happy Cloud").performClick()
        rule.onNodeWithContentDescription("Setup Local Happy").performClick()
        rule.node(HeaderTags.LEFT).performClick()
        assertEquals(listOf("cloud", "local", "back"), taps)
    }
}
