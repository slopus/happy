package com.slopus.happy.ui.shares

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.lifecycleScope
import com.slopus.happy.HappyApplication
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.conversation.ComposerFocus
import com.slopus.happy.conversation.ConversationFeatures
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.ChannelKind
import com.slopus.happy.messaging.ChannelMember
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelRole
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ChannelVisibility
import com.slopus.happy.messaging.JoinedChannel
import com.slopus.happy.messaging.Membership
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.messaging.MessagingTextDrafts
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.messaging.ReadState
import com.slopus.happy.shares.HappyPreview
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.BarIconButton
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.conversation.ConversationScreen
import com.slopus.happy.ui.conversation.ConversationScreenActions
import com.slopus.happy.ui.conversation.LocalConversationFeatures
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.messaging.ChannelScreen
import com.slopus.happy.ui.messaging.ChannelScreenActions
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerChat
import com.slopus.happy.ui.picker.ChatPickerContent
import com.slopus.happy.ui.picker.ChatPickerOrder
import com.slopus.happy.ui.picker.ChatPickerScreen
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.vaults.MenuGlyph
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream

/**
 * "Share anything" for review across the three apps, over one set of fixed data (server Acme):
 * where Share is offered, the share sheet (Copy link, Share…, then the chats), a chat after one is
 * picked, and the server's preview cards. Each case is the app's own screen with that data; the two whose menus need a live
 * vault or document (a vault file's, a document's) are those menus' own rows on their page.
 *
 * `adb shell am start -S -n com.slopus.happy.dev/com.slopus.happy.ui.shares.ShareUiFixturesActivity --es case 30-card-task`
 */
class ShareUiFixturesActivity : ComponentActivity() {
    private var case by androidx.compose.runtime.mutableStateOf("")

    /** A fixture-drawn menu that is open until its Share… is picked. */
    private var fixtureMenu by androidx.compose.runtime.mutableStateOf(true)

