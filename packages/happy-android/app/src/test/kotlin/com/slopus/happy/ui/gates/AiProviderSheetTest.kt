package com.slopus.happy.ui.gates

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.DpRect
import androidx.compose.ui.unit.dp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.CloudCapabilities
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.agent.CloudSignInHandle
import com.slopus.happy.agent.CloudSignInRun
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A provider's sheet keeps one height (iOS's, Steve 2026-12-14): the tallest
 * of every state it shows, measured once, its actions at its foot, 16 over
 * the keyboard while it is up.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AiProviderSheetTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val everything = CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true)
    private val started = mutableListOf<String>()

    private fun host(signIn: CloudSignInRun.State = CloudSignInRun.State.Idle) = InferenceHost(
        providers = MutableStateFlow(CloudProvidersSource.State.Loaded(emptyList())),
        capabilities = MutableStateFlow(everything),
        customCount = MutableStateFlow(0),
        allowed = listOf(CloudDestination.Private, CloudDestination.Team),
        addCredential = { _, _, _, _ -> },
        signIn = { _, _ ->
            object : CloudSignInHandle {
                override val current = MutableStateFlow(signIn)
                override fun start() { started += "openai" }
                override fun close() {}
            }
        },
        defineCustom = {},
        saveBedrockRegion = {},
        changed = {},
    )

    private fun show(provider: AiProvider, host: InferenceHost = host()) {
        rule.setHappyContent {
            Box(Modifier.fillMaxSize()) {
                Box(Modifier.align(Alignment.BottomCenter)) { AiProviderPanel(provider, host, "@acme", onBusy = {}, onClose = {}) }
            }
        }
        rule.waitForIdle()
    }

    private fun panel(): DpRect = rule.node(AiProviderTags.PANEL).bounds

    /** The panel where it was, and the actions on its foot. */
    private fun assertSteady(what: String, panel: DpRect) {
        rule.waitForIdle()
        assertEquals(what, panel, panel())
        assertDp("$what: actions at the foot", panel.bottom, rule.node(AiProviderTags.ACTIONS).bounds.bottom)
    }

    /** Claude is a setup token or an API key (no plan sign-in on Happy Cloud). */
    @Test
    fun claudesSheetKeepsOneHeightThroughEveryWayAndConnecting() {
        show(AiProvider.Claude)
        assertEquals(0, rule.onAllNodesWithTag(AiProviderTags.way(AiWay.Plan), useUnmergedTree = true).fetchSemanticsNodes().size)
        val panel = panel()
        assertSteady("setup token", panel)
        rule.node(AiProviderTags.way(AiWay.Key)).performClick()
        assertSteady("key", panel)
        rule.node(AiProviderTags.way(AiWay.Token)).performClick()
        assertSteady("setup token again", panel)
        rule.node(AiProviderTags.way(AiWay.Key)).performClick()
        rule.node(AiProviderTags.FIELD).performTextInput("sk-ant-1")
        rule.node(AiProviderTags.SUBMIT).performClick()
        rule.waitForIdle()
        rule.node(AiProviderTags.SUCCESS)
        assertSteady("connected", panel)
        rule.node(AiProviderTags.ANOTHER).performClick()
        assertSteady("another", panel)
        // No sign-in ever started for Claude.
        assertEquals(emptyList<String>(), started)
    }

    @Test
    fun bedrocksTwoKindsOfKeyKeepOneHeight() {
        show(AiProvider.Bedrock)
        val panel = panel()
        rule.node(AiProviderTags.field("awsKeys")).performClick()
        assertSteady("AWS keys", panel)
        rule.onNodeWithText("Access key ID").assertExists()
        rule.node(AiProviderTags.field("bedrockKey")).performClick()
        assertSteady("Bedrock key", panel)
    }

    /** Its height is what its tallest state needs: ChatGPT's one button is as tall as its key form. */
    @Test
    fun theHeightIsTheTallestStates() {
        show(AiProvider.ChatGpt)
        val panel = panel()
        val submit = rule.node(AiProviderTags.SUBMIT).bounds
        rule.node(AiProviderTags.way(AiWay.Key)).performClick()
        assertSteady("key", panel)
        // The key form fills the room the plan's one button leaves empty over it.
        assertEquals(submit, rule.node(AiProviderTags.SUBMIT).bounds)
        assertTrue("the field over the action", rule.node(AiProviderTags.FIELD).bounds.bottom < submit.top)
    }

    @Test
    fun withTheKeyboardUpTheActionsSit16OverIt() {
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        show(AiProvider.Xai)
        val actions = rule.node(AiProviderTags.ACTIONS).bounds
        rule.runOnUiThread {
            val px = (300 * rule.activity.resources.displayMetrics.density).toInt()
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, px))
                .setVisible(WindowInsetsCompat.Type.ime(), true)
                .build()
            ViewCompat.dispatchApplyWindowInsets(rule.activity.window.decorView, insets)
        }
        rule.waitForIdle()
        val up = rule.node(AiProviderTags.ACTIONS).bounds
        assertDp("16 over the keyboard", 891.dp - 300.dp - AiProviderSpec.sheetFoot, up.bottom)
        assertDp("the actions as tall", actions.bottom - actions.top, up.bottom - up.top)
    }
}
