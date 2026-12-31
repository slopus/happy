package com.slopus.happy.ui.share

import android.content.Context
import android.content.Intent
import android.database.sqlite.SQLiteOpenHelper
import android.graphics.Bitmap
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isPopup
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.crypto.SecretKeyBackup
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnectionCredentials
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.jwt
import com.slopus.happy.crypto.Base64Variant
import com.slopus.happy.crypto.encodeBase64
import com.slopus.happy.data.HappyStore
import com.slopus.happy.share.ShareFiles
import com.slopus.happy.share.ShareTeam
import com.slopus.happy.share.SharedInbox
import com.slopus.happy.testing.FakeHappyServer
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.attachments.AttachmentStripTags
import com.slopus.happy.ui.chat.ComposerTags
import com.slopus.happy.ui.chat.SessionRoute
import com.slopus.happy.ui.chat.shownSessionId
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.home.HomeServices
import com.slopus.happy.ui.messaging.ChannelRoute
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerTags
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
import java.util.concurrent.CountDownLatch

/**
 * What another app shares, on a Happy CLI account: its sessions in the same
 * picker, the one tapped with everything it takes in its own composer, and
 * nothing sent before Send. The whole app over the in-memory relay, beside a
 * server ([ShareTeam]).
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShareCliFlowTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val relay = FakeHappyServer().start()
    private val team = ShareTeam()
    private val files = ShareFiles.install()
    private val graph = AppGraph(
        context, "android/test", relay.url, SoftwareKeys(), databaseName = null,
        cloudHttp = phoneCloud(java.util.concurrent.CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else team },
    )
    private var nav: NavHostController? = null
    private val png = ByteArrayOutputStream().also { Bitmap.createBitmap(400, 300, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFF2E8B57.toInt()) }.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    private val chat = ChatDestination.Session("claude")
    private val plain = ChatDestination.Session("gemini")
    private val home get() = HomeServices.of(graph)

    @Before
    fun sessions() {
        clear()
        fun session(id: String, name: String, project: String, flavor: String, at: Long, active: Boolean = true) = relay.addSession(
            id, at, active = active,
            metadata = Json.parseToJsonElement("""{"path":"/home/sam/$project","homeDir":"/home/sam","host":"desk","flavor":"$flavor","summary":{"text":"$name","updatedAt":1},"lastMeaningfulMessageAt":$at}""").jsonObject,
        )
        session("old", "Ended last week", "site", "claude", 9_000, active = false)
        session("gemini", "Name the release", "site", "gemini", 2_000)
        session("codex", "Fix the flaky test", "app", "codex", 1_000)
        session("claude", "Port the settings page", "app", "claude", 3_000)
    }

    @After
    fun close() {
        clear()
        runBlocking { graph.account.value?.stop() }
        relay.close()
    }

    private fun clear() {
        SharedInbox.pending.value?.let(SharedInbox::giveUp)
        SharedInbox.forChat.value = null
        SharedInbox.report.value = null
        SharedInbox.returning.value = null
    }

    private fun signInToCli(): String {
        runBlocking { graph.auth.restore(SecretKeyBackup.format(encodeBase64(relay.secret, Base64Variant.Url))) }
        return graph.accountStore.registry.value.activeId!!
    }

    private fun signInToServer(open: Boolean = true): String = runBlocking {
        val id = graph.agentConnections.addServer(
            tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
            AccessToken(jwt(tenantOrigin.value, tag = "sam"), System.currentTimeMillis() + 3_600_000), "Acme",
        ).id
        if (open) assertTrue(graph.openSignedIn(id).await())
        id
    }

    private fun launch() {
        graph.setForeground(true)
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
    }

    private fun share(vararg uris: Uri, text: String? = null) {
        val intent = Intent(Intent.ACTION_SEND_MULTIPLE).setType("*/*").putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris.toList()))
        text?.let { intent.putExtra(Intent.EXTRA_TEXT, it) }
        assertTrue(SharedInbox.offer(context, intent))
    }

    private fun photo() = files.put("1", png, "holiday.png", "image/png")
    private fun pdf() = files.put("2", "%PDF".toByteArray(), "plan.pdf", "application/pdf")

    /**
     * Waits for [check] as the app goes on, for 20 s of waiting. The time its frames take to draw isn't counted:
     * the first of a JVM loads the whole app, which on a busy machine took longer than that by itself.
     */
    private fun waitFor(what: String, check: () -> Boolean) = try {
        var waited = 0
        rule.waitForIdle()
        while (!check()) {
            if (waited >= 20_000) throw AssertionError("waited $waited ms")
            rule.mainClock.advanceTimeByFrame()
            Thread.sleep(10)
            waited += 10
            rule.waitForIdle()
        }
    } catch (e: Throwable) {
        runCatching { shot("failed") }
        throw AssertionError("$what; at ${nav?.currentBackStackEntry?.destination?.route}, waiting ${SharedInbox.pending.value != null}", e)
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private fun shows(text: String) = rule.onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()
    private fun composerHolds(text: String) = rule.onAllNodes(hasSetTextAction() and hasText(text)).fetchSemanticsNodes().isNotEmpty()
    private fun pictures() = rule.onAllNodes(hasTestTag(AttachmentStripTags.THUMB), useUnmergedTree = true).fetchSemanticsNodes().size
    private inline fun <reified T : Any> at() = nav?.currentBackStackEntry?.destination?.hasRoute<T>() == true
    private fun inSession(id: String) = at<SessionRoute>() && nav!!.currentBackStackEntry!!.shownSessionId() == id
    private fun back() = rule.runOnUiThread { rule.activity.onBackPressedDispatcher.onBackPressed() }
    private fun pick(destination: ChatDestination) {
        waitFor("the picker lists it") { exists(ChatPickerTags.chat(destination)) }
        rule.onNode(hasTestTag(ChatPickerTags.chat(destination))).performClick()
    }

    private fun switchTo(id: String, shot: String? = null) {
        waitFor("the switcher") { exists(ShareTags.SERVER) }
        rule.onNode(hasTestTag(ShareTags.SERVER)).performClick()
        waitFor("lists it") { exists(ShareTags.server(id)) }
        shot?.let { shot(it, popup = true) }
        rule.onNode(hasTestTag(ShareTags.server(id))).performClick()
        waitFor("it opens, the picker over it") { graph.openAccount.value.id == id && at<ShareRoute>() }
    }

    private val shots = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.also { it.mkdirs() }
    private fun shot(name: String, popup: Boolean = false) {
        val dir = shots ?: return
        fun picture() = (if (popup) rule.onNode(isPopup()) else rule.onRoot()).captureToImage()
        repeat(3) {
            repeat(15) { rule.waitForIdle(); Thread.sleep(40) }
            picture()
        }
        File(dir, "$name.png").outputStream().use { picture().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun itWaitsInASessionsComposerUntilSend() = inASession("share-cli")

    @Test
    @Config(qualifiers = "+night")
    fun andInDark() = inASession("share-cli-dark")

    private fun inASession(name: String) {
        signInToCli()
        // Signed in to a server too: the open account is the one shared to.
        signInToServer(open = false)
        launch()
        waitFor("home") { at<HomeRoute>() }
        share(photo(), text = "Have a look")
        waitFor("the picker opens on this account") { at<ShareRoute>() && exists(ChatPickerTags.chat(chat)) }
        fun top(id: String) = rule.onNode(hasTestTag(ChatPickerTags.chat(ChatDestination.Session(id)))).fetchSemanticsNode().positionInRoot.y
        assertTrue("newest activity first", top("claude") < top("gemini") && top("gemini") < top("codex"))
        assertFalse("an ended one isn't offered", exists(ChatPickerTags.chat(ChatDestination.Session("old"))))
        assertFalse("nor a server's chats", exists(ChatPickerTags.chat(ChatDestination.Channel("general"))))
        shot("$name-picker")
        pick(chat)
        waitFor("the session opens") { inSession("claude") }
        waitFor("with the words") { composerHolds("Have a look") }
        waitFor("and the photo") { pictures() == 1 }
        assertNull(SharedInbox.pending.value)
        assertNull("taken once", SharedInbox.forChat.value)
        assertNull("with nothing to say", SharedInbox.report.value)
        assertEquals("nothing is sent", 0, relay.sentRecords("claude").size)
        shot(name)
        rule.onNode(hasTestTag(ComposerTags.PRIMARY)).performClick()
        waitFor("Send sends both") { relay.sentRecords("claude").size == 2 }
        assertEquals("one photo", 1, relay.attachments.size)
    }

    @Test
    fun switchingToAServerAndBackKeepsTheShare() {
        val cli = signInToCli()
        val server = signInToServer(open = false)
        launch()
        share(photo(), text = "Either way")
        waitFor("the sessions") { exists(ChatPickerTags.chat(chat)) }
        switchTo(server, "share-cli-places")
        waitFor("the server's chats") { exists(ChatPickerTags.chat(ChatDestination.Channel("general"))) }
        assertFalse(exists(ChatPickerTags.chat(chat)))
        assertNotNull(SharedInbox.pending.value)
        switchTo(cli)
        pick(chat)
        waitFor("the words") { composerHolds("Either way") }
        waitFor("and the photo") { pictures() == 1 }
        assertEquals(emptyList<Any>(), team.posted)
        assertEquals(0, relay.sentRecords("claude").size)
    }

    @Test
    fun aPairedComputerThatDoesntAnswerIsListedWithWhy() {
        val cli = signInToCli()
        val desk = runBlocking { graph.agentConnections.add(AgentConnectionCredentials("127.0.0.1", 9, "desk", "token"), "Desk computer").id }
        runBlocking { graph.open(cli).join() }
        launch()
        share(text = "Anywhere")
        waitFor("the sessions") { exists(ChatPickerTags.chat(chat)) }
        waitFor("it was asked") { desk in graph.agentSessions.unreachable.value }
        rule.onNode(hasTestTag(ShareTags.SERVER)).performClick()
        waitFor("it says so") { exists(ShareTags.server(desk)) }
        rule.onNode(hasTestTag(ShareTags.server(desk))).assert(hasContentDescription("Desk computer, Happy Agent, Can't reach the computer right now."))
        rule.onNode(hasTestTag(ShareTags.server(desk))).performClick()
        waitFor("and opens all the same, the picker over it") { graph.openAccount.value.id == desk && at<ShareRoute>() }
        assertNotNull(SharedInbox.pending.value)
    }

    @Test
    fun fromASessionsAccountToAServersChannel() {
        signInToCli()
        val server = signInToServer(open = false)
        launch()
        share(text = "To the team")
        waitFor("the sessions") { exists(ChatPickerTags.chat(chat)) }
        switchTo(server)
        pick(ChatDestination.Channel("general"))
        waitFor("the channel") { at<ChannelRoute>() }
        waitFor("with the words") { rule.onAllNodes(hasSetTextAction() and hasText("To the team", substring = true)).fetchSemanticsNodes().isNotEmpty() }
    }

    @Test
    fun aFileItDoesntTakeIsNamedAndTheWordsStay() {
        signInToCli()
        launch()
        share(photo(), pdf(), text = "The plan")
        pick(chat)
        waitFor("it is said") { shows("\"plan.pdf\" was left out. This session takes pictures only.") }
        shot("share-cli-left-out")
        rule.onNodeWithText("OK").performClick()
        waitFor("the words stay") { composerHolds("The plan") }
        assertEquals("and the photo", 1, pictures())
        assertEquals(0, relay.sentRecords("claude").size)
    }

    @Test
    fun aSessionThatTakesNoneOfItLeavesItForAnother() {
        signInToCli()
        launch()
        share(photo())
        pick(plain)
        waitFor("it is said") { shows("\"holiday.png\" was left out. This session takes text only.") }
        rule.onNodeWithText("OK").performClick()
        assertTrue("still picking", at<ShareRoute>())
        assertNotNull(SharedInbox.pending.value)
        pick(chat)
        waitFor("one that takes it") { inSession("claude") && pictures() == 1 }
    }

    @Test
    fun theWordsGoOverTheSessionsOwnDraft() {
        signInToCli()
        launch()
        waitFor("home has it") { home.session("claude") != null }
        runBlocking { graph.account.value!!.composer.setText("claude", "Half a thought") }
        share(text = "Look at this")
        pick(chat)
        waitFor("both") { composerHolds("Look at this\n\nHalf a thought") }
    }

    @Test
    fun aSessionArchivedMeanwhileIsSaidAndTheShareStays() {
        signInToCli()
        launch()
        val held = CountDownLatch(1)
        files.beforeOpen = { held.await() }
        try {
            share(photo(), text = "Late")
            pick(chat)
            home.launch { home.archiver.archive(home.session("claude")!!) }
            waitFor("archived") { "claude" in home.archiver.archiving.value }
        } finally {
            held.countDown()
        }
        waitFor("it is said") { shows("This chat is no longer available here.") }
        assertTrue(at<ShareRoute>())
        assertNotNull("and it waits for another", SharedInbox.pending.value)
        assertFalse(exists(ChatPickerTags.chat(chat)))
        pick(ChatDestination.Session("codex"))
        waitFor("which takes it") { inSession("codex") && composerHolds("Late") && pictures() == 1 }
    }

    /** The open account's database, to break it as a full disk does. */
    private fun sql(statement: String) {
        val field = HappyStore::class.java.getDeclaredField("helper").apply { isAccessible = true }
        val done = java.util.concurrent.CompletableFuture.runAsync { (field.get(graph.store) as SQLiteOpenHelper).writableDatabase.execSQL(statement) }
        done.get(10, java.util.concurrent.TimeUnit.SECONDS)
    }

    @Test
    fun wordsThatCantBeStoredAreSaidAndTheShareStays() {
        signInToCli()
        launch()
        waitFor("home has it") { home.session("claude") != null }
        runBlocking { graph.account.value!!.composer.setText("claude", "Half a thought") }
        share(photo(), text = "Look at this")
        waitFor("the picker") { exists(ChatPickerTags.chat(chat)) }
        val share = SharedInbox.pending.value!!
        sql("CREATE TRIGGER full BEFORE INSERT ON composer BEGIN SELECT RAISE(ABORT, 'full'); END")
        pick(chat)
        waitFor("it is said") { shows("What you shared couldn't be added. Try again.") }
        shot("share-cli-not-kept")
        assertTrue("still picking", at<ShareRoute>())
        assertSame(share, SharedInbox.pending.value)
        assertTrue("its own copy too", File(share.directory, "share.json").exists())
        sql("DROP TRIGGER full")
        pick(chat)
        waitFor("again, and once") { inSession("claude") && composerHolds("Look at this\n\nHalf a thought") && pictures() == 1 }
        assertNull(SharedInbox.pending.value)
        assertEquals(0, relay.sentRecords("claude").size)
    }

    @Test
    fun aSessionGoneBeforeTheWriteIsSaidAndTheShareStays() {
        signInToCli()
        launch()
        share(text = "Look at this")
        waitFor("the picker") { exists(ChatPickerTags.chat(chat)) }
        // Gone from the disk, and home hasn't heard.
        sql("DELETE FROM sessions WHERE id = 'claude'")
        pick(chat)
        waitFor("it is said") { shows("This chat is no longer available here.") }
        assertTrue(at<ShareRoute>())
        assertNotNull(SharedInbox.pending.value)
        pick(ChatDestination.Session("codex"))
        waitFor("another takes it") { inSession("codex") && composerHolds("Look at this") }
    }

    @Test
    fun signedOutItWaitsForTheSignIn() {
        launch()
        share(text = "For later")
        waitFor("sign in is asked for") { shows("Sign in to Happy first") }
        rule.onNodeWithText("OK").performClick()
        signInToCli()
        pick(chat)
        waitFor("and goes on") { composerHolds("For later") }
    }

    @Test
    fun backFromTheSessionGoesToTheApp() {
        signInToCli()
        launch()
        share(text = "Back again")
        pick(chat)
        waitFor("the session") { inSession("claude") && SharedInbox.returning.value != null }
        back()
        waitFor("home under it") { at<HomeRoute>() }
        assertTrue("its app is in front again", org.robolectric.Shadows.shadowOf(rule.activity).isTaskMovedToBack)
        assertNull(SharedInbox.returning.value)
    }
}
