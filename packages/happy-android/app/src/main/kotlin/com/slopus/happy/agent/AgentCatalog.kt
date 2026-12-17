package com.slopus.happy.agent

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Everything an agent connection's home is drawn from, kept as the agent
 * sent it so the journal's `changes` merge straight in (API.md, "Event
 * types"): projects, workspaces, bots, tasks, the caller's task
 * memberships, Surfaces, and every conversation by id. Immutable; each change is a
 * new copy. Agents embedded in their owners are also indexed in [agents],
 * where the copy with the greater `version` wins, so a delayed owner
 * snapshot never undoes a newer `agent.updated`.
 */
@Serializable
data class AgentCatalog(
    val projects: Map<String, JsonObject> = emptyMap(),
    val workspaces: Map<String, JsonObject> = emptyMap(),
    val bots: Map<String, JsonObject> = emptyMap(),
    val tasks: Map<String, JsonObject> = emptyMap(),
    /** By task id: the caller's memberships, which say which tasks are in their list and where. */
    val memberships: Map<String, JsonObject> = emptyMap(),
    val agents: Map<String, JsonObject> = emptyMap(),
    /** Every Surface, each with its `members` (`userId`, `orderKey`); the person's own are the ones they joined. */
    val surfaces: Map<String, JsonObject> = emptyMap(),
    /** The person this phone is paired for (`profile.userId`). */
    val userId: String? = null,
    /** Their profile photo's ThumbHash, the bytes at `/v0/profile/photo`; null without one. */
    val profilePhoto: String? = null,
    /**
     * The person's user settings by key, each the whole setting object as
     * the agent confirmed it (`key`, `value`, `updatedAt`, `version`); the
     * copy with the greater `version` wins (API.md, "Keeping a copy").
     */
    val settings: Map<String, JsonObject> = emptyMap(),
    /** Settings changed on this phone and not yet answered, by key: shown over [settings] until they are. */
    val pendingSettings: Map<String, PendingSetting> = emptyMap(),
    /** The journal position everything here is current to. */
    val cursor: String? = null,
    /** A snapshot has been read (or the cached one restored). */
    val loaded: Boolean = false,
    /** Whether this daemon's bootstrap provides the person's user settings. */
    val userSettingsSupported: Boolean = false,
    /**
     * The person's pinned tasks as the server last said (happy-cluster
     * docs/pinned-tasks.md), the highest `revision` seen; null where the
     * bootstrap carries none (a server without pins, a Happy Agent).
     */
    val taskPins: JsonObject? = null,
    /**
     * The person's folders as the server last said, in their sidebar order
     * (docs/sidebar-folders-mentions-presence.md §1), each kept at the
     * largest `version` seen; null where the bootstrap carries none.
     */
    val folders: List<JsonObject>? = null,
    /** The person's reads of agent conversations by agent ID (§3.3): their unread mentions there. */
    val conversationReads: Map<String, JsonObject> = emptyMap(),
    /**
     * What the folders hold that no other list here has, as read for them
     * (§1.1): the automata the person sees (`GET /v0/automata`) by ID, null
     * until read; the Spaces in a folder (`GET /v0/spaces/{id}`); and the
     * public channels in one that they haven't joined (`GET
     * /v0/messaging/channels/{id}`'s `channel`).
     */
    val automata: Map<String, JsonObject>? = null,
    val folderSpaces: Map<String, JsonObject> = emptyMap(),
    val folderChannels: Map<String, JsonObject> = emptyMap(),
    /**
     * Moved by every change to the folders' personal side that no version
     * covers (a fold, a sidebar order, a folder hidden), so an answer read
     * before it is known stale ([AgentSession]'s folder writes).
     */
    @kotlinx.serialization.Transient val folderPlaces: Int = 0,
    /**
     * Moved by every event that may change what the person sees in a folder
     * with no version to say so (§1.6: an item they lost, a folder shared
     * with them), so a folder read before it is known stale.
     */
    @kotlinx.serialization.Transient val folderSight: Int = 0,
) {
    /** [folders] read; null where the server has none. */
    fun folderList(): List<Folder>? = folders?.mapNotNull(Folder::of)

    /**
     * [folder] (an answer, a read) in place of the copy held unless that one's
     * `version` is larger, keeping the held fold: the version covers none of
     * the person's own place (§1.5), which comes whole with the list and
     * `folders.place.updated`. A new one goes last, unless the person's
     * folders moved since [since] (it may have been hidden meanwhile).
     */
    fun withFolder(folder: JsonObject, since: Int = folderPlaces, sight: Int = folderSight): AgentCatalog {
        if (!takes(folder, since, sight)) return this
        val list = folders ?: return this
        val id = folder.string("id") ?: return this
        val at = list.indexOfFirst { it.string("id") == id }
        if (at < 0) return copy(folders = list + folder)
        if (Folder.versionOf(list[at]) > Folder.versionOf(folder)) return this
        val kept = JsonObject(folder + ("collapsed" to (list[at]["collapsed"] ?: JsonPrimitive(false))))
        return copy(folders = list.toMutableList().also { it[at] = kept })
    }

    /**
     * Whether a [folder] read when [since] and [sight] stood is still news:
     * not when what the person sees changed since (an item lost, unversioned),
     * nor a folder not held once their folders moved (it may have been hidden
     * meanwhile). The caller reads the whole list instead ([withFolders]).
     */
    fun takes(folder: JsonObject, since: Int, sight: Int): Boolean {
        if (folders == null || sight != folderSight) return false
        val id = folder.string("id") ?: return false
        return since == folderPlaces || folders.any { it.string("id") == id }
    }

    /** What the person sees in the folders may have changed (§1.6): folders read before now are stale. */
    fun withFolderSightChanged(): AgentCatalog = if (folders == null) this else copy(folderSight = folderSight + 1)

    /** The whole list as read (`GET /v0/folders`, a place change's answer): its order and folds, each folder held at a larger version kept. */
    fun withFolders(read: List<JsonObject>): AgentCatalog {
        val held = folders.orEmpty().associateBy { it.string("id") }
        val next = read.map { folder ->
            val kept = held[folder.string("id")]
            if (kept != null && Folder.versionOf(kept) > Folder.versionOf(folder)) {
                JsonObject(kept + ("collapsed" to (folder["collapsed"] ?: JsonPrimitive(false))))
            } else folder
        }
        return copy(folders = next)
    }

    fun withoutFolder(id: String): AgentCatalog {
        val list = folders ?: return this
        return copy(folders = list.filterNot { it.string("id") == id }, folderPlaces = folderPlaces + 1)
    }

    /** `folders.place.updated`: the person's own order and folds, by `orderKey`; a folder it doesn't name keeps after them. */
    private fun withPlaces(places: List<JsonObject>): AgentCatalog {
        val list = folders ?: return this
        val byId = places.mapNotNull { place -> place.string("id")?.let { it to place } }.toMap()
        val next = list.map { folder ->
            val place = byId[folder.string("id")] ?: return@map folder
            JsonObject(folder + ("collapsed" to (place["collapsed"] ?: JsonPrimitive(false))))
        }.withIndex().sortedWith(compareBy({ byId[it.value.string("id")]?.string("orderKey") ?: "\uFFFF" }, { it.index })).map { it.value }
        return copy(folders = next, folderPlaces = folderPlaces + 1)
    }

    /** The person's reads ([ConversationRead]) by agent ID. */
    fun reads(): Map<String, ConversationRead> = conversationReads.mapNotNull { (id, json) -> ConversationRead.of(json)?.let { id to it } }.toMap()

    /**
     * Reads as `GET /v0/conversation-reads` or an event gave them, over those
     * held; a page read since [asOf] leaves alone any read an event changed meanwhile.
     */
    fun withReads(reads: List<JsonObject>, asOf: Map<String, JsonObject>? = null): AgentCatalog {
        if (reads.isEmpty()) return this
        val next = conversationReads.toMutableMap()
        for (read in reads) read.string("agentId")?.let { id -> if (asOf == null || next[id] == asOf[id]) next[id] = read }
        return copy(conversationReads = next)
    }

    /** [taskPins] read; null where the server has no pins. */
    fun pins(): TaskPins? = TaskPins.of(taskPins)

    /** The server's whole pin state, kept when its `revision` is above the one here. */
    fun withTaskPins(value: JsonElement?): AgentCatalog {
        val pins = value as? JsonObject ?: return this
        if (TaskPins.of(pins) == null || TaskPins.revisionOf(pins) <= TaskPins.revisionOf(taskPins)) return this
        return copy(taskPins = pins)
    }

    /** Tasks an unpin or a group's deletion made here put back in Recent: their memberships' `returnedAt`, until the server's own comes. */
    fun withReturned(returned: Map<String, Long>): AgentCatalog {
        if (returned.isEmpty()) return this
        val next = memberships.toMutableMap()
        for ((taskId, at) in returned) next[taskId]?.let { next[taskId] = JsonObject(it + ("returnedAt" to JsonPrimitive(at))) }
        return copy(memberships = next)
    }

    /** A change to one setting made here: what it sets, its `mutationId`, and when the person made it. */
    @Serializable
    data class PendingSetting(val value: JsonElement, val mutationId: String, val updatedAt: Long)

    /** Every setting's value, a change made here over the agent's. A cleared setting is [JsonNull]. */
    val settingValues: Map<String, JsonElement>
        get() = settings.mapValues { it.value["value"] ?: JsonNull } + pendingSettings.mapValues { it.value.value }

    /** Desktop's Hide projects (iOS's `DesktopSettingKeys.projectsHidden`): home leaves the projects out. */
    val projectsHidden: Boolean get() = DesktopSettings.projectsHidden(settingValues)

    /** [setting] (a setting object) kept unless the copy here has a greater `version`. */
    fun withSetting(setting: JsonObject): AgentCatalog {
        val merged = mergeSettings(settings, listOf(setting))
        return if (merged == settings) this else copy(settings = merged)
    }

    /** A change made here to [key], shown at once and sent when the link is up. */
    fun withPendingSetting(key: String, value: JsonElement, mutationId: String, updatedAt: Long): AgentCatalog =
        copy(pendingSettings = pendingSettings + (key to PendingSetting(value, mutationId, updatedAt)))

    /**
     * The agent answered [mutationId]'s write to [key] with [setting]: kept,
     * and the change made here goes unless a later one for the key replaced it.
     */
    fun settingAcknowledged(key: String, mutationId: String, setting: JsonObject?): AgentCatalog {
        val kept = setting?.let { withSetting(it) } ?: this
        return if (kept.pendingSettings[key]?.mutationId == mutationId) kept.copy(pendingSettings = kept.pendingSettings - key) else kept
    }

    /**
     * The resources a broken version chain left behind, to read again;
     * [SNAPSHOT], the whole snapshot (what a Surface event changed).
     */
    data class Stale(val kind: String, val id: String) {
        companion object {
            const val SNAPSHOT = "snapshot"

            /** The person's whole folder list (`GET /v0/folders`). */
            const val FOLDERS = "folders"
        }
    }

    /** The result of applying one event: the new catalog and what must be refetched. */
    data class Applied(val catalog: AgentCatalog, val stale: List<Stale> = emptyList())

    /** [id]'s agent; on Happy Cloud with its conversation ([conversationOf]) as its `workspaceId`. */
    fun agent(id: String): WireAgent? = agents[id]?.let(::decodeAgent)?.let { it.copy(workspaceId = conversationOf(it)) }

    /** The bot or task each root agent belongs to, by root agent id. */
    fun rootOwners(): Map<String, String> = buildMap {
        for ((id, owner) in bots + tasks) (owner["agent"] as? JsonObject)?.string("id")?.let { put(it, id) }
    }

    /**
     * What [agent] belongs to: its workspace on a computer; on Happy Cloud,
     * which has none (desktop's `workspaceless`), the bot or task its root
     * agent belongs to, a subtask's too, or the root agent's id until that
     * bot or task is here.
     */
    fun conversationOf(agent: WireAgent, owners: Map<String, String> = rootOwners()): String? =
        agent.workspaceId ?: (agent.rootAgentId ?: agent.id).let { owners[it] ?: it }

    /**
     * Where a Happy Cloud conversation's files are read: its root agent's, on
     * the computer that agent is on ([id] the bot's or task's, or any agent
     * of its tree). Null where the agent isn't here or has no computer attached.
     */
    fun cloudFilesAt(id: String): WorkspaceFiles.At.Agent? = rootAgent(id)?.let(::cloudFilesOf)

    /** The agent at the top of [conversationId]'s tree: a Happy Cloud bot's or task's own agent, or the agent itself. */
    fun rootAgent(conversationId: String): JsonObject? =
        ((bots[conversationId] ?: tasks[conversationId])?.get("agent") as? JsonObject)?.string("id")?.let { agents[it] }
            ?: agents[conversationId]?.let { agent -> agents[agent.string("rootAgentId") ?: conversationId] ?: agent }

    /** The person's profile as read again: its photo. */
    fun withProfile(profile: JsonObject): AgentCatalog = photoOf(profile).let { if (it == profilePhoto) this else copy(profilePhoto = it) }

    private fun photoOf(profile: JsonObject?): String? = (profile?.get("photo") as? JsonObject)?.string("thumbhash")

    /** The whole snapshot from `GET /v0/bootstrap/desktop`, replacing what was here. */
    fun withBootstrap(bootstrap: WireDesktopBootstrap): AgentCatalog {
        val index = HashMap<String, JsonObject>()
        fun owners(list: List<JsonObject>) = list.mapNotNull { owner -> owner.string("id")?.let { it to indexOwner(owner, index) } }.toMap()
        // Agents read anew win over older cached copies, never over newer ones a live event left.
        agents.forEach { (id, agent) -> index[id] = agent }
        return AgentCatalog(
            projects = owners(bootstrap.projects),
            workspaces = owners(bootstrap.workspaces),
            bots = owners(bootstrap.bots),
            tasks = owners(bootstrap.tasks),
            memberships = bootstrap.taskMemberships.mapNotNull { m -> m.string("taskId")?.let { it to m } }.toMap(),
            agents = index,
            surfaces = bootstrap.surfaces.orEmpty().mapNotNull { s -> s.string("id")?.let { it to s } }.toMap(),
            userId = bootstrap.profile?.string("userId"),
            profilePhoto = photoOf(bootstrap.profile),
            // Merged by version rather than replaced: a snapshot read while a
            // write was answered never undoes the newer copy. Nothing is lost
            // that way, as a cleared setting stays a setting with a null value.
            settings = bootstrap.userSettings?.let { mergeSettings(settings, it) } ?: settings,
            pendingSettings = pendingSettings,
            // The snapshot's cursor is taken whatever it sorts against the one held ([withHello]);
            // an empty one (the cluster's event Redis unreachable) names no place, so the stream's stays.
            cursor = bootstrap.cursor?.takeIf { it.isNotEmpty() } ?: cursor,
            loaded = true,
            userSettingsSupported = bootstrap.userSettings != null,
            // Only a higher revision replaces what an answer or event already brought.
            taskPins = bootstrap.taskPins?.let { read -> if (TaskPins.revisionOf(taskPins) > TaskPins.revisionOf(read)) taskPins else read },
            // The snapshot's order and folds; a folder an answer or event brought at a larger version stays.
            folders = bootstrap.folders?.let { read -> copy(folders = folders ?: emptyList()).withFolders(read).folders },
            conversationReads = bootstrap.conversationReads?.mapNotNull { read -> read.string("agentId")?.let { it to read } }?.toMap().orEmpty(),
            folderPlaces = folderPlaces,
            folderSight = folderSight,
            automata = automata,
            folderSpaces = folderSpaces,
            folderChannels = folderChannels,
        )
    }

    /**
     * The snapshot, and then again every event in [since] (those applied while it was read) past
     * its cursor: the snapshot already holds those at or below it, and replaces the copies the
     * newer ones left, so without them a newer change would be undone until its resource changed
     * again. Replaying is free for the rest, which versions decide. An empty cursor covers nothing.
     */
    fun withBootstrap(bootstrap: WireDesktopBootstrap, since: List<AgentEvent>): AgentCatalog {
        val covered = bootstrap.cursor?.takeIf { it.isNotEmpty() }
        return since.fold(withBootstrap(bootstrap)) { catalog, event ->
            val at = event.cursor
            if (covered != null && at != null && at.isNotEmpty() && at <= covered) catalog else catalog.apply(event).catalog
        }
    }

    /** A task as `POST /v0/tasks` or `GET /v0/tasks/:id` answered it, with the caller's membership. */
    fun withTask(task: JsonObject, membership: JsonObject? = null): AgentCatalog {
        val id = task.string("id") ?: return this
        val index = HashMap(agents)
        if (!newer(task, tasks[id])) return this
        val kept = indexOwner(task, index)
        val joined = membership ?: memberships[id]
            ?: JsonObject(mapOf("taskId" to JsonPrimitive(id), "orderKey" to JsonPrimitive(topOrderKey())))
        return copy(tasks = tasks + (id to kept), memberships = memberships + (id to joined), agents = index)
    }

    /**
     * The agent of a draft task still as it was made (happy-cluster's rule for
     * the one `POST /v0/tasks` reuses): unnamed, nothing sent, in no pin group.
     * Compose opens it rather than making another.
     */
    fun emptyDraftAgent(): String? = tasks.values.filter { task ->
        val agent = (task["agent"] as? JsonObject)?.string("id")?.let(agents::get) ?: task["agent"] as? JsonObject
        task.string("id") in memberships && (task["draft"] as? JsonPrimitive)?.content == "true" && !task.isArchived() &&
            task.string("name").let { it == null || it == DRAFT_NAME } &&
            task.string("id") !in pins()?.pinned.orEmpty() &&
            folderList().orEmpty().none { it.holds(FolderItemRef(FolderItemKind.Task, task.string("id").orEmpty())) } &&
            (agent?.get("lastActivityAt") as? JsonPrimitive)?.content.let { it == null || it == (task["createdAt"] as? JsonPrimitive)?.content }
    }.maxByOrNull { (it["createdAt"] as? JsonPrimitive)?.content?.toLongOrNull() ?: 0 }?.let { (it["agent"] as? JsonObject)?.string("id") }

    /** Whether [agentId] is a draft task's (happy-cluster's `draft: true`): the person's alone, until its first message publishes it. */
    fun isDraft(agentId: String): Boolean = tasks.values.any { task ->
        (task["draft"] as? JsonPrimitive)?.content == "true" && (task["agent"] as? JsonObject)?.string("id") == agentId
    }

    /** One conversation as read on its own (bootstrap, `GET /v0/agents/:id`); the newer copy wins. */
    fun withAgent(agent: JsonObject): AgentCatalog {
        val index = HashMap(agents)
        putAgent(agent, index)
        return if (index == agents) this else copy(agents = index)
    }

    /** The person left [surfaceId]: out of their list until a snapshot says otherwise; still in the catalog. */
    fun withoutSurface(surfaceId: String): AgentCatalog {
        val surface = surfaces[surfaceId] ?: return this
        val members = (surface["members"] as? JsonArray).orEmpty()
        val left = members.filterNot { it is JsonObject && it.string("userId") == userId }
        if (left.size == members.size) return this
        return copy(surfaces = surfaces + (surfaceId to JsonObject(surface + ("members" to JsonArray(left)))))
    }

    /**
     * The person joined [surfaceId] (desktop's optimistic `surfaceJoin`): it
     * goes last in their list until the computer's answer or a snapshot
     * places it.
     */
    fun withJoinedSurface(surfaceId: String): AgentCatalog {
        val surface = surfaces[surfaceId] ?: return this
        val user = userId
        val members = (surface["members"] as? JsonArray).orEmpty()
        if (members.any { (it as? JsonObject)?.string("userId") == user }) return this
        // Decimal fractional keys sort as text, so the last key with a 1 after it sorts after every other.
        val last = surfaces.values.flatMap { s -> (s["members"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>() }
            .filter { it.string("userId") == user }.mapNotNull { it.string("orderKey") }.maxOrNull()
        val member = JsonObject(mapOf("userId" to JsonPrimitive(user), "orderKey" to JsonPrimitive((last ?: "") + "1")))
        return copy(surfaces = surfaces + (surfaceId to JsonObject(surface + ("members" to JsonArray(members + member)))))
    }

    /** A Surface as the computer answered a write (`{surface}`); the higher `version` wins. */
    fun withSurface(surface: JsonObject): AgentCatalog {
        val id = surface.string("id") ?: return this
        if (!newer(surface, surfaces[id])) return this
        return copy(surfaces = surfaces + (id to surface))
    }

    /**
     * A task left or archived, a bot archived or a subtask ([kind] `agent`)
     * archived here and taken by the computer: out of home until a
     * snapshot says otherwise, so it doesn't come back between the answer
     * and the event that says so.
     */
    fun withoutListed(kind: String, id: String): AgentCatalog = when (kind) {
        "task" -> if (id in memberships || id in tasks) copy(tasks = tasks - id, memberships = memberships - id) else this
        "bot" -> if (id in bots) copy(bots = bots - id) else this
        "agent" -> if (id in agents) copy(agents = agents - id) else this
        "surface" -> withoutSurface(id)
        else -> this
    }

    /** A task or bot ([kind]) renamed here and taken: it wears [name] until the computer's event brings its own copy. */
    fun withName(kind: String, id: String, name: String): AgentCatalog {
        fun renamed(map: Map<String, JsonObject>) = map[id]?.let { map + (id to JsonObject(it + ("name" to JsonPrimitive(name)))) }
        return when (kind) {
            "task" -> renamed(tasks)?.let { copy(tasks = it) }
            "bot" -> renamed(bots)?.let { copy(bots = it) }
            else -> null
        } ?: this
    }

    /**
     * A stream's `hello`. Cursors are ordered only within one unbroken stream: one that didn't
     * resume the cursor sent (a fresh stream, or a gap) is live from its own cursor, which is
     * taken even when it sorts below the one held. After the cluster's cutover a quiet tenant's
     * head sorts below every cursor from before, and holding on to the greater one would meet a
     * gap on every connect (`proofs/`, `Cursor.no_gap_loop`).
     */
    fun withHello(hello: AgentHello): AgentCatalog {
        val start = hello.cursor?.takeIf { it.isNotEmpty() } ?: return this
        return if (hello.resumed && !hello.gap) this else copy(cursor = start)
    }

    /** [event] applied, for the kinds home shows; anything else leaves the catalog as it is. */
    fun apply(event: AgentEvent): Applied {
        val data = event.data
        // Within the stream the cursor only moves forward: what is at or below it is already here.
        val moved = event.cursor?.takeIf { it.isNotEmpty() && (cursor == null || it > cursor) }?.let { copy(cursor = it) } ?: this
        return when (event.type) {
            "project.created" -> moved.created(data["project"], "project")
            "workspace.created" -> moved.created(data["workspace"], "workspace")
            "bot.created" -> moved.created(data["bot"], "bot")
            "task.created" -> moved.created(data["task"], "task")
            "agent.created" -> Applied(moved.agentCreated(data["agent"] as? JsonObject ?: return Applied(moved)))
            "project.updated" -> moved.updated("project", data.string("projectId"), data)
            "workspace.updated" -> moved.updated("workspace", data.string("workspaceId"), data)
            "bot.updated" -> moved.updated("bot", data.string("botId"), data)
            "task.updated" -> moved.updated("task", data.string("taskId"), data)
            "agent.updated" -> moved.updated("agent", data.string("agentId"), data)
            "task.joined", "task.reordered", "task.membership.updated" -> {
                val membership = data["membership"] as? JsonObject
                val taskId = membership?.string("taskId")
                if (membership == null || taskId == null) {
                    Applied(moved)
                } else {
                    Applied(moved.copy(memberships = memberships + (taskId to membership)), if (taskId in tasks) emptyList() else listOf(Stale("task", taskId)))
                }
            }
            "task.left" -> {
                val taskId = (data["membership"] as? JsonObject)?.string("taskId")
                (if (taskId == null) moved else moved.copy(memberships = memberships - taskId)).withFolderSightChanged().let { Applied(it, it.foldersStale()) }
            }
            // Only the ID and version: a copy at another version reads the folder again (§1.6).
            "folder.updated" -> {
                val id = data.string("folderId")
                val held = folders?.firstOrNull { it.string("id") == id }
                val version = data.string("version")?.toLongOrNull() ?: -1
                Applied(moved, if (id == null || folders == null || (held != null && Folder.versionOf(held) >= version)) emptyList() else listOf(Stale("folder", id)))
            }
            "folder.hidden" -> Applied(data.string("folderId")?.let(moved::withoutFolder) ?: moved)
            "folders.place.updated" -> Applied(moved.withPlaces((data["folders"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()))
            "conversation.read.updated" -> Applied((data["read"] as? JsonObject)?.let { moved.withReads(listOf(it)) } ?: moved)
            // The whole state each time; the highest revision wins (pinned-tasks.md, "Events").
            "task_pins.updated" -> Applied(moved.withTaskPins(data["taskPins"]))
            // Standalone, the whole profile comes; a team's is only who changed ([withProfile] when read).
            "profile.updated" -> Applied((data["profile"] as? JsonObject)?.let(moved::withProfile) ?: moved)
            // A whole setting, not a version-chained diff: the greater version wins.
            "user_settings.updated" -> Applied((data["setting"] as? JsonObject)?.let(moved::withSetting) ?: moved)
            // Who is in a Surface and where it sits in their list come only whole, with the snapshot (as iOS reads them),
            // and so does what a vault lets the person do, which its access rules or their teams change (a role, before teams).
            // What the person may see changed: the folders list it anew (§1.6).
            "automaton.shown", "automaton.hidden" -> moved.withAutomaton(data).withFolderSightChanged().let { Applied(it, it.foldersStale()) }
            "automaton.created" -> Applied(moved.withAutomaton(data))
            "automaton.updated", "automaton.archived", "automaton.unarchived" -> Applied(moved.withAutomatonChanges(data))
            "bot.access.changed", "messaging.member.updated" -> moved.withFolderSightChanged().let { Applied(it, it.foldersStale()) }
            else -> if (event.type.startsWith("policies.")) moved.withFolderSightChanged().let { Applied(it, it.foldersStale()) } else if (event.type.startsWith("surface.") || event.type == "vault.settings.updated" || event.type.startsWith("team.") || event.type.startsWith("role.")) Applied(moved, listOf(Stale(Stale.SNAPSHOT, ""))) else Applied(moved)
        }
    }

    /** An automaton as `automaton.created` or `.shown` brings it, or gone as `.hidden` says; nothing before the list is read. */
    private fun withAutomaton(data: JsonObject): AgentCatalog {
        val held = automata ?: return this
        val automaton = data["automaton"] as? JsonObject
        val id = automaton?.string("id") ?: data.string("automatonId") ?: return this
        return copy(automata = if (automaton == null) held - id else held + (id to automaton))
    }

    /** `automaton.updated`'s `changes` (name, avatar, `lastReplyAt`, …) over the automaton held, or `archivedAt` as archiving says it. */
    private fun withAutomatonChanges(data: JsonObject): AgentCatalog {
        val held = automata ?: return this
        val id = data.string("automatonId") ?: return this
        val automaton = held[id] ?: return this
        val changes = (data["changes"] as? JsonObject) ?: JsonObject(data.filterKeys { it == "archivedAt" })
        val next = JsonObject(automaton + changes + data.filterKeys { it == "version" })
        return copy(automata = held + (id to next))
    }

    /** The automata as read, those a folder holds among them. */
    fun withAutomata(read: List<JsonObject>): AgentCatalog =
        copy(automata = read.mapNotNull { automaton -> automaton.string("id")?.let { it to automaton } }.toMap())

    /** A Space or a channel not joined, read for the folder holding it; null [value] for one no longer there. */
    fun withFolderSpace(id: String, value: JsonObject?): AgentCatalog = copy(folderSpaces = if (value == null) folderSpaces - id else folderSpaces + (id to value))
    fun withFolderChannel(id: String, value: JsonObject?): AgentCatalog = copy(folderChannels = if (value == null) folderChannels - id else folderChannels + (id to value))

    private fun foldersStale(): List<Stale> = if (folders == null) emptyList() else listOf(Stale(Stale.FOLDERS, ""))

    private fun created(value: JsonElement?, kind: String): Applied {
        val resource = value as? JsonObject ?: return Applied(this)
        val id = resource.string("id") ?: return Applied(this)
        val index = HashMap(agents)
        val map = map(kind)
        if (!newer(resource, map[id])) return Applied(this)
        val kept = indexOwner(resource, index)
        return Applied(with(kind, map + (id to kept)).copy(agents = index))
    }

    private fun agentCreated(agent: JsonObject): AgentCatalog {
        val id = agent.string("id") ?: return this
        val index = HashMap(agents)
        putAgent(agent, index)
        // A new subtask goes first among its siblings (API.md, `subtaskOrderKey`).
        val parentId = agent.string("parentAgentId")
        if (parentId != null && agent["subtask"] == JsonPrimitive(true)) {
            index[parentId]?.let { parent ->
                val siblings = (parent["subtasks"] as? JsonArray).orEmpty()
                if (siblings.none { (it as? JsonObject)?.string("id") == id }) {
                    index[parentId] = JsonObject(parent + ("subtasks" to JsonArray(listOf(agent) + siblings)))
                }
            }
        }
        return copy(agents = index)
    }

    /**
     * A version-chained `*.updated`: merged when the copy here is the one it
     * replaced; merged and read again when this copy is older but not that
     * one (an update was missed); ignored when this copy is newer.
     */
    private fun updated(kind: String, id: String?, data: JsonObject): Applied {
        if (id == null) return Applied(this)
        val version = data.string("version") ?: return Applied(this)
        val changes = data["changes"] as? JsonObject ?: JsonObject(emptyMap())
        val current = if (kind == "agent") agents[id] else map(kind)[id]
        if (current == null) return Applied(this, if (kind == "agent") emptyList() else listOf(Stale(kind, id)))
        val have = current.string("version")
        if (have != null && have >= version) return Applied(this)
        val chained = have == data.string("previousVersion")
        val merged = JsonObject(current + changes + ("version" to JsonPrimitive(version)))
        val index = HashMap(agents)
        val next = if (kind == "agent") {
            putAgent(merged, index, force = true)
            copy(agents = index)
        } else {
            with(kind, map(kind) + (id to indexOwner(merged, index))).copy(agents = index)
        }
        return Applied(next, if (chained) emptyList() else listOf(Stale(kind, id)))
    }

    private fun map(kind: String): Map<String, JsonObject> = when (kind) {
        "project" -> projects
        "workspace" -> workspaces
        "bot" -> bots
        "task" -> tasks
        else -> agents
    }

    /** [map] in place of the [kind] map; a re-read resource the same as an event one. */
    fun with(kind: String, map: Map<String, JsonObject>): AgentCatalog = when (kind) {
        "project" -> copy(projects = map)
        "workspace" -> copy(workspaces = map)
        "bot" -> copy(bots = map)
        "task" -> copy(tasks = map)
        else -> copy(agents = map)
    }

    /** A resource read again after a broken chain; the newer copy wins. */
    fun withResource(kind: String, resource: JsonObject): AgentCatalog {
        if (kind == "agent") return withAgent(resource)
        val id = resource.string("id") ?: return this
        val map = map(kind)
        if (!newer(resource, map[id])) return this
        val index = HashMap(agents)
        return with(kind, map + (id to indexOwner(resource, index))).copy(agents = index)
    }

    /** An order key before every membership's, for a task made here before its `task.joined` comes. */
    private fun topOrderKey(): String {
        val first = memberships.values.mapNotNull { it.string("orderKey") }.minOrNull() ?: return "a"
        return if (first.isEmpty()) "" else first.substring(0, first.length - 1) + (first.last() - 1)
    }

    companion object {
        /** The name a draft task is made with, until it is named (happy-cluster's untouched naming state). */
        const val DRAFT_NAME = "New Task"

        /** Stores [owner]'s embedded agents (`agents`, `agent`) in [index]; the owner keeps them as sent. */
        internal fun indexOwner(owner: JsonObject, index: MutableMap<String, JsonObject>): JsonObject {
            (owner["agents"] as? JsonArray)?.forEach { (it as? JsonObject)?.let { agent -> putAgent(agent, index) } }
            (owner["agent"] as? JsonObject)?.let { putAgent(it, index) }
            return owner
        }

        /** [agent] and its subtask tree into [index], each copy kept only when newer. */
        internal fun putAgent(agent: JsonObject, index: MutableMap<String, JsonObject>, force: Boolean = false) {
            val id = agent.string("id") ?: return
            (agent["subtasks"] as? JsonArray)?.forEach { (it as? JsonObject)?.let { child -> putAgent(child, index) } }
            if (force || newer(agent, index[id])) index[id] = agent
        }

        /** Whether [candidate] is at least as new as [current] (UUIDv7 versions compare as text). */
        internal fun newer(candidate: JsonObject, current: JsonObject?): Boolean {
            val have = current?.string("version") ?: return true
            val next = candidate.string("version") ?: return false
            return next >= have
        }

        /** [incoming] setting objects over [current], by key; the greater `version` (UUIDv7, as text) wins. */
        internal fun mergeSettings(current: Map<String, JsonObject>, incoming: List<JsonObject>): Map<String, JsonObject> {
            var merged = current
            for (setting in incoming) {
                val key = setting.string("key") ?: continue
                val have = merged[key]?.string("version")
                val next = setting.string("version")
                if (have != null && (next == null || next <= have)) continue
                merged = merged + (key to setting)
            }
            return merged
        }

        /** [root]'s files on the computer its `compute` names; null with none attached (a sandbox, nothing yet). */
        fun cloudFilesOf(root: JsonObject): WorkspaceFiles.At.Agent? {
            val compute = root["compute"] as? JsonObject ?: return null
            if (compute.string("type") != "computer") return null
            return WorkspaceFiles.At.Agent(root.string("id") ?: return null, compute.string("computerId") ?: return null)
        }

        fun decodeAgent(agent: JsonObject): WireAgent? = try {
            AgentClient.json.decodeFromJsonElement(WireAgent.serializer(), agent)
        } catch (_: Exception) {
            null
        }
    }
}
