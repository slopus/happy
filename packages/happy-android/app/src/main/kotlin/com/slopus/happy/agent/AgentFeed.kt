package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull

/** One row of an agent connection's home. [key] is stable for the row's whole life. */
@Immutable
sealed interface AgentFeedRow {
    val key: String

    /** Where a section starts: its rows are one card, under its title where [AgentFeedSection.titled]; a pin group's [id] tells its cards apart. */
    data class Section(val section: AgentFeedSection, val id: String? = null) : AgentFeedRow {
        override val key get() = "section-${section.key}" + (id?.let { "-$it" } ?: "")
    }

    /**
     * A pin group's title over its card (happy-cluster docs/pinned-tasks.md):
     * its icon, name and a chevron; its tasks follow unless [collapsed].
     */
    data class PinGroupHeader(
        val id: String,
        val name: String,
        val icon: PinIcon?,
        val collapsed: Boolean,
        val count: Int,
        /** A folder's (§1.8), while folded: how many of its items are unread, and the mentions of the person among them. */
        val unread: Int = 0,
        val mentions: Int = 0,
        /** A folder shared with others than its owner. */
        val shared: Boolean = false,
        /** A folder's title, not a pin group's. */
        val folder: Boolean = false,
    ) : AgentFeedRow {
        override val key get() = "pin-group-$id"
    }

    /** Desktop's fixed Artifacts row, under Activity: the agent's artifacts, newest first. */
    data object Artifacts : AgentFeedRow {
        override val key get() = "artifacts"
    }

    /** One Space opened in the current account, regardless of version or preview mode. */
    data class OpenSpace(val id: String, val title: String, val preview: Boolean) : AgentFeedRow {
        override val key get() = "space-$id"
    }

    /** A Space a folder holds (§1.1): opens it, its draft where it has no published version. */
    data class FolderSpace(val id: String, val title: String, val preview: Boolean, val folderId: String) : AgentFeedRow {
        override val key get() = "folder-space-$id" + inFolder(folderId)
    }

    /** A page of the server's tree (§2), [PageLine.depth] levels in: opens its artifact. */
    data class Page(val line: com.slopus.happy.pages.PageLine) : AgentFeedRow {
        override val key get() = "page-${line.artifactId}"
    }

    /** Desktop's Plugins row under Artifacts, where the connection has plugins: those installed and the rest it offers. */
    data object Plugins : AgentFeedRow {
        override val key get() = "plugins"
    }

    /** Desktop's Pipelines row under Plugins, where the server runs pipelines: them and every run. */
    data object Pipelines : AgentFeedRow {
        override val key get() = "pipelines"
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
     * A Surface: a system monitor, a vault or a chat ([type]), as search
     * finds it; home lists none. It opens on its own page. A [locked] vault
     * is listed for the team, but the person's role can't open it.
     */
    data class Surface(val id: String, val name: String, val type: String, val locked: Boolean = false) : AgentFeedRow {
        override val key get() = "surface-$id"
    }

    /**
     * A project, or one of its worktrees at [depth] 1: its conversations
     * follow, a level in. It opens nothing. A project wears a [mark]; a
     * worktree none. [running]: work runs in one of the conversations under
     * it and none waits on a question (desktop's project and workspace
     * `activity`).
     */
    data class Folder(val id: String, val name: String, val depth: Int, val mark: FolderMark? = null, val running: Boolean = false, val lineChanges: WorkspaceLineChanges? = null) : AgentFeedRow {
        override val key get() = "folder-$id"
    }

    /**
     * A channel the person is in, under Channels: "# name", a lock for a
     * [private] one. Unread, its name is bold with [unread] beside it,
     * [mentions] of the person standing out; [marked] alone (marked unread,
     * no count) is a dot.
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
        /** The folder it stands in; null in Channels. */
        val folderId: String? = null,
        /** False for a public channel a folder shows the person, who isn't in it: it opens to read, with Join. */
        val joined: Boolean = true,
    ) : AgentFeedRow {
        override val key get() = "channel-$channelId" + inFolder(folderId)
    }

