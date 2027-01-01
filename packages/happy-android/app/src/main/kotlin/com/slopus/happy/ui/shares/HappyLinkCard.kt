package com.slopus.happy.ui.shares

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyShareLinks
import com.slopus.happy.agent.HappyShareRole
import com.slopus.happy.agent.HappyUrl
import com.slopus.happy.agent.Surface
import com.slopus.happy.agent.SurfaceType
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.messaging.Channel
import com.slopus.happy.shares.HappyPreview
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.references.References
import com.slopus.happy.spaces.SpacesClient
import com.slopus.happy.ui.artifacts.ArtifactSlot
import com.slopus.happy.ui.artifacts.ArtifactThumbnails
import com.slopus.happy.ui.artifacts.artifactTile
import com.slopus.happy.ui.chat.PeerSpec
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.connection.LocalHappyLinks
import com.slopus.happy.ui.connection.PersonMark
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.feed.FeedCovers
import com.slopus.happy.sidebar.SidebarFolder
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CancellationException
import java.util.concurrent.ConcurrentHashMap

/** What a Happy link names, as its preview card says it. */
enum class LinkKind { Task, Bot, Subtask, Subagent, Conversation, Artifact, Space, Folder, Channel, Dm, Person, Vault, Surface, File, Message, Settings, Workspace, Project, Quest, Computer, Repository }

/**
 * A Happy link's preview: its [kind], [title] (null where nothing names it yet, the kind then
 * standing in), what [detail] says under it (a member count, a person's role, an artifact's
 * type, a task at work), and its picture: an artifact's [artifact] cover, a person's face
 * ([personId], [photo]). [noAccess]: another server's, or not the reader's to see, said as such.
 */
@Immutable
data class LinkPreview(
    val kind: LinkKind,
    val title: String? = null,
    val detail: LinkDetail? = null,
    val noAccess: Boolean = false,
    val artifact: ArtifactSummary? = null,
    val artifactType: String? = null,
    val personId: String? = null,
    val photo: String? = null,
    /** The server's own line under the title ([HappyPreview.subtitle]), said in place of the kind and [detail]. */
    val subtitle: String? = null,
    /** The server's picture of it: an authenticated route, over its ThumbHash. */
    val image: HappyPreview.Image? = null,
    /** A message link's words, one line under the rest. */
    val snippet: String? = null,
)

/** What a preview says under its title, beside its kind. */
sealed interface LinkDetail {
    data class Members(val count: Int) : LinkDetail
    data object Working : LinkDetail
    data class Words(val text: String) : LinkDetail
}

/**
 * Previews read from what the phone already holds (desktop's instant `LinkPreviewCard`): the
 * connection's references (titles, people and agents read once each and kept, and followed as
 * they change), its vaults, channels and team, and the Spaces read for a card before. Nothing
 * here asks the server; [HappyLinkCard] reads what is missing in the background.
 */
object LinkPreviews {
    /** What the phone holds that a card is filled from. */
    @Immutable
    data class Held(
        val references: References = References(),
        val surfaces: Map<String, Surface> = emptyMap(),
        val channels: Map<String, Channel> = emptyMap(),
        val team: Map<String, TeamUser> = emptyMap(),
        val spaces: Map<String, String> = emptyMap(),
        val busy: Set<String> = emptySet(),
        val me: String? = null,
        /** The sidebar's tab folders, and those read for a card. */
        val folders: Map<String, SidebarFolder> = emptyMap(),
        /** A Happy Cloud server's: it has no Surfaces, and an old `surfaces/<id>` link is a vault's unless a channel or an artifact has the ID. */
        val cloud: Boolean = false,
    )

