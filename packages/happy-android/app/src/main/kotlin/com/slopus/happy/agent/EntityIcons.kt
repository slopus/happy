package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/**
 * The icon of its own a task, a Happy Space or a channel wears (happy-cluster
 * API.md "Pictures of tasks, Spaces and channels"): the wire's `avatar`, a picture
 * (`{ kind: "image", thumbhash, source }`) or one of the server's built-in icons
 * (`{ kind: "icon", name, primary, secondary, thumbhash }`, [look]). Either is read from
 * [path], which serves an icon already drawn in its colours, as bots' pictures are
 * ([AgentPictures]) over its [thumbhash]. Null where it has none, or where the server
 * says nothing of one (before `capabilities.entityAvatars`).
 */
@Immutable
data class EntityIcon(val path: String, val thumbhash: String?, val look: EntityIconLook? = null) {
    companion object {
        fun taskPath(taskId: String) = "/v0/tasks/${AgentClient.escape(taskId)}/avatar"
        fun spacePath(spaceId: String) = "/v0/spaces/${AgentClient.escape(spaceId)}/avatar"
        fun channelPath(channelId: String) = "/v0/messaging/channels/${AgentClient.escape(channelId)}/avatar"

        /** [avatar] as the wire carries it, read from [path]; a kind this app doesn't know is none. */
        fun of(path: String, avatar: JsonElement?): EntityIcon? {
            val o = avatar as? JsonObject ?: return null
            return when (o.string("kind")) {
                "image" -> EntityIcon(path, o.string("thumbhash"))
                "icon" -> EntityIconLook.of(o)?.let { EntityIcon(path, o.string("thumbhash"), it) }
                else -> null
            }
        }

        /** A task's (its JSON as the catalog keeps it, `changes.avatar` merged in). */
        fun task(task: JsonObject): EntityIcon? = task.string("id")?.let { of(taskPath(it), task["avatar"]) }
    }
}

/** A built-in icon in its two colours (lower-case `#rrggbb`): [primary] its shape, [secondary] its fill. */
@Immutable
data class EntityIconLook(val name: String, val primary: String, val secondary: String) {
    /** Where the server serves it drawn (`GET /v0/entity-icons/{name}.png`), for the picker's tiles. */
    val path: String get() = "/v0/entity-icons/${AgentClient.escape(name)}.png?primary=${AgentClient.escape(primary)}&secondary=${AgentClient.escape(secondary)}"

    companion object {
        fun of(o: JsonObject): EntityIconLook? =
            EntityIconLook(o.string("name") ?: return null, o.string("primary") ?: return null, o.string("secondary") ?: return null)
    }
}

/** A shape colour and the fill it pairs with, from the server's palette. */
@Immutable
data class EntityIconColors(val primary: String, val secondary: String)

/** The icons a server offers and its palette, in its order (`GET /v0/entity-icons`, `capabilities.entityIcons`). */
@Immutable
data class EntityIconCatalog(val icons: List<String>, val palette: List<EntityIconColors>) {
    companion object {
        const val PATH = "/v0/entity-icons"

        fun of(o: JsonObject): EntityIconCatalog = EntityIconCatalog(
            icons = (o["icons"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf(JsonPrimitive::isString)?.content },
            palette = (o["palette"] as? JsonArray).orEmpty().mapNotNull { pair ->
                val p = pair as? JsonObject ?: return@mapNotNull null
                EntityIconColors(p.string("primary") ?: return@mapNotNull null, p.string("secondary") ?: return@mapNotNull null)
            },
        )
    }
}

/** What `PUT …/avatar` puts on a task, Space or channel: a picture of the person's, or a built-in icon. */
sealed interface EntityAvatarChange {
    /** A JPEG the photo picker prepared. */
    class Image(val jpeg: ByteArray) : EntityAvatarChange

    data class Icon(val look: EntityIconLook) : EntityAvatarChange

    /** Puts it at [path], or takes the icon away there with null: the server's answer. */
    companion object {
        suspend fun send(client: AgentClient, path: String, change: EntityAvatarChange?): com.slopus.happy.connection.TransportResponse = when (change) {
            null -> client.send("DELETE", path)
            is Image -> client.sendBytes("PUT", path, change.jpeg, mapOf("Content-Type" to "image/jpeg"))
            is Icon -> client.send("PUT", path, buildJsonObject {
                put("kind", JsonPrimitive("icon"))
                put("name", JsonPrimitive(change.look.name))
                put("primary", JsonPrimitive(change.look.primary))
                put("secondary", JsonPrimitive(change.look.secondary))
            }, headers = mapOf("Content-Type" to "application/json"))
        }
    }
}
