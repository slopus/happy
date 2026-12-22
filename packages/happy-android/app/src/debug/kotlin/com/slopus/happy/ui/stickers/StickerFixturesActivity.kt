package com.slopus.happy.ui.stickers

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import com.slopus.happy.conversation.Conversation
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.ConversationSignal
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.stickers.Sticker
import com.slopus.happy.stickers.StickerLibrary
import com.slopus.happy.ui.components.PageBackHandler
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.flow.MutableSharedFlow

/**
 * Stickers over a server in memory ([StickerFixtures]): the real chat,
 * channel and pack page, with the composer's panel, sending into them.
 *
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.stickers.StickerFixturesActivity
 * --es scenario chat` (or `channel`, `pack`, or `page`: the chat without Always use bubbles).
 * `--ez forwards true`: with stickers forwarded already (and, in the channel, one that answers another).
 * `--ez forward true`: Grace's sticker from another channel waits over the composer to be forwarded;
 * Forward on a message of the channel puts that one there, as if this chat were picked for it.
 * `--ez offered false`: the server's stickers turned off, what was sent still drawn.
 * `--el switched 6000`: the server's owners turn them all off that many ms in, on again after as long, and so on.
 */
class StickerFixturesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val scenario = intent.getStringExtra("scenario") ?: "chat"
        val offered = intent.getBooleanExtra("offered", true)
        val forwards = intent.getBooleanExtra("forwards", false)
        val waiting = StickerFixtures.forward.takeIf { intent.getBooleanExtra("forward", false) }
        val conversation = Conversation(
            api = ConversationApi(StickerFixtures.agent(System.currentTimeMillis(), forwards)), signals = MutableSharedFlow<ConversationSignal>(),
            scope = lifecycleScope, agentId = "a1", knownTitle = "Release day",
        )
        conversation.start()
        setContent {
            HappyTheme {
                ProvideWindowLayout {
                    var library by remember { mutableStateOf(StickerFixtures.library) }
                    var pack by remember { mutableStateOf(if (scenario == "pack") "p-things" else null) }
                    var channel by remember { mutableStateOf((if (forwards) StickerFixtures.replies else StickerFixtures.channel).copy(forward = waiting)) }
                    var forward by remember { mutableStateOf(waiting) }
                    fun post(text: String, files: List<MessagingFile>, replyTo: String? = null, from: com.slopus.happy.messaging.ForwardedFrom? = null) {
                        val seq = channel.messages.last().seq + 1
                        channel = channel.copy(
                            messages = channel.messages + ChannelMessage(
                                id = "m$seq", channelId = "c-general", seq = seq, authorUserId = StickerFixtures.ME, text = text, createdAt = System.currentTimeMillis(), version = "1",
                                attachments = files, replyToId = replyTo, forwardedFrom = from,
                            ),
                        )
                    }
                    val available = StickerFixtures.switched(intent.getLongExtra("switched", 0))
                    val art = remember { StickerFixtures.art(this) }
                    val stickers = remember {
                        StickerFixtures.ui(this, { if (available.value) library else StickerLibrary() }, art = art, available = { available.value }, onOpenPack = { pack = it }, onSend = { sticker: Sticker ->
                            library = library.used(sticker)
                            if (scenario != "channel") conversation.sendSticker(sticker) else {
                                post("", listOf(MessagingFile.of(sticker)), replyTo = channel.replyToId)
                                channel = channel.copy(replyToId = null)
                            }
                        })
                    }
                    CompositionLocalProvider(LocalStickers provides stickers.takeIf { offered }, LocalStickerArt provides art) {
                        if (scenario == "channel") {
                            val actions = remember {
                                ChannelScreenActions(
                                    onSend = { text, _, _ ->
                                        if (text.isNotBlank()) post(text, emptyList(), replyTo = channel.replyToId)
                                        channel.forward?.let { post(it.message.text, it.message.attachments, from = it.from) }
                                        channel = channel.copy(replyToId = null, forward = null)
                                    },
                                    onReply = { channel = channel.copy(replyToId = it?.id) },
                                    onForward = { channel = channel.copy(forward = com.slopus.happy.messaging.PendingForward.of(it, public = true)) },
                                    onDropForward = { channel = channel.copy(forward = null) },
                                )
                            }
                            ChannelScreen(channel, StickerFixtures.ME, StickerFixtures.people, actions, onAddAttachments = {}, channelNames = StickerFixtures.channelNames)
                        } else {
                            val state by conversation.state.collectAsState()
                            val actions = remember {
                                ConversationScreenActions(
                                    onSend = { text, images -> conversation.send(text, images, forward = forward).also { if (it) forward = null } },
                                    onDraftChange = conversation::setDraft, loadMedia = StickerFixtures.media(this),
                                )
                            }
                            ConversationScreen(
                                state, actions, bubbles = scenario != "page", people = StickerFixtures.people.values.toList(), self = StickerFixtures.ME, channelNames = StickerFixtures.channelNames,
                                forwarding = forward?.let { StickerFixtures.forwarding { forward = null } },
                            )
                        }
                        pack?.let { id ->
                            PageBackHandler { pack = null }
                            StickerPackPage(StickerPackState.Shown(StickerFixtures.packs.first { it.id == id }), art, { pack = null }, {})
                        }
                    }
                }
            }
        }
    }
}
