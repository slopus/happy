package com.slopus.happy.agent

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject

/*
 * The agent connection's catalog as happy-agent API.md defines it: the
 * fields the phone reads, everything else skipped. Conversations are
 * agents; bots, tasks, projects and workspaces own them.
 */

/** Why an agent is unread, and since when (API.md, "The agent object"). */
@Serializable
data class WireUnread(val reason: String? = null, val since: Long? = null)

/** An active scheduled wait (`wait`). */
@Serializable
data class WireWait(val startedAt: Long? = null, val dueAt: Long? = null)

/** One conversation: `GET /v0/agents/:agentId`'s `agent`. */
@Serializable
data class WireAgent(
    val id: String,
    /** Absent on Happy Cloud, which has no workspaces: [AgentCatalog.conversationOf] stands in. */
    val workspaceId: String? = null,
    /** The top of its subtask tree, the bot's or task's own agent; Happy Cloud sends it. */
    val rootAgentId: String? = null,
    val parentAgentId: String? = null,
    val subtask: Boolean = false,
    /** The direct active subtasks, in sibling order, each with its own. */
    val subtasks: List<WireAgent> = emptyList(),
    val subtaskOrderKey: String? = null,
    /** Absent on older daemons: then a parentless agent is visible. */
    val userVisible: Boolean? = null,
    val managedByAnotherAgent: Boolean? = null,
    val canSendMessages: Boolean? = null,
    val title: String? = null,
    val titleStatus: String? = null,
    /** `idle`, `thinking`, `working`, `generating_tools` or `running_tools`. */
    val status: String = "idle",
    val wait: WireWait? = null,
    val retrying: JsonElement? = null,
    val pendingQuestionId: String? = null,
    val unread: WireUnread? = null,
    val orderKey: String? = null,
    val lastCursor: String? = null,
    val version: String,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val archivedAt: Long? = null,
    /** Set while its cleanup runs before it is archived (API.md, "Archiving"); null once archived, or with no cleanup. */
    val archivingAt: Long? = null,
    /** What its task's content is, as sent ([com.slopus.happy.content.ContentKind]); anything here, or nothing, is an agent all the same. */
    val about: JsonElement? = null,
) {
    val visible: Boolean get() = userVisible ?: (parentAgentId == null)
    /** Archived, or being archived: either way out of every list ([isArchived]). */
    val archived: Boolean get() = archivedAt != null || archivingAt != null
    val sendable: Boolean get() = canSendMessages ?: (parentAgentId == null && !archived)
    val working: Boolean get() = status != "idle"
}

/** A picture: `image` with a ThumbHash placeholder, or the home project's `home`. */
@Serializable
data class WireAvatar(val kind: String? = null, val thumbhash: String? = null, val source: String? = null)

@Serializable
data class WireBot(
    val id: String,
    val name: String,
    val username: String? = null,
    val isAdmin: Boolean? = null,
    val systemKey: String? = null,
    val workspaceId: String? = null,
    val status: String = "active",
    val avatar: WireAvatar? = null,
    /** On Happy Cloud, the caller's own conversation with it, a personal bot's included. */
    val agent: WireAgent? = null,
    val orderKey: String? = null,
    val version: String,
    val archivedAt: Long? = null,
    val archivingAt: Long? = null,
    /** The caller may change its name, picture and [instructions]; absent is false. */
    val editable: Boolean? = null,
    /** What it is told to be, outside any file; only where [editable]. */
    val instructions: String? = null,
    /** The definition its conversations run on, counted up with each change. */
    val revision: Int? = null,
)

@Serializable
data class WireTask(
    val id: String,
    val name: String,
    val workspaceId: String? = null,
    val ownerUserId: String? = null,
    /** `active`, `archiving` (its agent's cleanup runs) or `archived`. */
    val status: String = "active",
    val canArchive: Boolean? = null,
    val agent: WireAgent? = null,
    val version: String,
    val createdAt: Long = 0,
    val archivedAt: Long? = null,
    /** Set while `archiving`; null once archived. */
    val archivingAt: Long? = null,
) {
    /** Archived, or being archived ([isArchived]). */
    val archived: Boolean get() = status == "archived" || status == "archiving" || archivedAt != null || archivingAt != null
}

/** The caller's place in a task's list. */
@Serializable
data class WireMembership(val taskId: String, val userId: String? = null, val orderKey: String? = null, val joinedAt: Long = 0)

/** A project, which is also its own root workspace. */
@Serializable
data class WireProject(
    val id: String,
    val name: String,
    val status: String = "active",
    val avatar: WireAvatar? = null,
    val agents: List<WireAgent> = emptyList(),
    val orderKey: String? = null,
    val version: String,
    val archivedAt: Long? = null,
)

