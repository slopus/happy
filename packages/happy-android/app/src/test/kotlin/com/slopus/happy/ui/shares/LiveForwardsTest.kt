package com.slopus.happy.ui.shares

import android.content.Context
import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.TransportStream
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.offlineTransport
import com.slopus.happy.ui.connection.phoneCloud
import com.slopus.happy.ui.connection.tenantOrigin
import com.slopus.happy.ui.conversation.CardHoldTags
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.conversation.MessageEmbedTags
import com.slopus.happy.ui.conversation.openConversation
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.live.LoopbackHttpTransport
import com.slopus.happy.ui.messaging.ChannelTags
import com.slopus.happy.ui.messaging.openChannel
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerTags
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Forwards, replies and their refusals through the whole app against a live happy-cluster: its `scripts/onboarding-gym`
 * with the fake model, filled by the live test's `live-seed.py`. Runs only with `HAPPY_LIVE_ENV` naming the `live.env`
 * that writes; the server listens on 127.0.0.1 and holds nothing real. Each step is printed.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LiveForwardsTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val env: Map<String, String> = System.getenv("HAPPY_LIVE_ENV")?.let { path ->
        File(path).readLines().filter { '=' in it }.associate { it.substringBefore('=') to it.substringAfter('=').replace("'", "") }
    }.orEmpty()
    private fun e(name: String) = env.getValue(name)
    private var nav: NavHostController? = null
    private lateinit var connection: String
    private lateinit var live: LoopbackHttpTransport

    /** The app's own posts, and what a test does to one before the server has it: null sends it as it is. */
    private val posts = CopyOnWriteArrayList<Pair<String, JsonObject>>()
    @Volatile private var meddle: (suspend (JsonObject) -> JsonObject?)? = null
    private val asked = CopyOnWriteArrayList<String>()

    private val started = System.currentTimeMillis()
    private val streams = CopyOnWriteArrayList<String>()

    @After fun settled() {
        if (env.isEmpty() || nav == null) return
        val word = "Connecting…"
        val until = System.currentTimeMillis() + 15_000
        while (shows(word) && System.currentTimeMillis() < until) { rule.waitForIdle(); Thread.sleep(200) }
        println("at the end: connecting=${shows(word)} streams=$streams")
        graph.setForeground(false)
    }

    @Before fun served() {
        assumeTrue("HAPPY_LIVE_ENV names the live server's live.env", env.isNotEmpty())
        live = LoopbackHttpTransport(URI(e("API")).also { assertEquals("127.0.0.1", it.host) }.port)
    }

    private val graph by lazy {
        AppGraph(
            ApplicationProvider.getApplicationContext<Context>(), "android/live-test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null, cloudHttp = phoneCloud(CopyOnWriteArrayList()),
            agentTransport = {
                if (it.oauth == null) offlineTransport else object : Transport by live {
                    override suspend fun stream(path: String, credential: String, headers: Map<String, String>, silenceMillis: Long): TransportStream {
                        streams += "${System.currentTimeMillis() - started}:$path"
                        return try { live.stream(path, credential, headers, silenceMillis) } catch (e: Throwable) { streams += "failed $e"; throw e }
                    }
                    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                        asked += "$method $path"
                        var sent = body
                        if (method == "POST" && (path.endsWith("/send") || path.endsWith("/messages"))) {
                            val said = Json.parseToJsonElement(body!!.decodeToString()).jsonObject
                            posts += path to said
                            meddle?.let { meddle = null; sent = it(said)?.toString()?.toByteArray() ?: body }
                        }
                        return live.request(method, path, credential, sent, headers, category)
                    }
                }
            },
        )
    }

    // The server, asked beside the app.
    private suspend fun call(method: String, path: String, body: String? = null, token: String = e("TOKEN"), headers: Map<String, String> = emptyMap()): JsonObject {
        val answer = live.request(method, path, token, body?.toByteArray(), headers + if (body != null && "Content-Type" !in headers) mapOf("Content-Type" to "application/json") else emptyMap(), RequestCategory.Query)
        assertTrue("$method $path: ${answer.status} ${answer.body.decodeToString().take(400)}", answer.status in 200..299)
        return Json.parseToJsonElement(answer.body.decodeToString()).jsonObject
    }
    private val JsonElement?.s: String? get() = (this as? JsonPrimitive)?.contentOrNull
    private operator fun JsonElement?.get(key: String): JsonElement? = (this as? JsonObject)?.get(key)
    private fun channelPath(id: String) = "/v0/messaging/channels/$id/messages"
    private suspend fun post(channel: String, text: String, token: String = e("TOKEN"), more: String = "") = call("POST", channelPath(channel), """{"text":${JsonPrimitive(text)}$more}""", token)["message"]!!.jsonObject
    private suspend fun inChannel(id: String): List<JsonObject> = call("GET", "${channelPath(id)}?limit=50")["messages"]!!.jsonArray.map { it.jsonObject }
    private suspend fun inAgent(id: String): List<JsonObject> = call("GET", "/v0/agents/$id/messages?limit=100")["runs"]!!.jsonArray.flatMap { it["messages"]!!.jsonArray }.map { it.jsonObject }
    private suspend fun tell(agent: String, text: String, more: String = "") = call("POST", "/v0/agents/$agent/send", """{"mode":${e("MODE")},"text":${JsonPrimitive(text)}$more}""")
    private suspend fun upload(channel: String, name: String, type: String, bytes: ByteArray): String {
        val digest = "sha256:" + MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
        val answer = live.request("PUT", "/v0/messaging/channels/$channel/uploads/$digest?name=$name", e("TOKEN"), bytes, mapOf("Content-Type" to type), RequestCategory.File)
        assertEquals(answer.body.decodeToString(), 200, answer.status)
        return """{"digest":"$digest","name":"$name"}"""
    }
    private fun picture(): ByteArray = java.io.ByteArrayOutputStream().also { out ->
        Bitmap.createBitmap(120, 80, Bitmap.Config.ARGB_8888).apply { eraseColor(0xFF3366CC.toInt()) }.compress(Bitmap.CompressFormat.PNG, 100, out)
    }.toByteArray()

    // The app.
    private fun open() {
        connection = runBlocking {
            graph.agentConnections.addServer(
                tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", e("KIRILL")),
                AccessToken(e("TOKEN"), System.currentTimeMillis() + 3_600_000), "Live",
            ).id.also { assertTrue(graph.openSignedIn(it).await()) }
        }
        graph.setForeground(true)
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        waitFor("home") { nav?.currentBackStackEntry?.destination?.hasRoute<HomeRoute>() == true }
    }
    private fun toAgent(id: String) = rule.runOnUiThread { nav!!.openConversation(connection, id) }
    private fun toChannel(id: String) = rule.runOnUiThread { nav!!.openChannel(connection, id) }

    private fun waitFor(what: String, check: () -> Boolean) = try {
        rule.waitUntil(30_000) { rule.waitForIdle(); check() }
        println("ok  $what")
    } catch (e: Throwable) {
        throw AssertionError("$what; at ${nav?.currentBackStackEntry?.destination?.route}; shown: ${shown()}; posts: ${posts.takeLast(2)}", e)
    }
    private fun shown() = rule.onAllNodes(SemanticsMatcher("any") { true }, useUnmergedTree = true).fetchSemanticsNodes()
        .mapNotNull { node -> node.config.getOrElse(androidx.compose.ui.semantics.SemanticsProperties.Text) { emptyList() }.joinToString("").ifEmpty { null } }.joinToString(" | ").take(1_500)
    private fun nodes(matcher: SemanticsMatcher) = rule.onAllNodes(matcher, useUnmergedTree = true)
    private fun has(matcher: SemanticsMatcher) = nodes(matcher).fetchSemanticsNodes().isNotEmpty()
    private fun exists(tag: String) = has(hasTestTag(tag))
    private fun shows(text: String) = has(hasText(text, substring = true))
    private fun inList(text: String) = hasText(text, substring = true) and (hasAnyAncestor(hasTestTag(ConversationScreenTags.LIST) or hasTestTag(ChannelTags.TRANSCRIPT)))
    private fun tap(tag: String) = nodes(hasTestTag(tag)).onLast().performClick()
    private fun quoting(words: String) = hasTestTag(MessageEmbedTags.REPLY) and hasContentDescription(words, substring = true)

    private fun hold(text: String, vararg menu: String): String {
        waitFor("\"$text\" is there") { has(inList(text)) }
        nodes(inList(text)).onFirst().performTouchInput { longClick() }
        waitFor("its menu") { menu.any(::exists) }
        return menu.first(::exists)
    }
    private fun forward(text: String, to: ChatDestination) {
        tap(hold(text, ConversationScreenTags.MENU_FORWARD, ChannelTags.MENU_FORWARD))
        pick(to)
    }
    private fun pick(to: ChatDestination) {
        waitFor("the share sheet lists it") { exists(ChatPickerTags.chat(to)) }
        tap(ChatPickerTags.chat(to))
        waitFor("the bar over its composer") { exists(ChannelTags.FORWARDING) }
    }
    private fun send(words: String? = null) {
        val before = posts.size
        // The pages under this one stay composed: its field is the last.
        words?.let { nodes(hasSetTextAction()).onLast().performTextInput(it) }
        rule.waitForIdle()
        tap(ConversationComposerTags.PRIMARY)
        waitFor("it goes") { posts.size > before }
    }
    private val shots = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.also { it.mkdirs() }
    private fun shot(name: String) {
        val dir = shots ?: return
        repeat(20) { rule.waitForIdle(); Thread.sleep(40) }
        val bitmap = rule.onAllNodes(isRoot()).onFirst().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun forwardsFromATaskToAChannelToABotToADirectMessage() {
        val files = runBlocking { listOf(upload(e("CHANNEL"), "plan.txt", "text/plain", "Plan: Monday.".toByteArray()), upload(e("CHANNEL"), "sky.png", "image/png", picture())) }
        val dm = runBlocking {
            post(e("CHANNEL"), "Here are the plan and the sky.", more = ""","attachments":[${files.joinToString(",")}]""")
            tell(e("BOT_AGENT"), "Show me.\n#fake: call gen_ui {\"type\":\"card\",\"title\":\"Sales\",\"children\":[{\"type\":\"stat\",\"label\":\"Growth\",\"value\":\"5%\"}]}; say Sales are drawn above.")
            call("POST", "/v0/messaging/dms", """{"userIds":["${e("ALEX")}"]}""")["channel"]["id"].s!!.also { post(it, "Hello Alex.") }
        }
        open()
        toAgent(e("TASK_AGENT"))
        forward("Shall I plan the launch for Monday?", ChatDestination.Channel(e("CHANNEL")))
        send()
        waitFor("the server has the task's message") { runBlocking { inChannel(e("CHANNEL")) }.last().let { it["text"].s == "Shall I plan the launch for Monday?" && it["forwardedFrom"]["authorUserId"].s == e("KIRILL") } }
        waitFor("said to be forwarded") { exists(MessageEmbedTags.FORWARDED) && !exists(ChannelTags.FORWARDING) }
        shot("live-task-to-channel")

        forward("Here are the plan and the sky.", ChatDestination.Agent(e("BOT_AGENT")))
        send("What do you think?")
        waitFor("the bot has it with its files") {
            runBlocking { inAgent(e("BOT_AGENT")) }.any { m -> m["metadata"]["forwarded"]["text"].s == "Here are the plan and the sky." && m["content"]!!.jsonArray.count { it["type"].s in setOf("file", "image") } == 2 }
        }
        waitFor("drawn with its file, never the framing") { exists(MessageEmbedTags.ORIGINAL) && shows("plan.txt") && shows("What do you think?") && !shows("[Forwarded message") }
        shot("live-channel-to-bot")

        waitFor("the bot's card") { shows("Growth") }
        nodes(inList("Growth")).onFirst().performTouchInput { longClick() }
        waitFor("the card's menu") { exists(CardHoldTags.MENU) }
        tap(ConversationScreenTags.MENU_FORWARD)
        waitFor("the share sheet has the DM") { exists(ChatPickerTags.chat(ChatDestination.Channel(dm))) || exists(ChatPickerTags.chat(ChatDestination.Person(e("ALEX")))) }
        pick(if (exists(ChatPickerTags.chat(ChatDestination.Channel(dm)))) ChatDestination.Channel(dm) else ChatDestination.Person(e("ALEX")))
        send()
        waitFor("the DM has the bot's card") { runBlocking { inChannel(dm) }.last().let { m -> m["forwardedFrom"]["agent"]["name"].s == "Scout" && (m["embeds"] as? JsonArray).orEmpty().any { it["type"].s == "genui" } } }
        waitFor("and shows it") { exists(MessageEmbedTags.FORWARDED) && shows("Growth") }
        shot("live-bot-to-dm")
    }

    /** A swipe or the menu, on [text]; the server has the reply, and the app quotes it. */
    private fun reply(agent: String, text: String, words: String, answers: String, swipe: Boolean) {
        waitFor("\"$text\" is there") { has(inList(text)) }
        if (swipe) nodes(inList(text)).onFirst().performTouchInput { down(center); repeat(20) { moveBy(Offset(-4.dp.toPx(), 0f)) }; up() }
        else tap(hold(text, ConversationScreenTags.MENU_REPLY, ChannelTags.MENU_REPLY))
        waitFor("the reply bar") { exists(ChannelTags.REPLYING) }
        send(words)
        waitFor("the server has \"$words\" answering it") { runBlocking { inAgent(agent) }.any { m -> m["metadata"]["replyTo"]["messageId"].s == answers && m["content"]!!.jsonArray.last()["text"].s == words } }
        waitFor("quoted, never the framing") { has(quoting(text)) && has(inList(words)) && !shows("In reply to") && !exists(ChannelTags.REPLYING) }
    }

    private fun replies(name: String, agent: String, text: String, mine: String) {
        val all = runBlocking { inAgent(agent) }
        fun id(role: String, words: String) = all.last { it["role"].s == role && words in it["content"].toString() }["id"].s!!
        open()
        toAgent(agent)
        reply(agent, text, "Yes, $name", id("agent", text), swipe = true)
        reply(agent, mine, "I meant this, $name", id("user", mine), swipe = false)
        shot("live-reply-$name")
    }

    @Test fun repliesInATask() = replies("task", e("TASK_AGENT"), "Shall I plan the launch for Monday?", "Plan the launch.")
    @Test fun repliesInABotsChat() = replies("bot", e("BOT_AGENT"), "Hi, I am Scout.", "Hi Scout.")
    @Test fun repliesInAnAutomationsChat() = replies("automation", e("AUTOMATION_AGENT"), "The release is out.", "How is it going?")

    @Test fun aQuoteOpensAnOriginalThatIsNotLoaded() {
        val agent = runBlocking {
            val task = call("POST", "/v0/tasks", """{"name":"Long talk"}""")["task"]["agent"]["id"].s!!
            tell(task, "The very first words.")
            repeat(130) { tell(task, "Line $it") }
            waitIdle(task)
            val first = findFirst(task)
            tell(task, "Back to the start", ""","replyToId":"$first"""")
            waitIdle(task)
            assertFalse("not in the newest page", inAgent(task).any { it["id"].s == first })
            task to first
        }
        open()
        toAgent(agent.first)
        waitFor("the reply and its quote") { has(quoting("The very first words.")) }
        assertFalse(has(hasText("The very first words.") and hasAnyAncestor(hasTestTag(ConversationScreenTags.LIST))))
        nodes(quoting("The very first words.")).onLast().performClick()
        waitFor("the original is read and shown") { has(hasText("The very first words.") and hasAnyAncestor(hasTestTag(ConversationScreenTags.LIST))) }
        assertTrue(asked.toString(), asked.any { "around=${agent.second}" in it })
        shot("live-quote-opened")
    }
    private suspend fun waitIdle(agent: String) {
        repeat(300) {
            val runs = call("GET", "/v0/agents/$agent/messages?limit=100")["runs"]!!.jsonArray
            if (runs.isNotEmpty() && runs.last()["status"].s == "completed") return
            kotlinx.coroutines.delay(200)
        }
        throw AssertionError("the agent never rests")
    }
    private suspend fun findFirst(agent: String): String {
        var before: String? = null
        while (true) {
            val page = call("GET", "/v0/agents/$agent/messages?limit=100" + before?.let { "&before=$it" }.orEmpty())
            val all = page["runs"]!!.jsonArray.flatMap { it["messages"]!!.jsonArray }
            all.firstOrNull { it["role"].s == "user" && it["content"]!!.jsonArray.last()["text"].s == "The very first words." }?.let { return it["id"].s!! }
            before = page["runs"]!!.jsonArray.first()["id"].s
        }
    }

    @Test fun aReplyWhoseOriginalIsDeletedMeanwhileSaysSoAndGoesAgainWithoutIt() {
        val doomed = runBlocking { post(e("CHANNEL"), "I will be gone soon.", e("ALEX_TOKEN")) }
        open()
        toChannel(e("CHANNEL"))
        tap(hold("I will be gone soon.", ChannelTags.MENU_REPLY, ConversationScreenTags.MENU_REPLY))
        waitFor("the reply bar") { exists(ChannelTags.REPLYING) }
        meddle = { delete(doomed); null }
        send("Answering a ghost")
        assertEquals(doomed["id"].s, posts.last().second["replyToId"].s)
        waitFor("it says why") { shows("was deleted") }
        shot("live-refused-reply")
        send("A later one")
        waitFor("the later one goes out") { runBlocking { inChannel(e("CHANNEL")) }.any { it["text"].s == "A later one" } }
        again("Answering a ghost")
        waitFor("it goes out, answering nothing") { runBlocking { inChannel(e("CHANNEL")) }.any { it["text"].s == "Answering a ghost" && it["replyToId"].s == null } }
        assertNull(posts.last().second["replyToId"])
    }
    private suspend fun delete(message: JsonObject) = call("DELETE", "${channelPath(e("CHANNEL"))}/${message["id"].s}", token = e("ALEX_TOKEN"), headers = mapOf("If-Match" to "\"${message["version"].s}\""))
    private fun again(words: String) {
        val before = posts.size
        if (!exists(MessageTags.USER_RETRY)) hold(words, MessageTags.USER_RETRY)
        tap(MessageTags.USER_RETRY)
        waitFor("sent again") { posts.size > before }
    }

    @Test fun anAgentsRefusalOfAReplyIsSaidAndItGoesAgainWithoutIt() {
        open()
        toAgent(e("OTHER_AGENT"))
        tap(hold("Hello from the second task.", ConversationScreenTags.MENU_REPLY))
        waitFor("the reply bar") { exists(ChannelTags.REPLYING) }
        // Nobody can delete a message here: one of another chat is refused with the same `reply_deleted`.
        meddle = { sent -> JsonObject(sent + ("replyToId" to JsonPrimitive(e("TASK_MESSAGE")))) }
        send("Is it there?")
        waitFor("it says why") { shows("was deleted") }
        send("Never mind")
        waitFor("the later one goes out") { runBlocking { inAgent(e("OTHER_AGENT")) }.any { it["content"]!!.jsonArray.last()["text"].s == "Never mind" } }
        again("Is it there?")
        waitFor("it goes out, answering nothing") { runBlocking { inAgent(e("OTHER_AGENT")) }.any { it["content"]!!.jsonArray.last()["text"].s == "Is it there?" && it["metadata"]["replyTo"] == null } }
    }

    @Test fun aForwardWhoseOriginalIsGoneSaysWhichAndKeepsTheWords() {
        val doomed = runBlocking { post(e("CHANNEL"), "Forward me quickly.", e("ALEX_TOKEN")) }
        open()
        toChannel(e("CHANNEL"))
        forward("Forward me quickly.", ChatDestination.Agent(e("OTHER_AGENT")))
        meddle = { delete(doomed); null }
        send("See this")
        waitFor("deleted, it says") { shows("The message was deleted.") }
        waitFor("its words are back") { has(hasSetTextAction() and hasText("See this")) }
        assertFalse(exists(ChannelTags.FORWARDING))
        shot("live-refused-forward")
    }

    @Test fun aForwardOfWhatIsNotFoundSaysItMayBeEither() {
        open()
        toAgent(e("TASK_AGENT"))
        forward("Shall I plan the launch for Monday?", ChatDestination.Channel(e("CHANNEL")))
        meddle = { sent -> JsonObject(sent + ("forward" to JsonObject(sent["forward"]!!.jsonObject + ("messageId" to JsonPrimitive("t0000000000000000000nothere"))))) }
        send()
        waitFor("not found, it says") { shows("The message or destination chat is unavailable.") }
    }
}
