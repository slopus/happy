package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.HappyUrl
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.autocomplete.LocalLinksHere
import com.slopus.happy.ui.autocomplete.chipBounds
import com.slopus.happy.ui.autocomplete.rememberComposerMentions
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.messaging.MessagingFixtures
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The composer's chips: every link Share writes, one piece to the caret, Backspace and undo, on a ground of its own; the same in a channel. */
@OptIn(ExperimentalTestApi::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ComposerChipsLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val web = HappyCloud.webHost!!
    private val here: (HappyUrl) -> Boolean = { !it.locked || it.server == "acme" }
    private val task = "[Fix login crash](https://acme.$web/agents/a1)"
    private val kinds = "Ask [Ada Lovelace](happy://users/u-ada) in [general](happy://channels/c1) about $task, " +
        "[Launch bot](happy://agents/b1), [Q4 report](https://acme.$web/artifacts/r1), [Launch board](https://acme.$web/spaces/abcdefghijklmnopqrstuvwx), " +
        "[Files](https://acme.$web/surfaces/v1), [plan.md](https://acme.$web/vaults/v1/files/plan.md) and [Members](happy://settings/members). " +
        "Not [theirs](https://other.$web/agents/a1)"
    private val drafts = ArrayList<String>()

    private fun agent(draft: String, dark: Boolean = false) {
        val agent = AgentInfo("a1", "w1", null, "Launch", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)
        val rows = listOf(ConversationRow.Text("t1", "The launch is on Friday.", parseMarkdown("The launch is on Friday.")))
        rule.setHappyContent(dark) {
            CompositionLocalProvider(LocalLinksHere provides here) {
                ConversationScreen(ConversationState(created = true, loaded = true, rows = rows, agent = agent, draft = draft), ConversationScreenActions(onDraftChange = { drafts += it }))
            }
        }
        rule.node(ConversationComposerTags.INPUT).performSemanticsAction(SemanticsActions.RequestFocus)
        rule.waitForIdle()
    }

    private fun layout() = composed(ConversationComposerTags.INPUT)

    private fun composed(tag: String): TextLayoutResult = ArrayList<TextLayoutResult>().also { out ->
        rule.node(tag).performSemanticsAction(SemanticsActions.GetTextLayoutResult) { it(out) }
    }.single()

    private fun shown() = layout().layoutInput.text.text

    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        rule.waitForIdle()
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun everyKindIsAChipOnItsOwnGround() {
        agent(kinds)
        assertTrue(shown(), shown().startsWith("Ask @Ada Lovelace in #general about @Fix login crash, @Launch bot, @Q4 report, @Launch board, @Files, @plan.md and @Members. Not [theirs]"))
        val layout = layout()
        val grounds = chipBounds(layout)
        assertTrue("$grounds", grounds.size >= 9)
        assertTrue(grounds.all { it.width > 0 && it.right <= layout.size.width + 1f && it.height <= layout.getLineBottom(0) - layout.getLineTop(0) + 1f })
        // Nothing the person didn't do changes the draft.
        assertTrue(drafts.all { it == kinds })
        shot("chips-light")
    }

    @Test fun inTheDark() {
        agent(kinds, dark = true)
        shot("chips-dark")
    }

    @Test fun backspaceTakesAChipWhole() {
        agent("see $task")
        val field = rule.node(ConversationComposerTags.INPUT)
        field.performTextInputSelection(TextRange("see $task".length))
        field.performKeyInput { pressKey(Key.Backspace) }
        rule.waitForIdle()
        assertEquals("see ", drafts.last())
    }

    /** The field's own undo, which Ctrl+Z runs: Robolectric's keyboard types a z for it. */
    @Test fun undoBringsAChipBackWhole() {
        val state = TextFieldState("see $task")
        rule.setHappyContent {
            CompositionLocalProvider(LocalLinksHere provides here) {
                BasicTextField(state, Modifier.testTag("field"), outputTransformation = rememberComposerMentions())
            }
        }
        val field = rule.node("field")
        field.performSemanticsAction(SemanticsActions.RequestFocus)
        field.performTextInputSelection(TextRange("see $task".length))
        field.performKeyInput { pressKey(Key.Backspace) }
        rule.waitForIdle()
        assertEquals("see ", state.text.toString())
        rule.runOnIdle { state.undoState.undo() }
        assertEquals("see $task", state.text.toString())
        assertEquals("see @Fix login crash", composed("field").layoutInput.text.text)
    }

    @Test fun theCaretStepsOverAChip() {
        val draft = "a $task b"
        agent(draft)
        val field = rule.node(ConversationComposerTags.INPUT)
        field.performTextInputSelection(TextRange(2))
        field.performKeyInput { pressKey(Key.DirectionRight) }
        rule.waitForIdle()
        field.performKeyInput { pressKey(Key.X) }
        rule.waitForIdle()
        assertEquals("a ${task}x b", drafts.last())
    }

    @Test fun aChannelsComposerShowsTheSame() {
        var draft = kinds
        rule.setHappyContent {
            CompositionLocalProvider(LocalLinksHere provides here) {
                ChannelScreen(MessagingFixtures.general, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), draftText = kinds, onDraftChange = { draft = it }, onAddAttachments = {})
            }
        }
        rule.waitForIdle()
        rule.node(ConversationComposerTags.INPUT).performSemanticsAction(SemanticsActions.RequestFocus)
        rule.waitForIdle()
        assertTrue(shown(), "#general about @Fix login crash, @Launch bot" in shown())
        assertTrue(chipBounds(layout()).size >= 9)
        assertEquals(kinds, draft)
        shot("chips-channel")
    }
}