    /** [url]'s preview on a connection holding [held]; [here] says whether a locked link is this server's. Null for an address that is no Happy link. */
    fun of(url: String, held: Held, here: (HappyUrl) -> Boolean): LinkPreview? {
        val target = HappyReferences.target(url) ?: return null
        val role = HappyShareLinks.parse(url)?.role
        val kind = kindOf(target.link, role, held)
        if (target.locked && !here(target)) return LinkPreview(kind, noAccess = true)
        val refs = held.references
        return when (val link = target.link) {
            is HappyLink.Reference -> when (link.kind) {
                HappyReferenceKind.Agent -> {
                    val entity = refs.agents[link.id]
                    if (entity != null) return LinkPreview(kind, entity.label.ifBlank { null }, LinkDetail.Working.takeIf { link.id in held.busy })
                    when (val read = refs.agentTitles[link.id]) {
                        is References.AgentTitle.Ready -> LinkPreview(kind, read.title.ifBlank { null }, LinkDetail.Working.takeIf { link.id in held.busy })
                        References.AgentTitle.Private, References.AgentTitle.Missing -> LinkPreview(kind, noAccess = true)
                        null -> refs.subagents[link.id]?.let { LinkPreview(LinkKind.Subagent, it.ifBlank { null }) } ?: LinkPreview(kind)
                    }
                }
                HappyReferenceKind.Artifact -> when (val read = refs.artifacts[link.id]) {
                    is References.Artifact.Active -> LinkPreview(kind, read.title.ifBlank { null }, artifact = refs.summaries[link.id], artifactType = read.type)
                    is References.Artifact.Deleted, References.Artifact.Missing -> LinkPreview(kind, (read as? References.Artifact.Deleted)?.title?.ifBlank { null }, noAccess = true)
                    null -> LinkPreview(kind)
                }
                HappyReferenceKind.User -> {
                    val person = held.team[link.id]
                    val name = person?.name?.ifBlank { null } ?: refs.users[link.id]?.ifBlank { null }
                    if (name == null && link.id in refs.missingUsers) LinkPreview(kind, noAccess = true)
                    else LinkPreview(kind, name, person?.role?.let(LinkDetail::Words), personId = link.id, photo = person?.photo)
                }
                HappyReferenceKind.Vault -> LinkPreview(kind, refs.vaults[link.id]?.ifBlank { null })
                HappyReferenceKind.Computer -> LinkPreview(kind, refs.computers?.get(link.id)?.ifBlank { null })
                HappyReferenceKind.Repository -> LinkPreview(kind, refs.repositories?.get(link.id)?.ifBlank { null })
                HappyReferenceKind.Surface, HappyReferenceKind.Channel -> {
                    val artifact = (refs.artifacts[link.id] as? References.Artifact.Active)?.takeIf { kind == LinkKind.Artifact }
                    if (artifact != null) LinkPreview(kind, artifact.title.ifBlank { null }, artifact = refs.summaries[link.id], artifactType = artifact.type)
                    else surface(link.id, kind, held)
                }
                else -> LinkPreview(kind)
            }
            is HappyLink.Space -> LinkPreview(kind, held.spaces[link.id]?.ifBlank { null })
            is HappyLink.Folder -> held.folders[link.id]?.let { LinkPreview(kind).wearing(it) } ?: LinkPreview(kind)
            is HappyLink.Message -> when (val place = link.conversation) {
                is HappyLink.MessagePlace.Agent -> LinkPreview(kind, refs.agents[place.agentId]?.label?.ifBlank { null } ?: (refs.agentTitles[place.agentId] as? References.AgentTitle.Ready)?.title)
                is HappyLink.MessagePlace.Channel -> LinkPreview(kind, channelName(held.channels[place.channelId], held) ?: refs.surfaces[place.channelId]?.ifBlank { null })
            }
            is HappyLink.SurfaceFile -> vaultFile(kind, link.surfaceId, link.path, held)
            is HappyLink.VaultFile -> vaultFile(kind, link.vaultId, link.path, held)
            is HappyLink.File -> LinkPreview(kind, link.path.substringAfterLast('/'), LinkDetail.Words(link.path))
            is HappyLink.Settings -> LinkPreview(kind, null, LinkDetail.Words(link.page))
            is HappyLink.Channel -> LinkPreview(kind, channelName(held.channels[link.channelId], held))
        }
    }

    /** This card of [folder]'s link with its name and its own picture as the phone holds them, live, over what a server's preview said once. */
    fun LinkPreview.wearing(folder: SidebarFolder): LinkPreview =
        copy(title = folder.name.ifBlank { title }, image = folder.icon?.let { HappyPreview.Image(it.path, thumbhash = it.thumbhash, icon = it) })

