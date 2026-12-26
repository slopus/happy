package com.slopus.happy.spaces

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.agent.decode
import com.slopus.happy.artifacts.ArtifactFile
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.conversation.Block
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** One installation's Space. Only a manager's own read carries the sharing policy. */
@Immutable
@Serializable
data class Space(
    val id: String,
    val type: String,
    val title: String,
    val ownerUserId: String,
    val version: String,
    val publishedVersion: Int?,
    val draftVersion: Int?,
    val joined: Boolean? = null,
    val sharing: Sharing? = null,
    /** The reader may share it with people (`POST /v0/shares`); missing on an older server, which offers no Share. */
    val canShare: Boolean = false,
    /** Its own icon (`capabilities.entityAvatars`); null for none, and on a server without them. */
    val avatar: Avatar? = null,
    /** The reader may change its name and avatar (`capabilities.entityCanEdit`); null from an older server, where [managed] says. */
    val canEdit: Boolean? = null,
) {
    /** Whether its Edit is the reader's: the server's `canEdit`, else whether they manage it. */
    val editable: Boolean get() = canEdit ?: managed

    @Serializable
    data class Sharing(val kind: String, val userIds: List<String> = emptyList())

    @Serializable
    data class Avatar(
        val kind: String,
        val thumbhash: String? = null,
        val source: String? = null,
        /** An icon's (`kind: "icon"`): its name (a `catalog` one's) and colour; `source` says catalog or custom. */
        val name: String? = null,
        val color: String? = null,
        /** An icon's dark-mode tone; an emoji's (`kind: "emoji"`) emoji. */
        val darkColor: String? = null,
        val emoji: String? = null,
    )

    /** What it wears in place of the Spaces glyph: its own picture or built-in icon, served at `GET /v0/spaces/:id/avatar`. */
    val icon: EntityIcon? get() = avatar?.let { a ->
        when (a.kind) {
            "image" -> EntityIcon(EntityIcon.spacePath(id), a.thumbhash)
            "icon" -> {
                val color = a.color ?: return@let null
                val look = when (a.source) {
                    "catalog" -> com.slopus.happy.agent.EntityIconLook.Catalog(a.name ?: return@let null, color)
                    "custom" -> com.slopus.happy.agent.EntityIconLook.Custom(color)
                    else -> return@let null
                }
                EntityIcon.worn(EntityIcon.spacePath(id), a.thumbhash, look, a.darkColor)
            }
            "art" -> EntityIcon.worn(EntityIcon.spacePath(id), a.thumbhash, com.slopus.happy.agent.EntityIconLook.Art(a.name ?: return@let null))
            "emoji" -> EntityIcon.worn(EntityIcon.spacePath(id), a.thumbhash, com.slopus.happy.agent.EntityIconLook.Emoji(a.emoji ?: return@let null))
            else -> null
        }
    }

    val supported: Boolean get() = validId(id) && type == "html" && title.isNotBlank() &&
        (publishedVersion == null || publishedVersion > 0) && (draftVersion == null || draftVersion > 0)
    val previewOnly: Boolean get() = publishedVersion == null && draftVersion != null
    val managed: Boolean get() = sharing?.kind in setOf("server", "users")

    companion object {
        private val idPattern = Regex("[a-z][a-z0-9]{23}")
        fun validId(id: String): Boolean = idPattern.matches(id)
    }
}

