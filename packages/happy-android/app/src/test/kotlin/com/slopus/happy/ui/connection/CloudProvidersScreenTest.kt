package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.CloudAccountUsage
import com.slopus.happy.agent.CloudConnection
import com.slopus.happy.agent.CloudCredential
import com.slopus.happy.agent.CloudCapabilities
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProviders
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.agent.CloudSignInRun
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.home.formatLocaleDateTime
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The AI providers screens as iOS words them: the list's sections, ChatGPT's device code, a key's check and its refusal. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class CloudProvidersScreenTest {
    @get:Rule val rule = createComposeRule()

    private fun connection(id: String, name: String, scope: String, source: String, vendors: List<String>, credentials: List<CloudCredential> = emptyList(), enabled: Boolean = true) =
        CloudConnection(id, name, scope, source, vendors, listOf("m"), credentials.size, credentials, enabled)

    @Test
    fun theAccountsAreTeamAndPersonalByVendorWithWhatEachHasLeft() {
        var adds = 0
        val now = 1_765_000_000_000L
        val loaded = CloudProvidersSource.State.Loaded(
            listOf(
                connection("operator:openai", "Happy (free)", "team", "operator", listOf("openai")),
                connection("claude-code", "Claude", "team", "tenant", listOf("claude-code"), listOf(CloudCredential("c1", "claude-code", "oauth", "Claude Code Steve", true, "ready"))),
                connection("private", "My account", "private", "tenant", listOf("codex", "anthropic"), listOf(CloudCredential("k1", "anthropic", "api_key", "Old key", true, "invalid"))),
            ),
        )
        val usage = mapOf(
            "claude-code" to CloudAccountUsage(
                "claude-code", now,
                CloudAccountUsage.Pool(1, 40.0, listOf(CloudAccountUsage.Window("weekly", 40.0))),
                listOf(CloudAccountUsage.Account("c1", "Claude Code Steve", "claude-code", "max", active = true, metered = true, windows = listOf(CloudAccountUsage.Window("weekly", 40.0, now + 86_400_000L)))),
            ),
        )
        rule.setHappyContent { CloudProvidersScreen(loaded, canAdd = true, onAdd = { adds++ }, onRetry = {}, onBack = {}, usage = usage, now = now) }
        // Happy (free) is no group of its own.
        assertEquals(0, rule.onAllNodesWithText("Happy (free)").fetchSemanticsNodes().size)
        rule.onNodeWithText("TEAM").assertIsDisplayed()
        rule.onNodeWithText("PERSONAL").assertIsDisplayed()
        // "Claude Code Steve" goes by his own name, with his plan and how he signs in, and what his week has left.
        rule.onNodeWithText("Steve").assertIsDisplayed()
        rule.onNodeWithText("Max · Sign-in").assertIsDisplayed()
        rule.onNodeWithText("Weekly").assertIsDisplayed()
        assertEquals(2, rule.onAllNodesWithText("60% left").fetchSemanticsNodes().size)
        rule.onNodeWithText("Old key").assertExists()
        rule.onNodeWithText("API key · Invalid key").assertIsDisplayed()
        rule.onNodeWithText("signed out", substring = true, ignoreCase = true).assertDoesNotExist()
        rule.onNodeWithTag(CloudProvidersTags.ADD).performClick()
        assertEquals(1, adds)
    }

    @Test
    @GraphicsMode(GraphicsMode.Mode.NATIVE)
    fun keyHealthAndLatestErrorStaySeparateFromSubscriptionStatus() {
        val now = 1_765_000_000_000L
        val key = CloudCredential("a", "openai", "api_key", "Production", true, "ready")
        val keys = listOf(
            key.copy(lastErrorAt = now - 60_000, lastErrorKind = CloudCredential.ErrorKind.Network),
            key.copy(id = "b", label = "Development", state = "cooling", reason = "rate_limited", coolingUntil = now + 60_000,
                lastErrorAt = now, lastErrorKind = CloudCredential.ErrorKind.Transient),
            key.copy(id = "c", label = "Daily jobs", state = "cooling", reason = "usage_limit"),
            key.copy(id = "d", label = "Backup", state = "cooling"),
            key.copy(id = "e", label = "Old key", state = "invalid"),
            key.copy(id = "f", label = "Legacy", state = null),
            CloudCredential("g", "bedrock", "aws_keys", "Staging", true, "disabled"),
            CloudCredential("h", "codex", "oauth", "Work", true, "invalid"),
        )
        val team = connection("openai", "Team", "team", "tenant", listOf("openai", "bedrock", "codex"), keys)
        rule.setHappyContent {
            CloudProvidersScreen(CloudProvidersSource.State.Loaded(listOf(team)), canAdd = true, onAdd = {}, onRetry = {}, onBack = {}, now = now)
        }
        val status = rule.onNodeWithText("API key · Ready").assertIsDisplayed()
        val error = rule.onNodeWithText("Network error · ${formatLocaleDateTime(now - 60_000)}").assertIsDisplayed()
        assertDp("Key detail spacing", 2, error.bounds.top - status.bounds.bottom)
        rule.onNodeWithText("Temporary provider error", substring = true).assertDoesNotExist()
        rule.onNodeWithText("Until ${formatLocaleDateTime(now + 60_000)}").assertIsDisplayed()
        for (label in listOf("Rate limited", "Usage limit", "Cooling down", "Invalid key")) {
            rule.onNodeWithText("API key · $label").assertIsDisplayed()
        }
        rule.onNodeWithText("API key").assertIsDisplayed()
        rule.onNodeWithText("AWS keys · Disabled").assertIsDisplayed()
        rule.onNodeWithText("Signed out").assertIsDisplayed()
        rule.onNodeWithText("1 signed out", substring = true).assertExists()
        System.getenv("HAPPY_SHOTS_DIR")?.let { dir ->
            File(dir, "android-key-status.png").outputStream().use {
                rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it)
            }
        }
    }

    @Test
    fun readyKeysShowOnlySafeErrorLabelsWithATimestamp() {
        val at = 1_765_000_000_000L
        val json = """{"id":"openai","credentials":[
            {"id":"a","vendor":"openai","state":"ready","lastErrorAt":$at,"lastErrorKind":"transient"},
            {"id":"b","vendor":"openai","state":"ready","lastErrorAt":$at,"lastErrorKind":"invalid_response"},
            {"id":"c","vendor":"openai","state":"ready","lastErrorAt":$at,"lastErrorKind":"private upstream text","lastError":"private details"},
            {"id":"d","vendor":"openai","state":"ready","lastErrorKind":"network"}
        ]}"""
        val team = requireNotNull(CloudConnection.parse(Json.parseToJsonElement(json).jsonObject))
        rule.setHappyContent {
            CloudProvidersScreen(CloudProvidersSource.State.Loaded(listOf(team)), canAdd = false, onAdd = {}, onRetry = {}, onBack = {})
        }
        for (label in listOf("Temporary provider error", "Invalid response", "Provider error")) {
            rule.onNodeWithText("$label · ${formatLocaleDateTime(at)}").assertIsDisplayed()
        }
        rule.onNodeWithText("Network error", substring = true).assertDoesNotExist()
        rule.onNodeWithText("private", substring = true).assertDoesNotExist()
    }

    @Test
    fun noneToAddWithoutTheRole() {
        rule.setHappyContent { CloudProvidersScreen(CloudProvidersSource.State.Loaded(emptyList()), canAdd = false, onAdd = {}, onRetry = {}, onBack = {}) }
        assertEquals(0, rule.onAllNodesWithTag(CloudProvidersTags.ADD).fetchSemanticsNodes().size)
    }

    @Test
    fun theChooserListsTheFamiliesInIosOrderEachWithItsWays() {
        rule.setHappyContent { CloudAddChooser(CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true, geminiApiKey = true), onPick = {}, onDismiss = {}, custom = true) }
        rule.onNodeWithText("Add a provider").assertIsDisplayed()
        val rows = listOf(
            ProviderFamily.Kind.ChatGpt to "Sign in or API key",
            ProviderFamily.Kind.Claude to "Setup token or API key",
            ProviderFamily.Kind.Grok to "xAI API key",
            ProviderFamily.Kind.Gemini to "Gemini API key",
            ProviderFamily.Kind.Custom to "Any endpoint that speaks OpenAI’s API",
        )
        for ((kind, ways) in rows) rule.onNodeWithText(ways).assertIsDisplayed()
        val tops = rows.map { (kind, _) -> rule.onNodeWithTag(CloudProvidersTags.family(kind)).fetchSemanticsNode().boundsInRoot.top }
        assertEquals(tops.sorted(), tops)
    }

    @Test
    fun theChooserOffersOnlyWhatTheServerDoes() {
        // ChatGPT's sign-in and keys, no setup token; Custom only for those who may define it.
        rule.setHappyContent { CloudAddChooser(CloudCapabilities(apiKeys = true, claudeSetupToken = false, codexSignIn = true, geminiApiKey = true), onPick = {}, onDismiss = {}) }
        rule.onNodeWithText("Sign in or API key").assertIsDisplayed()
        rule.onNodeWithText("API key").assertIsDisplayed()
        rule.onNodeWithText("xAI API key").assertIsDisplayed()
        rule.onNodeWithText("Gemini API key").assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithTag(CloudProvidersTags.CUSTOM).fetchSemanticsNodes().size)
    }

    @Test
    fun theChooserHasNoGeminiWhereItIsOff() {
        rule.setHappyContent { CloudAddChooser(CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true), onPick = {}, onDismiss = {}, custom = true) }
        rule.onNodeWithTag(CloudProvidersTags.family(ProviderFamily.Kind.Gemini)).assertDoesNotExist()
        rule.onNodeWithText("Gemini", substring = true).assertDoesNotExist()
        for (kind in ProviderFamily.Kind.entries - ProviderFamily.Kind.Gemini) rule.onNodeWithTag(CloudProvidersTags.family(kind)).assertIsDisplayed()
    }

    @Test
    fun aFamilyWithTwoWaysAsksWhichInTheSheet() {
        var picked: CloudProviderFlow? = null
        rule.setHappyContent { CloudAddChooser(CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true), onPick = { picked = it }, onDismiss = {}) }
        rule.onNodeWithTag(CloudProvidersTags.family(ProviderFamily.Kind.ChatGpt)).performClick()
        rule.onNodeWithText("Sign in with ChatGPT").assertIsDisplayed()
        rule.onNodeWithText("Uses your ChatGPT plan").assertIsDisplayed()
        rule.onNodeWithText("Billed to your OpenAI account").assertIsDisplayed()
        assertEquals(null, picked)
        rule.onNodeWithTag(CloudProvidersTags.FAMILY_BACK).performClick()
        rule.onNodeWithTag(CloudProvidersTags.family(ProviderFamily.Kind.Claude)).performClick()
        rule.onNodeWithText("Use a setup token").assertIsDisplayed()
        rule.onNodeWithText("Uses your Claude plan, from claude setup-token").assertIsDisplayed()
        rule.onNodeWithText("Anthropic API key").performClick()
        rule.waitForIdle()
        assertEquals(CloudProviderFlow.ApiKey(CloudProviders.ANTHROPIC), picked)
    }

    @Test
    fun aFamilyWithOneWayOpensIt() {
        var picked: CloudProviderFlow? = null
        rule.setHappyContent { CloudAddChooser(CloudCapabilities(apiKeys = false, claudeSetupToken = true, codexSignIn = false), onPick = { picked = it }, onDismiss = {}) }
        rule.onNodeWithText("Setup token").assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithTag(CloudProvidersTags.family(ProviderFamily.Kind.ChatGpt)).fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodesWithTag(CloudProvidersTags.family(ProviderFamily.Kind.Grok)).fetchSemanticsNodes().size)
        rule.onNodeWithTag(CloudProvidersTags.family(ProviderFamily.Kind.Claude)).performClick()
        rule.waitForIdle()
        assertEquals(CloudProviderFlow.Claude, picked)
    }

    @Test
    fun aPluginsProviderIsAddedWithTheModelsChecked() {
        val saved = ArrayList<Pair<String, List<String>>>()
        val plugins = PluginProviderFixtures.pluginProviders().filter { !it.added }
        rule.setHappyContent {
            CloudAddChooser(null, onPick = {}, onDismiss = {}, plugins = plugins, savePlugin = { id, ids -> saved += id to ids })
        }
        rule.onNodeWithTag(CloudProvidersTags.plugin("acme-inference")).assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithTag(CloudProvidersTags.plugin("happy-inference")).fetchSemanticsNodes().size)
        rule.onNodeWithTag(CloudProvidersTags.plugin("acme-inference")).performClick()
        rule.onNodeWithText("Acme Turbo").assertIsDisplayed()
        rule.onNodeWithText("Choose models for everyone on this server. The Acme AI plugin manages access. Usage is billed to the server’s Happy credits.").assertIsDisplayed()
        rule.onNodeWithTag(CloudProvidersTags.PLUGIN_SAVE).assertIsNotEnabled()
        rule.onNodeWithTag(CloudProvidersTags.pluginModel("acme-inference/acme/turbo")).performClick()
        rule.onNodeWithTag(CloudProvidersTags.pluginModel("acme-inference/acme/rocket-2")).performClick()
        rule.onNodeWithTag(CloudProvidersTags.PLUGIN_SAVE).performClick()
        rule.waitForIdle()
        // In the plugin's order, whatever order they were checked in.
        assertEquals(listOf("acme-inference" to listOf("acme-inference/acme/rocket-2", "acme-inference/acme/turbo")), saved)
    }

    @Test
    fun anAddedPluginsProviderIsListedWithItsModels() {
        val plugins = PluginProviderFixtures.pluginProviders(acmeAdded = true)
        var opened: String? = null
        rule.setHappyContent {
            CloudProvidersScreen(CloudProvidersSource.State.Loaded(emptyList(), plugins), canAdd = false, onAdd = {}, onRetry = {}, onBack = {}, onPluginProvider = { opened = it.id })
        }
        rule.onNodeWithText("7 models").assertIsDisplayed()
        rule.onNodeWithText("2 models").assertIsDisplayed()
        rule.onNodeWithTag(CloudProvidersTags.pluginProvider("acme-inference")).performClick()
        assertEquals("acme-inference", opened)
    }

    @Test
    fun pluginsProvidersAreHiddenFromThoseWhoMayNotManageThem() {
        val plugins = PluginProviderFixtures.pluginProviders(acmeAdded = true).map { it.copy(canManage = false) }
        rule.setHappyContent { CloudProvidersScreen(CloudProvidersSource.State.Loaded(emptyList(), plugins), canAdd = false, onAdd = {}, onRetry = {}, onBack = {}) }
        assertEquals(0, rule.onAllNodesWithTag(CloudProvidersTags.pluginProvider("acme-inference")).fetchSemanticsNodes().size)
    }

    @Test
    fun removingAPluginsProviderAsksFirstThenChoosesNoModels() {
        val saved = ArrayList<List<String>>()
        val acme = PluginProviderFixtures.pluginProviders(acmeAdded = true)[1]
        rule.setHappyContent { PluginModelsPage(acme, onSave = { saved += it }, onDone = {}, removable = true) }
        rule.onNodeWithText("Save").assertIsDisplayed()
        rule.onNodeWithTag(CloudProvidersTags.PLUGIN_REMOVE).performClick()
        assertTrue(saved.isEmpty())
        rule.onAllNodesWithText("Remove provider").onLast().performClick()
        rule.waitForIdle()
        assertEquals(listOf(emptyList<String>()), saved)
    }

    /** A sign-in the test drives: [starts] counts the taps, [state] is what it shows. */
    private class FakeSignIn(initial: CloudSignInRun.State) : com.slopus.happy.agent.CloudSignInHandle {
        override val current = kotlinx.coroutines.flow.MutableStateFlow(initial)
        var starts = 0
        override fun start() { starts++ }
        var dismissed = 0
        override fun dismissFailure() {
            dismissed++
            current.value = CloudSignInRun.State.Idle
        }
        override fun close() {}
    }

    @Test
    fun chatGptSignsInRightInItsFamilyWithNoPageOfItsOwn() {
        val run = FakeSignIn(CloudSignInRun.State.Idle)
        val made = mutableListOf<CloudDestination>()
        var picked: CloudProviderFlow? = null
        rule.setHappyContent {
            CloudAddChooser(
                CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true),
                onPick = { picked = it },
                onDismiss = {},
                chatGpt = {
                    ChatGptSignIn(listOf(CloudDestination.Private, CloudDestination.Team), null, onDone = {}) { to, _ -> made += to; run }
                },
            )
        }
        rule.onNodeWithTag(CloudProvidersTags.family(ProviderFamily.Kind.ChatGpt)).performClick()
        rule.waitForIdle()
        // Nothing starts until the button is tapped; the button is the way, not a row that opens a page.
        assertEquals(0, run.starts)
        rule.onNodeWithText("Uses your ChatGPT plan").assertIsDisplayed()
        rule.onNodeWithText("Billed to your OpenAI account").assertIsDisplayed()
        rule.onNodeWithTag(CloudProvidersTags.OPEN).assertTextEquals("Sign in with ChatGPT").performClick()
        assertEquals(1, run.starts)
        assertEquals(null, picked)
        assertEquals(listOf(CloudDestination.Private), made)
        // Spinning while it waits on ChatGPT's page: a tap starts nothing more, and nothing else shows.
        rule.runOnIdle { run.current.value = CloudSignInRun.State.Waiting("https://auth.openai.com/oauth/authorize?state=s1", null, browser = true) }
        rule.onNodeWithTag(CloudProvidersTags.OPEN).performClick()
        assertEquals(1, run.starts)
        assertEquals(0, rule.onAllNodesWithTag(CloudProvidersTags.FAILED).fetchSemanticsNodes().size)
        // Cancelled: the button is back with nothing said.
        rule.runOnIdle { run.current.value = CloudSignInRun.State.Idle }
        assertEquals(0, rule.onAllNodesWithText("Couldn't sign in").fetchSemanticsNodes().size)
        rule.onNodeWithTag(CloudProvidersTags.OPEN).performClick()
        assertEquals(2, run.starts)
        // A real failure is the app's alert, and OK puts the button back.
        rule.runOnIdle { run.current.value = CloudSignInRun.State.Failed("expired", null) }
        rule.onNodeWithText("Couldn't sign in").assertIsDisplayed()
        rule.onNodeWithText("The sign-in expired. Try again.").assertIsDisplayed()
        rule.onNodeWithText("OK").performClick()
        rule.waitForIdle()
        assertEquals(1, run.dismissed)
        assertEquals(0, rule.onAllNodesWithText("Couldn't sign in").fetchSemanticsNodes().size)
        rule.runOnIdle { run.current.value = CloudSignInRun.State.Done }
        rule.onNodeWithText("ChatGPT connected").assertIsDisplayed()
    }

    @Test
    fun withoutChatGptsBrowserSignInItsKeyOpensStraightAway() {
        var picked: CloudProviderFlow? = null
        rule.setHappyContent {
            CloudAddChooser(
                CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = false),
                onPick = { picked = it },
                onDismiss = {},
                chatGpt = { ChatGptSignIn(listOf(CloudDestination.Private), null, onDone = {}) { _, _ -> FakeSignIn(CloudSignInRun.State.Idle) } },
            )
        }
        rule.onNodeWithTag(CloudProvidersTags.family(ProviderFamily.Kind.ChatGpt)).performClick()
        rule.waitForIdle()
        // No plan, no button, no alert: the key form itself.
        assertEquals(CloudProviderFlow.ApiKey(CloudProviders.OPENAI), picked)
        assertEquals(0, rule.onAllNodesWithTag(CloudProvidersTags.OPEN).fetchSemanticsNodes().size)
        assertEquals(0, rule.onAllNodesWithText("Couldn't sign in").fetchSemanticsNodes().size)
    }

    @Test
    fun theSaveToSwitchAndButtonStayPutThroughASignInAndItsFailure() {
        val state = androidx.compose.runtime.mutableStateOf<CloudSignInRun.State>(CloudSignInRun.State.Idle)
        rule.setHappyContent { ChatGptSignInSection(state.value, listOf(CloudDestination.Private, CloudDestination.Team), CloudDestination.Team, {}, {}) }
        fun bounds() = listOf("${CloudProvidersTags.SAVE_TO}.team", CloudProvidersTags.OPEN).map { rule.onNodeWithTag(it).fetchSemanticsNode().boundsInRoot }
        val idle = bounds()
        for (next in listOf(
            CloudSignInRun.State.Starting,
            CloudSignInRun.State.Waiting("https://auth.openai.com/oauth/authorize?state=s", null, browser = true),
            CloudSignInRun.State.Failed("expired", null),
            CloudSignInRun.State.Idle,
        )) {
            rule.runOnIdle { state.value = next }
            assertEquals(idle, bounds())
        }
    }

    @Test
    fun aFailureIsAnAlertNeverWordsOnThePage() {
        val state = androidx.compose.runtime.mutableStateOf<CloudSignInRun.State>(CloudSignInRun.State.Failed(CloudSignInRun.UNAVAILABLE, null))
        rule.setHappyContent {
            ChatGptSignInSection(state.value, listOf(CloudDestination.Private), CloudDestination.Private, {}, {})
            ChatGptFailureAlert(state.value, onDismiss = { state.value = CloudSignInRun.State.Idle })
        }
        rule.onNodeWithText("Couldn't sign in").assertIsDisplayed()
        rule.onNodeWithText("Couldn't start the sign-in. Try again.").assertIsDisplayed()
        assertEquals(0, rule.onAllNodesWithTag(CloudProvidersTags.FAILED).fetchSemanticsNodes().size)
        rule.onNodeWithText("OK").performClick()
        rule.waitForIdle()
        assertEquals(CloudSignInRun.State.Idle, state.value)
        // The server's own words where it gave some.
        rule.runOnIdle { state.value = CloudSignInRun.State.Failed("sign_in_failed", "OpenAI refused the sign-in.") }
        rule.onNodeWithText("OpenAI refused the sign-in.").assertIsDisplayed()
        // Only one place it may go: no picker.
        assertEquals(0, rule.onAllNodesWithTag("${CloudProvidersTags.SAVE_TO}.team").fetchSemanticsNodes().size)
    }

    @Test
    fun aKeyIsAddedOnlyOnceTypedAndARefusalShowsTheServersWords() {
        val sent = mutableListOf<String>()
        var phase: SecretPhase = SecretPhase.Editing
        rule.setHappyContent {
            CloudSecretScreen(
                title = "Add API key", field = "API key", hint = null, done = "API key added",
                allowed = listOf(CloudDestination.Private), destination = CloudDestination.Private, onDestination = {},
                vendors = listOf(CloudProviders.OPENAI, CloudProviders.ANTHROPIC), vendor = CloudProviders.OPENAI, onVendor = {},
                phase = phase, onSubmit = { sent += it }, onRetry = {}, onBack = {},
            )
        }
        rule.onNodeWithText("OpenAI").assertIsDisplayed()
        rule.onNodeWithText("Anthropic").assertIsDisplayed()
        rule.onNodeWithTag(CloudProvidersTags.SUBMIT).assertIsNotEnabled()
        rule.onNodeWithTag(CloudProvidersTags.FIELD).performTextInput("sk-test")
        rule.onNodeWithTag(CloudProvidersTags.SUBMIT).performClick()
        assertEquals(listOf("sk-test"), sent)
    }

    @Test
    fun aRefusedKeySaysWhy() {
        rule.setHappyContent {
            CloudSecretScreen(
                title = "Add API key", field = "API key", hint = null, done = "API key added",
                allowed = listOf(CloudDestination.Private), destination = CloudDestination.Private, onDestination = {},
                vendors = listOf(CloudProviders.OPENAI), vendor = CloudProviders.OPENAI, onVendor = {},
                phase = SecretPhase.Failed("The vendor rejected the credential."), onSubmit = {}, onRetry = {}, onBack = {},
            )
        }
        rule.onNodeWithText("Couldn't add the key").assertIsDisplayed()
        rule.onNodeWithText("The vendor rejected the credential.").assertIsDisplayed()
    }

    @Test
    fun theOwnEndpointIsOfferedOnlyToThoseWhoMayDefineIt() {
        var picked: CloudProviderFlow? = null
        var custom by androidx.compose.runtime.mutableStateOf(false)
        rule.setHappyContent { CloudAddChooser(CloudCapabilities(apiKeys = true, claudeSetupToken = false, codexSignIn = false), onPick = { picked = it }, onDismiss = {}, custom = custom) }
        assertEquals(0, rule.onAllNodesWithTag(CloudProvidersTags.CUSTOM).fetchSemanticsNodes().size)
        custom = true
        rule.onNodeWithText("Any endpoint that speaks OpenAI\u2019s API").performClick()
        rule.waitForIdle()
        assertEquals(CloudProviderFlow.Custom, picked)
    }

    @Test
    fun aKeyMayBeGroks() {
        rule.setHappyContent {
            CloudSecretScreen(
                title = "Add API key", field = "API key", hint = null, done = "API key added",
                allowed = listOf(CloudDestination.Private), destination = CloudDestination.Private, onDestination = {},
                vendors = listOf(CloudProviders.OPENAI, CloudProviders.ANTHROPIC, CloudProviders.GROK), vendor = CloudProviders.GROK, onVendor = {},
                phase = SecretPhase.Editing, onSubmit = {}, onRetry = {}, onBack = {},
            )
        }
        rule.onNodeWithText("Grok").assertIsDisplayed()
    }

    @Test
    fun anEndpointGetsItsIdFromItsNameAndIsCheckedBeforeItGoes() {
        val sent = mutableListOf<com.slopus.happy.agent.CustomProvider>()
        rule.setHappyContent { CloudCustomScreen(SecretPhase.Editing, onSubmit = { sent += it }, onRetry = {}, onBack = {}) }
        fun field(problem: com.slopus.happy.agent.CustomProvider.Problem) = rule.onNodeWithTag(CloudProvidersTags.customField(problem))
        rule.onNodeWithTag(CloudProvidersTags.SUBMIT).assertIsNotEnabled()
        field(com.slopus.happy.agent.CustomProvider.Problem.Name).performTextInput("Acme vLLM")
        field(com.slopus.happy.agent.CustomProvider.Problem.Id).assertTextEquals("acme-vllm")
        field(com.slopus.happy.agent.CustomProvider.Problem.BaseUrl).performTextInput("http://llm.example.com/v1")
        field(com.slopus.happy.agent.CustomProvider.Problem.Models).performTextInput("llama-4-70b")
        field(com.slopus.happy.agent.CustomProvider.Problem.ApiKey).performTextInput("sk-own")
        rule.onNodeWithTag(CloudProvidersTags.SUBMIT).performClick()
        rule.onNodeWithTag(CloudProvidersTags.customError(com.slopus.happy.agent.CustomProvider.Problem.BaseUrl)).assertIsDisplayed()
        rule.onNodeWithText("Enter an address that starts with https://.").assertIsDisplayed()
        assertEquals(emptyList<Any>(), sent)
        field(com.slopus.happy.agent.CustomProvider.Problem.BaseUrl).performTextReplacement("https://llm.example.com/v1")
        rule.onNodeWithTag(CloudProvidersTags.SUBMIT).performClick()
        assertEquals(listOf(com.slopus.happy.agent.CustomProvider("Acme vLLM", "acme-vllm", "https://llm.example.com/v1", "llama-4-70b", "sk-own")), sent)
    }

    @Test
    fun anEndpointsModelsAreReadOnceItsAddressAndKeyAreInAndPickedAsListed() {
        val sent = mutableListOf<com.slopus.happy.agent.CustomProvider>()
        val asked = mutableListOf<Pair<String, String>>()
        rule.setHappyContent {
            CloudCustomScreen(SecretPhase.Editing, onSubmit = { sent += it }, onRetry = {}, onBack = {}, readModels = { url, key ->
                asked += url to key
                com.slopus.happy.agent.EndpointModelList.Models(listOf(
                    com.slopus.happy.agent.EndpointModel("GLM-5.3"),
                    com.slopus.happy.agent.EndpointModel("moonshotai/Kimi-K3.1-Pro", 262_144),
                ))
            })
        }
        fun field(problem: com.slopus.happy.agent.CustomProvider.Problem) = rule.onNodeWithTag(CloudProvidersTags.customField(problem))
        rule.onNodeWithText("Model name, sent exactly as typed").assertIsDisplayed()
        rule.onNodeWithText("Only names this provider in Happy. Never sent to the endpoint.").assertIsDisplayed()
        field(com.slopus.happy.agent.CustomProvider.Problem.Name).performTextInput("River AI")
        field(com.slopus.happy.agent.CustomProvider.Problem.BaseUrl).performTextInput("https://api.river.ai/v1")
        rule.onNodeWithTag(CloudProvidersTags.LOAD_MODELS).performClick()
        assertEquals("nothing is read before the key is in", emptyList<Any>(), asked)
        field(com.slopus.happy.agent.CustomProvider.Problem.ApiKey).performTextInput("rk-1")
        assertEquals("nothing is read while typing", emptyList<Any>(), asked)
        // Leaving the key reads the list once; leaving again unchanged doesn't.
        field(com.slopus.happy.agent.CustomProvider.Problem.Models).performClick()
        rule.waitForIdle()
        field(com.slopus.happy.agent.CustomProvider.Problem.Name).performClick()
        rule.waitForIdle()
        assertEquals(listOf("https://api.river.ai/v1" to "rk-1"), asked)
        rule.onNodeWithText("Context tokens: 262,144").assertIsDisplayed()
        rule.onNodeWithTag(CloudProvidersTags.model("moonshotai/Kimi-K3.1-Pro")).performClick()
        rule.onNodeWithTag(CloudProvidersTags.SUBMIT).performClick()
        assertEquals(listOf("moonshotai/Kimi-K3.1-Pro"), sent.single().modelIds)
        assertEquals(262_144L, sent.single().sent.single().contextWindow)
        rule.onNodeWithTag(CloudProvidersTags.LOAD_MODELS).performClick()
        assertEquals(2, asked.size)
    }

    @Test
    fun aListThatCantBeReadSaysWhyAndTypingStays() {
        val sent = mutableListOf<com.slopus.happy.agent.CustomProvider>()
        rule.setHappyContent {
            CloudCustomScreen(SecretPhase.Editing, onSubmit = { sent += it }, onRetry = {}, onBack = {}, readModels = { _, _ ->
                com.slopus.happy.agent.EndpointModelList.Refused("unauthorized", "The endpoint refused the API key (HTTP 401).")
            })
        }
        fun field(problem: com.slopus.happy.agent.CustomProvider.Problem) = rule.onNodeWithTag(CloudProvidersTags.customField(problem))
        field(com.slopus.happy.agent.CustomProvider.Problem.Name).performTextInput("River AI")
        field(com.slopus.happy.agent.CustomProvider.Problem.BaseUrl).performTextInput("https://api.river.ai/v1")
        field(com.slopus.happy.agent.CustomProvider.Problem.ApiKey).performTextInput("rk-bad")
        rule.onNodeWithTag(CloudProvidersTags.LOAD_MODELS).performClick()
        rule.onNodeWithText("The endpoint refused the API key (HTTP 401).").assertIsDisplayed()
        field(com.slopus.happy.agent.CustomProvider.Problem.Models).performTextInput("moonshotai/Kimi-K3.1-Pro")
        rule.onNodeWithTag(CloudProvidersTags.SUBMIT).performClick()
        assertEquals(listOf("moonshotai/Kimi-K3.1-Pro"), sent.single().modelIds)
    }

    @Test
    fun aRefusedEndpointSaysWhyAndComesBackForAnotherTry() {
        var retries = 0
        rule.setHappyContent { CloudCustomScreen(SecretPhase.Failed("A provider with this ID already exists. Choose another ID."), onSubmit = {}, onRetry = { retries++ }, onBack = {}) }
        rule.onNodeWithText("Couldn't add the endpoint").assertIsDisplayed()
        rule.onNodeWithText("A provider with this ID already exists. Choose another ID.").assertIsDisplayed()
        rule.onNodeWithText("Try again").performClick()
        assertEquals(1, retries)
    }

    @Test
    fun aTeamsOwnEndpointIsNamedByItsProtocolNotItsId() {
        org.junit.Assert.assertEquals("OpenAI-compatible", vendorName("openai_compatible"))
        org.junit.Assert.assertEquals("Grok", vendorName(com.slopus.happy.agent.CloudProviders.GROK))
    }
}
