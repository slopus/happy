package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.longOrNull

/** One row of an agent connection's home. [key] is stable for the row's whole life. */
@Immutable
sealed interface AgentFeedRow {
    val key: String

    /** Where a section starts: its rows are one card, under its title where [AgentFeedSection.titled]. */
    data class Section(val section: AgentFeedSection) : AgentFeedRow {
        override val key get() = "section-${section.key}"
    }

    /** Desktop's fixed Artifacts row, under Activity: the agent's artifacts, newest first. */
    data object Artifacts : AgentFeedRow {
        override val key get() = "artifacts"
    }

    /** One Space opened in the current account, regardless of version or preview mode; [icon], its own where it has one. */
    data class OpenSpace(val id: String, val title: String, val preview: Boolean, val icon: EntityIcon? = null) : AgentFeedRow {
        override val key get() = "space-$id"
    }

    /** Desktop's Plugins row under Artifacts, where the connection has plugins: those installed and the rest it offers. */
    data object Plugins : AgentFeedRow {
        override val key get() = "plugins"
    }

    /** Desktop's Pipelines row under Plugins, where the server runs pipelines: them and every run. */
    data object Pipelines : AgentFeedRow {
        override val key get() = "pipelines"
    }

    /** Desktop's Automations row under Artifacts, where the server has automata: every one the person sees. */
    data object Automations : AgentFeedRow {
        override val key get() = "automations"
    }

    /** The Widgets page, where the server keeps widgets: every one, live, and "Create a widget". */
    data object Widgets : AgentFeedRow {
        override val key get() = "widgets"
    }

    /** The team's handbook (`nav:handbook`), where the server keeps one: its pages by section, each opening to read. */
    data object Handbook : AgentFeedRow {
        override val key get() = "handbook"
    }

    /** The team's memory (`nav:memory`), read-only: its graph and a table per class. */
    data object Memory : AgentFeedRow {
        override val key get() = "memory"
    }

    /** Files (`nav:files`): every vault of the team the person sees. */
    data object Files : AgentFeedRow {
        override val key get() = "files"
    }

    /** A widget the new sidebar places (`widget:<id>`), drawn as its live card; home lists none on its own. */
    data class Widget(val widget: com.slopus.happy.widgets.Widget) : AgentFeedRow {
        override val key get() = "widget-${widget.id}"
    }

    /** Split tabs in the new sidebar (`split:<id>`): two entries' rows as one row of two halves, each opening its own. Home lists none on its own. */
    data class Split(val id: String, val leading: AgentFeedRow, val trailing: AgentFeedRow) : AgentFeedRow {
        override val key get() = "split-$id"
        val halves: List<AgentFeedRow> get() = listOf(leading, trailing)
    }

    /**
     * A tab folder in the new sidebar (`folder:<id>`): one row of its own,
     * its name beside its own [icon], else [mark] (its first item's row, where that has a picture
     * of its own), else the folder glyph, [expanded] showing its items under
     * it, a level in. [count] is how many of its items the person sees. Home
     * lists none on its own. Shared with the person and not yet opened, it is [new], with who shared it
     * ([sharedBy], null for the person themselves).
     */
    data class TabFolder(
        val id: String,
        val name: String,
        val mark: AgentFeedRow? = null,
        val expanded: Boolean = false,
        val count: Int = 0,
        val new: Boolean = false,
        val sharedBy: String? = null,
        val icon: EntityIcon? = null,
    ) : AgentFeedRow {
        override val key get() = "tabfolder-$id"
    }

    /** The person's inbox (§12), first among home's places: how many of its entries are unread. */
    data class Inbox(val unread: Int) : AgentFeedRow {
        override val key get() = "inbox"
    }

    /** Desktop's Feed row (Activity), first on home, while the computer keeps a feed for the person: how many entries they haven't seen. */
    data class Feed(val unread: Int) : AgentFeedRow {
        override val key get() = "feed"
    }
    /**
     * A vault, standing in the new sidebar as any other tab (`vault:<id>`) or
     * found by search; it opens on its own page. A [locked] one is listed for
     * the team, but the person's role can't open it. [picture]: its own.
     */
    data class Vault(val id: String, val name: String, val locked: Boolean = false, val picture: String? = null, val thumbhash: String? = null) : AgentFeedRow {
        override val key get() = "vault-$id"
    }

    /**
     * A local daemon's Surface: a system monitor, a vault or a chat ([type]), as search
     * finds it; home lists none. It opens on its own page. A [locked] vault
     * is listed for the team, but the person's role can't open it.
     */
    data class Surface(val id: String, val name: String, val type: String, val locked: Boolean = false) : AgentFeedRow {
        override val key get() = "surface-$id"
    }

    /**
     * An artifact standing in the new sidebar (`artifact:<id>`): its picture,
     * else its kind's glyph, and its title, as Artifacts lists it; it opens on
     * its latest version.
     */
    data class Artifact(val summary: com.slopus.happy.artifacts.ArtifactSummary) : AgentFeedRow {
        override val key get() = "artifact-${summary.id}"
    }

