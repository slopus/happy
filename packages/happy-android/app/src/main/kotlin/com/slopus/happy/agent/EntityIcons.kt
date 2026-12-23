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
 * (`{ kind: "image", thumbhash, source }`) or an icon (`{ kind: "icon", source, name?, color,
 * thumbhash }`, [look]): one of the server's catalog or a custom one. Either is read from [path]
 * at a size ([sized]), which serves an icon already drawn in its colour with its margin, as bots'
 * pictures are ([AgentPictures]). Null where it has none, or where the server
 * says nothing of one (before `capabilities.entityAvatars`).
 */
@Immutable
data class EntityIcon(val path: String, val thumbhash: String?, val look: EntityIconLook? = null) {
    companion object {
        fun taskPath(taskId: String) = "/v0/tasks/${AgentClient.escape(taskId)}/avatar"
        fun spacePath(spaceId: String) = "/v0/spaces/${AgentClient.escape(spaceId)}/avatar"
        fun channelPath(channelId: String) = "/v0/messaging/channels/${AgentClient.escape(channelId)}/avatar"
        fun botPath(botId: String) = "/v0/bots/${AgentClient.escape(botId)}/avatar"

        /** [avatar] as the wire carries it, read from [path]; a kind this app doesn't know is none. */
        fun of(path: String, avatar: JsonElement?): EntityIcon? {
            val o = avatar as? JsonObject ?: return null
            return when (o.string("kind")) {
                "image" -> EntityIcon(path, o.string("thumbhash"))
                "icon" -> EntityIconLook.of(o)?.let { EntityIcon(path, o.string("thumbhash"), it) }
                else -> null
            }
        }

        /** The sizes `GET …/avatar?size=` serves, square PNGs: the smallest at least what is asked. */
        private val SIZES = intArrayOf(64, 128, 256, 512)

        /** [path] asked at [px] pixels, rounded up to a size the server serves, so equal answers share one cache entry. */
        fun sized(path: String, px: Int): String =
            path + (if ('?' in path) "&" else "?") + "size=" + (SIZES.firstOrNull { it >= px } ?: SIZES.last())

        /** A task's (its JSON as the catalog keeps it, `changes.avatar` merged in). */
        fun task(task: JsonObject): EntityIcon? = task.string("id")?.let { of(taskPath(it), task["avatar"]) }

        /** A bot's, its `avatar` as tasks' (`capabilities.entityPictures`); a picture from before then, with no `kind`, is a picture. */
        fun bot(bot: JsonObject): EntityIcon? {
            val id = bot.string("id") ?: return null
            val avatar = bot["avatar"] as? JsonObject ?: return null
            return if (avatar.string("kind") == null) EntityIcon(botPath(id), avatar.string("thumbhash")) else of(botPath(id), avatar)
        }
    }
}

/**
 * An icon avatar in its one [color] (lower-case `#rrggbb`), drawn by the server two-tone as
 * Material's are (the shape in the colour, its fill at 30%) with a sixth of margin on each side.
 * Its `source` says which: [Catalog], one of the server's own by name, or [Custom] artwork of
 * the team's, which only the server knows how to draw.
 */
@Immutable
sealed interface EntityIconLook {
    val color: String

    /** `source: "catalog"`: the server's icon [name]. */
    data class Catalog(val name: String, override val color: String) : EntityIconLook {
        /** Where the server serves it drawn (`GET /v0/entity-icons/{name}.png`), for the picker's tiles; ask it [EntityIcon.sized]. */
        val path: String get() = "/v0/entity-icons/${AgentClient.escape(name)}.png?color=${AgentClient.escape(color)}"
    }

    /** `source: "custom"`: artwork of the team's; the picker may only tint it again. */
    data class Custom(override val color: String) : EntityIconLook

    companion object {
        fun of(o: JsonObject): EntityIconLook? {
            val color = o.string("color") ?: return null
            return when (o.string("source")) {
                "catalog" -> Catalog(o.string("name") ?: return null, color)
                "custom" -> Custom(color)
                else -> null
            }
        }
    }
}

/** The icons and colours a server offers, in its order (`GET /v0/entity-icons`, `capabilities.entityIcons`). */
@Immutable
data class EntityIconCatalog(val icons: List<String>, val colors: List<String>) {
    companion object {
        const val PATH = "/v0/entity-icons"

        fun of(o: JsonObject): EntityIconCatalog = EntityIconCatalog(
            icons = (o["icons"] as? JsonArray).strings(),
            colors = (o["colors"] as? JsonArray).strings(),
        )

        private fun JsonArray?.strings(): List<String> =
            orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf(JsonPrimitive::isString)?.content }
    }
}

/** What `PUT …/avatar` puts on a task, Space, channel or bot: a picture of the person's, or a built-in icon. */
sealed interface EntityAvatarChange {
    /** A JPEG the photo picker prepared. */
    class Image(val jpeg: ByteArray) : EntityAvatarChange

    data class Icon(val look: EntityIconLook) : EntityAvatarChange

    /** Puts it at [path], or takes the icon away there with null: the server's answer. */
    companion object {
        suspend fun send(client: AgentClient, path: String, change: EntityAvatarChange?, headers: Map<String, String> = emptyMap()): com.slopus.happy.connection.TransportResponse = when (change) {
            null -> client.send("DELETE", path, headers = headers)
            is Image -> client.sendBytes("PUT", path, change.jpeg, headers + ("Content-Type" to "image/jpeg"))
            is Icon -> client.send("PUT", path, buildJsonObject {
                put("kind", JsonPrimitive("icon"))
                // A custom icon is tinted again: its colour alone.
                (change.look as? EntityIconLook.Catalog)?.let { put("name", JsonPrimitive(it.name)) }
                put("color", JsonPrimitive(change.look.color))
            }, headers = headers + ("Content-Type" to "application/json"))
        }
    }
}
