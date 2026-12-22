package com.slopus.happy.ui.messaging

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.remember
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.messaging.AgentWorking
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.ChannelKind
import com.slopus.happy.messaging.ChannelMember
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelRole
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ChannelVisibility
import com.slopus.happy.messaging.EmbedMedia
import com.slopus.happy.messaging.JoinedChannel
import com.slopus.happy.messaging.Membership
import com.slopus.happy.messaging.MessageAgent
import com.slopus.happy.messaging.MessageEmbed
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.messaging.ReadState
import com.slopus.happy.references.References
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import java.io.ByteArrayOutputStream

/**
 * A channel with members' @happy agents in it, over fixed data
 * (happy-cluster docs/channel-agents.md): an agent's answer signed Happy for
 * its owner, quoting the message it answers, with an artifact, a Space and a
 * display-only Gen UI card whose picture is a messaging file; `@happy` as a
 * chip; "Happy (for Grace Hopper) is thinking…" in the bar; Happy first in
 * the mention list; and the details page's "Open my Happy conversation".
 *
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.messaging.ChannelAgentsFixturesActivity
 * --es fixture.scene channel|mention|details [--ez fixture.dark true]`
 */
class ChannelAgentsFixturesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val scene = intent.getStringExtra(SCENE) ?: "channel"
        val dark = intent.getBooleanExtra(DARK, false)
        val toast = { words: String -> Toast.makeText(this, words, Toast.LENGTH_SHORT).show() }
        val chart = chartPng()
        setContent {
            HappyTheme(if (dark) com.slopus.happy.ui.theme.ThemePreference.Dark else com.slopus.happy.ui.theme.ThemePreference.Light) {
                ProvideWindowLayout {
                    when (scene) {
                        "details" -> ChannelSettingsScreen(
                            VIEW.copy(ownAgentId = "a-ada"), ME, PEOPLE, busy = false, notice = null,
                            actions = remember { ChannelSettingsActions(onOpenAgent = { toast("Open conversation $it") }) },
                        )
                        else -> {
                            val actions = remember {
                                ChannelScreenActions(
                                    onOpenArtifact = { toast("Open artifact ${it.title}") },
                                    onOpenSpace = { toast("Open Space ${it.title}") },
                                    onOpenMessage = { toast("Scroll to $it") },
                                    onOpenAgent = { toast("Open conversation $it") },
                                )
                            }
                            val draft = remember { androidx.compose.runtime.mutableStateOf(if (scene == "mention") "@" else "") }
                            val media = remember { MessagingMediaAccess(CHANNEL.id, "fixture") { _, _, _ -> TransportResponse(200, body = chart) } }
                            ChannelScreen(
                                VIEW, ME, PEOPLE, actions, media = media,
                                references = ChannelReferences(REFERENCES) { true },
                                draftText = draft.value,
                                onDraftChange = { draft.value = it },
                            )
                        }
                    }
                }
            }
        }
    }

    /** The Gen UI card's picture: a small bar chart, as a messaging file's bytes. */
    private fun chartPng(): ByteArray {
        val bitmap = Bitmap.createBitmap(800, 400, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(0xFFF1F4FA.toInt())
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val bars = listOf(0.35f, 0.55f, 0.5f, 0.75f, 0.9f)
        bars.forEachIndexed { index, value ->
            paint.color = if (index == bars.lastIndex) 0xFF006EE6.toInt() else 0xFF9DB8E0.toInt()
            val left = 80f + index * 140f
            canvas.drawRoundRect(left, 360f - 300f * value, left + 90f, 360f, 14f, 14f, paint)
        }
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    companion object {
        const val SCENE = "fixture.scene"
        const val DARK = "fixture.dark"
        private const val ME = "u-ada"
        private const val ARTIFACT = "j4ukyc8hqtgxcmek239z8zjk"
        private val NOW = System.currentTimeMillis()
        private val PEOPLE = mapOf(
            ME to TeamUser(ME, "Ada Lovelace"),
            "u-grace" to TeamUser("u-grace", "Grace Hopper"),
            "u-linus" to TeamUser("u-linus", "Linus Torvalds"),
        )
        private val CHANNEL = Channel(
            id = "c-launch", kind = ChannelKind.Channel, name = "launch", topic = "January release",
            visibility = ChannelVisibility.Public, createdBy = ME, createdAt = NOW - 86_400_000, updatedAt = NOW,
            lastSeq = 7, lastMessageAt = NOW, memberCount = 3, version = "1",
        )
        private val REFERENCES = References(
            artifacts = mapOf(ARTIFACT to References.Artifact.Active("Release checklist", "markdown", 4)),
            summaries = mapOf(
                ARTIFACT to ArtifactSummary(
                    id = ARTIFACT, type = "markdown", title = "Release checklist", latestVersion = 4, entry = null,
                    createdAt = NOW, updatedAt = NOW, summary = "What's left before Thursday, with owners and links.",
                ),
            ),
            users = PEOPLE.mapValues { it.value.name },
            me = ME,
        )
        private val CARD = Json.parseToJsonElement(
            """
            {"genuiRender":1,"fallback":"Release status","root":"card","elements":{
              "card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["head","chart","note","open"]},
              "head":{"type":"box","props":{"direction":"row","justify":"between","align":"center"},"children":["title","pill"]},
              "title":{"type":"text","props":{"role":"heading","spans":[{"text":"Release status"}]}},
              "pill":{"type":"pill","props":{"text":"On track","tone":"positive"}},
              "chart":{"type":"image","props":{"file":"media/0","width":800,"height":400,"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI","alt":"Checks passing this week"}},
              "note":{"type":"text","props":{"role":"note","spans":[{"text":"3 of 4 checks green · build signed tomorrow"}]}},
              "open":{"type":"button","props":{"label":"Open dashboard","variant":"primary","action":{"type":"open","url":"https://example.com/dashboard"}}}
            }}
            """,
        ).jsonObject

        private fun message(seq: Long, author: String, text: String, minutes: Long, agent: String? = null, replyTo: String? = null, embeds: List<MessageEmbed> = emptyList()) = ChannelMessage(
            id = "m$seq", channelId = CHANNEL.id, seq = seq, authorUserId = author, text = text, createdAt = NOW - minutes * 60_000, version = "1",
            agent = agent?.let { MessageAgent(it, author) }, replyToId = replyTo, embeds = embeds, summonsHappy = agent == null && "@happy" in text,
        )

        private val VIEW = ChannelView(
            joined = JoinedChannel(
                CHANNEL,
                Membership(ChannelRole.Member, NOW, NotifyLevel.All),
                ReadState(readSeq = 7, lastSeq = 7, unread = 0, mentions = 0, markedUnread = false, updatedAt = NOW),
            ),
            messages = listOf(
                message(1, "u-grace", "Morning! Release is Thursday.", 40),
                message(2, ME, "@happy what's left before Thursday's release?", 30),
                message(
                    3, ME, "Three things are left:\n\n1. **Sign the build**\n2. Update the changelog\n3. Smoke-test on Android\n\nThe checklist has owners and links.", 29,
                    agent = "a-ada", replyTo = "m2",
                    embeds = listOf(
                        MessageEmbed.Artifact(ARTIFACT, null, "Release checklist", "markdown"),
                        MessageEmbed.GenUi(CARD, listOf(EmbedMedia(0, "sha256:chart", 800, 400))),
                    ),
                ),
                message(4, "u-linus", "@happy can you share the launch board?", 12),
                message(5, "u-linus", "Here's the board everyone can open.", 11, agent = "a-linus", replyTo = "m4", embeds = listOf(MessageEmbed.Space("sp-board", "Launch board"))),
                message(6, "u-grace", "Thanks both 🙌", 3),
                message(7, "u-grace", "@happy draft the announcement for Thursday", 1),
            ),
            members = PEOPLE.keys.map { ChannelMember(it, ChannelRole.Member, NOW) },
            loaded = true,
            agentsWorking = listOf(AgentWorking("a-grace", "u-grace", NOW - 30_000, "m7")),
            ownAgentId = "a-ada",
        )
    }
}
