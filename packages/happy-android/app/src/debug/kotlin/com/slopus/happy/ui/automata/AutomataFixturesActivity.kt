package com.slopus.happy.ui.automata

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.automata.AutomataSource
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.ConversationSignal
import com.slopus.happy.conversation.TranscriptDisplay
import com.slopus.happy.ui.connection.AgentHomeActions
import com.slopus.happy.ui.connection.AgentHomeScreen
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow

/**
 * Debug builds only: automata over an in-memory Happy Cloud server
 * ([AutomataFixtures]), drawn by the real screens.
 *
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.automata.AutomataFixturesActivity --es automata.scene chat`
 *
 * Scenes (`automata.scene`):
 * - `list`: home, the automata listed after the bots;
 * - `chat` (default): Release Captain's chat, its replies signed, a form, and Thinking counting up;
 * - `canvas`: its canvas, everything fitted;
 * - `toggle`: the chat, switching to the canvas after `automata.delay` ms (default 2500), gliding to the
 *   form that waits; `automata.back` true switches back after as long again.
 * `automata.pending` false leaves no reply pending (no Thinking).
 */
class AutomataFixturesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val scene = intent.getStringExtra(SCENE) ?: "chat"
        val pending = intent.getBooleanExtra(PENDING, true)
        val wait = intent.getLongExtra(DELAY, 2_500)
        val back = intent.getBooleanExtra(BACK, false)
        val now = System.currentTimeMillis()
        val automata = AutomataSource(AutomataFixtures.Backend(now, pending), null, lifecycleScope).also { it.refresh() }
        val conversation = Conversation(
            api = ConversationApi(AutomataFixtures.chat(now)),
            signals = MutableSharedFlow<ConversationSignal>(),
            scope = lifecycleScope,
            agentId = AutomataFixtures.CAPTAIN_AGENT,
            knownTitle = "Release Captain",
            initialDisplay = TranscriptDisplay.AutomatonReplies,
        )
        conversation.start()
        setContent {
            HappyTheme {
                ProvideWindowLayout {
                    val list by automata.list.collectAsState()
                    if (scene == "list") {
                        val feed = remember(list) { AgentFeed.derive(AutomataFixtures.catalog(), automata = list.live) }
                        AgentHomeScreen("Acme", feed, AgentLinkStatus.Connected, ACCOUNTS, AgentHomeActions({}, {}, {}, {}, {}, {}))
                        return@ProvideWindowLayout
                    }
                    val state by conversation.state.collectAsState()
                    val automaton = list.byAgent(AutomataFixtures.CAPTAIN_AGENT)
                    LaunchedEffect(automaton?.replyPendingSince) { conversation.setReplyPending(automaton?.replyPendingSince) }
                    val source = remember { automata.canvas(AutomataFixtures.CAPTAIN).also { it.refresh() } }
                    val view = remember { CanvasView() }
                    var shown by remember { mutableStateOf(scene == "canvas") }
                    val actions = remember { CanvasActions(onMessage = { words -> conversation.send(words) }) }
                    val pane = automaton?.let { AutomatonPane(it, source, view, shown, { canvas -> shown = canvas }, actions) }
                    if (scene == "toggle" && pane != null) LaunchedEffect(Unit) {
                        delay(wait)
                        pane.show(true)
                        if (back) {
                            delay(wait)
                            shown = false
                        }
                    }
                    ConversationScreen(state, remember { ConversationScreenActions(onSend = { words, _ -> conversation.send(words) }) }, automaton = pane)
                }
            }
        }
    }

    private companion object {
        const val SCENE = "automata.scene"
        const val PENDING = "automata.pending"
        const val DELAY = "automata.delay"
        const val BACK = "automata.back"
        val ACCOUNTS = AccountMenu(listOf(AccountMenuEntry("cloud", "Acme", agent = true, active = true)))
    }
}