    private fun vaultFile(kind: LinkKind, id: String, path: String, held: Held) = LinkPreview(
        kind, path.substringAfterLast('/').let { if (held.cloud) it else com.slopus.happy.vaults.VaultNames.shown(it) },
        (held.surfaces[id]?.name ?: held.references.vaults[id] ?: held.references.surfaces[id])?.ifBlank { null }?.let(LinkDetail::Words),
    )

    private fun surface(id: String, kind: LinkKind, held: Held): LinkPreview {
        held.channels[id]?.let { channel ->
            return LinkPreview(kind, channelName(channel, held), LinkDetail.Members(channel.memberCount).takeIf { !channel.isDm && channel.memberCount > 0 })
        }
        val surface = held.surfaces[id]
        val name = surface?.name?.ifBlank { null } ?: held.references.surfaces[id]?.ifBlank { null } ?: held.references.vaults[id]?.ifBlank { null }
        if (surface == null && name == null) return LinkPreview(kind)
        return LinkPreview(kind, name, surface?.members?.size?.takeIf { it > 0 }?.let(LinkDetail::Members))
    }

    private fun channelName(channel: Channel?, held: Held): String? {
        channel ?: return null
        if (!channel.isDm) return channel.name?.ifBlank { null }?.let { "#$it" }
        return channel.others(held.me).mapNotNull { held.team[it]?.name?.ifBlank { null } ?: held.references.users[it] }.joinToString(", ").ifBlank { null }
    }

    /** What [link] is, as precisely as the link and the phone say. */
    fun kindOf(link: HappyLink, role: HappyShareRole?, held: Held): LinkKind = when (link) {
        is HappyLink.Reference -> when (link.kind) {
            HappyReferenceKind.Agent -> when (role) {
                HappyShareRole.Task -> LinkKind.Task
                HappyShareRole.Bot -> LinkKind.Bot
                HappyShareRole.Subtask -> LinkKind.Subtask
                HappyShareRole.Subagent -> LinkKind.Subagent
                HappyShareRole.Session, null -> LinkKind.Conversation
            }
            HappyReferenceKind.Artifact -> LinkKind.Artifact
            HappyReferenceKind.User -> LinkKind.Person
            HappyReferenceKind.Vault -> LinkKind.Vault
            HappyReferenceKind.Surface, HappyReferenceKind.Channel -> when {
                held.channels[link.id]?.isDm == true -> LinkKind.Dm
                held.channels[link.id] != null -> LinkKind.Channel
                held.surfaces[link.id]?.type == SurfaceType.VAULT -> LinkKind.Vault
                held.cloud && link.kind == HappyReferenceKind.Channel -> LinkKind.Channel
                held.cloud && link.id !in held.references.vaults && held.references.artifacts[link.id] is References.Artifact.Active -> LinkKind.Artifact
                held.cloud -> LinkKind.Vault
                else -> LinkKind.Surface
            }
            HappyReferenceKind.Workspace, HappyReferenceKind.Service -> LinkKind.Workspace
            HappyReferenceKind.Project -> LinkKind.Project
            HappyReferenceKind.Quest -> LinkKind.Quest
            HappyReferenceKind.Computer -> LinkKind.Computer
            HappyReferenceKind.Repository -> LinkKind.Repository
        }
        is HappyLink.Space -> LinkKind.Space
        is HappyLink.Folder -> LinkKind.Folder
        is HappyLink.Message -> LinkKind.Message
        is HappyLink.SurfaceFile, is HappyLink.VaultFile, is HappyLink.File -> LinkKind.File
        is HappyLink.Settings -> LinkKind.Settings
        is HappyLink.Channel -> LinkKind.Channel
    }