@Serializable
data class WireWorkspace(
    val id: String,
    val projectId: String? = null,
    val parentId: String? = null,
    val name: String,
    val kind: String? = null,
    val status: String = "active",
    val botId: String? = null,
    val taskId: String? = null,
    val subtaskAgentId: String? = null,
    val agents: List<WireAgent> = emptyList(),
    val orderKey: String? = null,
    val version: String,
    val archivedAt: Long? = null,
)

@Serializable
data class WireProfilePhoto(val thumbhash: String? = null)

/** `GET /v0/profile`'s person: [email] is a team member's, as the server has it. */
@Serializable
data class WireProfile(
    val userId: String? = null, val name: String? = null, val photo: WireProfilePhoto? = null, val version: String? = null, val email: String? = null,
    /** Their own status (`capabilities.userStatus`); null for none. */
    val status: com.slopus.happy.presence.UserStatus? = null,
)

/**
 * `GET /v0/bootstrap/desktop`, the part home reads: everything is kept as
 * sent ([JsonObject]) so the live journal can merge `changes` into it.
 */
@Serializable
data class WireDesktopBootstrap(
    val health: JsonObject? = null,
    val config: JsonObject? = null,
    val teammates: JsonArray? = null,
    val projects: List<JsonObject> = emptyList(),
    val workspaces: List<JsonObject> = emptyList(),
    val bots: List<JsonObject> = emptyList(),
    val tasks: List<JsonObject> = emptyList(),
    val taskMemberships: List<JsonObject> = emptyList(),
    /** Every Surface with its members; null from a daemon that serves none. */
    val surfaces: List<JsonObject>? = null,
    val profile: JsonObject? = null,
    /**
     * The person's user settings (API.md, "User settings"): every setting
     * object the daemon holds for them. Null from a daemon that has none,
     * which leaves those preferences on the phone.
     */
    val userSettings: List<JsonObject>? = null,
    val cursor: String? = null,
    /** The person's open Feed entries; null from a daemon, or for a person, without a Feed. */
    val feedUnread: Int? = null,
    /** The person's unread inbox entries (happy-cluster's §12); null from a server without an inbox. */
    val inboxUnread: Int? = null,
    /** The person's reads of agent conversations with an unread mention or a read position (§3.3); null from a server without them. */
    val conversationReads: List<JsonObject>? = null,
    /** False when [conversationReads] was cut short: the rest come from `GET /v0/conversation-reads?after=`. */
    val conversationReadsComplete: Boolean? = null,
    /** A computer's own setup (`completed`), as `GET /v0/onboarding` says it; null from one that doesn't say. */
    val onboarding: JsonObject? = null,
    /** The server's Chief of Staff, `{ botId, name }` ([AgentCatalog.ChiefOfStaff]); null from a server without one, or older. */
    val chiefOfStaff: JsonObject? = null,
    /** `view=sidebar` is opt-in. Servers ignoring it still return the full catalog and reads. */
    val taskScope: String? = null,
    val conversationMentions: List<JsonObject>? = null,
    val conversationMentionsComplete: Boolean? = null,
    val chatBootstrap: Boolean = false,
    val sidebar: JsonObject? = null,
    val permissions: JsonObject? = null,
    val messagingChannels: List<JsonObject>? = null,
    val feedHighlightsUnread: Int? = null,
) {
    val sidebarOnly: Boolean get() = taskScope == "sidebar"
    val reads: List<JsonObject>? get() = if (sidebarOnly) conversationMentions else conversationReads
    val readsComplete: Boolean? get() = if (sidebarOnly) conversationMentionsComplete else conversationReadsComplete
}

/** `x` of [o] when it is a JSON string. */
internal fun JsonObject.string(key: String): String? =
    (this[key] as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { it.isString }?.content

internal fun JsonElement?.isNullish(): Boolean = this == null || this is JsonNull

/**
 * Whether a task, bot, agent, project, workspace or Surface as sent is
 * archived for the person: archived, or being archived while its agent's
 * cleanup runs (API.md, "Archiving": a task's `status: "archiving"`, an
 * agent's `archivingAt`). Either way it leaves every list at once and stays
 * out while the cleanup runs; absent `archivingAt` means no cleanup phase.
 */
fun JsonObject.isArchived(): Boolean {
    val status = string("status")
    return status == "archived" || status == "archiving" || !this["archivedAt"].isNullish() || !this["archivingAt"].isNullish()
}
