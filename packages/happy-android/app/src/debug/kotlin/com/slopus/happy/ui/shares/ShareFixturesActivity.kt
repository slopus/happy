package com.slopus.happy.ui.shares

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.slopus.happy.agent.Surface
import com.slopus.happy.agent.SurfaceType
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.ChannelKind
import com.slopus.happy.messaging.ChannelMember
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelRole
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ChannelVisibility
import com.slopus.happy.messaging.JoinedChannel
import com.slopus.happy.messaging.Membership
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.messaging.ReadState
import com.slopus.happy.references.References
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.messaging.ChannelReferences
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.delay

/**
 * "Share anything" over fixed data: a channel whose messages share a task, a channel, a person,
 * an artifact, a vault's file, a Space and another server's agent, each closing its bubble with
 * its preview card; and the share sheet over it.
 *
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.shares.ShareFixturesActivity
 * --es fixture.scene cards|sheet`
 */
class ShareFixturesActivity : ComponentActivity() {
    @OptIn(ExperimentalMaterial3Api::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val sheet = intent.getStringExtra(SCENE) == "sheet"
        setContent {
            HappyTheme {
                ProvideWindowLayout {
                    CompositionLocalProvider(LocalHeldPreviews provides (HELD to { url -> url.instanceId == INSTANCE })) {
                        Box(Modifier.fillMaxSize().background(HappyTheme.colors.surface)) {
                            ChannelScreen(VIEW, ME, PEOPLE, remember { ChannelScreenActions() }, references = ChannelReferences(HELD.references) { it.instanceId == INSTANCE })
                        }
                        if (sheet) {
                            ModalBottomSheet(onDismissRequest = ::finish, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = HappyTheme.colors.surface) {
                                ShareSheetContent(
                                    title = "Ship the January release",
                                    link = "$SHARE/agents/a-task?as=task",
                                    people = PEOPLE,
                                    me = ME,
                                    onCopy = {},
                                    onSystem = {},
                                    send = { _, _ -> delay(400); null },
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    companion object {
        const val SCENE = "fixture.scene"
        private const val ME = "u-ada"
        private const val INSTANCE = "k3x9q2m7p0a4b8c1d5e6f7g2"
        private const val SHARE = "https://link.happy.page/#1/$INSTANCE"
        private const val ARTIFACT = "j4ukyc8hqtgxcmek239z8zjk"
        private const val SPACE = "t7bgxjt05aexj73frl6ul37e"
        private val NOW = System.currentTimeMillis()
        private val PEOPLE = mapOf(
            ME to TeamUser(ME, "Ada Lovelace"),
            "u-grace" to TeamUser("u-grace", "Grace Hopper", role = "Admin"),
            "u-linus" to TeamUser("u-linus", "Linus Torvalds"),
            "u-margaret" to TeamUser("u-margaret", "Margaret Hamilton"),
            "u-alan" to TeamUser("u-alan", "Alan Turing"),
        )
        private val CHANNEL = Channel(
            id = "c-launch", kind = ChannelKind.Channel, name = "launch", topic = "January release",
            visibility = ChannelVisibility.Public, createdBy = ME, createdAt = NOW - 86_400_000, updatedAt = NOW,
            lastSeq = 7, lastMessageAt = NOW, memberCount = 14, version = "1",
        )
        private val HELD = LinkPreviews.Held(
            references = References(
                agents = mapOf("a-task" to References.Entity("Ship the January release", "a-task")),
                artifacts = mapOf(ARTIFACT to References.Artifact.Active("Q1 launch plan", "markdown", 3)),
                summaries = mapOf(
                    ARTIFACT to ArtifactSummary(
                        id = ARTIFACT, type = "markdown", title = "Q1 launch plan", latestVersion = 3, entry = null,
                        createdAt = NOW, updatedAt = NOW, summary = "Dates, owners and the checklist for the January release.",
                    ),
                ),
                users = PEOPLE.mapValues { it.value.name },
                me = ME,
                surfaces = mapOf("c-launch" to "#launch", "v-files" to "Files"),
            ),
            surfaces = mapOf("v-files" to Surface("v-files", SurfaceType.VAULT, "Files")),
            channels = mapOf(CHANNEL.id to CHANNEL),
            team = PEOPLE,
            spaces = mapOf(SPACE to "Launch dashboard"),
            busy = setOf("a-task"),
            me = ME,
        )

        private fun message(seq: Long, author: String, text: String, minutes: Long) = ChannelMessage(
            id = "m$seq", channelId = CHANNEL.id, seq = seq, authorUserId = author, text = text, createdAt = NOW - minutes * 60_000, version = "1",
        )

        private val VIEW = ChannelView(
            joined = JoinedChannel(
                CHANNEL,
                Membership(ChannelRole.Member, NOW, NotifyLevel.All),
                ReadState(readSeq = 7, lastSeq = 7, unread = 0, mentions = 0, markedUnread = false, updatedAt = NOW),
            ),
            messages = listOf(
                message(1, "u-grace", "The release task: [Ship the January release]($SHARE/agents/a-task?as=task)", 40),
                message(2, "u-linus", "Join us in [#launch]($SHARE/surfaces/c-launch)", 30),
                message(3, ME, "Ask [Grace Hopper]($SHARE/users/u-grace) about the dates", 20),
                message(4, "u-grace", "Checklist: [Notes.md]($SHARE/surfaces/v-files/files/Launch/Notes.md)", 12),
                message(5, "u-linus", "Dashboard: $SHARE/spaces/$SPACE", 6),
                message(6, "u-margaret", "From the other team: https://link.happy.page/#1/m1n2b3v4c5x6z7l8k9j0h1g2/agents/x1?as=bot", 3),
                message(7, ME, "Settings: [Voice](happy://settings/voice)", 1),
            ),
            members = PEOPLE.keys.map { ChannelMember(it, ChannelRole.Member, NOW) },
            loaded = true,
        )
    }
}
