package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatAnswer
import com.slopus.happy.connection.ChatMessage
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatOutcome
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.OnboardingChat
import com.slopus.happy.connection.OnboardingChatApi
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatSetup
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.connection.chatItems
import com.slopus.happy.connection.setupUi
import com.slopus.happy.connection.onboardingChat
import com.slopus.happy.genui.Action
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.ToolUse
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.genui.GenUiInline
import com.slopus.happy.genui.GenUi
import com.slopus.happy.genui.connectionStack
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.onboarding.CloudOnboarding
import com.slopus.happy.onboarding.Event
import com.slopus.happy.onboarding.OnboardingFlow
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.Top
import com.slopus.happy.onboarding.step
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.conversation.ConversationComposerTags
import com.slopus.happy.ui.conversation.ConversationScreenTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class InterviewTest {
    @get:Rule val rule = createComposeRule()
    private val golden = File("src/debug/assets/genui/fixtures/21-connections.json").readText()
    private val connections = connectionStack(Json.parseToJsonElement(golden).jsonObject)!!
    private val hello = ChatItem("a", ChatRole.Agent, "Welcome to **Happy**. What would you like to build?", null, "")
    private val lastReply = "Let’s set up **Garden Planner**.\n\n- Connect your repository\n- Choose an AI account"
    private val ready = OnboardingChatState(items = listOf(hello), status = ChatStatus.Completable, setupUi = connections)
    private val asking = OnboardingChatState(items = listOf(hello), status = ChatStatus.Waiting, input = ChatInput.Text(null), awaiting = "a")

    private fun shot(name: String) {
        val directory = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        directory.mkdirs()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(directory, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun sharedComposerSendsThenOffersActionsAndHistoryIsReadOnly() {
        var state by mutableStateOf(asking)
        var chosen: ChatSetup? = null
        var answer = ""
        rule.setHappyContent {
            OnboardingChatScreen(state, onSend = { _, text -> answer = text; true }, onComplete = { _, target -> chosen = target }, onRetry = {}, onBack = {}, history = state.status == ChatStatus.Completed)
        }
        rule.node(ConversationScreenTags.LIST).assertIsDisplayed()
        rule.node(ConversationComposerTags.ATTACH).assertDoesNotExist()
        rule.onAllNodesWithTag("happy-team-face", useUnmergedTree = true).assertCountEquals(2)
        rule.onNodeWithText("Happy’s team", substring = true).assertDoesNotExist()
        shot("android-chat")
        rule.node(ConversationComposerTags.INPUT).performTextInput("A garden planner")
        rule.node(ConversationComposerTags.PRIMARY).performClick()
        rule.runOnIdle {
            assertEquals("A garden planner", answer)
            state = ready.copy(items = listOf(hello, ChatItem("b", ChatRole.User, answer, null, ""), hello.copy(id = "c", text = lastReply)))
        }
        rule.node("chat.setup.github").assertIsDisplayed().performClick()
        rule.runOnIdle { assertEquals(ChatSetup.GitHub, chosen) }
        rule.node("chat.setup.inference").assertDoesNotExist()
        rule.node("onboarding-chat-complete").performClick()
        shot("android-actions")
        rule.runOnIdle { assertNull(chosen); state = state.copy(status = ChatStatus.Completed) }
        rule.node("chat.setup.github").assertDoesNotExist()
        rule.node("onboarding-chat-complete").assertDoesNotExist()
        rule.node(ConversationComposerTags.INPUT).assertDoesNotExist()
        rule.node(ConversationScreenTags.LIST).assertIsDisplayed()
        rule.onAllNodesWithTag("happy-team-face", useUnmergedTree = true).assertCountEquals(3)
        rule.onNodeWithText("Happy’s team", substring = true).assertDoesNotExist()
        shot("android-history")
    }

    @Test @Config(qualifiers = "w360dp-h640dp-night-xhdpi")
    fun shortDarkPhoneKeepsCompleteUnderTheSuggestion() {
        rule.setHappyContent(dark = true) { OnboardingChatScreen(ready, onRetry = {}, onBack = {}) }
        val last = rule.node("chat.setup.github").assertIsDisplayed().bounds
        assertTrue(last.bottom <= rule.node("onboarding-chat-complete").assertIsDisplayed().bounds.top)
        shot("android-actions-small")
    }

    @Test fun accountChatSendsAnswersThenCompletesTheNamedServerWithOneTypedAction() {
        val temporary = CloudServer("temporary", "new-workspace", "")
        val messages = mutableListOf<Pair<String, ChatMessage>>()
        val finishes = mutableListOf<String>()
        val api = object : OnboardingChatApi {
            override suspend fun create() = temporary
            override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat {
                if (after != null) kotlinx.coroutines.awaitCancellation()
                return OnboardingChat(ChatStatus.Waiting, listOf(hello), ChatInput.Text(null), temporary, "cursor", "a")
            }
            override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
                messages.add(replyTo to message)
                val words = ChatItem("b", ChatRole.User, "A garden", null, "")
                val size = hello.copy(id = "c", text = "How many people?")
                val choice = words.copy(id = "d", text = "Solo", optionId = "one")
                val next = if (replyTo == "a") {
                    OnboardingChat(ChatStatus.Waiting, listOf(hello, words, size), ChatInput.Options(listOf(ChatOption("one", "Solo"))), temporary, "next", "c")
                } else {
                    OnboardingChat(ChatStatus.Completable, listOf(hello, words, size, choice, hello.copy(id = "e", text = "Ready!")),
                        ChatInput.None, temporary, "final", setupUi = connections)
                }
                return ChatAnswer(next, ChatOutcome.Accepted(if (replyTo == "a") words else choice))
            }
            override suspend fun complete(server: String): CloudServer {
                finishes.add(server)
                return temporary.copy(name = "garden")
            }
        }
        var chosen: Pair<CloudServer, ChatSetup?>? = null
        rule.setHappyContent { OnboardingChatPage({}, api, temporary, { server, setup -> chosen = server to setup }, {}, false) }
        rule.node(ConversationComposerTags.INPUT).performTextInput("A garden")
        rule.node(ConversationComposerTags.PRIMARY).performClick()
        rule.onNodeWithText("Solo").performClick()
        rule.node("chat.setup.github").performClick()
        rule.runOnIdle {
            assertEquals(listOf("a" to ChatMessage.Text("A garden"), "c" to ChatMessage.Option("one")), messages)
            assertEquals(listOf(temporary.id), finishes)
            assertEquals(temporary.copy(name = "garden") to ChatSetup.GitHub, chosen)
        }
    }

    @Test fun liveCompletedElsewhereCanResumeWithoutReplayingSuggestions() {
        var completed = false
        rule.setHappyContent {
            OnboardingChatScreen(ready.copy(status = ChatStatus.Completed), onComplete = { _, action -> completed = action == null }, onRetry = {}, onBack = {})
        }
        rule.node("chat.setup.github").assertDoesNotExist()
        rule.node("onboarding-chat-complete").performClick()
        rule.runOnIdle { assertTrue(completed) }
    }

    private fun sample(name: String) = File("../../happy-ios/Tests/HappyCoreTests/Fixtures/GenUI/interview-$name.json").readText()
    private fun parseSample(text: String) = onboardingChat(Json.parseToJsonElement(text).jsonObject, CloudServer("tap", "new-workspace", ""))

    @Test fun serverAvatarDefaultsAndHappyOpening() {
        fun first(avatar: String) = parseSample(sample("q1").replaceFirst("{", """{"avatar":"$avatar","text_reply_to":"0","""))
        assertEquals(ChatAvatar.Founder, parseSample(sample("q1")).avatar)
        assertEquals(ChatAvatar.Founder, first("unknown").avatar)
        val question = first("happy")
        assertEquals(ChatAvatar.Happy, question.avatar)
        val completed = Json.parseToJsonElement("""{"gates":[],"interview":{"completed":true,"avatar":"happy"}}""").jsonObject
        assertEquals(ChatAvatar.Happy, CloudOnboarding.parse(completed).interviewAvatar)
        val state = OnboardingChatState(items = question.items, status = question.status, avatar = question.avatar,
            awaiting = question.awaiting, input = question.input, questionUi = question.questionUi, textReplyTo = question.textReplyTo)
        rule.setHappyContent { OnboardingChatScreen(state, onRetry = {}, onBack = {}) }
        rule.onAllNodesWithTag("happy-team-face", useUnmergedTree = true).assertCountEquals(2)
        rule.node("genui").assertIsDisplayed()
        shot("android-happy-avatar")
    }

    @Test fun tapQuestions() = tapThrough(false)
    @Test fun freeFormReplies() = tapThrough(false, typed = true)

    /** A compact phone with only the space above the keyboard available. */
    @Test @Config(qualifiers = "w360dp-h640dp-night-xhdpi")
    fun scrollToEveryChoiceWithTheComposerFocused() {
        val question = parseSample(sample("q1").replaceFirst("{", """{"text_reply_to":"0","""))
        val offer = parseSample(sample("ready"))
        var state by mutableStateOf(OnboardingChatState(items = question.items, status = question.status,
            awaiting = question.awaiting, input = question.input, questionUi = question.questionUi, textReplyTo = question.textReplyTo))
        rule.setHappyContent(dark = true) {
            Box(Modifier.height(348.dp)) { OnboardingChatScreen(state, onRetry = {}, onBack = {}) }
        }
        rule.node(ConversationComposerTags.INPUT).performTextInput("A draft")
        rule.onNodeWithText("Just looking around").assertIsDisplayed()
        // Start inside the scrollable area, clear of the overlaid header and dock.
        repeat(2) { rule.node(ConversationScreenTags.LIST).performTouchInput { swipe(center, bottomCenter, 180) } }
        shot("android-compact-scrolled")
        rule.onNodeWithText("Build an app").assertIsDisplayed()
        repeat(2) { rule.node(ConversationScreenTags.LIST).performTouchInput { swipe(center, topCenter, 180) } }
        rule.runOnIdle { state = ready.copy(items = offer.items, setupUi = offer.setupUi, textReplyTo = "4") }
        rule.node(ConversationComposerTags.INPUT).performTextInput("Can it work offline?")
        rule.node("chat.setup.chatgpt").assertIsDisplayed()
        val skip = rule.node("onboarding-chat-complete").assertIsDisplayed()
        assertTrue(skip.bounds.bottom <= rule.node(ConversationComposerTags.INPUT).bounds.top)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-night-xhdpi")
    fun freeFormRepliesCompact() = tapThrough(true, typed = true)

    @Test fun legacyAndStaleTextAnchorsAreReadOnly() {
        assertNull(ready.composerReplyTo)
        val first = parseSample(sample("q1"))
        val options = OnboardingChatState(items = first.items, status = first.status, input = first.input, awaiting = first.awaiting)
        assertNull(options.composerReplyTo)
        assertNull(options.copy(textReplyTo = "2").composerReplyTo)
        assertEquals("0", options.copy(textReplyTo = "0").composerReplyTo)
        assertEquals("a", asking.composerReplyTo)
        assertNull(ready.copy(textReplyTo = "b").composerReplyTo)
        assertNull(ready.copy(textReplyTo = "a", status = ChatStatus.Completed).composerReplyTo)
        assertNull(ready.copy(textReplyTo = "a", completing = true).composerReplyTo)
        assertNull(ready.copy(textReplyTo = "a", items = listOf(hello.copy(role = ChatRole.User))).composerReplyTo)
    }

    @Test @Config(qualifiers = "w360dp-h640dp-night-xhdpi")
    fun tapQuestionsCompact() = tapThrough(true)

    private fun tapThrough(small: Boolean, typed: Boolean = false) {
        fun page(name: String, anchor: String) = parseSample(sample(name).replaceFirst("{", """{"text_reply_to":"$anchor","""))
        val first = page("q1", "0")
        val next = page("q2", "2")
        val ready = page("ready", "4")
        val draft = "I want to build a garden planner"
        val followUp = "Can it work offline?"
        val follow = kotlinx.coroutines.CompletableDeferred<Unit>()
        var finishes = 0
        val calls = mutableListOf<Pair<String, ChatMessage>>()
        val oldPoll = kotlinx.coroutines.CompletableDeferred<Unit>()
        val deliver = kotlinx.coroutines.CompletableDeferred<Unit>()
        val api = object : OnboardingChatApi {
            override suspend fun create() = first.server
            override suspend fun read(server: String, after: String?, wait: Int): OnboardingChat = when (after) {
                null -> first
                first.cursor -> kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable) { oldPoll.await(); first }
                "1.2" -> ready.copy(items = listOf(hello.copy(id = "2", text = "Happy can use ChatGPT to build a garden planner that shows which plants need water today.")), textReplyTo = "2", cursor = "2.3")
                "3.4" -> ready.copy(items = ready.items.takeLast(1))
                else -> kotlinx.coroutines.awaitCancellation()
            }
            override suspend fun send(server: String, replyTo: String, message: ChatMessage): ChatAnswer {
                calls.add(replyTo to message)
                if (replyTo == "0") {
                    deliver.await()
                    val sent = if (typed) next.items[1].copy(text = draft, optionId = null) else next.items[1]
                    val response = if (typed) OnboardingChat(ChatStatus.Working, listOf(sent), ChatInput.None, first.server, "1.2")
                        else next.copy(items = listOf(sent, next.items[2]))
                    return ChatAnswer(response, ChatOutcome.Accepted(sent))
                }
                if (typed && replyTo == "2") {
                    follow.await()
                    val sent = ChatItem("3", ChatRole.User, followUp, null, "2026-12-17T18:00:05Z")
                    val reply = hello.copy(id = "4", text = "Yes. A garden planner can save your notes on your phone and sync them when you reconnect.")
                    return ChatAnswer(ready.copy(items = listOf(sent, reply), textReplyTo = "4", cursor = "4.5"), ChatOutcome.Accepted(sent))
                }
                return ChatAnswer(OnboardingChat(ChatStatus.Working, listOf(ready.items[3]), ChatInput.None, first.server, "3.4"), ChatOutcome.Accepted(ready.items[3]))
            }
            override suspend fun complete(server: String): CloudServer { finishes++; return first.server.copy(name = "garden") }
        }
        val saved = object : PendingAnswers {
            override fun load(server: String): PendingChatMessage? = null
            override fun save(server: String, pending: PendingChatMessage) {}
            override fun clear(server: String) {}
        }
        val model = OnboardingChatModel(api, "tap", saved)
        var choice: ChatSetup? = null
        val prefix = (if (small) "android-compact" else "android") + (if (typed) "-reply" else "-tap")
        rule.setHappyContent(dark = small) {
            val state by model.state.collectAsState()
            OnboardingChatScreen(state, onSend = model::send, onPick = model::pick, onComplete = { offer, action -> model.complete(offer, action) { _, chosen -> choice = chosen } }, onRetry = {}, onBack = {})
        }
        rule.runOnIdle { model.show() }
        rule.node("genui").assertIsDisplayed()
        val editor = rule.node(ConversationComposerTags.INPUT).assertIsDisplayed()
        val last = rule.onNodeWithText("Just looking around").assertIsDisplayed()
        assertTrue(last.bounds.bottom <= editor.bounds.top)
        shot("$prefix-1")
        if (typed) {
            editor.performTextInput(draft)
            shot("$prefix-2")
            rule.node(ConversationComposerTags.PRIMARY).performClick()
        } else rule.onNodeWithText("Build an app").performClick()
        rule.node("genui").assertDoesNotExist()
        rule.runOnIdle {
            model.pick("0", ChatOption("mobile", "Code from my phone"))
            assertEquals(1, calls.size)
            deliver.complete(Unit)
        }
        if (typed) {
            rule.onNodeWithText("How far along are you?").assertDoesNotExist()
            rule.onNodeWithText("plants need water", substring = true).assertIsDisplayed()
        } else rule.onNodeWithText("Just an idea").assertIsDisplayed()
        rule.runOnIdle { oldPoll.complete(Unit) }
        rule.runOnIdle {
            assertEquals("2", model.state.value.composerReplyTo)
            model.pick("0", ChatOption("idea", "Just an idea"))
            assertFalse(model.send("0", "stale"))
            assertEquals(1, calls.size)
        }
        rule.node(ConversationComposerTags.INPUT).assertIsDisplayed()
        if (!typed) {
            shot("$prefix-2")
            rule.onNodeWithText("Just an idea").performClick()
        }
        rule.node("chat.setup.chatgpt").assertIsDisplayed()
        rule.onNodeWithText("Skip for now").assertIsDisplayed()
        rule.node(ConversationComposerTags.INPUT).assertIsDisplayed()
        shot("$prefix-3")
        if (typed) {
            rule.node(ConversationComposerTags.INPUT).performTextInput(followUp)
            rule.node(ConversationComposerTags.PRIMARY).performClick()
            rule.node("chat.setup.chatgpt").assertDoesNotExist()
            rule.node("onboarding-chat-complete").assertDoesNotExist()
            rule.runOnIdle {
                assertFalse(model.send("2", "duplicate"))
                model.complete("2", null) { _, _ -> error("skip during send") }
                assertEquals(0, finishes)
                follow.complete(Unit)
            }
            rule.node("chat.setup.chatgpt").assertIsDisplayed()
            rule.runOnIdle {
                assertEquals("4", model.state.value.composerReplyTo)
                assertFalse(model.send("2", "old question"))
                model.complete("2", null) { _, _ -> error("stale skip") }
                assertEquals(0, finishes)
            }
            shot("$prefix-4")
        }
        rule.node("chat.setup.chatgpt").performClick()
        rule.runOnIdle {
            assertEquals(ChatSetup.ChatGPT, choice)
            assertEquals(1, finishes)
            assertFalse(model.send("4", "after complete"))
            val expected = if (typed) listOf("0" to ChatMessage.Text(draft), "2" to ChatMessage.Text(followUp))
                else listOf("0" to ChatMessage.Option("build"), "2" to ChatMessage.Option("idea"))
            assertEquals(expected, calls)
            model.hide()
        }
    }

    @Test fun malformedQuestionUsesOnlyTheOrdinaryOptionList() {
        val example = sample("q1")
        for (bad in listOf(example.replace("question_ui", "ignored"), example.replace("\"message\"", "\"open\""),
            example.replace("\"message\"", "\"message\", \"extra\":true"), example.replace("\"type\": \"icon\"", "\"type\": \"image\""),
            example.replaceFirst("Build an app", "Mismatch"), example.replace("choices.3\",", "choices.0\","), example.replace("waiting", "working"))) {
            assertNull(parseSample(bad).questionUi)
        }
        val duplicate = parseSample(example.replace("Code from my phone", "Build an app")).questionUi!!
        assertEquals("mobile", duplicate.option("choices.1", Action.Message("Build an app"))?.id)
        assertNull(duplicate.option("choices.1", Action.Message("wrong")))
        assertNull(duplicate.option("choices.1", Action.Open("happy://settings")))
        val invalid = parseSample(example.replace("question_ui", "ignored"))
        var picked: String? = null
        rule.setHappyContent { OnboardingChatScreen(OnboardingChatState(items = invalid.items, status = invalid.status, input = invalid.input, awaiting = invalid.awaiting),
            onPick = { _, row -> picked = row.id }, onRetry = {}, onBack = {}) }
        rule.node("genui").assertDoesNotExist()
        rule.onNodeWithText("Build an app").performClick()
        rule.runOnIdle { assertEquals("build", picked) }
    }

    @Test fun wireDoesNotGrantActionsToTextOptionsOrUnknownKeys() {
        fun body(status: String, doc: String = golden) = Json.parseToJsonElement("""{"status":"$status","setup_ui":$doc,
            "items":[{"id":"one","role":"agent","text":"[open](happy://settings)"},{"id":"one","role":"agent","text":"duplicate"}]}""").jsonObject
        assertEquals(connections, setupUi(body("completable")))
        assertNull(setupUi(body("waiting")))
        assertNull(setupUi(body("completable", golden.replace("connect_github", "connect_inference"))))
        assertNull(setupUi(body("completable", golden.replace("happy://settings/providers/add", "https://example.com"))))
        assertNull(setupUi(body("completable", golden.replace("\"id\": \"github\"", "\"id\": \"github\", \"extra\": true"))))
        assertNull(setupUi(body("completable", golden.replace("\"type\": \"open\"", "\"type\": \"open\", \"extra\": true"))))
        assertEquals(connections, setupUi(body("completable", golden.replace("Connect GitHub", "Untrusted text"))))
        assertNull(setupUi(body("completable", golden.replace("\"press\"", "\"image\""))))
        assertFalse(connections.elements.containsKey("connection.label"))
        val row = ready.copy(items = chatItems(body("completable"))).rows().single() as ConversationRow.Text
        val span = (row.blocks.single() as MarkdownBlock.Text).content.single()
        assertNull(span.url)
        assertEquals("open", span.text)
        assertFalse(CloudOnboarding.parse(Json.parseToJsonElement("""{"gates":[]}""").jsonObject).hasInterview)
        assertTrue(CloudOnboarding.parse(Json.parseToJsonElement("""{"gates":[],"interview":{"completed":true}}""").jsonObject).hasInterview)
    }

    @Test fun ordinaryChatRendersTheSameCardsAndUsesItsOwnNavigation() {
        val server = object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory) =
                TransportResponse(200, body = """{"ready":true,"capabilities":{"artifactActionResults":true}}""".toByteArray())
            override suspend fun close() {}
        }
        val opened = mutableListOf<String>()
        val inline = GenUiInline(AgentClient(server, "fixture"), "test", onMessage = {}, onOpenWeb = {},
            plugins = kotlinx.coroutines.flow.MutableStateFlow(true), onOpenPlugin = { id, _ -> opened.add(id) },
            opensLink = { true }, onOpenLink = { opened.add(it) })
        val rows = ready.copy(items = listOf(hello, ChatItem("b", ChatRole.User, "A garden planner", null, ""), hello.copy(id = "c", text = lastReply))).rows()
        val card = ConversationRow.GenUi("connections", GenUi.parse(golden), ToolUse("gen_ui", "completed"))
        val chatGPT = ConversationRow.GenUi("chatgpt", GenUi.parse(File("src/debug/assets/genui/fixtures/22-chatgpt.json").readText()), ToolUse("gen_ui", "completed"))
        var showCards by mutableStateOf(false)
        var showChatGPT by mutableStateOf(false)
        rule.setHappyContent {
            ConversationScreen(ConversationState(created = true, loaded = true, knownTitle = "Happy Team",
                rows = if (showChatGPT) listOf(chatGPT) + rows else if (showCards) listOf(card) + rows else rows.takeLast(1)), ConversationScreenActions(genUi = inline))
        }
        rule.node(ConversationComposerTags.INPUT).assertIsDisplayed()
        shot("android-regular")
        rule.runOnIdle { showCards = true }
        rule.node("chat.setup.github").assertIsDisplayed()
        shot("android-regular-cards")
        rule.node("chat.setup.github").performClick()
        rule.node("chat.setup.inference").performClick()
        rule.runOnIdle { assertEquals(listOf("github", "happy://settings/providers/add"), opened); showChatGPT = true }
        rule.node("chat.setup.chatgpt").assertIsDisplayed()
        shot("android-regular-chatgpt")
        rule.node("chat.setup.chatgpt").performClick()
        rule.runOnIdle { assertEquals("happy://settings/providers/add/openai", opened.last()) }
    }

    @Test fun suggestionKeepsProfileAndRemainingRequiredGates() {
        val profile = OnboardingGate("profile", requirement = OnboardingGate.Requirement.Required, kind = OnboardingGate.Kind.Profile)
        val ai = OnboardingGate("inference", requirement = OnboardingGate.Requirement.Required, kind = OnboardingGate.Kind.Inference(emptyList(), false))
        val github = OnboardingGate("plugins", kind = OnboardingGate.Kind.Plugins(emptyList(), emptyList()))
        fun open(vararg gates: OnboardingGate): OnboardingFlow {
            val opened = step(OnboardingFlow(), Event.Opened(joined = true, setup = ChatSetup.GitHub)).flow
            val read = step(opened, Event.Read(CloudOnboarding(false, gates = gates.toList()))).flow
            return step(read, Event.Shown(Top.Home)).flow
        }
        val joined = step(OnboardingFlow(), Event.Opened(joined = true, setup = ChatSetup.ChatGPT)).flow
        val read = step(joined, Event.Read(CloudOnboarding(false, gates = listOf(profile, github, ai)))).flow
        val start = step(read, Event.Shown(Top.Home)).flow
        assertFalse(start.connectChatGPT)
        val offered = step(start, Event.Leave("profile")).flow
        assertTrue(offered.connectChatGPT)
        assertEquals("inference", offered.pinned)
        assertEquals("plugins", step(offered, Event.Leave("inference")).flow.pinned)
        val profileFirst = open(profile, ai, github)
        assertEquals("profile", profileFirst.pinned)
        val plugins = step(profileFirst, Event.Leave("profile")).flow
        assertEquals("plugins", plugins.pinned)
        assertEquals("inference", step(plugins, Event.Leave("plugins")).flow.pinned)
        assertEquals("inference", open(ai, github.copy(status = OnboardingGate.Status.Done)).pinned)
        assertEquals("inference", open(ai, github.copy(canComplete = false)).pinned)
    }
}