    /** The Spaces catalog standing in the new sidebar (`nav:spaces`): Artifacts opened on Spaces. */
    data object SpacesCatalog : AgentFeedRow {
        override val key get() = "spaces-catalog"
    }

    /**
     * A subtask's or helper's conversation standing in the new sidebar on its
     * own (`agent:<id>`): its [title], and home's [conversation] row's mark
     * where home lists it. Its own key, so it never clashes with that row.
     */
    data class AgentEntry(val agentId: String, val title: String, val conversation: Conversation? = null) : AgentFeedRow {
        override val key get() = "agent-entry-$agentId"
    }

    /**
     * A link standing in the new sidebar (`link:<id>`): its title, which an agent
     * wrote, over [place], where it opens, or that it doesn't here ([link] Unknown).
     */
    data class Link(val id: String, val title: String, val link: com.slopus.happy.links.PlaceLink, val computerName: String? = null) : AgentFeedRow {
        override val key get() = "link-$id"
    }

    /**
     * A Happy Cloud server's quest (prototype, `/v0/quests`) as a tab,
     * where the new sidebar places its `quest:<id>` item
     * ([com.slopus.happy.ui.connection.HomeLayoutBlocks.of]), and as search
     * finds it. Its avatar ([icon], else the placeholder its ID picks) and
     * [name]; it opens its own page. Home lists none: [Quests] is their
     * page. Not Happy Agent's project, which is a [Folder].
     */
    data class Quest(val id: String, val name: String, val icon: EntityIcon? = null) : AgentFeedRow {
        override val key get() = "quest-$id"
    }

    /** The Quests page (`nav:quests`): every quest of a Happy Cloud server whose `quests` flag is on. */
    data object Quests : AgentFeedRow {
        override val key get() = "quests"
    }

    /**
     * A project, or one of its worktrees at [depth] 1: its conversations
     * follow, a level in. It opens nothing. A project wears a [mark]; a
     * worktree none. [running]: work runs in one of the conversations under
     * it and none waits on a question (desktop's project and workspace
     * `activity`).
     */
    data class Folder(
        val id: String,
        val name: String,
        val depth: Int,
        val mark: FolderMark? = null,
        val running: Boolean = false,
        val lineChanges: WorkspaceLineChanges? = null,
        /**
         * What archiving this row archives on the computer: a worktree's
         * workspace, with its chats; null for a project, which the agent
         * archives only as a whole project.
         */
        val archive: ArchiveTarget? = null,
    ) : AgentFeedRow {
        override val key get() = "folder-$id"
    }

    /**
     * A channel the person is in, under Channels: "# name", a lock for a
     * [private] one. Unread, its name is bold with [unread] beside it,
     * [mentions] of the person standing out; [marked] alone (marked unread,
     * no count) is a dot. Its own [icon], where it has one, stands in for
     * the # or the lock; [admin]: the person is one of its admins.
     */
    data class Channel(
        val channelId: String,
        val name: String,
        val private: Boolean = false,
        val unread: Int = 0,
        val mentions: Int = 0,
        val marked: Boolean = false,
        val notify: com.slopus.happy.messaging.NotifyLevel = com.slopus.happy.messaging.NotifyLevel.Mentions,
        val defaultNotify: com.slopus.happy.messaging.NotifyLevel? = null,
        val notifyInherited: Boolean = false,
        val icon: EntityIcon? = null,
        val admin: Boolean = false,
        /** The server's `canEdit` for it; null from an older server, where [admin] and the person's ownership say. */
        val canEdit: Boolean? = null,
    ) : AgentFeedRow {
        override val key get() = "channel-$channelId"
    }

    /** A direct message, under Direct messages: the [people] in it but the reader, by name and face; unread as a channel is. */
    data class DirectMessage(
        val channelId: String,
        val people: List<TeamUser>,
        val unread: Int = 0,
        val mentions: Int = 0,
        val marked: Boolean = false,
        val notify: com.slopus.happy.messaging.NotifyLevel = com.slopus.happy.messaging.NotifyLevel.All,
    ) : AgentFeedRow {
        override val key get() = "dm-$channelId"
    }

    /**
     * A Space or an automaton someone shared with the person, in Recent by when it was shared
     * (`GET /v0/shares`): [byName] is who shared it, as home names them; [new] until the person opens it.
     * An automaton opens its conversation ([agentId]); a Space its published version.
     */
    data class Shared(
        val item: com.slopus.happy.shares.ShareItem,
        val title: String,
        val byUserId: String,
        val byName: String?,
        val at: Long,
        val new: Boolean,
        val message: String? = null,
        val agentId: String? = null,
        val canShare: Boolean = false,
    ) : AgentFeedRow {
        override val key get() = "shared-${item.wire}"
    }