    /** A kind's glyph and tint where it has no picture. */
    fun glyph(kind: LinkKind): Pair<Ionicon, RowTile> = when (kind) {
        LinkKind.Task -> Ionicon.CheckboxOutline to RowTile.Green
        LinkKind.Bot -> Ionicon.HappyOutline to RowTile.Indigo
        LinkKind.Subtask, LinkKind.Subagent, LinkKind.Conversation -> Ionicon.ChatbubblesOutline to RowTile.Blue
        LinkKind.Artifact -> Ionicon.DocumentTextOutline to RowTile.Purple
        LinkKind.Space -> Ionicon.LayersOutline to RowTile.Blue
        LinkKind.Folder -> Ionicon.FolderOutline to RowTile.Gray
        LinkKind.Channel -> Ionicon.ChatbubbleEllipsesOutline to RowTile.Teal
        LinkKind.Dm, LinkKind.Person -> Ionicon.PersonOutline to RowTile.Gray
        LinkKind.Vault -> Ionicon.FolderOutline to RowTile.Orange
        LinkKind.Surface -> Ionicon.AppsOutline to RowTile.Teal
        LinkKind.File -> Ionicon.DocumentOutline to RowTile.Orange
        LinkKind.Message -> Ionicon.ChatbubbleEllipsesOutline to RowTile.Blue
        LinkKind.Settings -> Ionicon.SettingsOutline to RowTile.Gray
        LinkKind.Workspace, LinkKind.Project -> Ionicon.FolderOpenOutline to RowTile.Gray
        LinkKind.Quest -> Ionicon.FlagOutline to RowTile.Red
        LinkKind.Computer -> Ionicon.DesktopOutline to RowTile.Gray
        LinkKind.Repository -> Ionicon.GitBranchOutline to RowTile.Gray
    }

    /**
     * The server's [preview] as a card says it (`capabilities.happyLinkPreviews`); its access refused is a "No access" card.
     * [cloud]: a Happy Cloud server's, whose `surface` is what a vault's old link reads as.
     */
    fun of(preview: HappyPreview, cloud: Boolean = false): LinkPreview {
        val kind = when (preview.type) {
            "agent" -> when (preview.agentRole) {
                "task" -> LinkKind.Task
                "bot", "automaton" -> LinkKind.Bot
                "subtask" -> LinkKind.Subtask
                else -> LinkKind.Conversation
            }
            "message" -> LinkKind.Message
            "channel" -> LinkKind.Channel
            "vault" -> LinkKind.Vault
            "surface" -> if (cloud) LinkKind.Vault else LinkKind.Surface
            "vaultFile", "file" -> LinkKind.File
            "user" -> LinkKind.Person
            "artifact" -> LinkKind.Artifact
            "space" -> LinkKind.Space
            "folder" -> LinkKind.Folder
            "workspace" -> LinkKind.Workspace
            "project" -> LinkKind.Project
            "quest" -> LinkKind.Quest
            "computer" -> LinkKind.Computer
            "repository" -> LinkKind.Repository
            "settings" -> LinkKind.Settings
            else -> if (cloud) LinkKind.Artifact else LinkKind.Surface
        }
        if (!preview.access) return LinkPreview(kind, noAccess = true)
        return LinkPreview(
            kind, preview.title?.ifBlank { null },
            detail = LinkDetail.Working.takeIf { preview.status == "working" && preview.subtitle == null },
            subtitle = preview.subtitle?.ifBlank { null }, image = preview.image, snippet = preview.snippet?.ifBlank { null },
        )
    }

    /** Space titles read for cards, by connection and ID: read once, kept while the app runs. */
    internal val spaceTitles = ConcurrentHashMap<String, String>()

    /** Folders in none of the reader's spaces read for cards, by connection and ID: as [spaceTitles]. */
    internal val folders = ConcurrentHashMap<String, SidebarFolder>()
}

/** What cards are filled from where no connection is open: a fixture's or a test's data, and which links are its server's. */
val LocalHeldPreviews = androidx.compose.runtime.staticCompositionLocalOf<Pair<LinkPreviews.Held, (HappyUrl) -> Boolean>?> { null }

object HappyLinkCardTags {
    const val CARD = "happyLink.card"
    const val TITLE = "happyLink.title"
    const val DETAIL = "happyLink.detail"
    const val SNIPPET = "happyLink.snippet"
}

