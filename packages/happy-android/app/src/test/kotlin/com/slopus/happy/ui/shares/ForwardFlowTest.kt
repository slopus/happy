package com.slopus.happy.ui.shares

import android.content.Context
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.jwt
import com.slopus.happy.share.ShareTeam
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.conversation.CardHoldTags
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.ConversationRowTags
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.MessageEmbedTags
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.messaging.ChannelTags
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerTags
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Any message of a task's chat forwarded or answered, through the whole app: its menu, the share sheet and the chat chosen, the bar, and the send. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ForwardFlowTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val restoring = StateRestorationTester(rule)
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val team = ShareTeam().apply {
        val at = System.currentTimeMillis() - 600_000
        history["launch"] = """{"id":"r1","status":"completed","startedAt":$at,"endedAt":${at + 60_000},"reason":"completed","messages":[
            {"id":"u1","role":"user","createdAt":$at,"status":"accepted","delivery":"steer","mode":null,"runId":"r1","content":[{"type":"text","text":"What is left before Thursday?"}],"metadata":{"userId":"sam"}},
            {"id":"a1","role":"agent","createdAt":${at + 50_000},"runId":"r1","metadata":{},"content":[{"type":"text","text":"$ANSWER"}]},
            {"id":"a2","role":"agent","createdAt":${at + 55_000},"runId":"r1","metadata":{},"content":[{"type":"tool_call","id":"c1","name":"create_artifact","arguments":{},"status":"completed","presentation":{"type":"artifact","artifactId":"art1","artifactType":"html","title":"Launch plan","version":1,"shows":"latest","display":"card"}}]}]}"""
        forwardable["a1"] = ANSWER
    }
    private val graph = AppGraph(
        context, "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(java.util.concurrent.CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else team },
    )
    private var nav: NavHostController? = null
    private lateinit var connection: String
    private val general = ChatDestination.Channel("general")
    private val launch = ChatDestination.Agent("launch")

    /** Opens the task's chat, signed in. */
    private fun open() {
        connection = runBlocking {
            graph.agentConnections.addServer(
                tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
                AccessToken(jwt(tenantOrigin.value, tag = "sam"), System.currentTimeMillis() + 3_600_000), "Acme",
            ).id.also { assertTrue(graph.openSignedIn(it).await()) }
        }
        graph.setForeground(true)
        restoring.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        waitFor("home") { nav?.currentBackStackEntry?.destination?.hasRoute<HomeRoute>() == true }
        rule.runOnUiThread { nav!!.openConversation(connection, "launch") }
        waitFor("the answer") { shows(ANSWER) }
    }

    private fun waitFor(what: String, check: () -> Boolean) = try {
        rule.waitUntil(20_000) { rule.waitForIdle(); check() }
    } catch (e: Throwable) {
        throw AssertionError("$what; at ${nav?.currentBackStackEntry?.destination?.route}", e)
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun shows(text: String) = rule.onAllNodes(hasText(text, substring = true), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun tap(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).onLast().performClick()

    private fun hold(text: String) {
        rule.onAllNodes(hasText(text, substring = true), useUnmergedTree = true).onFirst().performTouchInput { longClick() }
        waitFor("its menu offers Forward") { exists(ConversationScreenTags.MENU_FORWARD) }
    }

    private fun forward(text: String) {
        hold(text)
        tap(ConversationScreenTags.MENU_FORWARD)
        waitFor("the share sheet") { exists(ChatPickerTags.chat(general)) }
        assertTrue(shows("Forward message"))
    }

    private val shots = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.also { it.mkdirs() }
    private fun shot(name: String, dark: Boolean, last: Boolean = false) {
        val dir = shots ?: return
        repeat(20) { rule.waitForIdle(); Thread.sleep(40) }
        val roots = rule.onAllNodes(isRoot())
        val bitmap = (if (last) roots.onLast() else roots.onFirst()).captureToImage().asAndroidBitmap()
        File(dir, "$name${if (dark) "-dark" else ""}.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun toAChannel(dark: Boolean) {
        open()
        hold("Three things")
        assertTrue("beside Share, which passes on its link", exists(ConversationScreenTags.MENU_SHARE))
        shot("task-menu", dark)
        tap(ConversationScreenTags.MENU_FORWARD)
        waitFor("the share sheet") { exists(ChatPickerTags.chat(general)) }
        assertTrue(shows("Forward message"))
        assertTrue("the chat it is in too", exists(ChatPickerTags.chat(launch)))
        shot("forward-sheet", dark, last = true)
        tap(ChatPickerTags.chat(general))
        waitFor("the channel, the message over its composer") { nav!!.currentBackStackEntry!!.destination.hasRoute<ChannelRoute>() && exists(ChannelTags.FORWARDING) }
        assertTrue(shows("Forwarding from Happy (for Sam Reed)"))
        assertEquals("nothing is sent", 0, team.posted.size)
        shot("channel-bar", dark)
        tap(ConversationComposerTags.PRIMARY)
        waitFor("Send sends it") { team.posted.isNotEmpty() }
        assertEquals("""{"agentId":"launch","messageId":"a1"}""", team.posted.single().second["forward"].toString())
        waitFor("and it is there") { shows("Forwarded from Happy (for Sam Reed)") && !exists(ChannelTags.FORWARDING) }
        shot("channel-sent", dark)
    }

    @Test fun anAgentsAnswerGoesToAChannel() = toAChannel(false)
    @Test @Config(qualifiers = "+night") fun andInDark() = toAChannel(true)

    private fun toItsOwnChat(dark: Boolean) {
        open()
        val page = nav!!.currentBackStackEntry
        forward("What is left")
        tap(ChatPickerTags.chat(launch))
        waitFor("it waits over the same chat's composer") { exists(ChannelTags.FORWARDING) }
        assertEquals("no second page of it", page, nav!!.currentBackStackEntry)
        assertTrue("a person's message is theirs", shows("Forwarding from Sam Reed"))
        shot("agent-bar", dark)
        rule.onAllNodes(hasSetTextAction()).onFirst().performTextInput("Still true?")
        tap(ConversationComposerTags.PRIMARY)
        waitFor("sent") { team.posted.isNotEmpty() }
        assertEquals("launch", team.posted.single().first)
        assertEquals("""{"agentId":"launch","messageId":"u1"}""", team.posted.single().second["forward"].toString())
        waitFor("quoted over the words") { shows("Forwarded from Sam Reed") }
        shot("agent-sent", dark)
    }

    @Test fun aPersonsMessageGoesToTheChatItIsIn() = toItsOwnChat(false)
    @Test @Config(qualifiers = "+night") fun andThatInDark() = toItsOwnChat(true)

    @Test
    fun aMessageOfOnlyACardIsHeldByIt() {
        open()
        waitFor("its card") { exists(ConversationRowTags.ARTIFACT) }
        rule.onNode(hasTestTag(ConversationRowTags.ARTIFACT), useUnmergedTree = true).performTouchInput { longClick() }
        waitFor("the menu") { exists(CardHoldTags.MENU) }
        assertTrue("the hold is no tap", nav!!.currentBackStackEntry!!.destination.hasRoute<ConversationRoute>())
        tap(ConversationScreenTags.MENU_FORWARD)
        waitFor("the sheet") { exists(ChatPickerTags.chat(general)) }
        tap(ChatPickerTags.chat(general))
        waitFor("named by its title") { exists(ChannelTags.FORWARDING) && shows("Launch plan") }
    }

    @Test
    fun theSheetComesBackWithTheMessageAndSoDoesTheBar() {
        open()
        forward("Three things")
        restoring.emulateSavedInstanceStateRestore()
        waitFor("still up") { exists(ChatPickerTags.chat(general)) && shows("Forward message") }
        tap(ChatPickerTags.chat(general))
        waitFor("the channel's bar") { exists(ChannelTags.FORWARDING) }
        assertEquals("general", nav!!.currentBackStackEntry!!.toRoute<ChannelRoute>().channelId)
        restoring.emulateSavedInstanceStateRestore()
        waitFor("the bar still, and no sheet") { exists(ChannelTags.FORWARDING) && !exists(ShareSheetTags.SHEET) }
    }

    @Test
    fun oneGoneMeanwhileIsSaidAndTheWordsGo() {
        team.forwardable.clear()
        open()
        forward("Three things")
        tap(ChatPickerTags.chat(general))
        waitFor("the bar") { exists(ChannelTags.FORWARDING) }
        rule.onAllNodes(hasSetTextAction()).onFirst().performTextInput("See this")
        tap(ConversationComposerTags.PRIMARY)
        waitFor("said") { shows("The message or destination chat is unavailable.") }
        assertFalse(exists(ChannelTags.FORWARDING))
        assertEquals("the comment was sent on its own", "See this", team.messages["general"]!!.last().text)
    }

    private fun answer(dark: Boolean) {
        open()
        hold("Three things")
        shot("agent-reply-menu", dark)
        tap(ConversationScreenTags.MENU_REPLY)
        waitFor("the bar") { exists(ChannelTags.REPLYING) && shows("Replying to Happy") }
        restoring.emulateSavedInstanceStateRestore()
        waitFor("kept with the draft") { exists(ChannelTags.REPLYING) }
        rule.onAllNodes(hasSetTextAction()).onFirst().performTextInput("I'll take the screenshots")
        shot("agent-reply-bar", dark)
        tap(ConversationComposerTags.PRIMARY)
        waitFor("sent") { team.posted.isNotEmpty() }
        val (to, body) = team.posted.single()
        assertEquals("launch", to)
        assertEquals("\"a1\"", body["replyToId"].toString())
        assertFalse("forward" in body)
        waitFor("quoted, the bar gone") { exists(MessageEmbedTags.REPLY) && !exists(ChannelTags.REPLYING) }
        shot("agent-reply-sent", dark)
        tap(MessageEmbedTags.REPLY)
        rule.waitForIdle()
        assertTrue("its original is there", shows(ANSWER))
    }

    @Test fun anAgentsAnswerIsAnswered() = answer(false)
    @Test @Config(qualifiers = "+night") fun andAnsweredInDark() = answer(true)

    @Test
    fun aReplyAndAForwardTakeEachOthersPlace() {
        open()
        hold("What is left")
        tap(ConversationScreenTags.MENU_REPLY)
        waitFor("the bar") { exists(ChannelTags.REPLYING) && shows("Replying to Sam Reed") }
        forward("Three things")
        tap(ChatPickerTags.chat(launch))
        waitFor("the forward alone") { exists(ChannelTags.FORWARDING) && !exists(ChannelTags.REPLYING) }
        hold("What is left")
        tap(ConversationScreenTags.MENU_REPLY)
        waitFor("the reply alone") { exists(ChannelTags.REPLYING) && !exists(ChannelTags.FORWARDING) }
        tap(ChannelTags.REPLY_CANCEL)
        waitFor("closed") { !exists(ChannelTags.REPLYING) }
    }

    private companion object {
        const val ANSWER = "Three things are left: the release notes, the store screenshots and the price page."
    }
}
