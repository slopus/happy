package com.slopus.happy.ui.genui

import android.os.Bundle
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.layout.LazyLayoutCacheWindow
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.Presentation
import com.slopus.happy.conversation.ToolUse
import com.slopus.happy.genui.GenUi
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.conversation.ConversationRowActions
import com.slopus.happy.ui.conversation.ConversationRowView
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference

/**
 * Debug builds only: a transcript of [ROWS] rows, each an answer and a Gen
 * UI tool result, drawn by the chat's own [ConversationRowView] from every
 * bundled fixture. For scrolling and frame timing on a device; `message`
 * and `open` are only logged (tag `GenUiChatGym`).
 * ```
 * adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.genui.GenUiChatGymActivity [-e genui.theme dark] [--ez genui.plain true] [--ef genui.window 1]
 * ```
 * `genui.plain` draws the same rows with each result as an artifact's card
 * and its document's fallback as the answer's words: the control for timing.
 */
@OptIn(ExperimentalFoundationApi::class)
class GenUiChatGymActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val dark = intent.getStringExtra("genui.theme") == "dark"
        val fixtures = assets.list("genui/fixtures").orEmpty().map { it.removeSuffix(".json") }.sorted()
        // Nothing a block draws asks the computer for anything.
        val computer = object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse =
                TransportResponse(404, body = "{}".toByteArray())

            override suspend fun close() {}
        }
        val client = AgentClient(computer, "gym")
        val plain = intent.getBooleanExtra("genui.plain", false)
        val window = intent.getFloatExtra("genui.window", 0f)
        val documents = fixtures.associateWith { name -> GenUi.parse(assets.open("genui/fixtures/$name.json").bufferedReader().use { it.readText() }) }
        val rows = (0 until ROWS).flatMap { i ->
            val fixture = fixtures[i % fixtures.size]
            val document = documents.getValue(fixture)
            val words = "Here is $fixture, take $i." + if (plain) "\n\n" + document.fallback.orEmpty() else ""
            val result = if (plain) {
                ConversationRow.Artifact("a$i", fixture, fixture, "gen_ui", 1, "latest", ToolUse("create_artifact", "completed", Presentation.Artifact(fixture, "gen_ui", fixture, 1, "latest")))
            } else {
                ConversationRow.GenUi("a$i", document, ToolUse("gen_ui", "completed", Presentation.GenUi(null)))
            }
            listOf(ConversationRow.Text("t$i", words, parseMarkdown(words)), result)
        }
        setContent {
            HappyTheme(if (dark) ThemePreference.Dark else ThemePreference.Light) {
                val actions = remember {
                    ConversationRowActions(
                        MessageCallbacks(),
                        onRetryFailure = {},
                        loadMedia = { ByteArray(0) },
                        onOpenArtifact = { Log.i("GenUiChatGym", "open artifact ${it.artifactId}") },
                        genUi = GenUiInline(client, "gym", onMessage = { Log.i("GenUiChatGym", "message $it") }, onOpenWeb = { Log.i("GenUiChatGym", "open $it") }),
                    )
                }
                val bubble = userMessageBubblePalette(null, dark)
                // `genui.window`: rows composed ahead of the viewport (and kept behind it), as fractions of it.
                val state = if (window > 0f) rememberLazyListState(LazyLayoutCacheWindow(aheadFraction = window, behindFraction = window / 2)) else rememberLazyListState()
                LazyColumn(
                    state = state,
                    modifier = Modifier.fillMaxSize().background(HappyTheme.colors.surface).windowInsetsPadding(WindowInsets.safeDrawing).testTag("genui.chat"),
                ) {
                    items(rows, key = { it.key }) { row -> ConversationRowView(row, bubble, actions) }
                }
            }
        }
    }

    private companion object {
        const val ROWS = 100
    }
}