    /** A direct message, under Direct messages: the [people] in it but the reader, by name and face; unread as a channel is. */
    data class DirectMessage(
        val channelId: String,
        val people: List<TeamUser>,
        val unread: Int = 0,
        val mentions: Int = 0,
        val marked: Boolean = false,
        val notify: com.slopus.happy.messaging.NotifyLevel = com.slopus.happy.messaging.NotifyLevel.All,
        /** The folder it stands in; null in Direct messages. */
        val folderId: String? = null,
    ) : AgentFeedRow {
        override val key get() = "dm-$channelId" + inFolder(folderId)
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
        /** A task's own row: the task's ID, which pins it. */
        val taskId: String? = null,
        /** The pin group it is in; null in Recent. */
        val pinGroupId: String? = null,
        /** A draft task (`draft: true`): the person's alone, its agent unstarted, until its first message. */
        val draft: Boolean = false,
        /** A bot's own row: the bot's ID. */
        val botId: String? = null,
        /** The person may rename this bot and change its picture ([botCanRename]). */
        val canRename: Boolean = false,
        /** The folder it stands in (a subtask's, its parent's); null in its own section. An item in several folders is a row in each. */
        val folderId: String? = null,
        /** Unread mentions of the person here (§3.3); a task's own row counts all its conversations'. */
        val mentions: Int = 0,
        /** An automaton's own conversation, in a folder: the automaton's ID. */
        val automatonId: String? = null,
    ) : AgentFeedRow {
        override val key get() = "agent-$agentId" + inFolder(folderId)

        /** What a folder holds this row as: a task's or bot's own row; null for anything else. */
        val folderItem: FolderItemRef?
            get() = when {
                depth != 0 -> null
                kind == ConversationKind.Task && taskId != null -> FolderItemRef(FolderItemKind.Task, taskId)
                kind == ConversationKind.Bot && botId != null -> FolderItemRef(FolderItemKind.Bot, botId)
                automatonId != null -> FolderItemRef(FolderItemKind.Automaton, automatonId)
                else -> null
            }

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
        val running: Boolean get() = !blocked && (delegating || (working && !waiting))
    }
}

/** A row's key in a folder: every appearance in one is its own row, so one in two folders is two rows. */
private fun inFolder(folderId: String?): String = folderId?.let { "|in:$it" }.orEmpty()

/** What a folder holds a channel or DM row as. */
val AgentFeedRow.folderItem: FolderItemRef?
    get() = when (this) {
        is AgentFeedRow.Conversation -> folderItem
        is AgentFeedRow.Channel -> FolderItemRef(FolderItemKind.Channel, channelId)
        is AgentFeedRow.DirectMessage -> FolderItemRef(FolderItemKind.Channel, channelId)
        is AgentFeedRow.FolderSpace -> FolderItemRef(FolderItemKind.Space, id)
        else -> null
    }

/** The folder a row stands in; null in its own section. */
val AgentFeedRow.folderId: String?
    get() = when (this) {
        is AgentFeedRow.Conversation -> folderId
        is AgentFeedRow.Channel -> folderId
        is AgentFeedRow.DirectMessage -> folderId
        is AgentFeedRow.FolderSpace -> folderId
        else -> null
    }

/** One of home's fixed places, a page of the phone's own: Activity, Artifacts, Plugins or Pipelines. */
val AgentFeedRow.homePage: Boolean
    get() = this is AgentFeedRow.Inbox || this is AgentFeedRow.Feed || this == AgentFeedRow.Artifacts || this is AgentFeedRow.OpenSpace || this == AgentFeedRow.Plugins ||
        this == AgentFeedRow.Pipelines

enum class ConversationKind { Bot, Task, Project, Subtask }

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

/** Home's sections; [Tasks] is Recent, and each pin group is a [Pinned] section of its own. */
enum class AgentFeedSection(val key: String) {
    /** The server's tree of pages (§2), above everything else. */
    Pages("pages"),
    Spaces("spaces"), Places("places"), Bots("bots"), Pinned("pinned"), Tasks("tasks"), Projects("projects"),
    /** The person's folders (docs/sidebar-folders-mentions-presence.md §1), each a [Pinned] card of its own under this title. */
    Folders("folders"),
    /** Happy Messaging's, each under its title: the person's channels, then their DMs. */
    Channels("channels"), DirectMessages("dms");

