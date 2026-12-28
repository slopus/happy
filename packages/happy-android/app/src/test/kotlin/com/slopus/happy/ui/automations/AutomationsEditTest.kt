package com.slopus.happy.ui.automations

import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.agent.EntityIconLook
import com.slopus.happy.shares.AutomatonInfo
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A held automaton's Edit (`capabilities.entityAvatarsEverywhere`): greyed, never hidden, where the person may not change it. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AutomationsEditTest {
    @get:Rule val rule = createComposeRule()

    private val mine = AutomatonInfo("a1", "Nightly", "ag1", icon = EntityIcon("/v0/automata/a1/avatar", null, EntityIconLook.Emoji("🦊")), canEdit = true)
    private val theirs = AutomatonInfo("a2", "Weekly", "ag2", canEdit = false)
    private val edited = ArrayList<String>()

    private fun show() {
        rule.setHappyContent {
            AutomationsScreen(listOf(mine, theirs), onBack = {}, onOpen = {}, now = 0, onEdit = { edited += it.id }, editable = { it.canEdit == true })
        }
        rule.waitForIdle()
    }

    private fun hold(id: String) {
        rule.node(AutomationsTags.automation(id)).performTouchInput { longClick() }
        rule.waitForIdle()
    }

    @Test fun editOpensThePickerOnTheirOwn() {
        show()
        hold("a1")
        rule.onNode(hasText("Edit") and hasClickAction()).assertIsEnabled().performClick()
        assertEquals(listOf("a1"), edited)
    }

    @Test fun editIsGreyedWhereThePersonMayNot() {
        show()
        hold("a2")
        rule.onNode(hasText("Edit") and hasClickAction()).assertIsNotEnabled()
        assertEquals(emptyList<String>(), edited)
    }

    @Test fun eitherItsNameOrItsPictureMakesItEditable() {
        assertEquals(true, automatonEditable(theirs.copy(canRename = true), writes = false))
        assertEquals(false, automatonEditable(theirs.copy(canRename = false), writes = true))
        // An older server says neither: whoever may write.
        val unsaid = AutomatonInfo("a3", "Monthly", "ag3")
        assertEquals(listOf(true, false), listOf(true, false).map { automatonEditable(unsaid, it) })
    }
}