/** A result card is a pointer, never authority to display the app or to manage it. */
@Immutable
data class SpaceResult(val id: String, val title: String, val preview: Boolean, val number: Int?, val joined: Boolean? = null) {
    companion object {
        private val tools = setOf("create_space", "save_space_draft", "publish_space", "share_space", "discard_space_draft", "fork_space", "read_space")

        fun of(call: Block.ToolCall): SpaceResult? {
            if (call.status != "completed") return null
            val result = call.result.obj ?: return null
            if (call.name == "join_space" || call.name == "leave_space") {
                val id = result["spaceId"].str?.takeIf(Space::validId) ?: return null
                val joined = result["joined"].bool ?: return null
                if (joined != (call.name == "join_space")) return null
                return SpaceResult(id, "", false, null, joined)
            }
            if (call.name !in tools) return null
            val value = result["space"].obj ?: return null
            val space = runCatching { AgentClient.json.decodeFromJsonElement(Space.serializer(), value) }.getOrNull() ?: return null
            if (!space.supported) return null
            val preview = space.previewOnly || (space.draftVersion != null && call.name == "save_space_draft")
            val number = if (preview) space.draftVersion else space.publishedVersion
            return SpaceResult(space.id, space.title, preview, number ?: return null)
        }
    }
}

@Serializable
data class SpacesPage(val spaces: List<Space>, val nextPageCursor: String? = null)

/** A single immutable version and the paths the proxy is allowed to serve from it. */
data class SpacePage(val space: Space, val preview: Boolean, val number: Int, val title: String, val files: Set<String>) {
    val dataPath get() = SpaceTarget(space, preview).dataPath
}

/** The version and permission scope selected on the catalog row. Never a file manifest. */
data class SpaceTarget(val space: Space, val preview: Boolean) {
    val number: Int get() = requireNotNull(if (preview) space.draftVersion else space.publishedVersion)
    /** App data and the native grants for it share a scope, independent of the file version. */
    val dataPath: String get() {
        require(Space.validId(space.id))
        return "/v0/spaces/${space.id}" + if (preview) "/preview" else ""
    }
}

/** The server decides the viewer's effective access, independently of ownership or sharing. */
@Immutable
data class SpaceMemoryAccess(val enabled: Boolean, val maySeekWrite: Boolean, val writeGranted: Boolean)

/** All management calls are native. Never retry an edit against a newer draft or a different audience. */
class SpacesClient(private val client: AgentClient) {
    @Serializable private class Response(val space: Space)

    private fun base(id: String): String {
        require(Space.validId(id))
        return "/v0/spaces/$id"
    }

    suspend fun list(joined: Boolean, query: String, cursor: String? = null): SpacesPage {
        val path = buildString {
            append("/v0/spaces?joined=$joined&limit=50")
            if (query.isNotBlank()) append("&q=${AgentClient.escape(query.trim())}")
            if (cursor != null) append("&pageCursor=${AgentClient.escape(cursor)}")
        }
        val answer = client.decode<SpacesPage>("GET", path)
        return answer.copy(spaces = answer.spaces.filter(Space::supported))
    }

    suspend fun read(id: String): Space = client.decode<Response>("GET", base(id)).space.also {
        require(it.supported && it.id == id)
    }

    suspend fun page(id: String, preview: Boolean): SpacePage {
        val path = "${base(id)}/versions/${if (preview) "preview" else "latest"}"
        val answer = client.decode<JsonObject>("GET", path)
        val space = AgentClient.json.decodeFromJsonElement(Space.serializer(), answer.getValue("space"))
        require(space.supported && space.id == id)
        val version = requireNotNull(answer["version"].obj)
        val number = requireNotNull(if (preview) space.draftVersion else space.publishedVersion)
        require(version["spaceId"].str == id && version["number"] == JsonPrimitive(number) && version["entryPath"].str == "index.html")
        val files = version["files"].arr.orEmpty().mapNotNull(ArtifactFile::parse).map { it.path }.toSet()
        require("index.html" in files)
        return SpacePage(space, preview, number, version["title"].str ?: space.title, files)
    }

