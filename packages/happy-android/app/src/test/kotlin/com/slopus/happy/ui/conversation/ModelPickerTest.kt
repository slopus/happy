package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.onChild
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.CloudConnection
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.conversation.AccountUsage
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Mode
import com.slopus.happy.conversation.ModeCatalog
import com.slopus.happy.conversation.ModelMenus
import com.slopus.happy.conversation.ModelPreferences
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The model and effort chips and their lists (iOS e2238fdc4, 083c30df4). */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ModelPickerTest {
    @get:Rule
    val rule = createComposeRule()

    private val agent = AgentInfo("a1", "w1", null, "Fix the login redirect", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)
    private val catalog = ModeCatalog.parse(
        Json.parseToJsonElement(
            """{"config":{
            "defaults":{"providerId":"claude","modelId":"opus","permissionMode":"auto"},
            "models":{
                "opus":{"name":"Opus 5 1M","efforts":["low","medium","high","max"],"defaultEffort":"high"},
                "sonnet":{"name":"Sonnet 5","efforts":["low","high"],"defaultEffort":"high"},
                "haiku":{"name":"Haiku 5","efforts":["low"],"defaultEffort":"low"},
                "sol":{"name":"GPT-6 Sol","efforts":["low","medium","high","xhigh"],"defaultEffort":"medium","serviceTiers":["priority","ultrafast"],
                    "serviceTierOptions":[{"id":null,"label":"Regular"},{"id":"priority","label":"Fast"},{"id":"ultrafast","label":"Ultrafast"}]}
            },
            "providers":{
                "claude":{"name":"Current CLI","type":"claude","enabled":true,"hidden":false,"models":[{"id":"opus","enabled":true},{"id":"sonnet","enabled":true},{"id":"haiku","enabled":true,"hidden":true}]},
                "work":{"name":"Work","type":"claude","enabled":true,"hidden":false,"models":[{"id":"sonnet","enabled":true}]},
                "codex":{"type":"codex","enabled":true,"hidden":false,"models":[{"id":"sol","enabled":true}]}
            }}}""",
        ).jsonObject,
    )
    private val mode = Mode("claude", "opus", "high", null, "auto")
    private val rows = (1..30).map { ConversationRow.Text("t$it", "Line $it of a long answer", parseMarkdown("Line $it of a long answer")) }
    private val usage = mapOf(
        "claude" to AccountUsage(
            week = AccountUsage.Window(AccountUsage.Window.Kind.Week, 82.0, resetsAt = System.currentTimeMillis() + 3 * 86_400_000L),
            session = AccountUsage.Window(AccountUsage.Window.Kind.Session, 40.0),
            updatedAt = System.currentTimeMillis() - 5 * 60_000L,
        ),
        "work" to AccountUsage(week = AccountUsage.Window(AccountUsage.Window.Kind.Week, 10.0)),
    )

    private fun show(dark: Boolean = false, picks: MutableList<Mode> = ArrayList(), asked: MutableList<List<String>> = ArrayList(), current: Mode = mode, catalog: ModeCatalog = this.catalog) {
        rule.setHappyContent(dark) {
            ConversationScreen(
                ConversationState(created = true, loaded = true, rows = rows, agent = agent, mode = current, catalog = catalog),
                ConversationScreenActions(onModeChange = { picks += it }),
                usage = usage,
                onRefreshUsage = { asked += it },
            )
        }
        rule.node(ConversationComposerTags.INPUT).performSemanticsAction(SemanticsActions.RequestFocus)
        rule.waitForIdle()
    }

    private fun screenBounds(tag: String) = rule.node(tag).fetchSemanticsNode().let { Rect(it.positionOnScreen, it.size.toSize()) }

    private fun shot(name: String) {
        val dir = File("build/conversation-screens").apply { mkdirs() }
        val popup = rule.onAllNodes(isPopup()).fetchSemanticsNodes().isNotEmpty()
        val bitmap = (if (popup) rule.onNode(isPopup()) else rule.onRoot()).captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        val screen = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name-screen.png").outputStream().use { screen.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun `a team endpoint's model says the exact name it is sent as`() {
        val river = ModeCatalog.parse(
            Json.parseToJsonElement(
                """{"config":{
                "defaults":{"providerId":"river-ai","modelId":"river-ai/moonshotai/Kimi-K3.1-Pro","permissionMode":"auto"},
                "models":{
                    "river-ai/moonshotai/Kimi-K3.1-Pro":{"name":"Kimi K3.1 Pro","efforts":["medium"],"wire":"moonshotai/Kimi-K3.1-Pro"},
                    "opus":{"name":"Opus 5 1M","efforts":["high"],"defaultEffort":"high"}
                },
                "providers":{
                    "river-ai":{"name":"River AI","type":"openai_compatible","enabled":true,"protocol":"openai_responses","models":[{"id":"river-ai/moonshotai/Kimi-K3.1-Pro","enabled":true,"wire":"moonshotai/Kimi-K3.1-Pro"}]},
                    "claude":{"type":"claude","enabled":true,"models":[{"id":"opus","enabled":true}]}
                }}}""",
            ).jsonObject,
        )
        assertEquals("moonshotai/Kimi-K3.1-Pro", river.provider("river-ai")?.models?.single()?.wire)
        assertEquals(null, river.provider("claude")?.models?.single()?.wire)
        rule.setHappyContent {
            ConversationScreen(
                ConversationState(created = true, loaded = true, rows = rows, agent = agent, mode = Mode("river-ai", "river-ai/moonshotai/Kimi-K3.1-Pro", "medium", null, "auto"), catalog = river),
                ConversationScreenActions(onModeChange = {}),
            )
        }
        rule.node(ConversationComposerTags.INPUT).performSemanticsAction(SemanticsActions.RequestFocus)
        rule.waitForIdle()
        rule.node(ConversationModeTags.MODEL).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Sent as moonshotai/Kimi-K3.1-Pro").assertExists()
        rule.node(ModelPickerTags.detail(PickerKeys.model("claude", "opus"))).assertDoesNotExist()
        shot("model-picker-sent-as")
    }

    @Test fun `the model list stands over its chip, services under headings, the hidden model out, and asks for fresh readings`() {
        val asked = ArrayList<List<String>>()
        show(asked = asked)
        rule.node(ConversationModeTags.MODEL).performClick()
        rule.waitForIdle()
        val panel = screenBounds(ModelPickerTags.PANEL)
        val chip = screenBounds(ConversationModeTags.MODEL)
        assertEquals(chip.top - 10 * rule.density.density, panel.bottom, 1f)
        assertEquals(chip.right, panel.right, 1f)
        rule.node(ModelPickerTags.heading("claude")).assertExists()
        rule.node(ModelPickerTags.heading("work")).assertExists()
        rule.node(ModelPickerTags.heading("codex")).assertExists()
        rule.node(ModelPickerTags.option(PickerKeys.model("claude", "opus"))).assertExists()
        rule.node(ModelPickerTags.option(PickerKeys.model("claude", "haiku"))).assertDoesNotExist()
        rule.onNodeWithText("Haiku 5").assertDoesNotExist()
        assertEquals(listOf(listOf("claude", "work", "codex")), asked)
        shot("model-picker-models")
    }

    @Test fun `a removed account's notice stands on the panel's text margin over its model`() {
        show(current = Mode("gone", "opus", "high", null, "auto"))
        rule.node(ConversationModeTags.MODEL).performClick()
        rule.waitForIdle()
        rule.node(ModelPickerTags.NOTICE).assertExists()
        rule.onNodeWithText("The gone account is no longer configured on this Happy Agent.").assertExists()
        shot("model-picker-notice")
    }

    @Test fun `a Happy Cloud connection's heading is the name the server gives it`() {
        fun connection(id: String, name: String, scope: String, vendor: String, model: String) =
            CloudConnection(id, name, scope, "tenant", listOf(vendor), listOf(model), 1, emptyList(), true)
        val cloud = ModeCatalog.parse(
            Json.parseToJsonElement(
                """{"config":{"defaults":{"providerId":"claude-code","modelId":"opus","permissionMode":"auto"},
                "models":{"opus":{"name":"Opus 5","efforts":["high"],"defaultEffort":"high"},"sol":{"name":"GPT-6 Sol","efforts":["medium"],"defaultEffort":"medium"}},
                "providers":{}}}""",
            ).jsonObject,
        )
        val team = listOf(connection("claude-code", "Claude Code", "team", "claude-code", "opus"), connection("codex", "Codex", "team", "codex", "sol"))
        show(current = Mode("claude-code", "opus", "high", null, "auto"), catalog = ModeCatalog.withConnections(cloud, team))
        rule.node(ConversationModeTags.MODEL).performClick()
        rule.waitForIdle()
        rule.node(ModelPickerTags.heading("claude-code")).assertExists()
        rule.node(ModelPickerTags.heading("codex")).assertExists()
        rule.onNodeWithText("Claude Code").assertExists()
        rule.onNodeWithText("Codex").assertExists()
        rule.onNodeWithText("OpenAI").assertDoesNotExist()
        rule.onNodeWithText("Team").assertDoesNotExist()
    }

    @Test fun `the server's groups are the sections, a plugin's with its picture, the account named where there is a choice`() {
        val cloud = com.slopus.happy.ui.connection.PluginProviderFixtures.catalog
        val pictures = com.slopus.happy.agent.AgentPictures("shots") { path -> com.slopus.happy.ui.connection.PluginProviderFixtures.picture(path) }
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.connection.LocalAgentPictures provides pictures) {
                ConversationScreen(
                    ConversationState(created = true, loaded = true, rows = rows, agent = agent, mode = Mode("codex", "openai/gpt-6.3-astra", "high", null, "auto"), catalog = cloud),
                    ConversationScreenActions(onModeChange = {}),
                )
            }
        }
        rule.node(ConversationComposerTags.INPUT).performSemanticsAction(SemanticsActions.RequestFocus)
        rule.waitForIdle()
        rule.node(ConversationModeTags.MODEL).performClick()
        rule.waitForIdle()
        for (group in listOf("subscription:chatgpt", "api:openai", "api:xai", "custom:river-ai", "plugin:happy", "plugin:acme")) rule.node(ModelPickerTags.heading(group)).assertExists()
        // ChatGPT has two accounts, so its heading names the one it lists; a sole account goes unnamed.
        rule.onNodeWithText("ChatGPT").assertExists()
        rule.onNodeWithText("Team").assertExists()
        assertTrue(rule.onAllNodesWithText("Grok").fetchSemanticsNodes().isEmpty())
        rule.onNodeWithText("DeepSeek V5").assertExists()
        rule.onNodeWithText("Acme Anvil Mini").assertExists()
        repeat(4) {
            rule.mainClock.advanceTimeBy(500)
            rule.waitForIdle()
            Thread.sleep(150)
        }
        shot("model-picker-groups")
    }

    @Test fun `a heading opens its accounts over the list, and an account switched keeps the models up on its model`() {
        val picks = ArrayList<Mode>()
        show(picks = picks)
        rule.node(ConversationModeTags.MODEL).performClick()
        rule.waitForIdle()
        rule.node(ModelPickerTags.heading("work")).performClick()
        rule.waitForIdle()
        rule.node(ModelPickerTags.ACCOUNTS).assertExists()
        rule.node(ModelPickerTags.WINDOWS).assertExists()
        // Stacked in place: the same trailing edge and bottom as the list under it.
        val accounts = screenBounds(ModelPickerTags.ACCOUNTS)
        val panel = screenBounds(ModelPickerTags.PANEL)
        assertEquals(panel.bottom, accounts.bottom, 1f)
        assertEquals(panel.right, accounts.right, 1f)
        shot("model-picker-accounts")
        rule.node(ModelPickerTags.option(PickerKeys.account("work"))).performClick()
        rule.waitForIdle()
        // Work doesn't offer Opus: its first model, at the effort it can run.
        assertEquals(listOf(Mode("work", "sonnet", "high", null, "auto")), picks)
        rule.node(ModelPickerTags.ACCOUNTS).assertDoesNotExist()
        rule.node(ModelPickerTags.PANEL).assertExists()
    }

    @Test fun `Persistent follows the account effort menu and survives a restart`() {
        val astra = ModeCatalog.parse(
            Json.parseToJsonElement(
                """{"config":{
                "defaults":{"providerId":"codex","modelId":"openai/gpt-6.3-astra"},
                "models":{"openai/gpt-6.3-astra":{"name":"GPT-6.3 Astra","efforts":["medium","high","persistent"],"defaultEffort":"high"}},
                "providers":{
                    "codex":{"type":"codex","enabled":true,"models":[{"id":"openai/gpt-6.3-astra","enabled":true}]},
                    "work":{"type":"codex","enabled":true,"models":[{"id":"openai/gpt-6.3-astra","enabled":true,"efforts":["high"]}]}
                }}}""",
            ).jsonObject,
        )
        val picks = ArrayList<Mode>()
        show(picks = picks, current = requireNotNull(astra.defaults), catalog = astra)
        rule.onNodeWithText("High").assertExists()
        rule.node(ConversationModeTags.EFFORT).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Persistent").assertExists()
        val key = PickerKeys.effort("persistent")
        rule.node(ModelPickerTags.option(key)).performClick()
        rule.waitForIdle()
        val picked = picks.single()
        assertEquals(JsonPrimitive("persistent"), picked.json()["effort"])
        val restored = ModelPreferences.parse(ModelPreferences().started(picked).encode())
        assertEquals("persistent", restored.memory.single().effort)
        assertEquals(picked, restored.startMode(astra))
        val active = ModelMenus.of(astra, picked)
        val switched = PickerKeys.pick(PickerKeys.account("work"), active, astra)
        assertEquals("high", switched?.effort)
        val stale = picked.copy(providerId = "work")
        assertEquals(switched, astra.reconcileEffort(stale))
        val restricted = ModelMenus.of(astra, stale)
        assertEquals(listOf("high"), restricted.current?.efforts)
        assertEquals(null, PickerKeys.pick(key, restricted, astra))
    }

    @Test fun `the effort list over its chip picks the effort and closes`() {
        val picks = ArrayList<Mode>()
        show(dark = true, picks = picks)
        rule.node(ConversationModeTags.EFFORT).performClick()
        rule.waitForIdle()
        shot("model-picker-efforts-dark")
        rule.node(ModelPickerTags.option(PickerKeys.effort("max"))).performClick()
        rule.waitForIdle()
        assertEquals(listOf(mode.copy(effort = "max")), picks)
        rule.node(ModelPickerTags.PANEL).assertDoesNotExist()
    }

    @Test fun `a model without a speed menu offers no speed`() {
        show()
        rule.node(ConversationModeTags.EFFORT).performClick()
        rule.waitForIdle()
        rule.node(ModelPickerTags.option(PickerKeys.effort("high"))).assertExists()
        rule.node(ModelPickerTags.option(PickerKeys.speed(null))).assertDoesNotExist()
        rule.onNodeWithText("Speed").assertDoesNotExist()
    }

    @Test fun `a model with a speed menu lists it in the effort list in the daemon's words, and a pick sends its id`() {
        val picks = ArrayList<Mode>()
        val sol = Mode("codex", "sol", "medium", null, "auto")
        show(picks = picks, current = sol)
        rule.onNodeWithText("Medium").assertExists()
        rule.node(ConversationModeTags.EFFORT).performClick()
        rule.waitForIdle()
        rule.node(ModelPickerTags.heading("Speed")).assertExists()
        rule.node(ModelPickerTags.option(PickerKeys.speed(null))).onChild().assertIsSelected()
        rule.node(ModelPickerTags.option(PickerKeys.speed("priority"))).onChild().assertIsNotSelected()
        rule.node(ModelPickerTags.option(PickerKeys.speed("ultrafast"))).onChild().assertIsNotSelected()
        rule.node(ModelPickerTags.option(PickerKeys.effort("medium"))).onChild().assertIsSelected()
        rule.onNodeWithText("Ultrafast").assertExists()
        shot("model-picker-speed")
        rule.node(ModelPickerTags.option(PickerKeys.speed("ultrafast"))).performClick()
        rule.waitForIdle()
        assertEquals(listOf(sol.copy(serviceTier = "ultrafast")), picks)
        rule.node(ModelPickerTags.PANEL).assertDoesNotExist()
    }

    @Test fun `the effort chip names the speed while it isn't the default`() {
        show(current = Mode("codex", "sol", "high", "ultrafast", "auto"))
        rule.onNodeWithText("High · Ultrafast").assertExists()
        // As far from send as the effort's words are from the model's: 16 (each chip pads 8 a side).
        val model = screenBounds(ConversationModeTags.MODEL)
        val effort = screenBounds(ConversationModeTags.EFFORT)
        val send = screenBounds(ConversationComposerTags.PRIMARY)
        assertEquals(effort.left - model.right + 16 * rule.density.density, send.left - effort.right + 8 * rule.density.density, 1f)
    }

    @Test fun `the model chip wears the ring of the selected account and the heading its warning`() {
        show(current = mode)
        rule.node(ContextMeterTags.RING).assertExists()
        rule.node(ConversationModeTags.MODEL).performClick()
        rule.waitForIdle()
        shot("model-picker-warning")
    }

    @Test @Config(qualifiers = "w411dp-h480dp-xxhdpi")
    fun `a long list opens on the checked line`() {
        val many = ModeCatalog.parse(
            Json.parseToJsonElement(
                """{"config":{"defaults":{"providerId":"p","modelId":"m18","permissionMode":"auto"},"models":{${(1..24).joinToString(",") { "\"m$it\":{\"name\":\"Model $it\",\"efforts\":[\"low\"],\"defaultEffort\":\"low\"}" }}},""" +
                    """"providers":{"p":{"type":"claude","enabled":true,"models":[${(1..24).joinToString(",") { "{\"id\":\"m$it\",\"enabled\":true}" }}]}}}}""",
            ).jsonObject,
        )
        val current = Mode("p", "m18", "low", null, "auto")
        rule.setHappyContent {
            ConversationScreen(ConversationState(created = true, loaded = true, rows = rows, agent = agent, mode = current, catalog = many), ConversationScreenActions())
        }
        rule.node(ConversationComposerTags.INPUT).performSemanticsAction(SemanticsActions.RequestFocus)
        rule.waitForIdle()
        rule.node(ConversationModeTags.MODEL).performClick()
        rule.waitForIdle()
        val panel = screenBounds(ModelPickerTags.PANEL)
        val checked = screenBounds(ModelPickerTags.option(PickerKeys.model("p", "m18")))
        assertTrue("checked line in the panel: $checked in $panel", checked.top >= panel.top && checked.bottom <= panel.bottom)
        // Scrolled to it: the top of the list is out of view.
        rule.onNodeWithText("Model 1").assertIsNotDisplayed()
    }
}