    /**
     * A section with its title over it (Steve: every section keeps its title
     * on a phone, as desktop's sidebar does): all but the places card, which
     * has none, and a pin group, which has its own ([AgentFeedRow.PinGroupHeader]).
     */
    val titled: Boolean get() = this != Places && this != Pinned

    /**
     * Listed empty too, as the way to a first one: its title's + makes it
     * (Channels, Direct messages, Folders; Bots, listed empty only while
     * folders may hold every bot).
     */
    val actionable: Boolean get() = this == Channels || this == DirectMessages || this == Folders || this == Bots || this == Pages
}

/** What home shows for an agent connection. [loaded] is false until a snapshot (cached or read) is in. */
@Immutable
data class AgentFeed(
    val loaded: Boolean = false,
    val rows: List<AgentFeedRow> = emptyList(),
    /** The person's pins as shown, changes made here included; null where the server has none (no Pin to offer). */
    val pins: TaskPins? = null,
    /** Enables remote Space search results even when no Space is open. */
    val spaces: Boolean = false,
    /** The person's folders as shown, changes made here included; null where the server has none (pin groups instead). */
    val folders: List<Folder>? = null,
) {
    val conversations: List<AgentFeedRow.Conversation> get() = rows.filterIsInstance<AgentFeedRow.Conversation>()

    /** The name home shows for [agentId]'s row; null if home has no row for it or the row has no name yet. */
    fun title(agentId: String): String? = rows.firstNotNullOfOrNull { row ->
        (row as? AgentFeedRow.Conversation)?.takeIf { it.agentId == agentId }?.title
    }

    companion object {
        val Empty = AgentFeed()

        /**
         * iOS's home (SidebarRows.swift), in the agent's own orders, never
         * by activity, so nothing moves while nothing is done: desktop's places
         * (Activity, Artifacts, Plugins, Pipelines; the phone's drawer's
         * order), then the bots (catalog order; on Happy Cloud every bot is
         * the caller's own conversation, the Chief of Staff's too), then
         * the person's pin groups, each a card under its title with its
         * tasks in its order (none while collapsed), then Recent: the tasks
         * in the person's list in no group, by when they were last active
         * or came back from a group, newest first
         * (happy-cluster docs/pinned-tasks.md, "Recent order"). Where the
         * server has no pins ([pins] null) the tasks are in the person's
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
            /** The pins to show, changes made here applied ([PinChange]); null where the server has none. */
            pins: TaskPins? = catalog.pins(),
            /** `returnedAt` by task for those a change made here put back in Recent, over their memberships'. */
            returned: Map<String, Long> = emptyMap(),
            /** Happy Messaging's channels and DMs, where the server has it: their sections after everything else. */
            messaging: com.slopus.happy.messaging.MessagingList? = null,
            spaces: Boolean = false,
            /** The folders to show, changes made here applied ([FolderChange]); null where the server has none. Pins are its projection then, and go. */
            folders: List<Folder>? = null,
            /** The person's reads by agent ID: their unread mentions. */
            reads: Map<String, ConversationRead> = emptyMap(),
            /** Subtasks left out of every section and folder (§11, `sidebar.hideSubtasks`); reached from their parent, search and links. */
            hideSubtasks: Boolean = false,
            /** The server's pages as home shows them, folded ones' pages left out; null where it keeps none. */
            pages: List<com.slopus.happy.pages.PageLine>? = null,
            /** The inbox's unread (§12); null where the server keeps none, and home has no Inbox row. */
            inboxUnread: Int? = null,
        ): AgentFeed {
            @Suppress("NAME_SHADOWING") val pins = if (folders != null) null else pins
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
                seed: String? = null, happy: Boolean = false, taskId: String? = null, pinGroupId: String? = null, draft: Boolean = false,
                botId: String? = null, canRename: Boolean = false, folderId: String? = null, mentions: Int? = null,
                /** A bot muted on the desktop: listed, its subtasks too, without activity or unread (iOS SidebarRows' `muted`). */
                muted: Boolean = false,
            ): Boolean {
                if (agentId in removed) return false
                val agent = catalog.agents[agentId] ?: return false
                val wire = AgentCatalog.decodeAgent(agent) ?: return false
                if (wire.archived || !wire.visible || !shown.add(agentId + inFolder(folderId))) return false
                val at = rows.size
                rows += AgentFeedRow.Conversation(
                    agentId = agentId,
                    title = title?.takeIf { it.isNotBlank() } ?: wire.title?.takeIf { it.isNotBlank() },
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
                    pinGroupId = pinGroupId,
                    draft = draft,
                    botId = botId,
                    canRename = canRename,
                    folderId = folderId,
                    mentions = if (muted) 0 else mentions ?: reads[agentId]?.mentions ?: 0,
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
                        if (agentRows(childId, null, ConversationKind.Subtask, depth + 1, parentId = agentId, nesting = nesting + 1, muted = muted, folderId = folderId)) delegating = true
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
            // What a folder holds stands in none of the default sections (§1.1).
            val foldered = folders.orEmpty().flatMapTo(HashSet()) { it.items }
            fun inAFolder(kind: FolderItemKind, id: String?) = id != null && FolderItemRef(kind, id) in foldered
            val pinned = pins?.pinned.orEmpty()
            val joined = catalog.memberships.values.filter { it.string("taskId") !in pinned && !inAFolder(FolderItemKind.Task, it.string("taskId")) }
            // Recent's order wherever the server keeps pins or folders, so a task leaving its last folder comes back on top (§1.7).
            val tasks = (if (pins == null && folders == null) joined.sortedWith(byOrderKey) else joined.sortedWith(byRecent(catalog, returned)))
                .mapNotNull { membership -> membership.string("taskId")?.let(catalog.tasks::get)?.takeIf(::active) }
            val groupTasks = pins?.groups.orEmpty().associate { group ->
                group.id to group.tasks.mapNotNull { pin -> catalog.tasks[pin.taskId]?.takeIf(::active) }
            }
            // The worktrees bots' and tasks' subtasks work in: listed under those subtasks, not again under their project.
            val owned = HashSet<String>()
            fun collect(agentId: String) {
                for (child in (catalog.agents[agentId]?.get("subtasks") as? JsonArray).orEmpty()) {
                    val id = (child as? JsonObject)?.string("id") ?: continue
                    (catalog.agents[id] ?: child).string("workspaceId")?.let(owned::add)
                    collect(id)
                }
            }
            val folderTasks = folders.orEmpty().flatMap { folder -> folder.items.filter { it.kind == FolderItemKind.Task }.mapNotNull { catalog.tasks[it.id]?.takeIf(::active) } }
            (bots + tasks + groupTasks.values.flatten() + folderTasks).forEach { owner -> (owner["agent"] as? JsonObject)?.string("id")?.let(::collect) }

            /** A bot's row and its subtasks', as the Bots list draws it, or in [folderId]. */
            fun botRows(bot: JsonObject, folderId: String? = null) {
                val agentId = (bot["agent"] as? JsonObject)?.string("id") ?: return
                val id = bot.string("id") ?: return
                // Hidden or muted on the desktop, as its sidebar has it (desktop 731c8bbc, 1dc8b566).
                if (DesktopSettings.botHidden(catalog.settingValues, id) || id in removed) return
                val avatar = bot["avatar"] as? JsonObject
                val picture = avatar?.let { "/v0/bots/${AgentClient.escape(id)}/avatar" }
                val happy = bot.string("systemKey") == "chief_of_staff"
                agentRows(
                    agentId, intents.titles[id] ?: bot.string("name"), ConversationKind.Bot, 0, picture, avatar?.string("thumbhash"), seed = id, happy = happy,
                    muted = DesktopSettings.botMuted(catalog.settingValues, id),
                    botId = id, canRename = botCanRename(bot), folderId = folderId,
                )
            }
            /** An automaton's own conversation in [folderId], under its name and picture. */
            fun automatonRow(automaton: JsonObject, folderId: String, unread: Boolean) {
                val id = automaton.string("id") ?: return
                val embedded = automaton["agent"] as? JsonObject
                val agentId = automaton.string("agentId") ?: embedded?.string("id") ?: return
                val wire = (catalog.agents[agentId] ?: embedded)?.let(AgentCatalog::decodeAgent) ?: return
                if (agentId in removed || !shown.add(agentId + inFolder(folderId))) return
                val avatar = automaton["avatar"] as? JsonObject
                rows += AgentFeedRow.Conversation(
                    agentId = agentId,
                    title = automaton.string("name"),
                    kind = ConversationKind.Bot,
                    depth = 0,
                    picture = avatar?.let { "/v0/automata/${AgentClient.escape(id)}/avatar" },
                    thumbhash = avatar?.string("thumbhash"),
                    seed = id,
                    // Its own agent's turn, or a person waiting on its answer (`replyPending`), shows as working (§5).
                    working = wire.working || automaton["replyPending"].let { it != null && it !is kotlinx.serialization.json.JsonNull },
                    unread = unread,
                    blocked = wire.pendingQuestionId != null,
                    activityAt = wire.updatedAt,
                    folderId = folderId,
                    mentions = reads[agentId]?.mentions ?: 0,
                    automatonId = id,
                )
            }
            /** A task's mentions of the person: its conversations' together (§1.8). */
            val taskMentions = HashMap<String, Int>()
            for (read in reads.values) read.taskId?.let { taskMentions[it] = (taskMentions[it] ?: 0) + read.mentions }
            /** A task's row and its subtasks', in Recent, its pin group or [folderId]. */
            fun taskRows(task: JsonObject, pinGroupId: String?, folderId: String? = null) {
                val agentId = (task["agent"] as? JsonObject)?.string("id") ?: return
                val id = task.string("id")
                if (id != null && id in removed) return
                // In a team a task wears its author's face (iOS a2597f4d6): the person's own from the profile,
                // another member's as read, else that member's placeholder.
                val author = task.string("ownerUserId")?.takeIf { catalog.userId != null }
                val photo = when (author) {
                    null -> null
                    catalog.userId -> catalog.profilePhoto
                    else -> users[author]?.photo
                }
                agentRows(
                    agentId, id?.let(intents.titles::get) ?: task.string("name"), ConversationKind.Task, 0,
                    picture = author?.takeIf { photo != null }?.let(TeamUser::photoPath), thumbhash = photo, seed = author ?: id ?: agentId,
                    taskId = id, pinGroupId = pinGroupId,
                    draft = (task["draft"] as? JsonPrimitive)?.content == "true",
                    folderId = folderId, mentions = id?.let(taskMentions::get) ?: 0,
                )
            }
            val channels = messaging?.takeIf { it.available == true }?.let { list -> (list.named + list.dms).associateBy { it.id } }.orEmpty()
            /** Public channels folders hold that the person isn't in, as read for them. */
            val unjoined = if (messaging?.available == true) {
                catalog.folderChannels.mapNotNull { (id, json) -> com.slopus.happy.messaging.Channel.parse(json)?.takeIf { it.id == id && !it.isDm && !it.isPrivate && it.archivedAt == null && id !in channels }?.let { id to it } }.toMap()
            } else emptyMap()
            fun channelRow(joined: com.slopus.happy.messaging.JoinedChannel, folderId: String?): AgentFeedRow {
                val read = joined.read
                return if (joined.channel.isDm) {
                    val people = joined.channel.others(catalog.userId).map { id -> users[id] ?: TeamUser(id) }
                    AgentFeedRow.DirectMessage(joined.id, people, read.unread, read.mentions, read.markedUnread, joined.membership.notify, folderId)
                } else {
                    AgentFeedRow.Channel(joined.id, joined.channel.name.orEmpty(), joined.channel.isPrivate, read.unread, read.mentions, read.markedUnread, joined.membership.notify, joined.channel.defaultNotify, joined.membership.notifyInherited, folderId)
                }
            }

            // The pages above everything else (§2), listed empty too where the person may add the first.
            if (pages != null) {
                rows += AgentFeedRow.Section(AgentFeedSection.Pages)
                pages.forEach { rows += AgentFeedRow.Page(it) }
            }
            // The drawer's order (Steve): the inbox, Activity, Artifacts, then Plugins and Pipelines.
            section(AgentFeedSection.Places) {
                inboxUnread?.let { rows += AgentFeedRow.Inbox(it) }
                feedUnread?.let { rows += AgentFeedRow.Feed(it) }
                rows += AgentFeedRow.Artifacts
                if (plugins) rows += AgentFeedRow.Plugins
                if (pipelines) rows += AgentFeedRow.Pipelines
            }
            // The folders after the places, as desktop stands them after its first section: each a card under
            // its title, which stays while folded and while the folder is empty (§1.1: a folder may be).
            if (folders != null) {
                rows += AgentFeedRow.Section(AgentFeedSection.Folders)
                for (folder in folders) {
                    rows += AgentFeedRow.Section(AgentFeedSection.Pinned, folder.id)
                    val header = rows.size
                    var count = 0
                    var unread = 0
                    var mentions = 0
                    for (item in folder.items) {
                        // What it counts (§1.8), whether drawn or folded away.
                        when (item.kind) {
                            FolderItemKind.Task -> catalog.tasks[item.id]?.takeIf(::active)?.let { task ->
                                if (!folder.collapsed) taskRows(task, null, folder.id)
                                val agentId = (task["agent"] as? JsonObject)?.string("id")
                                if (catalog.memberships[item.id]?.get("unread").let { it != null && it !is kotlinx.serialization.json.JsonNull } && agentId !in intents.read) unread++
                                mentions += taskMentions[item.id] ?: 0
                                count++
                            }
                            FolderItemKind.Bot -> catalog.bots[item.id]?.takeIf(::active)?.let { bot ->
                                if (!folder.collapsed) botRows(bot, folder.id)
                                val agentId = (bot["agent"] as? JsonObject)?.string("id")
                                val muted = DesktopSettings.botMuted(catalog.settingValues, item.id)
                                if (!muted && agentId != null && agentId !in intents.read && catalog.agents[agentId]?.let(AgentCatalog::decodeAgent)?.unread != null) unread++
                                if (!muted) mentions += agentId?.let(reads::get)?.mentions ?: 0
                                count++
                            }
                            FolderItemKind.Channel -> channels[item.id]?.let { joined ->
                                if (!folder.collapsed) rows += channelRow(joined, folder.id)
                                if (joined.read.unread > 0 || joined.read.markedUnread) unread++
                                mentions += joined.read.mentions
                                count++
                            } ?: unjoined[item.id]?.let { channel ->
                                // A public channel the person isn't in: read, as it has no read state of theirs (§1.8).
                                if (!folder.collapsed) rows += AgentFeedRow.Channel(channel.id, channel.name.orEmpty(), channel.isPrivate, folderId = folder.id, joined = false)
                                count++
                            }
                            FolderItemKind.Automaton -> catalog.automata?.get(item.id)?.takeIf { it["archivedAt"].let { at -> at == null || at is kotlinx.serialization.json.JsonNull } }?.let { automaton ->
                                val agentId = automaton.string("agentId") ?: (automaton["agent"] as? JsonObject)?.string("id")
                                val read = agentId?.let(reads::get)
                                // Unread when it replied after the person last read it; never read, it has no read state (§3.4).
                                val replied = (automaton["lastReplyAt"] as? JsonPrimitive)?.longOrNull
                                val isUnread = agentId != null && agentId !in intents.read && replied != null && read?.readAt != null && replied > read.readAt
                                if (!folder.collapsed) automatonRow(automaton, folder.id, isUnread)
                                if (isUnread) unread++
                                mentions += read?.mentions ?: 0
                                count++
                            }
                            FolderItemKind.Space -> catalog.folderSpaces[item.id]?.let { space ->
                                val title = space.string("title")?.takeIf { it.isNotBlank() } ?: return@let
                                val published = (space["publishedVersion"] as? JsonPrimitive)?.longOrNull
                                if (!folder.collapsed) rows += AgentFeedRow.FolderSpace(item.id, title, preview = published == null, folderId = folder.id)
                                count++
                            }
                        }
                    }
                    rows.add(header, AgentFeedRow.PinGroupHeader(folder.id, folder.name, folder.icon, folder.collapsed, count, unread, mentions, folder.audience.shared, folder = true))
                }
            }
            // Channels and DMs after the places, above the bots, as iOS lists them (SidebarRows).
            if (messaging?.available == true) {
                rows += AgentFeedRow.Section(AgentFeedSection.Channels)
                messaging.named.filterNot { inAFolder(FolderItemKind.Channel, it.id) }.forEach { rows += channelRow(it, null) }
                rows += AgentFeedRow.Section(AgentFeedSection.DirectMessages)
                messaging.dms.filterNot { inAFolder(FolderItemKind.Channel, it.id) }.forEach { rows += channelRow(it, null) }
            }
            // With folders, Bots keeps its title (and its +) though they hold every bot.
            if (folders != null) {
                rows += AgentFeedRow.Section(AgentFeedSection.Bots)
                bots.filterNot { inAFolder(FolderItemKind.Bot, it.string("id")) }.forEach { botRows(it) }
            } else section(AgentFeedSection.Bots) { bots.forEach { botRows(it) } }
            // Each group a card under its title, which stays while collapsed and the card has nothing else.
            pins?.groups.orEmpty().forEach { group ->
                rows += AgentFeedRow.Section(AgentFeedSection.Pinned, group.id)
                val listed = groupTasks[group.id].orEmpty()
                rows += AgentFeedRow.PinGroupHeader(group.id, group.name, group.icon, group.collapsed, listed.size)
                if (!group.collapsed) listed.forEach { taskRows(it, group.id) }
            }
            section(AgentFeedSection.Tasks) { tasks.forEach { taskRows(it, null) } }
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
                            agentRows(agentId, null, ConversationKind.Project, depth)
                        }
                    }
                    series(project, 1)
                    catalog.workspaces.values
                        .filter { it.string("projectId") == id && it.string("id") != id && active(it) && it.string("id") !in owned }
                        .sortedWith(byOrderKey)
                        .forEach { workspace ->
                            val workspaceAt = rows.size
                            rows += AgentFeedRow.Folder(workspace.string("id").orEmpty(), workspace.string("name").orEmpty(), 1, lineChanges = git[workspace.string("id")]?.takeIf { it.visible })
                            series(workspace, 2)
                            folderActivity(workspaceAt)
                        }
                    folderActivity(projectAt)
                }
            }
            return AgentFeed(loaded = true, rows = rows, pins = pins, spaces = spaces, folders = folders)
        }

        /**
         * Recent's order: `max(agent.lastActivityAt, membership.returnedAt)`
         * newest first, then by task ID (docs/pinned-tasks.md), [returned]
         * standing in for a membership's `returnedAt` until the server's comes.
         */
        private fun byRecent(catalog: AgentCatalog, returned: Map<String, Long>): Comparator<JsonObject> {
            fun recentAt(membership: JsonObject): Long {
                val taskId = membership.string("taskId")
                val agentId = (catalog.tasks[taskId]?.get("agent") as? JsonObject)?.string("id")
                val active = (agentId?.let(catalog.agents::get)?.get("lastActivityAt") as? JsonPrimitive)?.longOrNull ?: 0
                val back = returned[taskId] ?: (membership["returnedAt"] as? JsonPrimitive)?.longOrNull ?: 0
                return maxOf(active, back)
            }
            return compareByDescending<JsonObject>(::recentAt).thenBy { it.string("taskId") }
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

/** The Chief of Staff's name as the computer calls it: the `chief_of_staff` bot's ([AgentFeedRow.Conversation.happy]); null until listed or unnamed. */
fun AgentFeed.chiefOfStaffName(): String? =
    rows.firstNotNullOfOrNull { row -> (row as? AgentFeedRow.Conversation)?.takeIf { it.happy }?.title?.takeIf { it.isNotBlank() } }

