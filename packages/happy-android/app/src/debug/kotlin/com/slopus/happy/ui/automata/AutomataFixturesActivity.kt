package com.slopus.happy.ui.automata

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.automata.AutomatonCanvasSource
import com.slopus.happy.automata.AutomatonLookup
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.ConversationSignal
import com.slopus.happy.conversation.TranscriptDisplay
import com.slopus.happy.shares.AutomatonInfo
import com.slopus.happy.shares.SharesStore
import com.slopus.happy.ui.automations.AutomationsScreen
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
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
 * - `automations`: the Automations page; Release Captain opens its chat, and Back returns;
 * - `chat` (default): Release Captain's chat, its replies signed, a form, and Thinking counting up;
 * - `canvas`: its canvas, everything fitted;
 * - `toggle`: the chat, switching to the canvas after `automata.delay` ms (default 2500), gliding to the
 *   form that waits; `automata.back` true switches back after as long again;
 * - `agent`: the same transcript as an ordinary agent's, whole.
 * `automata.forward` true: Grace's sticker waits over the composer to be forwarded; `automata.bubbles` true: Always use bubbles.
 * `automata.stickers` true: the reader's sticker and two forwarded ones are there; `automata.offered` false: the server's stickers turned off;
 * `automata.switched` ms: its owners turn them all off that many in, on again after as long, and so on.
 * `automata.pending` false leaves no reply pending (no Thinking). `automata.cold` ms reads the automata that
 * late, so the chat opens before it is known whose it is.
 */
class AutomataFixturesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val scene = intent.getStringExtra(SCENE) ?: "chat"
        val cold = intent.getLongExtra(COLD, 0)
        val now = System.currentTimeMillis()
        val automata = AutomataFixtures.automata(now, intent.getBooleanExtra(PENDING, true))
        val source = AutomatonCanvasSource(AutomataFixtures.CAPTAIN, AutomataFixtures.Backend(now), null, lifecycleScope)
        val conversation = Conversation(
            api = ConversationApi(AutomataFixtures.chat(now, intent.getBooleanExtra(STICKERS, false))),
            signals = MutableSharedFlow<ConversationSignal>(),
            scope = lifecycleScope,
            agentId = AutomataFixtures.CAPTAIN_AGENT,
            knownTitle = "Release Captain",
        )
        conversation.start()
        setContent {
            HappyTheme {
                ProvideWindowLayout {
                    var shares by remember { mutableStateOf(SharesStore.State()) }
                    LaunchedEffect(Unit) {
                        delay(cold)
                        val seen = automata.takeIf { scene != "agent" }.orEmpty()
                        shares = SharesStore.State(automata = seen.associateBy { it.agentId!! }, listed = seen, automataAnswered = 1)
                    }
                    var open by remember { mutableStateOf(scene != "automations") }
                    if (!open) {
                        AutomationsScreen(shares.listed, onBack = ::finish, onOpen = { if (it == AutomataFixtures.CAPTAIN_AGENT) open = true })
                    } else {
                        BackHandler(scene == "automations") { open = false }
                        val available = com.slopus.happy.ui.stickers.StickerFixtures.switched(intent.getLongExtra(SWITCHED, 0))
                        val stickers = remember { com.slopus.happy.ui.stickers.StickerFixtures.ui(this, onSend = { conversation.sendSticker(it) }, available = { available.value }) }
                        androidx.compose.runtime.CompositionLocalProvider(
                            com.slopus.happy.ui.stickers.LocalStickers provides stickers.takeIf { intent.getBooleanExtra(OFFERED, true) },
                            com.slopus.happy.ui.stickers.LocalStickerArt provides stickers.art,
                        ) { Chat(conversation, source, shares, scene, onBack = { if (scene == "automations") open = false else finish() }) }
                    }
                }
            }
        }
    }

    @Composable
    private fun Chat(conversation: Conversation, source: AutomatonCanvasSource, shares: SharesStore.State, scene: String, onBack: () -> Unit) {
        val state by conversation.state.collectAsState()
        val lookup = AutomatonLookup.of(conversation.agentId, cloud = true, served = true, shares, AgentCatalog(), asked = 1)
        val automaton: AutomatonInfo? = (lookup as? AutomatonLookup.Found)?.automaton
        val deciding = AutomatonChat.deciding(lookup, state.display)
        if (automaton != null) LaunchedEffect(automaton) {
            conversation.setDisplay(TranscriptDisplay.AutomatonReplies)
            conversation.setReplyPending(automaton.replyPendingSince, automaton.version)
        }
        LaunchedEffect(source) { source.follow() }
        val scope = rememberCoroutineScope()
        val view = remember { CanvasView(scope) }
        var shown by remember { mutableStateOf(scene == "canvas") }
        val actions = remember { CanvasActions(onMessage = { words -> conversation.send(words) }, onAnswered = conversation::awaitReply) }
        val pane = automaton?.let { AutomatonPane(it, source, view, shown, { canvas -> shown = canvas }, actions) }
        if (scene == "toggle" && pane != null) LaunchedEffect(Unit) {
            val wait = intent.getLongExtra(DELAY, 2_500)
            delay(wait)
            pane.show(true)
            if (intent.getBooleanExtra(BACK, false)) {
                delay(wait)
                shown = false
            }
        }
        var forward by remember { mutableStateOf(com.slopus.happy.ui.stickers.StickerFixtures.forward.takeIf { intent.getBooleanExtra(FORWARD, false) }) }
        ConversationScreen(
            state,
            remember {
                ConversationScreenActions(
                    onBack = onBack, onDraftChange = conversation::setDraft, loadMedia = com.slopus.happy.ui.stickers.StickerFixtures.media(this),
                    onSend = { words, _ -> conversation.send(words, forward = forward).also { if (it) forward = null } },
                )
            },
            automaton = pane,
            deciding = deciding,
            bubbles = intent.getBooleanExtra(BUBBLES, false),
            people = com.slopus.happy.ui.stickers.StickerFixtures.people.values.toList(),
            channelNames = com.slopus.happy.ui.stickers.StickerFixtures.channelNames,
            forwarding = forward?.let { com.slopus.happy.ui.stickers.StickerFixtures.forwarding { forward = null } },
        )
    }

    private companion object {
        const val SCENE = "automata.scene"
        const val PENDING = "automata.pending"
        const val DELAY = "automata.delay"
        const val BACK = "automata.back"
        const val COLD = "automata.cold"
        const val FORWARD = "automata.forward"
        const val STICKERS = "automata.stickers"
        const val OFFERED = "automata.offered"
        const val SWITCHED = "automata.switched"
        const val BUBBLES = "automata.bubbles"
    }
}