    /** One conversation; its subtasks follow it, a level in. */
    data class Conversation(
        val agentId: String,
        /** The bot's or task's name, the agent's title, or null before it has one. */
        val title: String?,
        val kind: ConversationKind,
        val depth: Int,
        /** A bot's picture as the agent serves it (`/v0/bots/:id/avatar`) and its ThumbHash; null where it has none. */
        val picture: String? = null,
        val thumbhash: String? = null,
        /** What a bot or task wears without a picture: the placeholder its own ID picks (happy-ios's `.placeholder(seed:)`). */
        val seed: String? = null,
        /** The person's Happy (the `chief_of_staff` bot): Happy's mark, as on happy-ios. */
        val happy: Boolean = false,
        val working: Boolean = false,
        val unread: Boolean = false,
        /** A question waits for the person. */
        val blocked: Boolean = false,
        val activityAt: Long = 0,
        /** The conversation this subtask is under; null for any other. */
        val parentId: String? = null,
        /** Its turn sits in a scheduled wait. */
        val waiting: Boolean = false,
        /** One of its subtasks listed under it is [running]. */
        val delegating: Boolean = false,
        val workspaceId: String? = null,
        val lineChanges: WorkspaceLineChanges? = null,
        /** A task's own row: the task's ID. */
        val taskId: String? = null,
        /** A draft task (`draft: true`): the person's alone, its agent unstarted, until its first message. */
        val draft: Boolean = false,
        /** A bot's own row: the bot's ID. */
        val botId: String? = null,
        /** The person may rename this bot and change its picture ([botCanRename]). */
        val canRename: Boolean = false,
        /** A task's [picture] is an icon of its own (happy-cluster's `avatar`), not its author's face: Remove icon is offered. */
        val ownIcon: Boolean = false,
        /** A task's own icon, drawn as a built-in icon's tinted tile ([EntityIcon.look]) or as a picture. */
        val icon: EntityIcon? = null,
        /** Unread mentions of the person here (§3.3); a task's own row counts all its conversations'. */
        val mentions: Int = 0,
        /** The GenUI forms waiting here (the server's summary); its top label goes under the title. */
        val forms: com.slopus.happy.forms.PendingSummary? = null,
        /** What the task has as its content, where this app shows it: its mark, and what it is called before it has a name. */
        val content: com.slopus.happy.content.ContentKind? = null,
        /** What swiping this row away does on the computer ([ArchiveTarget]); null where home offers nothing. */
        val archive: ArchiveTarget? = null,
    ) : AgentFeedRow {
        override val key get() = "agent-$agentId"

        /**
         * This row as its line draws it (iOS 2932427fe): what only orders or
         * nests it ([activityAt], [parentId]) or only opens it elsewhere
         * ([workspaceId]) left out, so a working agent's activity ticking
         * redraws nothing.
         */
        fun drawn(): Conversation = if (activityAt == 0L && parentId == null && workspaceId == null) this else copy(activityAt = 0, parentId = null, workspaceId = null)

        /**
         * Desktop's `activity == "running"` (summaryActivity): a question
         * waiting on the person outranks everything; then work handed to a
         * subtask counts as this conversation's; then its own turn runs,
         * outside a scheduled wait. A running conversation's title shimmers.
         */
        val running: Boolean get() = !blocked && forms == null && (delegating || (working && !waiting))
    }
}

/** One of home's fixed places, a page of the phone's own: Activity, Artifacts, Automations, Plugins, Pipelines, Widgets, Quests, Handbook, Memory or Files. */
val AgentFeedRow.homePage: Boolean
    get() = this is AgentFeedRow.Inbox || this is AgentFeedRow.Feed || this == AgentFeedRow.Artifacts || this is AgentFeedRow.OpenSpace || this == AgentFeedRow.Plugins ||
        this == AgentFeedRow.Pipelines || this == AgentFeedRow.Automations || this == AgentFeedRow.Widgets || this.teamPage

/** Quests, Handbook, Memory or Files: the team's own pages, which open from a place row as the rest do. */
val AgentFeedRow.teamPage: Boolean
    get() = this == AgentFeedRow.Quests || this == AgentFeedRow.Handbook || this == AgentFeedRow.Memory || this == AgentFeedRow.Files

enum class ConversationKind { Bot, Task, Project, Subtask }

/**
 * What swiping a home row away asks the computer. A task (`task`, its task
 * ID) on Happy Cloud is left ([AgentSession.leave]), so a team's task is
 * never archived for everyone by a swipe. On a person's own Happy Agent,
 * which never cleans up a task everyone has left, it is archived
 * ([AgentSession.archive]) where they may, else left ([task]). One
 * conversation (`agent`, its agent ID: a project's chat) or a worktree's
 * workspace (`workspace`, its workspace ID, with its chats) is archived. A
 * subtask offers nothing, as on iOS: it is part of its task, so archiving
 * it would archive it for everyone in the task. Nor does a bot.
 */
@Immutable
data class ArchiveTarget(
    val kind: String,
    val id: String,
    /** Left rather than archived: out of the person's list, the task itself untouched. */
    val leaves: Boolean = false,
) {
    companion object {
        /**
         * [task]'s, on Happy Cloud ([cloud]) or a computer. One that doesn't say who may archive it
         * (`canArchive`) is the person's to archive only where they are the computer's one person.
         */
        fun task(id: String, task: JsonObject, cloud: Boolean, onePerson: Boolean): ArchiveTarget {
            val canArchive = (task["canArchive"] as? JsonPrimitive)?.booleanOrNull ?: onePerson
            return ArchiveTarget("task", id, leaves = cloud || !canArchive)
        }
    }
}

