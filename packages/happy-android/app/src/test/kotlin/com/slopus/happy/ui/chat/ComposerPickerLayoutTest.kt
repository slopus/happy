package com.slopus.happy.ui.chat

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.ComposerModeResolver
import com.slopus.happy.chat.ComposerModes
import com.slopus.happy.model.SessionMetadata
import com.slopus.happy.model.settings.ModeOption
import com.slopus.happy.sync.AgentModeField
import com.slopus.happy.sync.ComposerMirror
import com.slopus.happy.sync.SessionComposerTest
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.components.PickerSheetTags
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.session.PermissionModeMenu
import com.slopus.happy.ui.session.SessionInfoTags
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ComposerPickerLayoutTest {
    @get:Rule
    val rule = createComposeRule()

    private val metadata = requireNotNull(SessionMetadata.parse(SessionComposerTest.RIG_METADATA_FIXTURE))

    private fun modes(mirror: ComposerMirror = ComposerMirror(), metadata: SessionMetadata? = this.metadata): ComposerModes =
        ComposerModeResolver.resolve(metadata, mirror, null) { RuntimeEnvironment.getApplication().getString(it) }

    private fun showComposer(
        modes: ComposerModes,
        onSelectAccount: (ModeOption) -> Unit = {},
        onSelect: (AgentModeField, ModeOption) -> Unit = { _, _ -> },
    ) {
        rule.setHappyContent {
            ChatComposer(
                text = "",
                onTextChange = {},
                status = null,
                primary = PrimaryAction.Idle,
                onPrimary = {},
                middle = { ComposerModeChips(modes, metadata, onSelect, onSelectAccount = onSelectAccount) },
            )
        }
    }

    private val logins = listOf(ModeOption("default", "Personal"), ModeOption("work", "Work"))

    // [... account · model · effort] [send]: the login just before the model, 2 apart.
    @Test
    fun theLoginSitsJustBeforeTheModel() {
        showComposer(modes().copy(availableAccounts = logins, account = logins[1]))
        val model = rule.node(ComposerPickerTags.MODEL).bounds
        val separator = rule.node(ComposerPickerTags.ACCOUNT_SEPARATOR).bounds
        val account = rule.node(ComposerPickerTags.ACCOUNT).bounds
        assertDp("separator 2 before the model", model.left - 2.dp, separator.right)
        assertDp("login 2 before the separator", separator.left - 2.dp, account.right)
        assertDp("login 40 high", 40, account.height)
        rule.onNodeWithText("Work", useUnmergedTree = true).assertExists()
        // The model keeps its place against the effort.
        assertDp("model 2 before the effort separator", rule.node(ComposerPickerTags.SEPARATOR).bounds.left - 2.dp, model.right)
    }

    @Test
    fun aLongLoginNameGivesWayAt112() {
        val long = ModeOption("team", "The research group's shared team plan")
        showComposer(modes().copy(availableAccounts = listOf(logins[0], long), account = long))
        assertDp("login at most 112", 112, rule.node(ComposerPickerTags.ACCOUNT).bounds.width)
    }

    @Test
    fun theLoginSheetPicks() {
        val picks = mutableListOf<String>()
        showComposer(modes().copy(availableAccounts = logins, account = logins[0]), onSelectAccount = { picks += it.key })
        rule.node(ComposerPickerTags.ACCOUNT).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("ACCOUNT", useUnmergedTree = true).assertExists()
        rule.node(PickerSheetTags.option("work")).performClick()
        rule.waitForIdle()
        assertEquals(listOf("work"), picks)
    }

    @Test
    fun aRunningSessionsLoginIsShownButCannotOpen() {
        val running = requireNotNull(SessionMetadata.parse(
            SessionComposerTest.RIG_METADATA_FIXTURE.replaceFirst("{", "{\"agentAccountId\":\"work\",\"agentAccountLabel\":\"Work\",")
        ))
        val resolved = modes(metadata = running)
        assertEquals(ModeOption("work", "Work"), resolved.account)
        showComposer(resolved)
        rule.node(ComposerPickerTags.ACCOUNT).assertIsNotEnabled()
        rule.onNodeWithText("Work", useUnmergedTree = true).assertExists()
    }

    @Test
    fun noLoginNoChip() {
        showComposer(modes())
        rule.node(ComposerPickerTags.ACCOUNT).assertDoesNotExist()
        rule.node(ComposerPickerTags.ACCOUNT_SEPARATOR).assertDoesNotExist()
    }

    /** The permission modes as session info's row opens them (iOS da5fda505 moved them off the header). */
    private fun showHeader(modes: ComposerModes, metadata: SessionMetadata? = this.metadata) {
        rule.setHappyContent { Box(Modifier.fillMaxSize()) { PermissionModeMenu(modes, metadata) { _, _ -> } } }
        rule.waitForIdle()
    }

    // [......... model · effort] [send]: 2 apart, 40 high in the 42 row.
    @Test
    fun chipsFillTheActionRowMiddle() {
        showComposer(modes())
        val row = rule.node(ComposerTags.ACTION_ROW).bounds
        val primary = rule.node(ComposerTags.PRIMARY).bounds
        rule.node(ComposerPickerTags.PERMISSION).assertDoesNotExist()

        val effort = rule.node(ComposerPickerTags.EFFORT).bounds
        // The middle ends 10 before send: the 8 margin plus the row's 2 gap.
        assertBox("effort", effort, primary.left - 10.dp - 64.dp, row.top + 1.dp, 64.dp, 40.dp)
        rule.onNodeWithText("High", useUnmergedTree = true).assertExists()
        val separator = rule.node(ComposerPickerTags.SEPARATOR).bounds
        assertDp("separator 2 before effort", effort.left - 2.dp, separator.right)
        val model = rule.node(ComposerPickerTags.MODEL).bounds
        assertDp("model 2 before the separator", separator.left - 2.dp, model.right)
        assertDp("model 40 high", 40, model.height)
        rule.onNodeWithText("GPT Shared", useUnmergedTree = true).assertExists()
    }

    @Test
    fun aLockedModelChipCannotOpen() {
        showComposer(modes().copy(canChangeModel = false, canChangePermission = false, canChangeEffort = false))
        rule.node(ComposerPickerTags.PERMISSION).assertDoesNotExist()
        rule.node(ComposerPickerTags.EFFORT).assertDoesNotExist()
        rule.node(ComposerPickerTags.MODEL).assertIsNotEnabled()
        // With nothing else in the row the model still sits against send.
        val primary = rule.node(ComposerTags.PRIMARY).bounds
        assertDp("model against send", primary.left - 10.dp, rule.node(ComposerPickerTags.MODEL).bounds.right)
    }

    @Test
    fun theModelSheetGroupsByProviderAndPicks() {
        val picks = mutableListOf<Pair<AgentModeField, String>>()
        showComposer(modes()) { field, option -> picks += field to option.key }
        rule.node(ComposerPickerTags.MODEL).performClick()
        rule.waitForIdle()
        rule.node(PickerSheetTags.PANEL).assertExists()
        rule.onNodeWithText("MODEL", useUnmergedTree = true).assertExists()
        rule.node(PickerSheetTags.section("codex")).assertExists()
        rule.node(PickerSheetTags.section("claude")).assertExists()
        // The provider's 16 icon, 8 before its name, 24 in.
        assertDp("heading after the icon", 24 + 16 + 8, rule.onNodeWithText("OpenAI Codex", useUnmergedTree = true).bounds.left)
        val first = rule.node(PickerSheetTags.option("codex:shared-model")).bounds
        val second = rule.node(PickerSheetTags.option("claude:shared-model")).bounds
        assertDp("option at least 56 high", 56, first.height)
        // A rule and the second provider's heading lie between them.
        assertEquals(true, second.top > first.bottom)
        rule.node(PickerSheetTags.option("claude:shared-model")).performClick()
        rule.waitForIdle()
        assertEquals(listOf(AgentModeField.MODEL_MODE to "claude:shared-model"), picks)
        rule.node(PickerSheetTags.PANEL).assertDoesNotExist()
    }

    @Test
    fun thePermissionSheetListsAnUnknownPickDisabled() {
        val modes = modes(ComposerMirror(permissionMode = "plan_only"))
        showHeader(modes)
        // The unknown pick remains in the list, disabled.
        rule.onNodeWithText("PERMISSION MODE", useUnmergedTree = true).assertExists()
        rule.node(PickerSheetTags.option("plan_only")).assertIsNotEnabled()
        rule.onNodeWithText("Uses the workspace sandbox.", useUnmergedTree = true).assertExists()
        // The kind's 14 glyph 6 before the label, after the 20 radio and its 16 gap.
        assertDp("label after the kind glyph", rule.node(SessionInfoTags.PERMISSION_MENU).bounds.left + (24 + 20 + 16 + 14 + 6).dp, rule.onNodeWithText("Full access", useUnmergedTree = true).bounds.left)
    }

    @Test
    fun aSandboxedSessionSaysSoOnYolo() {
        val sandboxed = requireNotNull(
            SessionMetadata.parse("""{"path":"/repo","host":"h","flavor":"codex","sandbox":{"enabled":true}}"""),
        )
        val modes = modes(metadata = sandboxed)
        showHeader(modes, sandboxed)
        rule.onNodeWithText("CODEX PERMISSION MODE", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Yolo (sandboxed)", useUnmergedTree = true).assertExists()
        rule.onNodeWithText("Read", useUnmergedTree = true).assertExists()
    }
}
