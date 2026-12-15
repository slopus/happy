package com.slopus.happy.ui.gates

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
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
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connection.CloudSpec
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Onboarding's AI step: desktop's provider rows on the page, each provider's sheet, and the raised header every step shares. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudAiProvidersTest {
    @get:Rule val rule = createComposeRule()

    private val asked = mutableListOf<String>()
    private val everything = CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true)
    private val both = listOf(CloudDestination.Private, CloudDestination.Team)

    private fun credential(id: String, vendor: String) = CloudCredential(id, vendor, "api_key", null, true, "ready")

    private fun host(
        connections: List<CloudConnection> = emptyList(),
        capabilities: CloudCapabilities = everything,
        allowed: List<CloudDestination> = both,
        custom: Int = 0,
        signIn: CloudSignInRun.State = CloudSignInRun.State.Idle,
    ) = InferenceHost(
        providers = MutableStateFlow(CloudProvidersSource.State.Loaded(connections)),
        capabilities = MutableStateFlow(capabilities),
        customCount = MutableStateFlow(custom),
        allowed = allowed,
        addCredential = { to, vendor, kind, secret -> asked += "add ${to.id} $vendor $kind $secret" },
        signIn = { to, _ ->
            object : CloudSignInHandle {
                override val current = MutableStateFlow(signIn)
                override fun start() { asked += "signIn openai ${to.id}" }
                override fun dismissFailure() { asked += "dismiss" }
                override fun close() {}
            }
        },
        defineCustom = { asked += "custom ${it.id}" },
        saveBedrockRegion = { asked += "region $it" },
        changed = { asked += "changed" },
    )

    private val inference = OnboardingGate("inference", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true))

    private fun actions(plan: OnboardingPlan, inference: InferenceHost?, plugins: PluginsHost? = null) = OnboardingActions(
        skip = { asked += "skip $it" },
        check = { asked += "check" },
        saveName = {},
        savePhoto = {},
        web = null,
        exit = { asked += "exit" },
        done = plan.currentDone && plan.stance == OnboardingPlan.Stance.Act,
        skippable = plan.skippable,
        leave = { asked += "leave" },
        inference = inference,
        plugins = plugins,
    )

    private fun step(gate: OnboardingGate, host: InferenceHost? = host()): @Composable () -> Unit = {
        val onboarding = CloudOnboarding(false, gates = listOf(OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile), gate))
        val plan = OnboardingPlan.of(onboarding, emptySet(), null)
        CloudOnboardingFlow(onboarding, plan, "@acme", "acme", "Olga", actions(plan, host))
    }

    /** No save line: a key goes to the team where the person may add for it, else to their own, as permissions arrive. */
    @Test
    fun aKeyGoesWhereItWouldByDefaultAsPermissionsArrive() {
        val provider = androidx.compose.runtime.mutableStateOf(host(allowed = emptyList()))
        rule.setHappyContent { AiProviderPanel(AiProvider.Xai, provider.value, "@acme", onBusy = {}, onClose = {}) }
        for (text in listOf("Private. Only you can use it.", "Saved in @acme for everyone to use.", "Keep private", "Share with team")) {
            assertEquals(text, 0, rule.onAllNodesWithText(text).fetchSemanticsNodes().size)
        }
        rule.runOnIdle { provider.value = host(allowed = listOf(CloudDestination.Team)) }
        rule.waitForIdle()
        rule.node(AiProviderTags.FIELD).performTextInput("xai-1")
        rule.node(AiProviderTags.SUBMIT).performClick()
        rule.waitForIdle()
        assertEquals(listOf("add team grok api_key xai-1", "changed"), asked)
        rule.onNodeWithText("Everyone on @acme can use it now.", substring = true).assertIsDisplayed()
    }

    /** "Connect with" is as wide as its ways need, each segment one width, at the sheet's start. */
    @Test
    fun theWaySwitchIsTightEvenAndAtTheStart() {
        rule.setHappyContent { AiProviderPanel(AiProvider.ChatGpt, host(), "@acme", onBusy = {}, onClose = {}) }
        val plan = rule.node(AiProviderTags.way(AiWay.Plan)).bounds
        val key = rule.node(AiProviderTags.way(AiWay.Key)).bounds
        assertDp("one width", plan.right - plan.left, key.right - key.left)
        assertDp("at the start, in the track's 2", AiProviderSpec.sheetPadding + 2.dp, plan.left)
        assertTrue("not to the end", key.right < (PHONE_WIDTH.dp - AiProviderSpec.sheetPadding - 40.dp))
        val label = rule.onNodeWithText("Connect with").bounds
        assertDp("under its label, at its start", label.left, plan.left - 2.dp)
    }

    @Test
    fun theRowsAreDesktopsInItsOrderAndWords() {
        rule.setHappyContent { step(inference)() }
        val rows = AiProvider.entries.map { rule.node(AiProviderTags.row(it)).bounds }
        assertEquals(rows.sortedBy { it.top }, rows)
        for (offer in listOf(
            "Your ChatGPT plan, or an OpenAI API key",
            "Your Claude plan, or an Anthropic API key",
            "An xAI API key, for Grok",
            "AWS keys, billed to your AWS account",
            "Any server that speaks OpenAI’s API",
        )) rule.onNodeWithText(offer).assertIsDisplayed()
        // The one action is Skip while the step is optional and nothing is connected: no Continue, no Skip for now.
        rule.onNodeWithText("Skip").assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithText("Continue").fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodesWithText("Skip for now").fetchSemanticsNodes().size)
    }

    /** The pill's ink a little in from its start, clear of its words: the ghost's light ground, or the filled button's dark one. */
    private fun pillGround(): Int {
        val root = rule.onRoot().captureToImage().asAndroidBitmap()
        val pill = rule.onNodeWithTag(CloudTags.PRIMARY, useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
        val pixel = root.getPixel((pill.left + pill.width * 0.06f).toInt(), pill.center.y.toInt())
        return (pixel shr 16 and 0xFF) + (pixel shr 8 and 0xFF) + (pixel and 0xFF)
    }

    /**
     * Optional, nothing connected: one ghost Skip that skips the gate; once an
     * account is connected, Continue in its very place, filled (iOS's, Steve 2026-12-14).
     */
    @Test
    fun anOptionalStepsActionIsAGhostSkipThenContinueInItsPlace() {
        val shown = androidx.compose.runtime.mutableStateOf(host())
        rule.setHappyContent { step(inference, shown.value)() }
        val skip = rule.node(CloudTags.PRIMARY).bounds
        assertTrue("a ghost: the surface shows through", pillGround() > 3 * 200)
        rule.onNodeWithText("Skip").assertIsEnabled().performClick()
        rule.waitForIdle()
        assertEquals(listOf("skip inference"), asked)
        rule.runOnIdle { shown.value = host(accounts) }
        rule.waitForIdle()
        rule.onNodeWithText("Continue").assertIsEnabled()
        assertEquals(0, rule.onAllNodesWithText("Skip").fetchSemanticsNodes().size)
        assertEquals(skip, rule.node(CloudTags.PRIMARY).bounds)
        assertTrue("filled", pillGround() < 3 * 80)
    }

    /** A required gate takes no skip on the server: Continue, off, until something is connected. */
    @Test
    fun aRequiredStepsContinueWaitsForAConnection() {
        val required = OnboardingGate("inference", Scope.Server, Requirement.Required, Status.Open, kind = Kind.Inference(emptyList(), freeModel = true))
        rule.setHappyContent { step(required)() }
        rule.onNodeWithText("Continue").assertIsNotEnabled()
        assertEquals(0, rule.onAllNodesWithText("Skip").fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodesWithText("Skip for now").fetchSemanticsNodes().size)
    }

    @Test
    fun aRowIsAtLeast68WithA44MarkAnd8BetweenRows() {
        rule.setHappyContent { step(inference)() }
        val first = rule.node(AiProviderTags.row(AiProvider.ChatGpt)).bounds
        val second = rule.node(AiProviderTags.row(AiProvider.Claude)).bounds
        assertTrue("row height", first.bottom - first.top >= 68.dp - 0.34.dp)
        assertDp("row gap", 8, second.top - first.bottom)
        assertDp("row width", PHONE_WIDTH - 2 * 24, first.right - first.left)
    }

    /**
     * OpenAI's, Claude's and Grok's marks are vectors in one box, and their
     * ink (the white on the tile) fills it alike: Claude's is as big as
     * ChatGPT's, not a picture with a margin of its own.
     */
    @Test
    fun theVendorsMarksAreOneSize() {
        rule.setHappyContent { step(inference)() }
        val root = rule.onRoot().captureToImage().asAndroidBitmap()
        val inks = listOf(AiProvider.ChatGpt, AiProvider.Claude, AiProvider.Xai).map { provider ->
            val box = rule.node(AiProviderTags.mark(provider)).bounds
            assertDp("$provider mark", AiProviderSpec.markGlyph * 0.9f, box.right - box.left)
            val px = rule.onNodeWithTag(AiProviderTags.mark(provider), useUnmergedTree = true).fetchSemanticsNode().boundsInRoot
            var (left, top, right, bottom) = listOf(Int.MAX_VALUE, Int.MAX_VALUE, -1, -1)
            for (y in px.top.toInt() until px.bottom.toInt()) for (x in px.left.toInt() until px.right.toInt()) {
                val pixel = root.getPixel(x, y)
                if (minOf(pixel shr 16 and 0xFF, pixel shr 8 and 0xFF, pixel and 0xFF) > 200) {
                    left = minOf(left, x); top = minOf(top, y); right = maxOf(right, x); bottom = maxOf(bottom, y)
                }
            }
            assertTrue("$provider draws", right >= 0)
            maxOf(right - left + 1, bottom - top + 1) / px.width
        }
        for (ink in inks) assertTrue("ink spans ${inks}", ink > 0.9f)
    }

    @Test
    fun onlyWhatTheServerOffersShowsAndBedrockAndCustomAreTheTeams() {
        rule.setHappyContent { step(inference, host(capabilities = CloudCapabilities(apiKeys = false, claudeSetupToken = true, codexSignIn = false), allowed = listOf(CloudDestination.Private)))() }
        rule.node(AiProviderTags.row(AiProvider.Claude)).assertIsDisplayed()
        for (gone in listOf(AiProvider.ChatGpt, AiProvider.Xai, AiProvider.Bedrock, AiProvider.Custom)) {
            assertEquals(gone.name, 0, rule.onAllNodesWithTag(AiProviderTags.row(gone), useUnmergedTree = true).fetchSemanticsNodes().size)
        }
    }

    @Test
    fun countsAreTheServersCredentialsWithAddAnother() {
        val team = CloudConnection("openai", "OpenAI", "team", "tenant", listOf("openai"), emptyList(), 1, listOf(credential("a", "openai")), true)
        val mine = CloudConnection("private", "", "private", "tenant", listOf("codex", "anthropic"), emptyList(), 2, listOf(credential("b", "codex"), credential("c", "anthropic")), true)
        // Happy (free) is not an account of the person's.
        val free = CloudConnection("operator:openai", "Happy (free)", "team", "operator", listOf("openai"), emptyList(), 0, emptyList(), true)
        rule.setHappyContent { step(inference, host(listOf(team, mine, free), custom = 3))() }
        rule.onNodeWithText("2 accounts").assertIsDisplayed()
        rule.onNodeWithText("1 account").assertIsDisplayed()
        rule.onNodeWithText("3 accounts").assertIsDisplayed()
        rule.node(AiProviderTags.addAnother(AiProvider.ChatGpt)).assertIsDisplayed()
        rule.onNodeWithText("An xAI API key, for Grok").assertIsDisplayed()
        rule.onNodeWithTag(CloudTags.PRIMARY).assertIsEnabled().performClick()
        assertEquals(listOf("leave"), asked)
    }

    @Test
    fun aKeyGoesToTheTeamThenAddAnotherGivesTheFormAgain() {
        rule.setHappyContent { step(inference)() }
        rule.node(AiProviderTags.row(AiProvider.Xai)).performClick()
        rule.waitForIdle()
        // One way: no "Connect with".
        assertEquals(0, rule.onAllNodesWithText("Connect with").fetchSemanticsNodes().size)
        rule.node(AiProviderTags.FIELD).performTextInput("xai-123")
        rule.node(AiProviderTags.SUBMIT).performClick()
        rule.waitForIdle()
        assertEquals(listOf("add team grok api_key xai-123", "changed"), asked)
        rule.onNodeWithText("xAI connected").assertIsDisplayed()
        rule.node(AiProviderTags.ANOTHER).performClick()
        rule.waitForIdle()
        rule.node(AiProviderTags.FIELD).assertIsDisplayed()
    }

    @Test
    fun chatGptsPlanIsOneButtonWithAWayToAKey() {
        rule.setHappyContent { step(inference)() }
        rule.node(AiProviderTags.row(AiProvider.ChatGpt)).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Connect with").assertIsDisplayed()
        // Nothing starts until the button is tapped; then only the button shows it.
        assertEquals(emptyList<String>(), asked)
        assertEquals(0, rule.onAllNodesWithTag(AiProviderTags.CODE, useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.onNodeWithText("Sign in with ChatGPT").assertIsDisplayed()
        rule.node(AiProviderTags.SUBMIT).performClick()
        assertEquals(listOf("signIn openai team"), asked)
        rule.node(AiProviderTags.way(AiWay.Key)).performClick()
        rule.onNodeWithText("Billed to your OpenAI account for what agents use.").assertIsDisplayed()
    }

    private val browser = CloudSignInRun.State.Waiting("https://auth.openai.com/oauth/authorize?state=s1", null, browser = true)

    @Test
    fun chatGptsButtonSpinsWhileItSignsInAndSaysWhyItStopped() {
        rule.setHappyContent { step(inference, host(signIn = browser))() }
        rule.node(AiProviderTags.row(AiProvider.ChatGpt)).performClick()
        rule.waitForIdle()
        // Spinning, a tap starts nothing more.
        rule.node(AiProviderTags.SUBMIT).performClick()
        assertEquals(emptyList<String>(), asked)
        assertEquals(0, rule.onAllNodesWithTag(AiProviderTags.ERROR, useUnmergedTree = true).fetchSemanticsNodes().size)
        // The key form's field, laid out only to measure the sheet, is no field on it.
        assertEquals(0, rule.onAllNodes(hasTestTag(AiProviderTags.FIELD) and com.slopus.happy.ui.isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test
    fun aFailedSignInIsTheAppsAlertAndOkPutsTheButtonBack() {
        rule.setHappyContent { step(inference, host(signIn = CloudSignInRun.State.Failed("expired", null)))() }
        rule.node(AiProviderTags.row(AiProvider.ChatGpt)).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Couldn't sign in").assertIsDisplayed()
        rule.onNodeWithText("The sign-in expired. Try again.").assertIsDisplayed()
        // No words of it on the sheet itself.
        assertEquals(0, rule.onAllNodesWithTag(AiProviderTags.ERROR, useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.onNodeWithText("OK").performClick()
        rule.waitForIdle()
        assertEquals(listOf("dismiss"), asked)
    }

    @Test
    fun withoutChatGptsBrowserSignInTheSheetIsTheKeyFormAlone() {
        rule.setHappyContent { step(inference, host(capabilities = everything.copy(codexSignIn = false)))() }
        rule.node(AiProviderTags.row(AiProvider.ChatGpt)).performClick()
        rule.waitForIdle()
        assertEquals(0, rule.onAllNodesWithText("Connect with").fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodesWithText("Sign in with ChatGPT").fetchSemanticsNodes().size)
        rule.node(AiProviderTags.FIELD).assertIsDisplayed()
        rule.onNodeWithText("Happy checks the key with OpenAI before saving it.").assertIsDisplayed()
        assertEquals(emptyList<String>(), asked)
    }

    @Test
    fun theSheetsControlsStayPutThroughASignInAndItsFailure() {
        val signIn = kotlinx.coroutines.flow.MutableStateFlow<CloudSignInRun.State>(CloudSignInRun.State.Idle)
        val host = host().let { base ->
            InferenceHost(base.providers, base.capabilities, base.customCount, base.allowed, base.addCredential, { _, _ ->
                object : CloudSignInHandle {
                    override val current = signIn
                    override fun start() {}
                    override fun close() {}
                }
            }, base.defineCustom, base.saveBedrockRegion, base.changed)
        }
        rule.setHappyContent { step(inference, host)() }
        rule.node(AiProviderTags.row(AiProvider.ChatGpt)).performClick()
        rule.waitForIdle()
        fun bounds() = listOf(AiProviderTags.way(AiWay.Key), AiProviderTags.way(AiWay.Plan), AiProviderTags.SUBMIT).map { rule.node(it).bounds }
        val idle = bounds()
        for (next in listOf(
            CloudSignInRun.State.Starting,
            CloudSignInRun.State.Waiting("https://auth.openai.com/oauth/authorize?state=s", null, browser = true),
            CloudSignInRun.State.Failed("expired", null),
        )) {
            rule.runOnIdle { signIn.value = next }
            rule.waitForIdle()
            assertEquals(idle, bounds())
        }
    }

    @Test
    fun bedrocksKeysGoToTheTeamAndItsSwitchIsTight() {
        rule.setHappyContent { step(inference)() }
        rule.node(AiProviderTags.row(AiProvider.Bedrock)).performClick()
        rule.waitForIdle()
        assertEquals(0, rule.onAllNodesWithText("Saved for the team. Bedrock is team only.").fetchSemanticsNodes().size)
        val key = rule.node(AiProviderTags.field("bedrockKey")).bounds
        val aws = rule.node(AiProviderTags.field("awsKeys")).bounds
        assertDp("one width", key.right - key.left, aws.right - aws.left)
        assertDp("side by side", key.right, aws.left)
    }

    @Test
    fun theHeaderSits8UnderTheBarWithA128SceneAndTheCloseIsAnX() {
        rule.setHappyContent { step(inference)() }
        // The bar 64, the scene 8 under it, 128, then the title at the frame's usual gap (its spacer between two of the column's).
        val title = rule.node(CloudTags.TITLE).bounds
        assertDp("title top", CloudSpec.barHeight + CloudSpec.raisedLead + CloudSpec.raisedArt + CloudSpec.artGap - CloudSpec.gap + CloudSpec.gap * 2, title.top)
        val close = rule.node(CloudOnboardingTags.SAVE_EXIT).bounds
        // No Back between steps: the bar holds only the close, at its end, centred in it.
        rule.onAllNodesWithTag(com.slopus.happy.ui.components.HeaderTags.LEFT).assertCountEquals(0)
        val bar = rule.node(com.slopus.happy.ui.components.HeaderTags.BAR).bounds
        val control = com.slopus.happy.ui.connection.CloudServersSpec.barControl
        val inset = com.slopus.happy.ui.connection.CloudServersSpec.barInset
        assertBox("close", close, PHONE_WIDTH.dp - inset - control, bar.top + (bar.bottom - bar.top - control) / 2, control, control)
        rule.onNodeWithContentDescription("Save and exit").performClick()
        assertEquals(listOf("exit"), asked)
        // The rows start under the body, never over it.
        assertTrue(rule.node(AiProviderTags.row(AiProvider.ChatGpt)).bounds.top >= rule.onNodeWithText("Use a plan you already pay for, or an API key.").bounds.bottom)
    }

    // ---- Renders for review, written only when HAPPY_SHOTS_DIR is set ---------------------------

    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun shot(name: String, dark: Boolean = false, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark = dark) { content() }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(2_000)
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private val accounts = listOf(
        CloudConnection("private", "", "private", "tenant", listOf("codex"), emptyList(), 2, listOf(credential("a", "codex"), credential("b", "openai")), true),
        CloudConnection("claude-code", "Claude", "team", "tenant", listOf("claude-code"), emptyList(), 1, listOf(credential("c", "claude-code")), true),
    )

    @Test
    fun shotInference() = shot("1-inference") { step(inference, host(accounts))() }

    @Test
    fun shotInferenceDark() = shot("1-inference-dark", dark = true) { step(inference, host(accounts))() }

    @Test
    fun shotPlugins() = shot("2-plugins") { pluginsStep(githubActive = false)() }

    @Test
    fun shotPluginsConnected() = shot("2-plugins-connected") { pluginsStep(githubActive = true)() }

    /** The whole step at once, as it scrolls: a screen tall enough for every section. */
    @Test
    @Config(qualifiers = "w411dp-h1400dp-xxhdpi")
    fun shotPluginsWhole() = shot("2-plugins-whole") { pluginsStep(githubActive = false)() }

    /** The tools step over the catalog a Happy Cloud server offers, with its logos (HAPPY_LOGOS_DIR): GitHub to set up, the rest by job. */
    private fun pluginsStep(githubActive: Boolean): @Composable () -> Unit = {
        val catalog = listOf(
            "github" to "GitHub", "vercel" to "Vercel", "cloudflare" to "Cloudflare", "kubernetes" to "Kubernetes",
            "app_store" to "App Store Connect", "google_play" to "Google Play", "browser_use" to "Browser Use", "browserbase" to "Browserbase",
            "revenuecat" to "RevenueCat", "firecrawl" to "Firecrawl", "grafana" to "Grafana", "stripe" to "Stripe", "mcp" to "MCP",
            "google_search_console" to "Google Search Console",
        )
        val logos = System.getenv("HAPPY_LOGOS_DIR")?.let(::File)
        fun plugin(id: String, name: String) = com.slopus.happy.plugins.Plugin(
            id, id, name, if (id == "github") "Repositories, issues and pull requests." else "", "1",
            com.slopus.happy.plugins.PluginImage("/logos/${id.replace('_', '-')}.png", null), emptyList(), true, emptyList(),
            com.slopus.happy.plugins.Installability.Installable, false,
        )
        val snapshot = com.slopus.happy.plugins.PluginsSnapshot(
            catalog.map { (id, name) -> plugin(id, name) },
            if (githubActive) listOf(com.slopus.happy.plugins.PluginInstallation("i1", "github", "GitHub", 1, null, com.slopus.happy.plugins.InstallationStatus.Active, null, null, true)) else emptyList(),
            canManage = true,
        )
        val gate = OnboardingGate("plugins", Scope.Server, Requirement.Optional, Status.Open,
            kind = Kind.Plugins(emptyList(), catalog.map { (id, name) -> Kind.Plugins.Plugin(id, name, required = false, active = githubActive && id == "github") }))
        val onboarding = CloudOnboarding(false, gates = listOf(OnboardingGate("profile", Scope.Member, Requirement.Required, Status.Done, kind = Kind.Profile), gate))
        val plan = OnboardingPlan.of(onboarding, emptySet(), null)
        val plugins = PluginsHost(MutableStateFlow(com.slopus.happy.plugins.PluginsState.Loaded(snapshot)), open = {}, refresh = {})
        val pictures = com.slopus.happy.agent.AgentPictures("shots") { path -> File(logos, path.substringAfterLast('/')).readBytes() }
        androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.connection.LocalAgentPictures provides pictures) {
            CloudOnboardingFlow(onboarding, plan, "@acme", "acme", "Olga", actions(plan, null, plugins))
        }
    }

    @Test
    fun shotTeammates() = shot("3-teammates") { step(OnboardingGate("teammates", Scope.Server, Requirement.Optional, Status.Open, kind = Kind.Teammates(invited = false, members = 1)))() }

    @Test
    fun shotNotifications() = shot("4-notifications") { step(OnboardingGate("mobileApp", Scope.Member, Requirement.Optional, Status.Open, kind = Kind.MobileApp(false, null, null)))() }

    /** The sheet as it lies over the step: the panel on a sheet's ground, since a capture of the root leaves the sheet's window out. */
    private fun sheetShot(name: String, provider: AiProvider, host: InferenceHost, dark: Boolean = false) = shot(name, dark) {
        Box(Modifier.fillMaxSize()) {
            step(inference, host)()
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
        }
    }

    @Test
    fun shotSheetChatGpt() = sheetShot("5-sheet-chatgpt", AiProvider.ChatGpt, host(accounts))

    @Test
    fun shotSheetChatGptBrowser() = sheetShot("5-sheet-chatgpt-browser", AiProvider.ChatGpt, host(accounts, signIn = browser))

    @Test
    fun shotSheetBedrock() = sheetShot("6-sheet-bedrock", AiProvider.Bedrock, host(accounts))

    @Test
    fun shotSheetXai() = sheetShot("7-sheet-xai", AiProvider.Xai, host(accounts))

    @Test
    fun shotSheetXaiDark() = sheetShot("7-sheet-xai-dark", AiProvider.Xai, host(accounts), dark = true)
}