/** What a project's folder wears (API.md "Projects", `avatar`). */
@Immutable
sealed interface FolderMark {
    /** The project picture the person chose or the agent made, read from [path] over its [thumbhash]. */
    data class Picture(val path: String, val thumbhash: String?) : FolderMark

    /** The built-in home project (`{ "kind": "home" }`): desktop's home glyph; it has no picture. */
    data object Home : FolderMark

    /** No picture: the placeholder the project's ID picks, as everything else without one wears. */
    data class Placeholder(val seed: String) : FolderMark

    companion object {
        /**
         * [project]'s mark from its `avatar`: `kind: "image"` is a picture
         * at `GET /v0/projects/:id/avatar`, `kind: "home"` the home
         * project; null or anything else is no picture. The wire carries
         * no URL (desktop's `avatar.url` is its own renderer's projection),
         * so the picture is always the agent's own, read over the tunnel.
         */
        fun of(id: String, project: JsonObject): FolderMark {
            val avatar = project["avatar"] as? JsonObject
            return when (avatar?.string("kind")) {
                "image" -> Picture("/v0/projects/${AgentClient.escape(id)}/avatar", avatar.string("thumbhash"))
                "home" -> Home
                else -> Placeholder(id)
            }
        }
    }
}

/** Home's sections; [Tasks] is Recent. */
enum class AgentFeedSection(val key: String) {
    Spaces("spaces"), Places("places"), Bots("bots"), Tasks("tasks"), Projects("projects"),
    /** Happy Messaging's, each under its title: the person's channels, then their DMs. */
    Channels("channels"), DirectMessages("dms");

    /**
     * A section with its title over it (Steve: every section keeps its title
     * on a phone, as desktop's sidebar does): all but the places card, which
     * has none.
     */
    val titled: Boolean get() = this != Places

    /**
     * Listed empty too, as the way to a first one: its title's + makes it (Channels, Direct
     * messages, Bots). Home drops an empty Bots where the person may make no bot ([withoutEmptyBots]).
     */
    val actionable: Boolean get() = this == Channels || this == DirectMessages || this == Bots
}