@Composable
private fun kindWord(kind: LinkKind): String = stringResource(
    when (kind) {
        LinkKind.Task -> R.string.share_kind_task
        LinkKind.Bot -> R.string.share_kind_bot
        LinkKind.Subtask -> R.string.share_kind_subtask
        LinkKind.Subagent -> R.string.share_kind_subagent
        LinkKind.Conversation -> R.string.share_kind_session
        LinkKind.Artifact -> R.string.share_kind_artifact
        LinkKind.Space -> R.string.share_kind_space
        LinkKind.Folder -> R.string.share_kind_folder
        LinkKind.Channel -> R.string.share_kind_channel
        LinkKind.Dm -> R.string.share_kind_dm
        LinkKind.Person -> R.string.share_kind_person
        LinkKind.Vault -> R.string.share_kind_vault
        LinkKind.Surface -> R.string.share_kind_surface
        LinkKind.File -> R.string.share_kind_file
        LinkKind.Message -> R.string.share_kind_message
        LinkKind.Settings -> R.string.share_kind_settings
        LinkKind.Workspace -> R.string.share_kind_workspace
        LinkKind.Project -> R.string.share_kind_project
        LinkKind.Quest -> R.string.share_kind_quest
        LinkKind.Computer -> R.string.share_kind_computer
        LinkKind.Repository -> R.string.share_kind_repository
    },
)

/**
 * The card a message closes with for the Happy link it shares (desktop's LinkPreviewCard, the
 * artifact card's box: at most 340 wide, padded 8, radius 10, on the words' colour at 6%): a 40
 * square with its picture or its kind's glyph, its live name on one line over its kind and what
 * else is known ("Channel · 12 members", "Task · Working"). It is filled at once from what the
 * open connection holds ([LinkPreviews.of]); what it doesn't hold (an agent, an artifact, a
 * person, a Space) is read in the background, kept, and fills it in. Another server's link, or one
 * the reader may not see, is a neutral "No access" card. A tap opens it as the link does.
 */
@Composable
fun HappyLinkCard(url: String, thumbnails: ArtifactThumbnails? = null, covers: FeedCovers? = null, server: HappyPreview? = null) {
    val sheet = LocalShareSheet.current
    val session = sheet?.session
    if (session == null) {
        // Outside an account's stack (a fixture, a test): what was handed over, opening nothing.
        if (server != null) return LinkCard(LinkPreviews.of(server), null, thumbnails, covers)
        val (held, here) = LocalHeldPreviews.current ?: return
        LinkPreviews.of(url, held, here)?.let { LinkCard(it, null, thumbnails, covers) }
        return
    }
    val features by session.client.conversationFeatures.collectAsStateWithLifecycle()
    if (features.happyLinkPreviews) return ServerLinkCard(session, url, server, thumbnails, covers)
    LocalLinkCard(session, url, thumbnails, covers)
}

/**
 * The card from the server's preview (`capabilities.happyLinkPreviews`): the one its message page
 * carried, else one read for it ([com.slopus.happy.shares.HappyPreviews], a message that came by
 * an event). Until that is in, the phone's own fill stands in, so nothing jumps.
 */
@Composable
private fun ServerLinkCard(session: com.slopus.happy.agent.AgentSession, url: String, server: HappyPreview?, thumbnails: ArtifactThumbnails?, covers: FeedCovers?) {
    val known by session.happyPreviews.known.collectAsStateWithLifecycle()
    val preview = server ?: known[url]
    LaunchedEffect(url, server) {
        if (server != null) session.happyPreviews.keep(listOf(server)) else if (known[url] == null) session.happyPreviews.read(url)
    }
    if (preview == null) return LocalLinkCard(session, url, thumbnails, covers)
    val links = LocalHappyLinks.current
    val folder = linkedFolder(session, url)
    val shown = with(LinkPreviews) { of(preview, session.client.cloud).let { if (folder != null && !it.noAccess) it.wearing(folder) else it } }
    val open = if (links != null && !shown.noAccess) ({ links.open(url, session.connectionId); Unit }) else null
    androidx.compose.runtime.CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
        LinkCard(shown, open, thumbnails, covers)
    }
}

