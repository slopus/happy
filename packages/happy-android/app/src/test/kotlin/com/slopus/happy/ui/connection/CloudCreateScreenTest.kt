package com.slopus.happy.ui.connection

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudName
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** Create your server waits for no name check, and spins on its form while the server is made (iOS's 0e742d98e). */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudCreateScreenTest {
    @get:Rule val rule = createComposeRule()

    private var name by mutableStateOf("acme")
    private var availability by mutableStateOf<CloudName?>(null)
    private var busy by mutableStateOf(false)
    private var failure by mutableStateOf<CloudException.Reason?>(null)
    private val created = mutableListOf<String>()

    private fun show() = rule.setHappyContent {
        CloudCreateScreen(name, availability, busy, failure, onName = { name = it }, onCreate = { created += name }, onBack = {}, first = true, seed = "acme")
    }

    @Test
    fun createIsOnForAValidNameWhileItIsStillBeingChecked() {
        show()
        rule.onNodeWithText("Checking…", substring = true).assertExists()
        rule.node(CloudTags.PRIMARY).assertIsEnabled().performClick()
        assertEquals(listOf("acme"), created)
    }

    @Test
    fun onlyATakenOrReservedNameTurnsItOff() {
        show()
        for ((answer, on) in listOf(CloudName.Available to true, CloudName.Taken to false, CloudName.Reserved to false, null to true)) {
            rule.runOnIdle { availability = answer }
            rule.waitForIdle()
            if (on) rule.node(CloudTags.PRIMARY).assertIsEnabled() else rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        }
        for (invalid in listOf("", "ab", "-acme")) {
            rule.runOnIdle { name = invalid; availability = null }
            rule.waitForIdle()
            rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        }
    }

    @Test
    fun createdTheFieldLetsGoOfTheKeyboardAndTakesItBackWhenRefused() {
        show()
        rule.node(CloudTags.NAME).performClick()
        rule.node(CloudTags.NAME).assertIsFocused()
        val primary = rule.node(CloudTags.PRIMARY).bounds
        rule.runOnIdle { busy = true }
        rule.waitForIdle()
        // Off, the field has no focus to say (and the keyboard goes with it).
        rule.node(CloudTags.NAME).assert(!isFocused()).assertIsNotEnabled()
        rule.node(CloudTags.PRIMARY).assertIsNotEnabled()
        // The form stays where it was, Create spinning in place.
        assertEquals(primary, rule.node(CloudTags.PRIMARY).bounds)
        rule.runOnIdle {
            busy = false
            failure = CloudException.Reason.Failed
        }
        rule.waitForIdle()
        rule.node(CloudTags.NAME).assertIsEnabled().assertIsFocused()
    }
}