    /** The app-facing answer also says whether Memory is installed and the viewer can opt into writes. */
    suspend fun memoryAccess(page: SpaceTarget): SpaceMemoryAccess {
        val access = try {
            client.decode<JsonObject>("GET", "${page.dataPath}/api/v1/memory/access")
        } catch (e: AgentApiException) {
            if (e.status != 403 || e.code != "feature_not_installed") throw e
            // Even with Memory uninstalled, a viewer can remove an earlier grant.
            val saved = client.decode<JsonObject>("GET", "${page.dataPath}/memory-access")
            return SpaceMemoryAccess(enabled = false, maySeekWrite = false, writeGranted = saved.hasWriteGrant())
        }
        val level = access["access"].str
        require(level == "read" || level == "write")
        return SpaceMemoryAccess(enabled = true, maySeekWrite = access["maySeekWrite"].bool == true,
            writeGranted = level == "write" || access.hasWriteGrant())
    }

    /** Native UI only. The bearer identifies the current member. Removing the grant restores default read access. */
    suspend fun setMemoryWrite(page: SpaceTarget, allow: Boolean) {
        val path = "${page.dataPath}/memory-access"
        if (allow) {
            val answer = client.decode<JsonObject>("PUT", path, buildJsonObject { put("access", "write") })
            require(answer.hasWriteGrant())
        } else {
            client.send("DELETE", path)
        }
    }

    private fun JsonObject.hasWriteGrant() = this["grant"].obj?.get("access").str == "write"

    suspend fun join(id: String, join: Boolean) {
        val answer = client.decode<JsonObject>("POST", "${base(id)}/${if (join) "join" else "leave"}", JsonObject(emptyMap()))
        require(answer["spaceId"].str == id && answer["joined"].bool == join)
    }

    suspend fun fork(page: SpaceTarget): Space {
        val answer = client.decode<Response>("POST", "${base(page.space.id)}/fork", buildJsonObject { put("version", page.number) })
        return answer.space.also { require(it.supported && it.id != page.space.id && it.previewOnly) }
    }

    /**
     * Puts [change] (a picture or a built-in icon) on the Space as its own icon, or takes its icon away with null
     * (`PUT`/`DELETE /v0/spaces/:id/avatar`, the Space's managers'). `spaces.changed` follows; the answer is the Space as it now stands.
     */
    suspend fun setAvatar(id: String, change: com.slopus.happy.agent.EntityAvatarChange?): Space {
        val answer = com.slopus.happy.agent.EntityAvatarChange.send(client, "${base(id)}/avatar", change)
        return AgentClient.json.decodeFromString(Response.serializer(), answer.text).space.also { require(it.id == id) }
    }

    /** Renames the Space (`PATCH /v0/spaces/:id`, its managers', `capabilities.entityPictures`) over the [Space.version] shown; `spaces.changed` follows. */
    suspend fun rename(space: Space, title: String): Space {
        val answer = client.decode<Response>("PATCH", base(space.id), buildJsonObject { put("title", title) }, headers = mapOf("If-Match" to space.version))
        return answer.space.also { require(it.supported && it.id == space.id) }
    }

    suspend fun draft(space: Space, publish: Boolean): Space = edit(space, "POST", if (publish) "publish" else "discard", buildJsonObject {
        put("draftVersion", requireNotNull(space.draftVersion))
    })

    suspend fun share(space: Space, users: Set<String>?): Space = edit(space, "PUT", "sharing", buildJsonObject {
        put("kind", if (users == null) "server" else "users")
        if (users != null) put("userIds", JsonArray(users.map(::JsonPrimitive)))
    })

    private suspend fun edit(space: Space, method: String, action: String, body: JsonObject): Space {
        require(space.managed && space.version.matches(Regex("[0-9a-fA-F-]{36}")))
        val answer = client.decode<Response>(method, "${base(space.id)}/$action", body, headers = mapOf("If-Match" to space.version))
        return answer.space.also { require(it.supported && it.id == space.id) }
    }

    companion object {
        private val accessEvents = setOf("policies", "policy", "roles", "role", "members", "member", "team")
        fun changes(event: AgentEvent) = event.type == AgentEvent.HELLO || event.type == "spaces.changed" ||
            event.type.substringBefore('.') in accessEvents
    }
}
