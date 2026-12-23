package com.slopus.happy.ui.share

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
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
import com.slopus.happy.share.ShareFiles
import com.slopus.happy.share.ShareTargets
import com.slopus.happy.share.ShareTeam
import com.slopus.happy.share.SharedInbox
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.conversation.ConversationRoute
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerTags
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * What another app shares, through the whole app: held until there are chats
 * to send to, one chat picked, everything in that chat's own composer, and
 * nothing sent before Send. The real stack and services over [ShareTeam].
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShareFlowTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val team = ShareTeam()
    private val files = ShareFiles.install()
    private val graph = AppGraph(
        context, "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(java.util.concurrent.CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else team },
    )
    private var nav: NavHostController? = null
    private lateinit var connection: String
    private val png = ByteArrayOutputStream().also { Bitmap.createBitmap(40, 30, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFF2E8B57.toInt()) }.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    private val general = ChatDestination.Channel("general")
    private val scout = ChatDestination.Agent("scout")

    @Before @After
    fun clear() {
        SharedInbox.pending.value?.let(SharedInbox::giveUp)
        SharedInbox.forChat.value = null
        SharedInbox.report.value = null
        SharedInbox.returning.value = null
    }

    private fun signIn() = runBlocking {
        connection = graph.agentConnections.addServer(
            tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
            AccessToken(jwt(tenantOrigin.value, tag = "sam"), System.currentTimeMillis() + 3_600_000), "Acme",
        ).id
        assertTrue(graph.openSignedIn(connection).await())
    }

    private fun launch() {
        graph.setForeground(true)
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
    }

    private fun share(vararg uris: Uri, text: String? = null, target: String? = null) {
        val intent = Intent(Intent.ACTION_SEND_MULTIPLE).setType("*/*").putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris.toList()))
        text?.let { intent.putExtra(Intent.EXTRA_TEXT, it) }
        target?.let { intent.putExtra(Intent.EXTRA_SHORTCUT_ID, it) }
        assertTrue(SharedInbox.offer(context, intent))
    }

    private fun waitFor(what: String, check: () -> Boolean) = try {
        rule.waitUntil(20_000) { rule.waitForIdle(); check() }
    } catch (e: Throwable) {
        runCatching { shot("failed") }
        throw AssertionError("$what; at ${nav?.currentBackStackEntry?.destination?.route}, waiting ${SharedInbox.pending.value != null}", e)
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun shows(text: String) = rule.onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()
    private fun pick(chat: ChatDestination) {
        waitFor("the picker lists it") { exists(ChatPickerTags.chat(chat)) }
        rule.onNode(hasTestTag(ChatPickerTags.chat(chat))).performClick()
    }
    private inline fun <reified T : Any> at() = nav?.currentBackStackEntry?.destination?.hasRoute<T>() == true
    private fun composerHolds(text: String) = rule.onAllNodes(hasSetTextAction() and hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()
    private val waitingFiles get() = graph.agentSessions.session(connection)!!.messaging!!.attachmentDraft("general")!!.items.value

    private val shots = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.also { it.mkdirs() }
    private fun shot(name: String) {
        val dir = shots ?: return
        // A picture decodes off the main thread and fades in from the first frame it is drawn in.
        repeat(3) {
            repeat(15) { rule.waitForIdle(); Thread.sleep(40) }
            rule.onRoot().captureToImage()
        }
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    @Config(qualifiers = "+night")
    fun andInDark() = inAChannel("share-channel-dark")

    @Test
    fun itWaitsInAChannelsComposerUntilSend() = inAChannel("share-channel")

    private fun inAChannel(shot: String) {
        signIn()
        launch()
        waitFor("home") { at<HomeRoute>() }
        share(files.put("1", png, "holiday.png", "image/png"), files.put("2", "%PDF".toByteArray(), "plan.pdf", "application/pdf"), text = "Have a look")
        waitFor("the picker opens at once") { at<ShareRoute>() }
        val directory = SharedInbox.pending.value!!.directory
        rule.onNodeWithText("Send to…").assertExists()
        pick(general)
        waitFor("the channel opens") { at<ChannelRoute>() }
        waitFor("with the words in its composer") { composerHolds("Have a look") }
        waitFor("and both files") { waitingFiles.map { it.name } == listOf("holiday.png", "plan.pdf") && waitingFiles.all { it.uploaded != null } }
        assertEquals("nothing is sent", emptyList<Any>(), team.posted)
        waitFor("its words are only in the draft") { !File(directory, "share.json").exists() }
        assertNull(SharedInbox.pending.value)
        shot(shot)
        assertEquals("no chat is offered before one is sent to", emptyList<Any>(), ShareTargets(context).published())
        rule.onNode(hasTestTag(com.slopus.happy.ui.conversation.ConversationComposerTags.PRIMARY)).performClick()
        waitFor("Send sends it") { team.posted.isNotEmpty() }
        val (to, sent) = team.posted.single()
        assertEquals("one message with all of it", "general" to JsonPrimitive("Have a look"), to to sent["text"])
        assertEquals(2, (sent["attachments"] as JsonArray).size)
        fun offered() = ShareTargets(context).published().map { it.id }
        waitFor("the chat sent to is offered in the system's sheet") { offered() == listOf(ShareTargets.idOf(connection, general)) }
        runBlocking { graph.agentConnections.remove(connection) }
        waitFor("and gone once signed out") { offered().isEmpty() }
    }

    @Test
    fun itWaitsInAnAgentsComposer() {
        signIn()
        launch()
        share(files.put("1", png, "holiday.png", "image/png"), files.put("2", "BEGIN:VCARD".toByteArray(), "Ann Lee.vcf", "text/x-vcard"), text = "Who is this?")
        pick(scout)
        waitFor("the bot opens") { at<ConversationRoute>() }
        assertEquals("scout", nav!!.currentBackStackEntry!!.toRoute<ConversationRoute>().agentId)
        waitFor("with the words") { composerHolds("Who is this?") }
        assertNull("taken once", SharedInbox.forChat.value)
        shot("share-agent")
        assertEquals(emptyList<Any>(), team.posted)
        rule.onNode(hasTestTag(com.slopus.happy.ui.conversation.ConversationComposerTags.PRIMARY)).performClick()
        waitFor("Send sends it") { team.posted.isNotEmpty() }
        assertEquals("the photo as the app prepares one, the contact as it is", listOf("holiday.jpg", "Ann Lee.vcf"), team.uploads.map { it.first })
        assertEquals("scout", team.posted.single().first)
    }

    private fun back() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }

    @Test
    fun anAgentsChatLeftBeforeTypingKeepsTheWords() {
        signIn()
        launch()
        share(files.put("1", png, "holiday.png", "image/png"), text = "Who is this?")
        val directory = SharedInbox.pending.value!!.directory
        pick(scout)
        waitFor("with the words") { composerHolds("Who is this?") }
        waitFor("its draft at once, nothing typed") { team.drafts["scout"]?.contains("Who is this?") == true }
        val words = graph.agentSessions.session(connection)!!.sharedWords.text
        waitFor("and held here no longer") { words.value.isEmpty() }
        assertTrue("the photo is only the share's, for the sweep to take", File(directory, "photos").walk().any(File::isFile))
        back()
        waitFor("home") { at<HomeRoute>() }
        rule.runOnUiThread { nav!!.openConversation(connection, "scout") }
        waitFor("the words are there") { composerHolds("Who is this?") }
        assertEquals(emptyList<Any>(), team.posted)
    }

    @Test
    fun wordsTheServerDidntGetWaitOnDiskForTheChat() {
        team.refusesDrafts = true
        signIn()
        launch()
        share(text = "Later then")
        pick(scout)
        waitFor("the words") { composerHolds("Later then") }
        val session = graph.agentSessions.session(connection)!!
        waitFor("on disk") { runBlocking(kotlinx.coroutines.Dispatchers.IO) { session.cachedResource("shared-words") }.toString().contains("Later then") }
        back()
        waitFor("home") { at<HomeRoute>() }
        team.refusesDrafts = false
        rule.runOnUiThread { nav!!.openConversation(connection, "scout") }
        waitFor("again") { composerHolds("Later then") }
        waitFor("and the server has them") { team.drafts["scout"]?.contains("Later then") == true }
        waitFor("so they go from here") { session.sharedWords.text.value.isEmpty() }
    }

    @Test
    fun wordsForAnAgentThatCantBeStoredAreSaidAndTheShareStays() = notStored("sharedwords", scout) { at<ConversationRoute>() }

    @Test
    fun norForAChannel() = notStored(com.slopus.happy.messaging.MessagingTextDrafts.RESOURCE, general) { at<ChannelRoute>() }

    private fun notStored(resource: String, chat: ChatDestination, opened: () -> Boolean) {
        signIn()
        launch()
        share(text = "Look at this")
        waitFor("the picker") { exists(ChatPickerTags.chat(chat)) }
        val share = SharedInbox.pending.value!!
        // A folder where the file is written first.
        val blocked = graph.agentSessions.keptFile(connection, "$resource.json.tmp")!!.apply { assertTrue(mkdirs()) }
        pick(chat)
        waitFor("it is said") { shows("What you shared couldn't be added. Try again.") }
        assertTrue("still picking", at<ShareRoute>())
        assertSame(share, SharedInbox.pending.value)
        assertTrue("its own copy too", File(share.directory, "share.json").exists())
        assertTrue(blocked.delete())
        pick(chat)
        waitFor("again, and once") { opened() && rule.onAllNodes(hasSetTextAction() and hasText("Look at this")).fetchSemanticsNodes().isNotEmpty() }
        assertNull(SharedInbox.pending.value)
        assertEquals(emptyList<Any>(), team.posted)
    }

    @Test
    fun moreThanAMessageHoldsIsSaid() {
        signIn()
        launch()
        share(*Array(12) { files.put("$it", "x".toByteArray(), "$it.txt", "text/plain") }, Uri.parse("file:///data/secret.txt"))
        pick(general)
        waitFor("it is said") { shows("Some things were left out") }
        assertTrue(shows("secret.txt"))
        assertTrue(shows("2 more items were left out. A message here takes up to 10."))
        assertEquals((0..9).map { "$it.txt" }, waitingFiles.map { it.name })
        rule.onNodeWithText("OK").performClick()
        rule.waitForIdle()
        assertNull(SharedInbox.report.value)
    }

    @Test
    fun aDirectTargetOnlyChoosesAChatThisAccountHas() {
        signIn()
        launch()
        share(text = "Straight there", target = ShareTargets.idOf(connection, general))
        waitFor("no picking") { at<ChannelRoute>() }
        waitFor("in its composer") { composerHolds("Straight there") }
        assertEquals("and never sent", emptyList<Any>(), team.posted)
        share(text = "Nowhere", target = ShareTargets.idOf("another-connection", general))
        waitFor("one it doesn't have opens the picker") { at<ShareRoute>() && exists(ChatPickerTags.chat(general)) }
        rule.waitForIdle()
        assertTrue(at<ShareRoute>())
        assertNotNull(SharedInbox.pending.value)
    }

    @Test
    fun signedOutItWaitsForTheSignIn() {
        launch()
        share(text = "For later")
        waitFor("sign in is asked for") { shows("Sign in to Happy first") }
        shot("share-signed-out")
        rule.onNodeWithText("OK").performClick()
        rule.waitForIdle()
        assertNotNull("it waits", SharedInbox.pending.value)
        signIn()
        waitFor("and goes on") { at<ShareRoute>() }
        pick(general)
        waitFor("to its chat") { composerHolds("For later") }
    }

    @Test
    fun nothingUsableIsSaidAndIsOver() {
        signIn()
        launch()
        share(Uri.parse("file:///data/secret.txt"))
        waitFor("it is said") { shows("Happy can't open this.") }
        shot("share-nothing")
        rule.onAllNodes(hasText("OK")).onFirst().performClick()
        waitFor("and is over") { SharedInbox.pending.value == null }
        waitFor("with the picker gone") { at<HomeRoute>() }
        assertTrue("its app is in front again", org.robolectric.Shadows.shadowOf(rule.activity).isTaskMovedToBack)
    }

    @Test
    fun backGivesItUpAndFromItsChatGoesBackToTheApp() {
        signIn()
        launch()
        share(files.put("1", "x".toByteArray(), "a.txt", "text/plain"), text = "One")
        waitFor("the picker") { exists(ChatPickerTags.chat(general)) }
        val directory = SharedInbox.pending.value!!.directory
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        waitFor("given up") { SharedInbox.pending.value == null && at<HomeRoute>() }
        waitFor("with nothing kept") { !directory.exists() }
        assertTrue(org.robolectric.Shadows.shadowOf(rule.activity).isTaskMovedToBack)
        share(text = "Two")
        pick(general)
        waitFor("its chat") { composerHolds("Two") }
        rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
        waitFor("home under it") { at<HomeRoute>() }
        assertNull(SharedInbox.returning.value)
    }
}
