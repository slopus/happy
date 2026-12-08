package com.slopus.happy.ui.messaging

import android.graphics.Bitmap
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.unit.DpRect
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.messaging.ChannelMember
import com.slopus.happy.messaging.ChannelRole
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.chat.DeliveryTags
import com.slopus.happy.ui.chat.MessageTags
import com.slopus.happy.ui.chat.PeerTags
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * A person's bubble in an agent chat is the one a channel or a DM draws
 * ([com.slopus.happy.ui.chat.PeerSpec]): the same messages are shown in
 * both and every bubble's bounds, its time's and its name's, are compared,
 * each against the first bubble of its page. With HAPPY_SHOTS_DIR set the
 * two pages are written there, light and dark.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class BubbleParityTest {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val me = MessagingFixtures.ME
    private val long = MessagingFixtures.inkSpecimens.first { it.first == "five lines" }.second

    /** A teammate's two, then the reader's own: short, long, of several lines, and a photo. */
    private val said = listOf(
        Triple("u-grace", "Morning! The branch is cut.", false),
        Triple("u-grace", "Tests are green.", false),
        Triple(me, "Ok", false),
        Triple(me, long, false),
        Triple(me, "Three things:\nthe notes\nthe tag", false),
        Triple(me, "", true),
    )

    private val channel = ChannelView(
        joined = MessagingFixtures.photos.joined,
        messages = said.mapIndexed { i, (author, text, photo) ->
            MessagingFixtures.line("c-general", i + 1L, author, text, 30L - i).let { if (photo) it.copy(attachments = listOf(MessagingFixtures.photo)) else it }
        },
        members = MessagingFixtures.people.keys.map { ChannelMember(it, ChannelRole.Member, MessagingFixtures.NOW) },
        loaded = true,
        hasOlder = false,
    )

    private val agent = AgentInfo("a1", "w1", null, "Release notes", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)
    private val picture = Block.Image("image/png", android.util.Base64.encodeToString(MessagingFixtures.picture(700, 520), android.util.Base64.NO_WRAP))

    /** The same messages as an agent chat holds them, newest first, an answer before them. */
    private val rows: List<ConversationRow> = (
        listOf<ConversationRow>(ConversationRow.Text("a0:0", "Here is where the release stands.", parseMarkdown("Here is where the release stands."))) +
            channel.messages.mapIndexed { i, m ->
                ConversationRow.User(
                    "${m.id}:user", m.id, m.text, parseMarkdown(m.text), if (said[i].third) listOf(picture) else emptyList(),
                    Delivery.Sent, createdAt = m.createdAt, author = m.authorUserId,
                )
            }
        ).asReversed()

    private fun at(id: String, tag: String) = rule.onNode(hasTestTag(tag) and hasAnyAncestor(hasTestTag(ChannelTags.message(id))), useUnmergedTree = true)
    private fun bounds(id: String, tag: String): DpRect? = at(id, tag).let { if (it.fetchSemanticsNodes(false).isEmpty()) null else it.getBoundsInRoot() }
    private fun androidx.compose.ui.test.SemanticsNodeInteraction.fetchSemanticsNodes(require: Boolean) =
        runCatching { listOf(fetchSemanticsNode()) }.getOrElse { emptyList() }

    /** Every bubble's box, and its time's and name's, by message; tops from the first bubble's. */
    private fun measure(): Map<String, List<Float>> {
        rule.waitForIdle()
        val out = LinkedHashMap<String, List<Float>>()
        var origin: Float? = null
        for ((i, m) in channel.messages.withIndex()) {
            val tag = if (said[i].third) PeerTags.MEDIA else MessageTags.USER_BUBBLE
            val bubble = bounds(m.id, tag) ?: error("no bubble for ${m.id}")
            val top = origin ?: bubble.top.value.also { origin = it }
            fun put(name: String, r: DpRect?) {
                if (r != null) out["${m.id} $name"] = listOf(r.left.value, r.top.value - top, r.right.value - r.left.value, r.bottom.value - r.top.value)
            }
            put("bubble", bubble)
            put("time", bounds(m.id, DeliveryTags.TIME))
            put("mark", bounds(m.id, DeliveryTags.MARK))
            put("name", bounds(m.id, MessageTags.USER_AUTHOR))
            put("face", bounds(m.id, PeerTags.FACE_SLOT))
        }
        return out
    }

    private fun shot(name: String) {
        val dir = dir ?: return
        // The pictures are in: none is caught fading.
        val photo = bounds("m6", PeerTags.MEDIA)!!
        val d = rule.density.density
        runCatching {
            rule.waitUntil(5_000) {
                val pixel = rule.onRoot().captureToImage().asAndroidBitmap().getPixel((photo.left.value * d).toInt() + 40, (photo.top.value * d).toInt() + 40)
                (pixel and 0xff) > 0x90
            }
        }
        dir.mkdirs()
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun run(dark: Boolean) {
        val page = androidx.compose.runtime.mutableStateOf(0)
        rule.setHappyContent(dark) {
            CompositionLocalProvider(LocalNow provides { MessagingFixtures.NOW }) {
                if (page.value == 0) {
                    ChannelScreen(channel, me, MessagingFixtures.people, ChannelScreenActions(), onAddAttachments = {}, media = MessagingFixtures.media(channel))
                } else {
                    ConversationScreen(
                        ConversationState(created = true, loaded = true, rows = rows, agent = agent), ConversationScreenActions(),
                        people = MessagingFixtures.people.values.toList(), self = me,
                    )
                }
            }
        }
        val suffix = if (dark) "dark" else "light"
        val between = measure()
        shot("parity-channel-$suffix")
        rule.runOnIdle { page.value = 1 }
        val agentChat = measure()
        shot("parity-agent-$suffix")
        val lines = ArrayList<String>()
        var worst = 0f
        for ((what, a) in between) {
            val b = agentChat[what]
            val off = if (b == null) Float.MAX_VALUE else a.indices.maxOf { kotlin.math.abs(a[it] - b[it]) }
            worst = maxOf(worst, off)
            lines += "%-12s channel %s  agent chat %s  off %.2f".format(what, a.joinToString(" ") { "%6.1f".format(it) }, b?.joinToString(" ") { "%6.1f".format(it) } ?: "none", off)
        }
        dir?.let { File(it, "parity-$suffix.txt").writeText("left, top from the first bubble, width, height (dp)\n" + lines.joinToString("\n") + "\n") }
        assertEquals("the same parts in both\n" + lines.joinToString("\n"), between.keys, agentChat.keys)
        assertTrue("every bubble stands as it does between people\n" + lines.joinToString("\n"), worst < 0.01f)
        // What is there to compare: the name and the face of the teammate's run, the reader's marks, the photo.
        assertTrue(between.containsKey("m1 name") && between.containsKey("m2 face") && between.containsKey("m3 mark") && between.containsKey("m6 bubble"))
    }

    @Test fun anAgentChatsBubblesAreTheOnesBetweenPeople() = run(dark = false)
    @Test fun anAgentChatsBubblesAreTheOnesBetweenPeopleInTheDark() = run(dark = true)
}