    private fun shareFrom(sheet: ShareSheet?, shareable: Shareable) {
        fixtureMenu = false
        sheet?.open(shareable)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        case = intent.getStringExtra(CASE).orEmpty()
        // The share sheet every Share opens; with no connection open, nothing leaves it.
        lifecycleScope.launch {
            val graph = (application as HappyApplication).graphReady.await()
            setContent {
                HappyTheme {
                    ProvideWindowLayout {
                        // The share sheet as the app puts it up, over a fixed link and the picker's chats; a chat picked opens its case.
                        val sheet = remember {
                            ShareSheet(
                                graph, null, null,
                                fixedLink = { shareable -> if (shareable.link is HappyLink.Settings) "happy://settings/members" else "$WEB/agents/$AGENT_TASK?as=task" },
                                fixedChats = PICKER,
                                fixedPick = { _, destination ->
                                    case = when (destination) {
                                        ChatDestination.Agent(AGENT_TASK) -> "23-appended-task"
                                        is ChatDestination.Agent -> "24-appended-bot"
                                        is ChatDestination.Channel -> if (destination.channelId == GENERAL) "25-appended-channel" else "26-appended-dm"
                                        else -> "26-appended-dm"
                                    }
                                },
                            )
                        }
                        val pictures = remember { AgentPictures("share-ui", null) { path -> picture(path) } }
                        CompositionLocalProvider(
                            LocalShareSheet provides sheet,
                            LocalAgentPictures provides pictures,
                            LocalConversationFeatures provides ConversationFeatures(messageWindow = true, reactions = true, happyLinkPreviews = true),
                            com.slopus.happy.ui.conversation.LocalNow provides { NOW },
                        ) {
                            Box(Modifier.fillMaxSize().background(HappyTheme.colors.surface)) { Case(case) }
                            ShareSheetHost(sheet)
                            // The sheet as Share puts it up from a bot's or a task's page.
                            androidx.compose.runtime.LaunchedEffect(Unit) {
                                when (case) {
                                    "50-modal-bot" -> sheet.open(Shareable(HappyLink.Reference(HappyReferenceKind.Agent, AGENT_BOT), "Release Bot", com.slopus.happy.agent.HappyShareRole.Bot))
                                    "51-modal-task" -> sheet.open(Shareable(HappyLink.Reference(HappyReferenceKind.Agent, AGENT_TASK), "Fix login crash", com.slopus.happy.agent.HappyShareRole.Task))
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    @OptIn(ExperimentalMaterial3Api::class)
    @Composable
    private fun Case(case: String) {
        when (case) {
            "01-entry-task", "51-modal-task" -> AgentPage(AGENT_TASK, "Fix login crash", com.slopus.happy.ui.conversation.AgentKind.Task, ConversationKind.Task, working = true)
            "02-entry-bot", "50-modal-bot" -> AgentPage(AGENT_BOT, "Release Bot", com.slopus.happy.ui.conversation.AgentKind.Bot, ConversationKind.Bot)
            "03-entry-subtask" -> AgentPage(AGENT_SUB, "Write migration", com.slopus.happy.ui.conversation.AgentKind.Subtask, ConversationKind.Subtask, working = true)
            "04-entry-automaton" -> ConversationScreen(
                ConversationState(created = true, loaded = true, synced = true, knownTitle = "Daily digest"),
                remember { ConversationScreenActions() },
                viewers = { BarIconButton(Ionicon.ShareOutline, stringResource(R.string.shares_share), {}) },
            )
            "05-entry-channel" -> com.slopus.happy.ui.messaging.ChannelSettingsScreen(GENERAL_VIEW, ME, PEOPLE, false, null, remember { com.slopus.happy.ui.messaging.ChannelSettingsActions() })
            "06-entry-dm" -> com.slopus.happy.ui.messaging.ChannelSettingsScreen(DM_VIEW, ME, PEOPLE, false, null, remember { com.slopus.happy.ui.messaging.ChannelSettingsActions() })
            "07-entry-person" -> com.slopus.happy.ui.connection.MemberProfileScreen(
                com.slopus.happy.agent.MemberProfileSource.State.Loaded(
                    com.slopus.happy.agent.MemberProfile(
                        com.slopus.happy.agent.MemberProfileUser(ANN, "Ann Lee", photo = THUMB, role = "Admin", teamRole = "member"),
                        totalTasks = 9, activeTasks = 2, lastActivityAt = NOW - 600_000, activeDays = 14,
                        recentTasks = listOf(com.slopus.happy.agent.MemberProfileTask("t-login", AGENT_TASK, "Fix login crash", NOW - 60_000, working = true)),
                    ),
                ),
                null, onOpenTask = {}, onRetry = {}, onBack = {}, now = NOW,
            )
            "08-entry-artifact" -> com.slopus.happy.ui.artifacts.ArtifactScreen(
                "Q4 report",
                com.slopus.happy.ui.artifacts.ArtifactUi.Document("q4-report.md", com.slopus.happy.chat.markdown.parseMessageMarkdown(Q4), emptyMap(), emptyList(), Q4),
                null, "Acme",
                remember { com.slopus.happy.ui.artifacts.ArtifactActions(onBack = {}, shareLink = { "$WEB/artifacts/$ARTIFACT" }) },
            )
            "09-entry-space" -> { val sheet = LocalShareSheet.current; com.slopus.happy.ui.spaces.SpacesScreen(
                com.slopus.happy.ui.spaces.SpaceList(
                    com.slopus.happy.spaces.SpacesPage(listOf(com.slopus.happy.spaces.Space(SPACE, "html", "Launch dashboard", ANN, "3", 3, null, joined = true, canShare = true))),
                    com.slopus.happy.spaces.SpacesPage(emptyList()),
                ),
                "", PEOPLE, {}, { _, _ -> }, {}, {},
                onShareLink = { space -> sheet?.open(Shareable(HappyLink.Space(space.id), space.title)) },
            ) }
            "10-entry-vault" -> ProvidePageShare(Shareable(HappyLink.Reference(HappyReferenceKind.Surface, VAULT), "Files")) {
                com.slopus.happy.ui.artifacts.PlaceScaffold("Files", {}, "vault") { VaultList() }
            }
            "11-entry-vault-file" -> com.slopus.happy.ui.artifacts.PlaceScaffold("docs", {}, "vault", actions = {}) {
                VaultList(folder = true)
                // The entry's own menu, as its More or a long press opens it.
                Box(Modifier.fillMaxSize().padding(top = 150.dp, end = 16.dp), contentAlignment = Alignment.TopEnd) {
                    Box { HappyDropdownMenu(fixtureMenu, onDismissRequest = {}) {
                        HappyMenuItem(stringResource(R.string.vaults_open_in), onClick = {}, leading = { MenuGlyph(Ionicon.OpenOutline) })
                        val sheet = LocalShareSheet.current
                        HappyMenuItem(stringResource(R.string.media_export_share), onClick = { shareFrom(sheet, Shareable(HappyLink.SurfaceFile(VAULT, "docs/plan.md"), "plan.md")) }, leading = { MenuGlyph(Ionicon.ShareOutline) })
                        HappyMenuItem(stringResource(R.string.share_sheet_share_file), onClick = {}, leading = { MenuGlyph(Ionicon.DocumentOutline) })
                        HappyMenuItem(stringResource(R.string.vaults_save_to_device), onClick = {}, leading = { MenuGlyph(Ionicon.DownloadOutline) })
                        HappyMenuItem(stringResource(R.string.vaults_history), onClick = {}, leading = { MenuGlyph(Ionicon.TimeOutline) })
                    } }
                }
            }
            "12-entry-document" -> com.slopus.happy.ui.artifacts.PlaceScaffold("Roadmap", {}, "document", actions = {
                Box {
                    androidx.compose.material3.IconButton(onClick = {}) { com.slopus.happy.ui.components.Icon(Ionicon.EllipsisHorizontal, 24.dp, HappyTheme.colors.text) }
                    // The document's More, open: as the artifact menu lists it.
                    HappyDropdownMenu(fixtureMenu, onDismissRequest = {}) {
                        val sheet = LocalShareSheet.current
                        HappyMenuItem(stringResource(R.string.media_export_share), onClick = { shareFrom(sheet, Shareable(HappyLink.Reference(HappyReferenceKind.Artifact, "roadmaproadmaproadmap000"), "Roadmap")) })
                        HappyMenuItem(stringResource(R.string.artifact_history), onClick = {})
                    }
                }
            }) {
                Column(Modifier.padding(top = 120.dp, start = 20.dp, end = 20.dp)) {
                    Text("Roadmap", style = com.slopus.happy.ui.theme.happyTextStyle(fontSize = 28, lineHeight = 34), color = HappyTheme.colors.text)
                    Text("Q1: login rework, release train. Q2: launch dashboard.", color = HappyTheme.colors.text, modifier = Modifier.padding(top = 12.dp))
                }
            }
            "13-entry-message", "16-entry-file" -> Channel(GENERAL_VIEW.copy(messages = listOf(LAUNCH_MESSAGE, VIDEO_MESSAGE, FILE_MESSAGE)))
            // A held picture's or video's menu: its message's actions (Reply, Forward, Share), then the file's, as the tile opens it once its bytes are in.
            "14-entry-photo", "15-entry-video" -> {
                Channel(GENERAL_VIEW.copy(messages = listOf(LAUNCH_MESSAGE, VIDEO_MESSAGE, FILE_MESSAGE)))
                Box(Modifier.fillMaxSize().padding(top = if (case == "14-entry-photo") 330.dp else 570.dp, start = 60.dp)) {
                    Box {
                        HappyDropdownMenu(fixtureMenu, onDismissRequest = {}) {
                            HappyMenuItem(stringResource(R.string.messaging_reply), onClick = {}, leading = { MenuGlyph(Ionicon.ArrowUndoOutline) })
                            HappyMenuItem(stringResource(R.string.messaging_forward), onClick = {}, leading = { MenuGlyph(Ionicon.ArrowRedoOutline) })
                            val sheet = LocalShareSheet.current
                            HappyMenuItem(stringResource(R.string.media_export_share), onClick = { shareFrom(sheet, Shareable(HappyLink.Message(HappyLink.MessagePlace.Channel(GENERAL), "m1"), "Message")) }, leading = { MenuGlyph(Ionicon.ShareOutline) })
                            HappyMenuItem(stringResource(R.string.share_sheet_share_file), onClick = {}, leading = { MenuGlyph(Ionicon.DocumentOutline) })
                            HappyMenuItem(stringResource(if (case == "14-entry-photo") R.string.media_export_save_gallery else R.string.media_export_save_downloads), onClick = {}, leading = { MenuGlyph(Ionicon.ImageOutline) })
                        }
                    }
                }
            }
            "17-entry-settings" -> SettingsPageShare("members") {
                com.slopus.happy.ui.connection.CloudMembersScreen(
                    "@acme",
                    com.slopus.happy.agent.TeamSource.State.Loaded(
                        com.slopus.happy.agent.Team(
                            listOf(
                                com.slopus.happy.agent.TeamMember("a1", userId = ME, name = "Sam Park", owner = true, teams = emptyList()),
                                com.slopus.happy.agent.TeamMember("a2", userId = ANN, name = "Ann Lee", owner = false, teams = listOf("admins")),
                                com.slopus.happy.agent.TeamMember("a3", userId = "u-joe", name = "Joe Rivera", owner = false, teams = emptyList()),
                            ),
                            listOf(com.slopus.happy.agent.ServerTeam("owners", "Owners", "owners"), com.slopus.happy.agent.ServerTeam("members", "Members", "members"), com.slopus.happy.agent.ServerTeam("admins", "Admins")),
                        ),
                    ),
                    null, leaving = false, onRetry = {}, onLeave = {}, onBack = {}, selfUserId = ME,
                )
            }
            // The task's page; the bar's Share is tapped (adb) to put the sheet up.
            "20-sheet" -> AgentPage(AGENT_TASK, "Fix login crash", com.slopus.happy.ui.conversation.AgentKind.Task, ConversationKind.Task, working = true)
            "21-sendto-picker", "22-sendto-search" -> ChatPickerScreen(stringResource(R.string.share_title), PICKER, onPick = {}, onBack = {})
            "23-appended-task" -> Appended("Fix login crash")
            "24-appended-bot" -> Appended("Release Bot")
            "25-appended-channel" -> Channel(GENERAL_VIEW, draft = MessagingTextDrafts.after(TYPED, LINKED))
            "26-appended-dm" -> Channel(DM_VIEW, draft = MessagingTextDrafts.after(TYPED, LINKED))
            "42-card-in-agent-message" -> {
                val words = "I opened [Fix login crash]($WEB/agents/$AGENT_TASK) for the redirect loop; it is working on it now."
                ConversationScreen(
                    ConversationState(
                        created = true, loaded = true, synced = true, knownTitle = "Release Bot",
                        rows = listOf(
                            ConversationRow.Text(
                                "m1:0", "I opened Fix login crash for the redirect loop; it is working on it now.",
                                com.slopus.happy.chat.markdown.parseMessageMarkdown(words), link = "$WEB/agents/$AGENT_TASK", preview = CARDS.getValue("30-card-task").second,
                            ),
                        ),
                    ),
                    remember { ConversationScreenActions() },
                )
            }
            else -> CARDS[case]?.let { (text, preview) ->
                Channel(GENERAL_VIEW.copy(messages = listOf(message(1, ANN, text, 3, previews = listOfNotNull(preview)))))
            } ?: Text("No case $case", Modifier.padding(48.dp))
        }
    }

    @Composable
    private fun AgentPage(id: String, name: String, kind: com.slopus.happy.ui.conversation.AgentKind, row: ConversationKind, working: Boolean = false) {
        com.slopus.happy.ui.conversation.AgentPageScreen(
            com.slopus.happy.ui.conversation.AgentPageState(
                id, name, kind, working = working, reading = false,
                row = AgentFeedRow.Conversation(id, name, row, if (row == ConversationKind.Subtask) 1 else 0, seed = id, working = working),
                creator = "Ann Lee",
            ),
            remember {
                com.slopus.happy.ui.conversation.AgentPageActions(
                    share = Shareable(HappyLink.Reference(HappyReferenceKind.Agent, id), name),
                )
            },
            now = NOW,
        )
    }

    @Composable
    private fun Channel(view: ChannelView, draft: String? = null) {
        ChannelScreen(
            view, ME, PEOPLE, remember { ChannelScreenActions() },
            draftText = draft, onDraftChange = {}, composeAsks = if (draft != null) 1 else 0,
        )
    }

    @Composable
    private fun Appended(title: String) {
        val draft = MessagingTextDrafts.after(TYPED, LINKED)
        ConversationScreen(
            ConversationState(created = true, loaded = true, synced = true, knownTitle = title, draft = draft, draftArrivals = 1, composerFocus = ComposerFocus(1, draft.length)),
            remember { ConversationScreenActions() },
        )
    }

    @Composable
    private fun VaultList(folder: Boolean = false) {
        val entries = if (folder) {
            listOf(file("f-plan", "plan.md", "text/markdown", 4_200), file("f-notes", "notes.md", "text/markdown", 1_900))
        } else {
            listOf(
                com.slopus.happy.vaults.VaultItem("d-docs", VAULT, name = "docs", kind = com.slopus.happy.vaults.VaultItem.FOLDER, updatedAt = NOW - 3_600_000, version = "1"),
                file("f-budget", "budget.xlsx", "application/vnd.ms-excel", 48_000),
            )
        }
        com.slopus.happy.ui.vaults.VaultFolderContent(com.slopus.happy.vaults.VaultFolderFeed.State(entries, loaded = true, complete = true), emptyList(), null, {}, null)
    }

    private fun file(id: String, name: String, type: String, size: Long) =
        com.slopus.happy.vaults.VaultItem(id, VAULT, name = name, kind = com.slopus.happy.vaults.VaultItem.FILE, size = size, mediaType = type, updatedAt = NOW - 7_200_000, latestVersion = 2, version = "1")

    companion object {
        const val CASE = "case"
        private const val ME = "u-sam"
        private const val ANN = "u-ann"
        private const val WEB = "https://acme.happybases.com"
        private const val AGENT_TASK = "a-login"
        private const val AGENT_BOT = "a-release"
        private const val AGENT_SUB = "a-migration"
        private const val AGENT_DIGEST = "a-digest"
        private const val ARTIFACT = "q4reportq4reportq4report"
        private const val SPACE = "t7bgxjt05aexj73frl6ul37e"
        private const val VAULT = "v-files"
        private const val GENERAL = "c-general"
        private const val DM = "c-dm-ann"
        private const val THUMB = "1QcSHQRnh493V4dIh4eXh1h4kJUI"
        private const val TYPED = "Can you check this"
        private val LINKED = ShareSheet.message("Fix login crash", "$WEB/agents/$AGENT_TASK?as=task")
        private const val Q4 = "# Q4 report\n\nRevenue grew 18% over Q3. Churn held at 2.1%.\n\n## Highlights\n\n- Login rework shipped\n- Launch dashboard in beta"
        private val NOW = System.currentTimeMillis()

        private val PEOPLE = mapOf(
            ME to TeamUser(ME, "Sam Park"),
            ANN to TeamUser(ANN, "Ann Lee", photo = THUMB, role = "Admin"),
            "u-joe" to TeamUser("u-joe", "Joe Rivera"),
        )

        private fun joined(channel: Channel) = JoinedChannel(
            channel, Membership(ChannelRole.Admin, NOW, NotifyLevel.All), ReadState(readSeq = 9, lastSeq = 9, unread = 0, mentions = 0, markedUnread = false, updatedAt = NOW),
        )

        private val GENERAL_CHANNEL = Channel(
            GENERAL, ChannelKind.Channel, "general", topic = "Everything Acme", visibility = ChannelVisibility.Public, createdBy = ME,
            createdAt = NOW - 86_400_000, updatedAt = NOW, lastSeq = 9, lastMessageAt = NOW, memberCount = 14, version = "1",
        )
        private val DM_CHANNEL = Channel(
            DM, ChannelKind.Dm, null, dmUserIds = listOf(ME, ANN), createdBy = ME, createdAt = NOW - 86_400_000, updatedAt = NOW, lastSeq = 9, lastMessageAt = NOW, memberCount = 2, version = "1",
        )

        private fun message(seq: Long, author: String, text: String, minutes: Long, files: List<MessagingFile> = emptyList(), previews: List<HappyPreview> = emptyList(), channel: String = GENERAL) = ChannelMessage(
            id = "m$seq", channelId = channel, seq = seq, authorUserId = author, text = text, createdAt = NOW - minutes * 60_000, version = "1",
            attachments = files, linkPreviews = previews.associateBy { it.url },
        )

        private val PHOTO = MessagingFile("sha256:photo", "launch.jpg", "image/jpeg", 220_000, MessagingFileKind.Photo, width = 1200, height = 800, thumbhash = THUMB)
        private val LAUNCH_MESSAGE = message(1, ANN, "Shall we launch on Monday?", 30, files = listOf(PHOTO))
        private val VIDEO_MESSAGE = message(2, "u-joe", "The demo run", 20, files = listOf(MessagingFile("sha256:video", "demo.mp4", "video/mp4", 4_800_000, MessagingFileKind.Video, width = 1280, height = 720, thumbhash = THUMB, durationMs = 42_000)))
        private val FILE_MESSAGE = message(3, ME, "Budget for the launch", 10, files = listOf(MessagingFile("sha256:pdf", "Q4 report.pdf", "application/pdf", 310_000, MessagingFileKind.Document, pages = 12)))

        private val GENERAL_VIEW = ChannelView(
            joined = joined(GENERAL_CHANNEL), members = PEOPLE.keys.map { ChannelMember(it, ChannelRole.Member, NOW) }, loaded = true,
        )
        private val DM_VIEW = ChannelView(
            joined = joined(DM_CHANNEL), members = listOf(ChannelMember(ME), ChannelMember(ANN)), loaded = true,
            messages = listOf(message(1, ANN, "Did the login fix land?", 15, channel = DM)),
        )

        private fun happy(url: String, type: String, title: String?, subtitle: String?, role: String? = null, status: String? = null, image: String? = null, snippet: String? = null, access: Boolean = true) =
            HappyPreview(url, type, access, title, subtitle, role, status, image?.let { HappyPreview.Image(it, null, 256, 256, THUMB) }, snippet)

        /** Each card's message and the server's preview of its link (`linkPreviews`, `kind: "happy"`). */
        private val CARDS: Map<String, Pair<String, HappyPreview>> = mapOf(
            "30-card-task" to happy("$WEB/agents/$AGENT_TASK", "agent", "Fix login crash", "Task · Working", "task", "working"),
            "31-card-bot" to happy("$WEB/agents/$AGENT_BOT", "agent", "Release Bot", "Bot", "bot", "idle", image = "/v0/bots/b-release/avatar"),
            "32-card-channel" to happy("$WEB/surfaces/$GENERAL", "channel", "#general", "Channel · 14 members"),
            "33-card-dm" to happy("$WEB/surfaces/$DM", "channel", "Ann Lee", "Direct message", image = "/v0/users/$ANN/photo"),
            "34-card-person" to happy("$WEB/users/$ANN", "user", "Ann Lee", "Person · Admin", image = "/v0/users/$ANN/photo"),
            "35-card-artifact" to happy("$WEB/artifacts/$ARTIFACT", "artifact", "Q4 report", "Artifact · PDF", image = "/v0/artifacts/$ARTIFACT/cover"),
            "36-card-space" to happy("$WEB/spaces/$SPACE", "space", "Launch dashboard", "App", image = "/v0/spaces/$SPACE/avatar"),
            "37-card-vault-file" to happy("$WEB/surfaces/$VAULT/files/docs/plan.md", "vaultFile", "plan.md", "File in Files"),
            "38-card-message" to happy("$WEB/channels/$GENERAL/messages/m-launch", "message", "Ann Lee", "Message in #general", snippet = "Shall we launch on Monday?"),
            "39-card-photo-message" to happy("$WEB/channels/$GENERAL/messages/m-photo", "message", "Ann Lee", "Message in #general", image = "/v0/messaging/files/sha256:photo/preview", snippet = "Shall we launch on Monday?"),
            "40-card-settings" to happy("happy://settings/members", "settings", "Members", "Settings"),
            "41-card-no-access" to happy("$WEB/agents/a-secret", "agent", null, null, access = false),
        ).mapValues { (_, preview) -> "Have a look: ${preview.url}" to preview }

        private val PICKER: ChatPickerContent by lazy {
            fun agent(id: String, title: String, kind: ConversationKind, minutes: Long, depth: Int = 0) = ChatDestination.Agent(id).let { d ->
                d to ChatPickerChat(
                    d, title,
                    AgentFeedRow.Conversation(
                        id, title, kind, depth, seed = id, activityAt = NOW - minutes * 60_000,
                        taskId = if (kind == ConversationKind.Task) "t-$id" else null, botId = if (kind == ConversationKind.Bot) "b-$id" else null,
                    ),
                    at = NOW - minutes * 60_000,
                )
            }
            val general = ChatDestination.Channel(GENERAL)
            val dm = ChatDestination.Channel(DM)
            val chats = linkedMapOf(
                agent(AGENT_TASK, "Fix login crash", ConversationKind.Task, 2),
                general to ChatPickerChat(general, "general", com.slopus.happy.agent.AgentFeed.channelRow(joined(GENERAL_CHANNEL), ME, PEOPLE), detail = "Ann Lee: Shall we launch on Monday?", at = NOW - 5 * 60_000),
                dm to ChatPickerChat(dm, "Ann Lee", com.slopus.happy.agent.AgentFeed.channelRow(joined(DM_CHANNEL), ME, PEOPLE), detail = "Did the login fix land?", at = NOW - 15 * 60_000),
                agent(AGENT_BOT, "Release Bot", ConversationKind.Bot, 25),
                agent(AGENT_SUB, "Write migration", ConversationKind.Subtask, 40, depth = 1),
                agent(AGENT_DIGEST, "Daily digest", ConversationKind.Bot, 90),
            )
            ChatPickerContent(
                chats, ChatPickerOrder(recent = chats.keys.toList()),
                listOf(ChatPickerChat(ChatDestination.Person("u-joe"), "Joe Rivera", person = PEOPLE.getValue("u-joe"))),
                settled = true,
            )
        }

        /** A picture for every route a preview names: its own colours, so each card's is told apart. */
        private fun picture(path: String): ByteArray {
            val hue = (path.hashCode() and 0xFFFFFF)
            val from = 0xFF000000.toInt() or hue
            val to = 0xFF000000.toInt() or (hue xor 0x7F7F7F)
            val bitmap = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888)
            Canvas(bitmap).drawPaint(Paint().apply { shader = LinearGradient(0f, 0f, 256f, 256f, from, to, Shader.TileMode.CLAMP) })
            return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        }
    }
}
