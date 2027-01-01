package com.slopus.happy.agent

import com.slopus.happy.content.ContentKind
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Everything an agent connection's home is drawn from, kept as the agent
 * sent it so the journal's `changes` merge straight in (API.md, "Event
 * types"): projects, workspaces, bots, tasks, the caller's task
 * memberships, vaults (a local daemon's Surfaces), and every conversation by id. Immutable; each change is a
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
    /** A local daemon's Surfaces, each with its `members` (`userId`, `orderKey`); the person's own are the ones they joined. Empty on Happy Cloud. */
    val surfaces: Map<String, JsonObject> = emptyMap(),
    /** Happy Cloud's vaults the person may see (`GET /v0/vaults`), by id; read apart from the snapshot, which has none. Empty on a local daemon. */
    val vaults: Map<String, JsonObject> = emptyMap(),
    /** [vaults] was read, or the server said it has none. */
    val vaultsRead: Boolean = false,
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
    /** The person's reads of agent conversations by agent ID (§3.3): their unread mentions there. */
    val conversationReads: Map<String, JsonObject> = emptyMap(),
    /**
     * The server's Chief of Staff as bootstrap names it (`chiefOfStaff`), renamed by its
     * `bot.updated`; kept with the rest of the catalog, so it is known before the next
     * bootstrap. Null from a server that doesn't say ([chiefOfStaffName] falls back).
     */
    val chiefOfStaff: ChiefOfStaff? = null,
    /** Omitted tasks may still be opened by ID, and omitted reads may still be unread. */
    val sidebarOnly: Boolean = false,
    val chatBootstrap: Boolean = false,
) {
    /** The server's Chief of Staff: its bot, its name, and the bot's `version` that name is current to (null where unknown). */
    @Serializable
    data class ChiefOfStaff(val botId: String, val name: String, val version: String? = null) {
        companion object {
            /** Bootstrap's `chiefOfStaff` (`{ botId, name }`); null when absent, null, or missing either. */
            fun of(json: JsonObject?, bots: Map<String, JsonObject>): ChiefOfStaff? {
                val botId = json?.string("botId") ?: return null
                val name = json.string("name")?.takeIf { it.isNotBlank() } ?: return null
                return ChiefOfStaff(botId, name, bots[botId]?.string("version"))
            }
        }
    }

    /**
     * The Chief of Staff's name as the server calls it: bootstrap's [chiefOfStaff], else the
     * `chief_of_staff` bot's (an older server); null where neither is known, for the generic words.
     */
    fun chiefOfStaffName(): String? =
        chiefOfStaff?.name?.takeIf { it.isNotBlank() }
            ?: bots.values.firstOrNull { it.string("systemKey") == "chief_of_staff" && !it.isArchived() }?.string("name")?.takeIf { it.isNotBlank() }

    /** The Chief of Staff's own picture or icon; null where it has none, or its bot isn't known. */
    fun chiefOfStaffIcon(): EntityIcon? =
        bots.values.firstOrNull { it.string("systemKey") == "chief_of_staff" && !it.isArchived() }?.let { EntityIcon.bot(it) }

    /** The Chief of Staff's bot, where [agentId] is its conversation. */
    fun chiefOfStaff(agentId: String): JsonObject? =
        bots.values.firstOrNull { it.string("systemKey") == "chief_of_staff" && !it.isArchived() && (it["agent"] as? JsonObject)?.string("id") == agentId }

    /** [chiefOfStaff] renamed by its bot's `bot.updated` ([data]) with `changes.name`, unless an as new or newer version is held. */
    private fun withChiefOfStaffUpdate(data: JsonObject): AgentCatalog {
        val chief = chiefOfStaff ?: return this
        if (data.string("botId") != chief.botId) return this
        val name = (data["changes"] as? JsonObject)?.string("name")?.takeIf { it.isNotBlank() } ?: return this
        val version = data.string("version")
        if (version != null && chief.version != null && chief.version >= version) return this
        return copy(chiefOfStaff = chief.copy(name = name, version = version ?: chief.version))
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
     * [SNAPSHOT], the whole snapshot (what a Surface event changed); [VAULTS], Happy Cloud's vaults.
     */
    data class Stale(val kind: String, val id: String) {
        companion object {
            const val SNAPSHOT = "snapshot"
            const val VAULTS = "vaults"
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
        // When switching from a full snapshot, do not keep thousands of unrelated agents on disk.
        if (!bootstrap.sidebarOnly) index.putAll(agents)
        val bots = owners(bootstrap.bots)
        val tasks = owners(bootstrap.tasks)
        if (bootstrap.sidebarOnly) {
            for ((id, agent) in index) {
                val held = agents[id] ?: continue
                if (!newer(agent, held)) index[id] = held
            }
        }
        return AgentCatalog(
            projects = owners(bootstrap.projects),
            workspaces = owners(bootstrap.workspaces),
            bots = bots,
            tasks = tasks,
            memberships = bootstrap.taskMemberships.mapNotNull { m -> m.string("taskId")?.let { it to m } }.toMap(),
            agents = index,
            surfaces = bootstrap.surfaces.orEmpty().mapNotNull { s -> s.string("id")?.let { it to s } }.toMap(),
            // The snapshot has no vaults: those held stay until they are read again.
            vaults = vaults,
            vaultsRead = vaultsRead,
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
            conversationReads = bootstrap.reads?.mapNotNull { read -> read.string("agentId")?.let { it to read } }?.toMap().orEmpty(),
            chiefOfStaff = ChiefOfStaff.of(bootstrap.chiefOfStaff, bots),
            sidebarOnly = bootstrap.sidebarOnly,
            chatBootstrap = bootstrap.sidebarOnly && bootstrap.chatBootstrap,
        )
    }

    /**
     * The snapshot, and then again every event in [since] (those applied while it was read) past
     * its cursor: the snapshot already holds those at or below it, and replaces the copies the
     * newer ones left, so without them a newer change would be undone until its resource changed
     * again. Replaying is free for the rest, which versions decide. An empty cursor covers nothing.
     */
    fun withBootstrap(bootstrap: WireDesktopBootstrap, since: List<AgentEvent>, cloud: Boolean = false, retain: Set<String> = emptySet()): AgentCatalog {
        val covered = bootstrap.cursor?.takeIf { it.isNotEmpty() }
        var snapshot = withBootstrap(bootstrap)
        // Absence from the layout neither revokes a private task nor settles a pending change.
        if (snapshot.sidebarOnly) for (id in retain) {
            if (id in snapshot.tasks) continue
            val task = tasks[id] ?: continue
            snapshot = snapshot.withResource("task", task)
            memberships[id]?.let { snapshot = snapshot.copy(memberships = snapshot.memberships + (id to it)) }
        }
        return since.fold(snapshot) { catalog, event ->
            val at = event.cursor
            if (covered != null && at != null && at.isNotEmpty() && at <= covered) catalog else catalog.apply(event, cloud).catalog
        }
    }

    /** A task made or joined here. Its membership can arrive later in the journal. */
    fun withTask(task: JsonObject, membership: JsonObject? = null): AgentCatalog {
        val id = task.string("id") ?: return this
        val index = HashMap(agents)
        if (!newer(task, tasks[id])) return this
        val kept = indexOwner(withAccess(task, tasks[id]), index)
        val joined = membership ?: memberships[id]
            ?: JsonObject(mapOf("taskId" to JsonPrimitive(id), "orderKey" to JsonPrimitive(topOrderKey())))
        return copy(tasks = tasks + (id to kept), memberships = memberships + (id to joined), agents = index)
    }

    /** A lookup, unlike a creation or join, can return an explicitly absent membership. */
    internal fun withTaskRead(id: String, answer: JsonObject): AgentCatalog {
        val task = answer["task"] as? JsonObject ?: return this
        if (task.string("id") != id || !newer(task, tasks[id])) return this
        val membership = answer["membership"] as? JsonObject
        val joined = when {
            membership?.string("taskId") == id -> memberships + (id to membership)
            answer["membership"] is JsonNull -> memberships - id
            else -> memberships
        }
        return withResource("task", task).copy(memberships = joined)
    }

    /**
     * The agent of a draft task still as it was made (happy-cluster's rule for
     * the one `POST /v0/tasks` reuses): unnamed, nothing sent.
     * Compose opens it rather than making another.
     */
    fun emptyDraftAgent(kind: ContentKind? = null): String? = tasks.values.filter { task ->
        val agent = (task["agent"] as? JsonObject)?.string("id")?.let(agents::get) ?: task["agent"] as? JsonObject
        // One with content, of any kind, is no new thread; a kind's own is one still shared, as a new one is.
        val same = if (kind == null) !hasContent(task) && !hasContent(agent) else (ContentKind.of(task["about"]) ?: ContentKind.of(agent?.get("about"))) == kind && !isPrivate(task)
        same && task.string("id") in memberships && (task["draft"] as? JsonPrimitive)?.content == "true" && !task.isArchived() &&
            task.string("name").let { it == null || it == DRAFT_NAME } &&
            (agent?.get("lastActivityAt") as? JsonPrimitive)?.content.let { it == null || it == (task["createdAt"] as? JsonPrimitive)?.content }
    }.maxByOrNull { (it["createdAt"] as? JsonPrimitive)?.content?.toLongOrNull() ?: 0 }?.let { (it["agent"] as? JsonObject)?.string("id") }

    /** Whether [agentId] is a draft task's (happy-cluster's `draft: true`): the person's alone, until its first message publishes it. */
    fun isDraft(agentId: String): Boolean = tasks.values.any { task ->
        (task["draft"] as? JsonPrimitive)?.content == "true" && (task["agent"] as? JsonObject)?.string("id") == agentId
    }

    /**
     * What [agentId]'s task has as its content, where this app can show it; null for an ordinary task's, and for one
     * whose kind or format it doesn't know, which is one all the same. Said by the task, or by its agent alone.
     */
    fun contentOf(agentId: String, task: JsonObject? = taskOf(agentId)): ContentKind? = ContentKind.of(task?.get("about")) ?: ContentKind.of(agents[agentId]?.get("about"))

    /** Every agent whose task has content this app can show. */
    fun contents(): Map<String, ContentKind> = buildMap {
        for ((id, agent) in agents) ContentKind.of(agent["about"])?.let { put(id, it) }
        for (task in tasks.values) ContentKind.of(task["about"])?.let { kind -> (task["agent"] as? JsonObject)?.string("id")?.let { put(it, kind) } }
    }

    private fun hasContent(resource: JsonObject?): Boolean = resource?.get("about").let { it != null && it != JsonNull }

    /** [agentId]'s task gone with everything under it, and the agents that went. */
    fun withoutAgentTask(agentId: String): Pair<AgentCatalog, Set<String>> {
        val gone = HashSet<String>().apply { add(agentId) }
        do {
            val found = agents.filter { (id, agent) -> id !in gone && (agent.string("rootAgentId") in gone || agent.string("parentAgentId") in gone) }.keys
            gone += found
        } while (found.isNotEmpty())
        val task = taskOf(agentId)?.string("id")
        return copy(
            tasks = if (task == null) tasks else tasks - task,
            memberships = if (task == null) memberships else memberships - task,
            agents = agents - gone,
            conversationReads = conversationReads - gone,
        ) to gone
    }

    /** The task whose agent is [agentId]; null for none here. */
    fun taskOf(agentId: String): JsonObject? = tasks.values.firstOrNull { (it["agent"] as? JsonObject)?.string("id") == agentId }

    /**
     * Whether [agentId] is known here for the agent of a project, workspace, bot or task, or for one under another
     * agent. An automaton's own agent, which nothing here owns, never is.
     */
    fun hasOwner(agentId: String): Boolean {
        fun owns(owner: JsonObject) = (owner["agent"] as? JsonObject)?.string("id") == agentId ||
            (owner["agents"] as? JsonArray).orEmpty().any { (it as? JsonObject)?.string("id") == agentId }
        return agents[agentId]?.string("parentAgentId") != null ||
            tasks.values.any(::owns) || bots.values.any(::owns) || workspaces.values.any(::owns) || projects.values.any(::owns)
    }

    /** Whether [task] is private (`private: true`), for good: its owner's alone, and those's a document was shared with ([sharedWith]). */
    fun isPrivate(task: JsonObject?): Boolean = (task?.get("private") as? JsonPrimitive)?.content == "true"

    /** The people a private document's [task] is shared with (`sharedWith`), its owner not among them; none for any other. */
    fun sharedWith(task: JsonObject?): List<String> = (task?.get("sharedWith") as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf(JsonPrimitive::isString)?.content }

    /** The private document [agentId]'s task is; null for anything else, and for a document anyone may open. */
    fun privateDocument(agentId: String): com.slopus.happy.shares.PrivateDocument? {
        val task = taskOf(agentId) ?: return null
        if (!isPrivate(task) || contentOf(agentId, task) != ContentKind.Document) return null
        return com.slopus.happy.shares.PrivateDocument(task.string("id") ?: return null, task.string("ownerUserId"), open = !isDraft(agentId) && !task.isArchived())
    }

    /** A private [task]'s self-destruct time (ms); null for no timer. */
    fun selfDestructAt(task: JsonObject?): Long? = (task?.get("selfDestructAt") as? JsonPrimitive)?.content?.toDoubleOrNull()?.toLong()

    /** [taskId] gone for good, with the person's membership of it. */
    fun withoutTask(taskId: String): AgentCatalog =
        if (taskId !in tasks && taskId !in memberships) this else copy(tasks = tasks - taskId, memberships = memberships - taskId)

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

    /** Happy Cloud's vaults as `GET /v0/vaults` listed them, replacing those held: one no longer listed is no longer the person's to see. */
    fun withVaults(vaults: List<JsonObject>): AgentCatalog =
        copy(vaults = vaults.mapNotNull { vault -> vault.string("id")?.let { it to vault } }.toMap(), vaultsRead = true)

    /** One vault as the server answered it on its own. */
    fun withVault(vault: JsonObject): AgentCatalog {
        val id = vault.string("id") ?: return this
        if (!newer(vault, vaults[id])) return this
        return copy(vaults = vaults + (id to vault))
    }

    /**
     * A Happy Cloud catalog an earlier build kept, whose vaults were
     * Surfaces: each vault is one of [vaults] under the same id, so it shows
     * offline until the server is read; the other kinds go, as the things
     * they pointed at are home's own.
     */
    fun surfacesToVaults(): AgentCatalog {
        if (surfaces.isEmpty()) return this
        val kept = surfaces.filterValues { it.string("type") == SurfaceType.VAULT }
            .mapValues { (_, surface) -> JsonObject(surface - setOf("type", "chatAgentId", "members")) }
        return copy(surfaces = emptyMap(), vaults = kept + vaults, vaultsRead = vaultsRead || loaded)
    }

    /** A Surface as the computer answered a write (`{surface}`); the higher `version` wins. */
    fun withSurface(surface: JsonObject): AgentCatalog {
        val id = surface.string("id") ?: return this
        if (!newer(surface, surfaces[id])) return this
        return copy(surfaces = surfaces + (id to surface))
    }

    /**
     * A task left or archived, a bot or a worktree's workspace archived or a
     * conversation ([kind] `agent`: a project's chat or a subtask) archived
     * here and taken by the computer: out of home until a snapshot says
     * otherwise, so it doesn't come back between the answer and the event
     * that says so.
     */
    fun withoutListed(kind: String, id: String): AgentCatalog = when (kind) {
        "task" -> if (id in memberships || id in tasks) copy(tasks = tasks - id, memberships = memberships - id) else this
        "bot" -> if (id in bots) copy(bots = bots - id) else this
        "agent" -> if (id in agents) copy(agents = agents - id) else this
        "surface" -> withoutSurface(id)
        "workspace" -> if (id in workspaces) copy(workspaces = workspaces - id) else this
        else -> this
    }

    /** A task, bot, vault or Surface ([kind]) renamed here and taken: it wears [name] until the computer's event brings its own copy. */
    fun withName(kind: String, id: String, name: String): AgentCatalog {
        fun renamed(map: Map<String, JsonObject>) = map[id]?.let { map + (id to JsonObject(it + ("name" to JsonPrimitive(name)))) }
        return when (kind) {
            "task" -> renamed(tasks)?.let { copy(tasks = it) }
            "bot" -> renamed(bots)?.let { copy(bots = it) }
            "surface" -> renamed(surfaces)?.let { copy(surfaces = it) }
            "vault" -> renamed(vaults)?.let { copy(vaults = it) }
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

    /**
     * [event] applied, for the kinds home shows; anything else leaves the catalog as it is. On Happy Cloud ([cloud])
     * a vault's own events read the vaults again, and the `surface.*` events it still sends for older apps say nothing.
     */
    fun apply(event: AgentEvent, cloud: Boolean = false): Applied {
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
            "bot.updated" -> moved.withChiefOfStaffUpdate(data).updated("bot", data.string("botId"), data)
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
            // A private task deleted for good, by its owner or its timer: told to the owner alone.
            "task.deleted" -> Applied(data.string("taskId")?.let(moved::withoutTask) ?: moved)
            "task.left" -> {
                val taskId = (data["membership"] as? JsonObject)?.string("taskId")
                Applied(if (taskId == null) moved else moved.copy(memberships = memberships - taskId))
            }
            "conversation.read.updated" -> Applied((data["read"] as? JsonObject)?.let { moved.withReads(listOf(it)) } ?: moved)
            // Standalone, the whole profile comes; a team's is only who changed ([withProfile] when read).
            "profile.updated" -> Applied((data["profile"] as? JsonObject)?.let(moved::withProfile) ?: moved)
            // A whole setting, not a version-chained diff: the greater version wins.
            "user_settings.updated" -> Applied((data["setting"] as? JsonObject)?.let(moved::withSetting) ?: moved)
            else -> {
                // What the person may do, and on Happy Cloud which vaults they see, changes with their teams (a role, before teams).
                val teams = event.type.startsWith("team.") || event.type.startsWith("role.")
                // Who is in a local daemon's Surface and where it sits in their list come only whole, with the snapshot (as iOS
                // reads them), and so does what a vault there lets the person do, which its access rules change.
                val surfaces = !cloud && (event.type.startsWith("surface.") || event.type == "vault.settings.updated")
                when {
                    cloud && teams -> Applied(moved, listOf(Stale(Stale.SNAPSHOT, ""), Stale(Stale.VAULTS, "")))
                    teams || surfaces -> Applied(moved, listOf(Stale(Stale.SNAPSHOT, "")))
                    cloud && (vaultCatalogEvent(event.type) || event.type in VAULT_ACCESS_EVENTS) -> Applied(moved, listOf(Stale(Stale.VAULTS, "")))
                    else -> Applied(moved)
                }
            }
        }
    }

    private fun created(value: JsonElement?, kind: String): Applied {
        val resource = value as? JsonObject ?: return Applied(this)
        val id = resource.string("id") ?: return Applied(this)
        val index = HashMap(agents)
        val map = map(kind)
        val held = map[id]
        if (!newer(resource, held)) return Applied(this)
        val known = when (kind) {
            "task" -> withAccess(resource, held)
            "bot" -> resource.keeping(held, BOT_ACCESS)
            else -> resource
        }
        val kept = indexOwner(known, index)
        // A new bot's event says nothing of what the person may do with it: read on its own, it does.
        val unsaid = kind == "bot" && BOT_ACCESS.none { it in known }
        return Applied(with(kind, map + (id to kept)).copy(agents = index), if (unsaid) listOf(Stale(kind, id)) else emptyList())
    }

    /**
     * [task] with what the person may do to it (`canArchive`, `canEdit`), which an event may leave out: as
     * [held] says it, else both, for a task of the person's own.
     */
    private fun withAccess(task: JsonObject, held: JsonObject?): JsonObject {
        val kept = task.keeping(held, TASK_ACCESS)
        val missing = TASK_ACCESS.filter { it !in kept }
        if (missing.isEmpty() || (userId != null && task.string("ownerUserId") != userId)) return kept
        return JsonObject(kept + missing.associateWith { JsonPrimitive(true) })
    }

    /** This, with [held]'s [fields] where it doesn't say them itself. */
    private fun JsonObject.keeping(held: JsonObject?, fields: List<String>): JsonObject {
        val from = fields.filter { it !in this }.mapNotNull { field -> held?.get(field)?.let { field to it } }
        return if (from.isEmpty()) this else JsonObject(this + from)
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
        // An unrelated task's edit is not a reason to download it. A later join supplies its own invalidation.
        if (current == null && sidebarOnly && kind == "task" && id !in memberships) return Applied(this)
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

        /**
         * Whether [type] says a vault itself changed: made, renamed, gone, its access. Never what is in it
         * (a file, a folder, a version), which its open folders follow ([com.slopus.happy.vaults.VaultEvent]).
         */
        internal fun vaultCatalogEvent(type: String): Boolean =
            type.startsWith("vault.") && listOf("vault.file.", "vault.folder.", "vault.version.").none(type::startsWith)

        /** What may change which vaults the person sees, with their teams: a cluster sends no event for a vault lost. */
        private val VAULT_ACCESS_EVENTS = setOf("policies.changed", "member.updated")

        /** What a task and a bot say the person may do to them. */
        private val TASK_ACCESS = listOf("canArchive", "canEdit")
        private val BOT_ACCESS = listOf("canEdit", "canRename", "editable")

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

        // The feed decodes every visible agent, including its children. WireAgent has no
        // @JsonNames, so skip the per-field alias lookup here (vaults and search need it).
        private val agentJson = Json(AgentClient.json) { useAlternativeNames = false }

        fun decodeAgent(agent: JsonObject): WireAgent? = try {
            agentJson.decodeFromJsonElement(WireAgent.serializer(), agent)
        } catch (_: Exception) {
            null
        }
    }
}