/** What home shows for an agent connection. [loaded] is false until a snapshot (cached or read) is in. */
@Immutable
data class AgentFeed(
    val loaded: Boolean = false,
    val rows: List<AgentFeedRow> = emptyList(),
    /** Enables remote Space search results even when no Space is open. */
    val spaces: Boolean = false,
    /** The server shows its quests (its `quests` flag): their page, and the quests search finds. */
    val quests: Boolean = false,
    /** Those quests as last read, newest first, for search to find by name; home draws none of them. */
    val questList: List<com.slopus.happy.quests.Quest> = emptyList(),
    /** The Chief of Staff's name as the server calls it ([AgentCatalog.chiefOfStaffName]), for when its row isn't here. */
    val chiefOfStaff: String? = null,
) {
    val conversations: List<AgentFeedRow.Conversation> get() = rows.filterIsInstance<AgentFeedRow.Conversation>()

    /** Each conversation's row with the GenUI forms waiting there ([AgentFeedRow.Conversation.forms]); [forms] by agent ID. */
    fun withForms(forms: Map<String, com.slopus.happy.forms.PendingSummary>): AgentFeed {
        if (forms.isEmpty() && rows.none { (it as? AgentFeedRow.Conversation)?.forms != null }) return this
        return copy(rows = rows.map { row -> if (row is AgentFeedRow.Conversation && row.forms != forms[row.agentId]) row.copy(forms = forms[row.agentId]) else row })
    }

    /** The name home shows for [agentId]'s row; null if home has no row for it or the row has no name yet. */
    fun title(agentId: String): String? = rows.firstNotNullOfOrNull { row ->
        (row as? AgentFeedRow.Conversation)?.takeIf { it.agentId == agentId }?.title
    }

    companion object {
        val Empty = AgentFeed()

        /** The name of a task with content; null while it has none of its own yet, whatever the server calls it meanwhile. */
        fun contentTitle(name: String?): String? = name?.takeIf { it.isNotBlank() && it != AgentCatalog.DRAFT_NAME }

        /** Home's row for a channel or direct message [me] is in, with [users]' names and faces. */
        fun channelRow(joined: com.slopus.happy.messaging.JoinedChannel, me: String?, users: Map<String, TeamUser>): AgentFeedRow {
            val read = joined.read
            return if (joined.channel.isDm) {
                val people = joined.channel.others(me).map { id -> users[id] ?: TeamUser(id) }
                AgentFeedRow.DirectMessage(joined.id, people, read.unread, read.mentions, read.markedUnread, joined.membership.notify)
            } else {
                AgentFeedRow.Channel(
                    joined.id, joined.channel.name.orEmpty(), joined.channel.isPrivate, read.unread, read.mentions, read.markedUnread, joined.membership.notify,
                    joined.channel.defaultNotify, joined.membership.notifyInherited, joined.channel.icon, joined.membership.role == com.slopus.happy.messaging.ChannelRole.Admin, joined.channel.canEdit,
                )
            }
        }

        /**
         * iOS's home (SidebarRows.swift), in the agent's own orders, never
         * by activity, so nothing moves while nothing is done: desktop's places
         * (Activity, Artifacts, Plugins, Pipelines; the phone's drawer's
         * order), then the bots (catalog order; on Happy Cloud every bot is
         * the caller's own conversation, the Chief of Staff's too), then
         * Recent: the tasks in the person's list, on Happy Cloud ([recent])
         * by when they were last active, newest first (happy-cluster
         * docs/pinned-tasks.md, "Recent order"), elsewhere in the person's
         * list order. Every section but the places stands under its title. Then the
         * projects, each a folder over its root workspace's conversations,
         * then each worktree's folder over its own. Under each conversation, its active subtasks, at most two
         * levels (API.md, "Agents"); a worktree a bot's or task's subtask
         * works in is listed under that subtask only. Archived ones and
         * hidden subagents are left out, and the projects altogether while
         * the person hides them on the desktop
         * ([AgentCatalog.projectsHidden]). Surfaces are no rows (desktop
         * c17b54ce): they open from links and search. What this phone has
         * on its way ([intents]) shows already: a chat read has no dot, a
         * task, bot or subtask archived is gone, a task or bot renamed
         * wears its new name.
         */
        fun derive(
            catalog: AgentCatalog,
            git: Map<String, WorkspaceLineChanges> = emptyMap(),
            /** Happy Cloud's counts by task and subtask, in place of [git]'s by workspace. */
            taskChanges: TaskLineChanges = TaskLineChanges(),
            intents: IntentOverlay = IntentOverlay(),
            /** The Feed's unread count; null where there is no Feed. */
            feedUnread: Int? = null,
            /** Team members read so far ([TeamDirectory]), whose faces their tasks wear. */
            users: Map<String, TeamUser> = emptyMap(),
            /** The connection has plugins: a Plugins row under Artifacts. */
            plugins: Boolean = false,
            /** The server runs pipelines: a Pipelines row under Plugins. */
            pipelines: Boolean = false,
            /** The server has automata: an Automations row under Artifacts. */
            automations: Boolean = false,
            /** The server keeps widgets: a Widgets row after the other places. */
            widgets: Boolean = false,
            /** The server keeps a handbook: a Handbook row after Widgets. */
            handbook: Boolean = false,
            /** The person may read the team's memory: a Memory row after Handbook. */
            memory: Boolean = false,
            /** The server keeps vaults: a Files row after Memory. */
            files: Boolean = false,
            /** Recent by last activity, as Happy Cloud orders it; the person's list order where false. */
            recent: Boolean = false,
            /** A Happy Cloud server, where a task's swipe leaves it; a computer's archives it ([ArchiveTarget]). */
            cloud: Boolean = false,
            /** Happy Messaging's channels and DMs, where the server has it: their sections after everything else. */
            messaging: com.slopus.happy.messaging.MessagingList? = null,
            spaces: Boolean = false,
            /** The person's reads by agent ID: their unread mentions. */
            reads: Map<String, ConversationRead> = emptyMap(),
            /** Subtasks left out of every section (§11, `sidebar.hideSubtasks`); reached from their parent, search and links. */
            hideSubtasks: Boolean = false,
            /** The inbox's unread (§12); null where the server keeps none, and home has no Inbox row. */
            inboxUnread: Int? = null,
            /** What was shared with the person (`GET /v0/shares`), newest first: in Recent by when it was shared. */
            shared: List<com.slopus.happy.shares.SharedEntry> = emptyList(),
            /** A Happy Cloud server shows its quests (its `quests` flag): their page among the places. */
            quests: Boolean = false,
            /** Those quests as last read ([AgentFeed.questList]). */
            questList: List<com.slopus.happy.quests.Quest> = emptyList(),
            /** The server's tasks have content (its `documents` flag); off, one that does is the plain task it is. */
            contents: Boolean = false,
        ): AgentFeed {
            if (!catalog.loaded) return Empty
            val removed = intents.removed
            val rows = ArrayList<AgentFeedRow>()
            val shown = HashSet<String>()
            val owners = catalog.rootOwners()

            fun active(resource: JsonObject) = !resource.isArchived() && (resource.string("status") ?: "active") == "active"

            /** Adds the conversation's row and its subtasks'; whether it is running. */
            fun agentRows(
                agentId: String, title: String?, kind: ConversationKind, depth: Int,
                picture: String? = null, thumbhash: String? = null, parentId: String? = null, nesting: Int = 0,
                seed: String? = null, happy: Boolean = false, taskId: String? = null, draft: Boolean = false,
                botId: String? = null, canRename: Boolean = false, mentions: Int? = null, ownIcon: Boolean = false, icon: EntityIcon? = null,
                /** A bot muted on the desktop: listed, its subtasks too, without activity or unread (iOS SidebarRows' `muted`). */
                muted: Boolean = false,
                content: com.slopus.happy.content.ContentKind? = null,
                archive: ArchiveTarget? = null,
            ): Boolean {
                if (agentId in removed) return false
                val agent = catalog.agents[agentId] ?: return false
                val wire = AgentCatalog.decodeAgent(agent) ?: return false
                if (wire.archived || !wire.visible || !shown.add(agentId)) return false
                val at = rows.size
                rows += AgentFeedRow.Conversation(
                    agentId = agentId,
                    title = if (content != null) contentTitle(title) else title?.takeIf { it.isNotBlank() } ?: wire.title?.takeIf { it.isNotBlank() },
                    kind = kind,
                    depth = depth,
                    picture = picture,
                    thumbhash = thumbhash,
                    seed = seed,
                    happy = happy,
                    working = !muted && wire.working,
                    unread = !muted && wire.unread != null && agentId !in intents.read,
                    blocked = !muted && wire.pendingQuestionId != null,
                    activityAt = wire.unread?.since ?: wire.updatedAt,
                    parentId = parentId,
                    waiting = !muted && wire.wait != null,
                    workspaceId = catalog.conversationOf(wire, owners),
                    lineChanges = (
                        taskId?.let(taskChanges.tasks::get)
                            ?: taskChanges.agents[agentId]?.takeIf { kind == ConversationKind.Subtask }
                            ?: wire.workspaceId?.let(git::get)
                        )?.takeIf { it.visible },
                    taskId = taskId,
                    draft = draft,
                    botId = botId,
                    canRename = canRename,
                    ownIcon = ownIcon,
                    icon = icon,
                    mentions = if (muted) 0 else mentions ?: reads[agentId]?.mentions ?: 0,
                    content = content,
                    archive = archive,
                )
                var delegating = false
                if (hideSubtasks) {
                    // Hidden (§11), a subtask at work still shows on the conversation that made it.
                    delegating = !muted && (agent["subtasks"] as? JsonArray).orEmpty().any { child ->
                        (child as? JsonObject)?.string("id")?.let(catalog.agents::get)?.let(AgentCatalog::decodeAgent)?.let { !it.archived && it.working } == true
                    }
                } else if (nesting < 2) {
                    for (child in (agent["subtasks"] as? JsonArray).orEmpty()) {
                        val childId = (child as? JsonObject)?.string("id") ?: continue
                        // A subtask has no swipe, as on iOS: it is part of its task, which is left as a whole.
                        if (agentRows(childId, null, ConversationKind.Subtask, depth + 1, parentId = agentId, nesting = nesting + 1, muted = muted)) delegating = true
                    }
                }
                val row = rows[at] as AgentFeedRow.Conversation
                if (delegating) rows[at] = row.copy(delegating = true)
                return (rows[at] as AgentFeedRow.Conversation).running
            }

            /** Marks the folder at [at] running when a conversation listed after it runs and none waits on a question. */
            fun folderActivity(at: Int) {
                val under = rows.subList(at + 1, rows.size).filterIsInstance<AgentFeedRow.Conversation>()
                if (under.none { it.blocked } && under.any { it.running }) rows[at] = (rows[at] as AgentFeedRow.Folder).copy(running = true)
            }

            fun section(section: AgentFeedSection, body: () -> Unit) {
                val at = rows.size
                rows += AgentFeedRow.Section(section)
                body()
                if (rows.size == at + 1) rows.removeAt(at)
            }

            val bots = catalog.bots.values.filter(::active).sortedWith(byOrderKey)
            val tasks = catalog.memberships.values.sortedWith(if (recent) byRecent(catalog) else byOrderKey)
                .mapNotNull { membership -> membership.string("taskId")?.let(catalog.tasks::get)?.takeIf(::active)?.let { it to recentAt(catalog, membership) } }
            // The worktrees bots' and tasks' subtasks work in: listed under those subtasks, not again under their project.
            val owned = HashSet<String>()
            fun collect(agentId: String) {
                for (child in (catalog.agents[agentId]?.get("subtasks") as? JsonArray).orEmpty()) {
                    val id = (child as? JsonObject)?.string("id") ?: continue
                    (catalog.agents[id] ?: child).string("workspaceId")?.let(owned::add)
                    collect(id)
                }
            }
            (bots + tasks.map { it.first }).forEach { owner -> (owner["agent"] as? JsonObject)?.string("id")?.let(::collect) }

            /** A bot's row and its subtasks', as the Bots list draws it. */
            fun botRows(bot: JsonObject) {
                val agentId = (bot["agent"] as? JsonObject)?.string("id") ?: return
                val id = bot.string("id") ?: return
                // Hidden or muted on the desktop, as its sidebar has it (desktop 731c8bbc, 1dc8b566).
                if (DesktopSettings.botHidden(catalog.settingValues, id) || id in removed) return
                // Its picture or built-in icon, as a task's (`capabilities.entityPictures`).
                val icon = EntityIcon.bot(bot)
                val happy = bot.string("systemKey") == "chief_of_staff"
                agentRows(
                    agentId, intents.titles[id] ?: bot.string("name"), ConversationKind.Bot, 0, icon?.path, icon?.thumbhash, seed = id, happy = happy,
                    muted = DesktopSettings.botMuted(catalog.settingValues, id),
                    botId = id, canRename = botCanRename(bot), icon = icon,
                )
            }
            /** A task's mentions of the person: its conversations' together (§1.8). */
            val taskMentions = HashMap<String, Int>()
            for (read in reads.values) read.taskId?.let { taskMentions[it] = (taskMentions[it] ?: 0) + read.mentions }
            /** A task's row and its subtasks', in Recent. */
            fun taskRows(task: JsonObject) {
                val agentId = (task["agent"] as? JsonObject)?.string("id") ?: return
                val id = task.string("id")
                if (id != null && id in removed) return
                val draft = (task["draft"] as? JsonPrimitive)?.content == "true"
                // A task's own icon first (happy-cluster's `avatar`). Without one, in a team a task wears its
                // author's face (iOS a2597f4d6): the person's own from the profile, another member's as read,
                // else that member's placeholder.
                val icon = EntityIcon.task(task)
                val author = task.string("ownerUserId")?.takeIf { catalog.userId != null }
                val photo = when (author) {
                    null -> null
                    catalog.userId -> catalog.profilePhoto
                    else -> users[author]?.photo
                }
                agentRows(
                    agentId, id?.let(intents.titles::get) ?: task.string("name"), ConversationKind.Task, 0,
                    picture = icon?.path ?: author?.takeIf { photo != null }?.let(TeamUser::photoPath), thumbhash = if (icon != null) icon.thumbhash else photo,
                    seed = author ?: id ?: agentId,
                    taskId = id, ownIcon = icon != null, icon = icon,
                    draft = draft,
                    mentions = id?.let(taskMentions::get) ?: 0,
                    content = if (contents) catalog.contentOf(agentId, task) else null,
                    // A draft is thrown away from its menu instead.
                    archive = id?.takeIf { !draft }?.let { ArchiveTarget.task(it, task, cloud, onePerson = catalog.userId == null) },
                )
            }
            fun channelRow(joined: com.slopus.happy.messaging.JoinedChannel): AgentFeedRow = channelRow(joined, catalog.userId, users)

            // The drawer's order (Steve): the inbox, Activity, Artifacts, Automations, then Plugins, Pipelines and Widgets;
            // then the team's Quests, Handbook, Memory and Files.
            section(AgentFeedSection.Places) {
                inboxUnread?.let { rows += AgentFeedRow.Inbox(it) }
                feedUnread?.let { rows += AgentFeedRow.Feed(it) }
                rows += AgentFeedRow.Artifacts
                if (automations) rows += AgentFeedRow.Automations
                if (plugins) rows += AgentFeedRow.Plugins
                if (pipelines) rows += AgentFeedRow.Pipelines
                if (widgets) rows += AgentFeedRow.Widgets
                if (quests) rows += AgentFeedRow.Quests
                if (handbook) rows += AgentFeedRow.Handbook
                if (memory) rows += AgentFeedRow.Memory
                if (files) rows += AgentFeedRow.Files
            }
            // Channels and DMs after the places, above the bots, as iOS lists them (SidebarRows).
            // What the reader hid has no row: the server's layout never places it, so it
            // would stand on top of the recents for good.
            if (messaging?.available == true) {
                rows += AgentFeedRow.Section(AgentFeedSection.Channels)
                messaging.named.forEach { if (!it.membership.hidden) rows += channelRow(it) }
                rows += AgentFeedRow.Section(AgentFeedSection.DirectMessages)
                messaging.dms.forEach { if (!it.membership.hidden) rows += channelRow(it) }
            }
            // Kept though every bot is hidden: its + may make the first ([withoutEmptyBots] drops it where it can't).
            rows += AgentFeedRow.Section(AgentFeedSection.Bots)
            bots.forEach(::botRows)
            fun sharedRow(entry: com.slopus.happy.shares.SharedEntry) {
                // An automaton home already lists, or one with no conversation to open, isn't listed again.
                if (entry.agentId != null && entry.agentId in shown) return
                if (entry.item is com.slopus.happy.shares.ShareItem.Automaton && entry.agentId == null) return
                rows += AgentFeedRow.Shared(
                    entry.item, entry.title, entry.byUserId,
                    byName = if (entry.byUserId == catalog.userId) null else users[entry.byUserId]?.name?.takeIf { it.isNotBlank() },
                    at = entry.at, new = entry.new, message = entry.message, agentId = entry.agentId, canShare = entry.canShare,
                )
            }
            section(AgentFeedSection.Tasks) {
                // Shared things by when they were shared, among the tasks by their activity; first where Recent keeps the person's order.
                val pending = shared.sortedByDescending { it.at }.toMutableList()
                for ((task, at) in tasks) {
                    if (recent) while (pending.isNotEmpty() && pending.first().at > at) sharedRow(pending.removeAt(0))
                    else while (pending.isNotEmpty()) sharedRow(pending.removeAt(0))
                    taskRows(task)
                }
                pending.forEach(::sharedRow)
            }
            if (!catalog.projectsHidden) section(AgentFeedSection.Projects) {
                catalog.projects.values.filter(::active).sortedWith(byOrderKey).forEach { project ->
                    val id = project.string("id") ?: return@forEach
                    val projectAt = rows.size
                    rows += AgentFeedRow.Folder(id, project.string("name").orEmpty(), 0, FolderMark.of(id, project), lineChanges = git[id]?.takeIf { it.visible })
                    fun series(owner: JsonObject, depth: Int) {
                        (owner["agents"] as? JsonArray).orEmpty().forEach { embedded ->
                            val agentId = (embedded as? JsonObject)?.string("id") ?: return@forEach
                            // A workspace-bound subtask shows under the work that made it.
                            if (catalog.agents[agentId]?.get("subtask")?.toString() == "true") return@forEach
                            agentRows(agentId, null, ConversationKind.Project, depth, archive = ArchiveTarget("agent", agentId))
                        }
                    }
                    series(project, 1)
                    catalog.workspaces.values
                        // One archiving here is gone at once, with its chats.
                        .filter { it.string("projectId") == id && it.string("id") != id && active(it) && it.string("id") !in owned && it.string("id") !in removed }
                        .sortedWith(byOrderKey)
                        .forEach { workspace ->
                            val workspaceAt = rows.size
                            val workspaceId = workspace.string("id").orEmpty()
                            rows += AgentFeedRow.Folder(
                                workspaceId, workspace.string("name").orEmpty(), 1, lineChanges = git[workspaceId]?.takeIf { it.visible },
                                archive = ArchiveTarget("workspace", workspaceId),
                            )
                            series(workspace, 2)
                            folderActivity(workspaceAt)
                        }
                    folderActivity(projectAt)
                }
            }
            return AgentFeed(loaded = true, rows = rows, spaces = spaces, quests = quests, questList = if (quests) questList else emptyList(), chiefOfStaff = catalog.chiefOfStaffName())
        }

        /**
         * Recent's order: `max(agent.lastActivityAt, membership.returnedAt)`
         * newest first, then by task ID (docs/pinned-tasks.md).
         */
        private fun byRecent(catalog: AgentCatalog): Comparator<JsonObject> =
            compareByDescending<JsonObject> { recentAt(catalog, it) }.thenBy { it.string("taskId") }

        private fun recentAt(catalog: AgentCatalog, membership: JsonObject): Long {
            val taskId = membership.string("taskId")
            val agentId = (catalog.tasks[taskId]?.get("agent") as? JsonObject)?.string("id")
            val active = (agentId?.let(catalog.agents::get)?.get("lastActivityAt") as? JsonPrimitive)?.longOrNull ?: 0
            val back = (membership["returnedAt"] as? JsonPrimitive)?.longOrNull ?: 0
            return maxOf(active, back)
        }

        private val byOrderKey = compareBy<JsonObject>({ it.string("orderKey") ?: "\uFFFF" }, { it.string("id") ?: it.string("taskId") })

        /** [next] with every row equal to one in [previous] kept as that instance, so Compose skips it. */
        fun reuse(previous: AgentFeed?, next: AgentFeed): AgentFeed {
            if (previous == null) return next
            if (previous == next) return previous
            val old = previous.rows.associateBy { it.key }
            return next.copy(rows = next.rows.map { row -> old[row.key]?.takeIf { it == row } ?: row })
        }
    }
}