/** The tab folder [url] links to: the sidebar's own, live, else one read once for its card; null for any other link, or until it is known. */
@Composable
private fun linkedFolder(session: com.slopus.happy.agent.AgentSession?, url: String): SidebarFolder? {
    val id = remember(url, session) {
        HappyReferences.target(url)?.takeIf { !it.locked || session?.isHere(it) == true }?.let { (it.link as? HappyLink.Folder)?.id }
    }
    if (session == null || id == null) return null
    val layout by session.sidebarLayout.state.collectAsStateWithLifecycle()
    val available by session.sidebarFoldersAvailable.collectAsStateWithLifecycle()
    val held = layout.folders.firstOrNull { it.id == id }
    val at = "${session.connectionId}:$id"
    return held ?: key(at) {
        produceState(LinkPreviews.folders[at], available, layout.loaded) {
            if (!available || !layout.loaded || value != null) return@produceState
            value = try {
                session.sidebarLayout.readFolder(id)?.also { LinkPreviews.folders[at] = it }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
        }.value
    }
}

/** The card filled from what the phone holds ([LinkPreviews.of]), where the server gives no previews of its own. */
@Composable
private fun LocalLinkCard(session: com.slopus.happy.agent.AgentSession?, url: String, thumbnails: ArtifactThumbnails?, covers: FeedCovers?) {
    val connectionId = session?.connectionId
    val links = LocalHappyLinks.current
    val refs = session?.references
    val references by (refs?.references ?: remember { kotlinx.coroutines.flow.MutableStateFlow(References()) }).collectAsStateWithLifecycle()
    val busy by (refs?.busy ?: remember { kotlinx.coroutines.flow.MutableStateFlow(emptySet<String>()) }).collectAsStateWithLifecycle()
    val surfaces by (session?.surfaces ?: remember { kotlinx.coroutines.flow.MutableStateFlow(com.slopus.happy.agent.SurfaceCatalog()) }).collectAsStateWithLifecycle()
    val team by (session?.team?.users ?: remember { kotlinx.coroutines.flow.MutableStateFlow(emptyMap<String, TeamUser>()) }).collectAsStateWithLifecycle()
    val messaging by (session?.messaging?.list ?: remember { kotlinx.coroutines.flow.MutableStateFlow(com.slopus.happy.messaging.MessagingList()) }).collectAsStateWithLifecycle()
    val target = remember(url) { HappyReferences.target(url) }
    // The background read: what the references don't hold yet, and a Space's title.
    LaunchedEffect(url, session) {
        if (session == null || target == null) return@LaunchedEffect
        if (target.locked && !session.isHere(target)) return@LaunchedEffect
        refs?.read(HappyReferences.linkTags("[]($url)", session::isHere))
        (target.link as? HappyLink.Message)?.conversation?.let { place ->
            if (place is HappyLink.MessagePlace.Agent) refs?.read("<happy-agent id=\"${place.agentId}\"/>")
        }
    }
    val spaceId = (target?.link as? HappyLink.Space)?.id
    val spaceTitle by produceState(spaceId?.let { LinkPreviews.spaceTitles["$connectionId:$it"] }, spaceId, session) {
        if (spaceId == null || session == null || value != null) return@produceState
        value = try {
            SpacesClient(session.client).read(spaceId).title.also { LinkPreviews.spaceTitles["${session.connectionId}:$spaceId"] = it }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
    }
    val folder = linkedFolder(session, url)
    val held = LinkPreviews.Held(
        references, surfaces.surfaces.associateBy { it.id }, messaging.channels.associate { it.channel.id to it.channel }, team,
        spaceId?.let { id -> spaceTitle?.let { mapOf(id to it) } }.orEmpty(), busy, session?.catalog?.value?.userId,
        folder?.let { mapOf(it.id to it) }.orEmpty(), cloud = session?.client?.cloud == true,
    )
    val preview = LinkPreviews.of(url, held) { session?.isHere(it) == true } ?: return
    val open = if (connectionId != null && links != null && !preview.noAccess) ({ links.open(url, connectionId); Unit }) else null
    androidx.compose.runtime.CompositionLocalProvider(LocalAgentPictures provides (session?.pictures ?: LocalAgentPictures.current)) {
        LinkCard(preview, open, thumbnails, covers)
    }
}

/** [preview] drawn; [onOpen] null where it opens nothing. */
@Composable
internal fun LinkCard(preview: LinkPreview, onOpen: (() -> Unit)?, thumbnails: ArtifactThumbnails? = null, covers: FeedCovers? = null) {
    val colors = HappyTheme.colors
    val kind = kindWord(preview.kind)
    val title = when {
        preview.title != null -> preview.title
        preview.noAccess -> stringResource(R.string.share_preview_no_access)
        else -> kind
    }
    val detail = preview.subtitle ?: buildList {
        if (preview.title != null || !preview.noAccess) add(kind)
        if (preview.noAccess && preview.title != null) add(stringResource(R.string.share_preview_no_access))
        when (val more = preview.detail) {
            is LinkDetail.Members -> add(pluralStringResource(R.plurals.share_preview_members, more.count, more.count))
            LinkDetail.Working -> add(stringResource(R.string.share_preview_working))
            is LinkDetail.Words -> add(more.text)
            null -> Unit
        }
    }.distinct().filter { it != title }.joinToString(" · ")
    Row(
        Modifier
            .widthIn(max = PeerSpec.linkCardWidth)
            .fillMaxWidth()
            .clip(RoundedCornerShape(PeerSpec.linkCardRadius))
            .background(colors.text.copy(alpha = PeerSpec.LINK_CARD_GROUND))
            .then(if (onOpen != null) Modifier.clickable(role = Role.Button, onClickLabel = title, onClick = onOpen) else Modifier)
            .padding(PeerSpec.linkCardPadding)
            .testTag(HappyLinkCardTags.CARD),
        horizontalArrangement = Arrangement.spacedBy(PeerSpec.linkCardThumbGap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val square = RoundedCornerShape(PeerSpec.linkCardRadius - PeerSpec.linkCardPadding)
        Box(Modifier.size(PeerSpec.linkCardThumb).clip(square), contentAlignment = Alignment.Center) {
            val artifact = preview.artifact
            val personId = preview.personId
            when {
                preview.noAccess -> Box(Modifier.fillMaxSize().background(RowTile.Gray.fill(colors.dark)), contentAlignment = Alignment.Center) {
                    Icon(Ionicon.LockClosedOutline, 18.dp, RowTile.Gray.ink(colors.dark))
                }
                preview.image?.icon != null -> com.slopus.happy.ui.connection.EntityIconMark(preview.image.icon, PeerSpec.linkCardThumb, PeerSpec.linkCardRadius - PeerSpec.linkCardPadding)
                preview.image != null -> com.slopus.happy.ui.connection.AgentPicture(
                    preview.image.url, preview.image.thumbhash, Modifier.fillMaxSize(), if (preview.kind == LinkKind.Person) androidx.compose.foundation.shape.CircleShape else square,
                )
                artifact != null -> ArtifactSlot(artifact, thumbnails, covers, square, picture = PeerSpec.linkCardThumb, glyph = 18.dp)
                personId != null && preview.title != null -> PersonMark(personId, preview.photo, PeerSpec.linkCardThumb)
                else -> {
                    val (glyph, tint) = preview.artifactType?.let { artifactTile(it) } ?: LinkPreviews.glyph(preview.kind)
                    Box(Modifier.fillMaxSize().background(tint.fill(colors.dark)), contentAlignment = Alignment.Center) { Icon(glyph, 18.dp, tint.ink(colors.dark)) }
                }
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = PeerSpec.linkCardTitle, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(HappyLinkCardTags.TITLE))
            if (detail.isNotEmpty()) {
                Text(detail, style = PeerSpec.linkCardSummary, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(HappyLinkCardTags.DETAIL))
            }
            preview.snippet?.let {
                Text(it, style = PeerSpec.linkCardSummary, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(HappyLinkCardTags.SNIPPET))
            }
        }
    }
}
