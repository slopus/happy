package com.slopus.happy.ui.connection

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.height
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.CloudProfile
import com.slopus.happy.ui.PHONE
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
class CloudAccountsTest {
    @get:Rule val rule = createComposeRule()

    @Test
    fun pickingAndRemovingUseTheCorrectAccountAndDeletionNeedsConfirmation() {
        val login = CloudProfile(CloudMe("one", "Ada", "ada@example.com"), "deployment", 1L)
        val other = CloudProfile(CloudMe("other", "Ada", null, username = "ada"), "deployment", 1L)
        var picked: String? = null
        var removed: String? = null
        rule.setHappyContent {
            CloudAccounts(listOf(login, other), false, false, onChoose = { picked = it.me.id }, onAdd = {},
                onRemove = { removed = it }, onBack = {})
        }
        assertDp("account row", 64, rule.node("cloud.account.one").bounds.height)
        assertDp("menu target", 48, rule.node("cloud.account.menu.other").bounds.height)
        rule.onNodeWithText("@ada").assertIsDisplayed()
        rule.node("cloud.account.menu.other").performClick()
        rule.onAllNodesWithText("@ada").assertCountEquals(2)
        rule.onNodeWithText("Sign out").performClick()
        rule.onNodeWithText("This removes this account’s servers", substring = true).assertIsDisplayed()
        rule.onAllNodesWithText("@ada").assertCountEquals(2)
        assertEquals(null, removed)
        rule.onNodeWithText("Sign out").performClick()
        rule.runOnIdle { assertEquals("other", removed) }
        rule.node("cloud.account.one").performClick()
        rule.runOnIdle { assertEquals("one", picked) }
    }
}