/** This feed without Bots' heading where nothing is under it: where the person may make no bot, an empty title says nothing. */
fun AgentFeed.withoutEmptyBots(): AgentFeed {
    val at = rows.indexOf(AgentFeedRow.Section(AgentFeedSection.Bots))
    if (at < 0 || rows.getOrNull(at + 1).let { it != null && it !is AgentFeedRow.Section }) return this
    return copy(rows = rows.filterIndexed { i, _ -> i != at })
}

/** The name of the bot whose own conversation is [agentId] (its row's, a rename on its way too); null for anything else. */
fun AgentFeed.botName(agentId: String): String? =
    rows.firstNotNullOfOrNull { row -> (row as? AgentFeedRow.Conversation)?.takeIf { it.botId != null && it.agentId == agentId }?.title?.takeIf { it.isNotBlank() } }

/**
 * The Chief of Staff's name as the computer calls it: the `chief_of_staff` bot's row's ([AgentFeedRow.Conversation.happy]),
 * a rename on its way too, else the server's ([AgentFeed.chiefOfStaff]); null until known, for the generic words.
 */
fun AgentFeed.chiefOfStaffName(): String? =
    rows.firstNotNullOfOrNull { row -> (row as? AgentFeedRow.Conversation)?.takeIf { it.happy }?.title?.takeIf { it.isNotBlank() } }
        ?: chiefOfStaff

