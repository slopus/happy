package com.slopus.happy.ui.gates

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.CloudCapabilities
import com.slopus.happy.agent.CloudConnection
import com.slopus.happy.agent.CloudCredential
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.agent.CloudSignInHandle
import com.slopus.happy.agent.CloudSignInRun
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.OnboardingGate.Kind
import com.slopus.happy.onboarding.OnboardingGate.Requirement
import com.slopus.happy.onboarding.OnboardingGate.Scope
import com.slopus.happy.onboarding.OnboardingGate.Status
import com.slopus.happy.onboarding.OnboardingPlan
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Connect your AI and its providers' sheets for review, written only when
 * HAPPY_SHOTS_DIR is set: the step optional (Skip) and required (Continue,
 * off), and each provider's sheet in each state it shows, each with a field
 * also with the keyboard up (the window told of a 300 dp keyboard as the
 * IME's insets, and a stand-in drawn there, since Robolectric draws no IME).
 * The sheet lies over the step as `CloudAiProvidersTest`'s shots draw it.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ConnectAiShots {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val keyboard = 300
    private val everything = CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true)

    private fun credential(id: String, vendor: String) = CloudCredential(id, vendor, "api_key", null, true, "ready")

    private val accounts = listOf(
        CloudConnection("private", "", "private", "tenant", listOf("codex"), emptyList(), 2, listOf(credential("a", "codex"), credential("b", "openai")), true),
    )

    private fun host(connections: List<CloudConnection> = emptyList(), signIn: CloudSignInRun.State = CloudSignInRun.State.Idle) = InferenceHost(
        providers = MutableStateFlow(CloudProvidersSource.State.Loaded(connections)),
        capabilities = MutableStateFlow(everything),
        customCount = MutableStateFlow(0),
        allowed = listOf(CloudDestination.Private, CloudDestination.Team),
        addCredential = { _, _, _, _ -> },
        signIn = { _, _ ->
            object : CloudSignInHandle {
                override val current = MutableStateFlow(signIn)
                override fun start() {}
                override fun close() {}
            }
        },
        defineCustom = {},
        saveBedrockRegion = {},
        changed = {},
    )

    private fun gate(requirement: Requirement) = OnboardingGate("inference", Scope.Server, requirement, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true))

    @Composable
    private fun Step(requirement: Requirement, host: InferenceHost) {
        val onboarding = CloudOnboarding(false, gates = listOf(OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile), gate(requirement)))
        val plan = OnboardingPlan.of(onboarding, emptySet(), null)
        val actions = OnboardingActions(
            skip = {}, check = {}, saveName = {}, savePhoto = {}, web = null, exit = {},
            done = plan.currentDone && plan.stance == OnboardingPlan.Stance.Act,
            skippable = plan.skippable,
            inference = host,
            onComputer = {},
        )
        CloudOnboardingFlow(onboarding, plan, "@acme", "acme", "Olga", actions)
    }

    private fun write(name: String) {
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(2_000)
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun stepShot(name: String, requirement: Requirement, host: InferenceHost) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent { Step(requirement, host) }
        write(name)
    }

    @Test fun aiOptional() = stepShot("ai-1-optional", Requirement.Optional, host())

    @Test fun aiRequired() = stepShot("ai-2-required", Requirement.Required, host())

    @Test fun aiConnected() = stepShot("ai-3-connected", Requirement.Optional, host(accounts))

    /**
     * [provider]'s sheet over the step after [setup] (a way picked, a key
     * sent), and with [typing] also with the keyboard up, the field tapped into.
     */
    private fun sheetShot(name: String, provider: AiProvider, host: InferenceHost = host(), typing: Boolean = false, setup: () -> Unit = {}) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setHappyContent {
            Box(Modifier.fillMaxSize()) {
                Step(Requirement.Optional, host)
                Box(Modifier.fillMaxSize().background(Color(0x52000000)))
                Box(
                    Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                        .clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp))
                        .background(HappyTheme.colors.surface),
                ) {
                    Column {
                        Spacer(Modifier.height(22.dp))
                        AiProviderPanel(provider, host, "@acme", onBusy = {}, onClose = {})
                    }
                }
                if (typing) FakeKeyboard(Modifier.align(Alignment.BottomCenter))
            }
        }
        rule.waitForIdle()
        setup()
        rule.waitForIdle()
        if (typing) {
            // Tapped into, then the keyboard comes up, as on a phone.
            rule.node(AiProviderTags.FIELD).performScrollTo().performClick()
            rule.waitForIdle()
            rule.runOnUiThread {
                val px = (keyboard * rule.activity.resources.displayMetrics.density).toInt()
                val insets = WindowInsetsCompat.Builder()
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, px))
                    .setVisible(WindowInsetsCompat.Type.ime(), true)
                    .build()
                ViewCompat.dispatchApplyWindowInsets(rule.activity.window.decorView, insets)
            }
        }
        write(name)
    }

    private fun way(way: AiWay) = { rule.node(AiProviderTags.way(way)).performClick(); Unit }

    @Test fun chatGptPlan() = sheetShot("sheet-01-chatgpt-plan", AiProvider.ChatGpt)

    @Test fun chatGptKey() = sheetShot("sheet-02-chatgpt-key", AiProvider.ChatGpt, setup = way(AiWay.Key))

    @Test fun chatGptKeyTyping() = sheetShot("sheet-02k-chatgpt-key-keyboard", AiProvider.ChatGpt, typing = true, setup = way(AiWay.Key))

    @Test fun claudeToken() = sheetShot("sheet-04-claude-token", AiProvider.Claude, setup = way(AiWay.Token))

    @Test fun claudeTokenTyping() = sheetShot("sheet-04k-claude-token-keyboard", AiProvider.Claude, typing = true, setup = way(AiWay.Token))

    @Test fun claudeKey() = sheetShot("sheet-05-claude-key", AiProvider.Claude, setup = way(AiWay.Key))

    @Test fun claudeKeyTyping() = sheetShot("sheet-05k-claude-key-keyboard", AiProvider.Claude, typing = true, setup = way(AiWay.Key))

    @Test fun claudeKeyPrivate() = sheetShot("sheet-06-claude-key-private", AiProvider.Claude) {
        way(AiWay.Key)()
        rule.node(AiProviderTags.SAVE_SWITCH).performClick()
    }

    @Test fun xai() = sheetShot("sheet-07-xai", AiProvider.Xai)

    @Test fun xaiTyping() = sheetShot("sheet-07k-xai-keyboard", AiProvider.Xai, typing = true)

    @Test fun xaiConnected() = sheetShot("sheet-08-xai-connected", AiProvider.Xai) {
        rule.node(AiProviderTags.FIELD).performTextInput("xai-123")
        rule.node(AiProviderTags.SUBMIT).performClick()
    }

    @Test fun bedrockKey() = sheetShot("sheet-09-bedrock-key", AiProvider.Bedrock)

    @Test fun bedrockKeyTyping() = sheetShot("sheet-09k-bedrock-key-keyboard", AiProvider.Bedrock, typing = true)

    @Test fun bedrockAws() = sheetShot("sheet-10-bedrock-aws", AiProvider.Bedrock) { rule.node(AiProviderTags.field("awsKeys")).performClick() }

    @Test fun bedrockAwsTyping() = sheetShot("sheet-10k-bedrock-aws-keyboard", AiProvider.Bedrock, typing = true) { rule.node(AiProviderTags.field("awsKeys")).performClick() }

    @Test fun custom() = sheetShot("sheet-11-custom", AiProvider.Custom)

    @Test fun customTyping() = sheetShot("sheet-11k-custom-keyboard", AiProvider.Custom, typing = true)

    /** A stand-in for Gboard: its grey, four rows of keys. */
    @Composable
    private fun FakeKeyboard(modifier: Modifier) {
        val rows = listOf("qwertyuiop", "asdfghjkl", "zxcvbnm", " ")
        Column(
            modifier.fillMaxWidth().height(keyboard.dp).background(Color(0xFFE8EAED)).padding(6.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for (row in rows) {
                Row(Modifier.fillMaxWidth().weight(1f), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    for (key in row) {
                        Box(Modifier.weight(if (key == ' ') 6f else 1f).fillMaxSize().clip(RoundedCornerShape(6.dp)).background(Color.White), contentAlignment = Alignment.Center) {
                            Text(key.toString(), fontSize = 20.sp, color = Color(0xFF202124))
                        }
                    }
                }
            }
        }
    }
}
