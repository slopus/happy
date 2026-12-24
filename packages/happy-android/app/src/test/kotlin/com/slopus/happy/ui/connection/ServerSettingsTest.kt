package com.slopus.happy.ui.connection

import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.ServerReceipts
import com.slopus.happy.agent.ServerReceiptsEditor
import com.slopus.happy.agent.ServerReceiptsSource
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * Settings › Server (desktop's Administration): the server's read receipts, the owner's value
 * over the operator's over the default, each change one key in `PATCH /v0/config`'s `settings`;
 * the page's switch and two choices in desktop's words, the choices idle while receipts are off;
 * changes shown at once and sent one at a time, a refused one undone without undoing another.
 */
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ServerSettingsTest {
    @get:Rule val rule = createComposeRule()

    private fun config(text: String) = Json.parseToJsonElement(text).jsonObject

    @Test fun theOwnersValueWinsOverTheOperatorsAndUnsetReadsAsItsDefault() {
        assertEquals(ServerReceipts(true, 30, 100), ServerReceipts.of(config("{}")))
        assertEquals(
            ServerReceipts(false, 7, 25),
            ServerReceipts.of(config("""{"settings":{"receipts.enabled":false,"receipts.readTimesDays":7},"operatorSettings":{"receipts.readTimesDays":90,"receipts.smallGroupMaxMembers":25}}""")),
        )
    }

    @Test fun aReadIsTheConfigurationItAnswers() = runBlocking {
        val source = ServerReceiptsSource { _, _, _ -> config("""{"config":{"settings":{"receipts.smallGroupMaxMembers":2,"receipts.enabled":false}}}""") }
        assertEquals(ServerReceipts(false, 30, 2), source.read())
    }

    @Test fun aChangeIsOneKeyOfSettingsAndAnswersWhatTheServerHolds() = runBlocking {
        val sent = ArrayList<Pair<String, JsonElement?>>()
        val source = ServerReceiptsSource { method, path, body ->
            sent += "$method $path" to body
            config("""{"config":{"settings":{"receipts.readTimesDays":0}}}""")
        }
        assertEquals(ServerReceipts(true, 0, 100), source.save(ServerReceipts.READ_TIMES_DAYS, JsonPrimitive(0)))
        val (call, body) = sent.single()
        assertEquals("PATCH /v0/config", call)
        assertEquals(JsonPrimitive(0), ((body as JsonObject)["settings"] as JsonObject)[ServerReceipts.READ_TIMES_DAYS])
    }

    private val changes = ArrayList<String>()

    private fun show(receipts: ServerReceipts) = rule.setHappyContent {
        ServerSettingsScreen(
            ServerReceiptsEditor.State(receipts),
            ServerSettingsActions(
                onEnabled = { changes += "enabled=$it" },
                onReadTimesDays = { changes += "days=$it" },
                onSmallGroup = { changes += "members=$it" },
            ),
        )
    }

    @Test fun eachSettingSaysItsChoiceInDesktopsWordsAndChangesWithATap() {
        show(ServerReceipts(true, 30, 100))
        rule.node(ServerSettingsTags.RECEIPTS).assertIsOn()
        rule.onNode(hasTestTag(ServerSettingsTags.days(30)) and hasAnyDescendant(hasText("30 days (default)")), useUnmergedTree = true).assertExists()
        rule.node(ServerSettingsTags.days(30)).assertIsSelected()
        rule.onNode(hasTestTag(ServerSettingsTags.days(0)) and hasAnyDescendant(hasText("Don't keep")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(ServerSettingsTags.days(365)) and hasAnyDescendant(hasText("1 year")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(ServerSettingsTags.members(1_000)) and hasAnyDescendant(hasText("1,000 members")), useUnmergedTree = true).assertExists()
        rule.node(ServerSettingsTags.days(0)).performScrollTo().performClick()
        rule.node(ServerSettingsTags.members(10)).performScrollTo().performClick()
        rule.node(ServerSettingsTags.RECEIPTS).performScrollTo().performClick()
        assertEquals(listOf("days=0", "members=10", "enabled=false"), changes)
    }

    @Test fun offTheChoicesWaitAndAValueSetElsewhereIsListed() {
        show(ServerReceipts(false, 14, 2))
        rule.node(ServerSettingsTags.RECEIPTS).assertIsOff()
        rule.onNode(hasTestTag(ServerSettingsTags.days(14)) and hasAnyDescendant(hasText("14 days")), useUnmergedTree = true).assertExists()
        rule.onNode(hasTestTag(ServerSettingsTags.members(2)) and hasAnyDescendant(hasText("2 members")), useUnmergedTree = true).assertExists()
        rule.node(ServerSettingsTags.days(7)).performScrollTo().assertIsNotEnabled()
        rule.node(ServerSettingsTags.days(7)).performClick()
        assertEquals(emptyList<String>(), changes)
    }

    /** A server whose every answer waits for the test: [answer] keeps, [refuse] fails. */
    private inner class Server {
        val scope = TestScope(StandardTestDispatcher())
        val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 4)
        val asked = ArrayList<String>()
        private val replies = ArrayList<CompletableDeferred<JsonObject>>()
        val editor = ServerReceiptsEditor(
            ServerReceiptsSource { method, _, body ->
                asked += if (body == null) method else "$method ${(body as JsonObject)["settings"]}"
                CompletableDeferred<JsonObject>().also { replies += it }.await()
            },
            events,
            scope,
        )
        val shown get() = editor.current.value
        var following: AutoCloseable? = null

        fun answer(settings: String) {
            replies.first { !it.isCompleted }.complete(config("""{"config":{"settings":$settings}}"""))
            scope.runCurrent()
        }

        fun refuse() {
            replies.first { !it.isCompleted }.completeExceptionally(IllegalStateException("403"))
            scope.runCurrent()
        }

        fun change(key: String, value: Int) = editor.change(key, JsonPrimitive(value)).also { scope.runCurrent() }
    }

    private fun server() = Server().apply {
        following = editor.follow()
        scope.runCurrent()
        answer("{}")
        asked.clear()
    }

    @Test fun changesShowAtOnceAndGoOneAtATimeInTheOrderMade() {
        val server = server()
        server.change(ServerReceipts.READ_TIMES_DAYS, 0)
        server.change(ServerReceipts.SMALL_GROUP, 10)
        assertEquals(ServerReceipts(true, 0, 10), server.shown.receipts)
        assertTrue(server.shown.saving)
        assertEquals(listOf("""PATCH {"receipts.readTimesDays":0}"""), server.asked)
        server.answer("""{"receipts.readTimesDays":0}""")
        assertEquals(ServerReceipts(true, 0, 10), server.shown.receipts)
        assertEquals("""PATCH {"receipts.smallGroupMaxMembers":10}""", server.asked.last())
        server.answer("""{"receipts.readTimesDays":0,"receipts.smallGroupMaxMembers":10}""")
        assertEquals(ServerReceipts(true, 0, 10), server.shown.receipts)
        assertFalse(server.shown.saving)
    }

    @Test fun aRefusedChangeIsUndoneAndOneKeptAfterItStays() {
        val server = server()
        server.change(ServerReceipts.READ_TIMES_DAYS, 0)
        server.change(ServerReceipts.SMALL_GROUP, 10)
        server.refuse()
        assertEquals(ServerReceipts(true, 30, 10), server.shown.receipts)
        assertTrue(server.shown.saveFailed)
        server.answer("""{"receipts.smallGroupMaxMembers":10}""")
        assertEquals(ServerReceipts(true, 30, 10), server.shown.receipts)
        assertTrue(server.shown.saveFailed)
        assertFalse(server.shown.saving)
        // A refusal is followed by reading what the server holds, after what was asked before it.
        assertEquals("GET", server.asked.last())
        server.answer("""{"receipts.smallGroupMaxMembers":10}""")
        assertEquals(ServerReceipts(true, 30, 10), server.shown.receipts)
    }

    @Test fun aKeptChangeStaysWhenOneAfterItIsRefused() {
        val server = server()
        server.change(ServerReceipts.READ_TIMES_DAYS, 0)
        server.change(ServerReceipts.SMALL_GROUP, 10)
        server.answer("""{"receipts.readTimesDays":0}""")
        server.refuse()
        assertEquals(ServerReceipts(true, 0, 100), server.shown.receipts)
        assertTrue(server.shown.saveFailed)
    }

    @Test fun aKeyChangedTwiceShowsTheLaterUntilItIsAnswered() {
        val server = server()
        server.change(ServerReceipts.READ_TIMES_DAYS, 0)
        server.change(ServerReceipts.READ_TIMES_DAYS, 7)
        server.answer("""{"receipts.readTimesDays":0}""")
        assertEquals(7, server.shown.receipts?.readTimesDays)
        assertTrue(server.shown.saving)
        server.refuse()
        assertEquals(0, server.shown.receipts?.readTimesDays)
        assertFalse(server.shown.saving)
    }

    @Test fun aKeyChangedTwiceAndRefusedTwiceShowsWhatTheServerHolds() {
        val server = server()
        server.change(ServerReceipts.READ_TIMES_DAYS, 0)
        server.change(ServerReceipts.READ_TIMES_DAYS, 7)
        server.refuse()
        assertEquals(7, server.shown.receipts?.readTimesDays)
        server.refuse()
        assertEquals(ServerReceipts(true, 30, 100), server.shown.receipts)
        assertTrue(server.shown.saveFailed)
        server.change(ServerReceipts.READ_TIMES_DAYS, 90)
        assertFalse(server.shown.saveFailed)
    }

    @Test fun aChangeElsewhereIsReadAfterWhatWasAskedBeforeAndOnlyWhileFollowed() {
        val server = server()
        val updated = AgentEvent(null, "config.updated", JsonObject(emptyMap()))
        server.events.tryEmit(updated)
        server.scope.runCurrent()
        server.answer("""{"receipts.enabled":false}""")
        assertEquals(ServerReceipts(false, 30, 100), server.shown.receipts)
        server.change(ServerReceipts.READ_TIMES_DAYS, 7)
        server.events.tryEmit(updated)
        server.events.tryEmit(updated)
        server.scope.runCurrent()
        assertEquals(listOf("GET", """PATCH {"receipts.readTimesDays":7}"""), server.asked)
        server.answer("""{"receipts.enabled":false,"receipts.readTimesDays":7}""")
        assertEquals(listOf("GET", """PATCH {"receipts.readTimesDays":7}""", "GET"), server.asked)
        server.answer("""{"receipts.enabled":false,"receipts.readTimesDays":7}""")
        assertEquals(ServerReceipts(false, 7, 100), server.shown.receipts)
        assertFalse(server.shown.saving)
        server.following?.close()
        server.events.tryEmit(updated)
        server.scope.runCurrent()
        assertEquals(3, server.asked.size)
    }
}
