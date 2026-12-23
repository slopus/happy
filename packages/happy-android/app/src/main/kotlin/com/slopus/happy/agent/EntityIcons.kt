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

/** What `PUT …/avatar` puts on a task, Space or channel: a picture of the person's, or a built-in icon. */
sealed interface EntityAvatarChange {
    /** A JPEG the photo picker prepared. */
    class Image(val jpeg: ByteArray) : EntityAvatarChange

    data class Icon(val look: EntityIconLook) : EntityAvatarChange

    /**
     * Artwork of the person's as a custom icon in [color]: the server trims it to its ink, scales
     * and pads it, then tints it (dark ink the colour, mid-grey its lighter shade). [png] is
     * prepared by [EntityIconArtwork.prepare].
     */
    class Artwork(val png: ByteArray, val color: String) : EntityAvatarChange

    /** Puts it at [path], or takes the icon away there with null: the server's answer. */
    companion object {
        suspend fun send(client: AgentClient, path: String, change: EntityAvatarChange?): com.slopus.happy.connection.TransportResponse = when (change) {
            null -> client.send("DELETE", path)
            is Image -> client.sendBytes("PUT", path, change.jpeg, mapOf("Content-Type" to "image/jpeg"))
            is Icon -> client.send("PUT", path, buildJsonObject {
                put("kind", JsonPrimitive("icon"))
                // A custom icon is tinted again: its colour alone.
                (change.look as? EntityIconLook.Catalog)?.let { put("name", JsonPrimitive(it.name)) }
                put("color", JsonPrimitive(change.look.color))
            }, headers = mapOf("Content-Type" to "application/json"))
            is Artwork -> client.send("PUT", path, buildJsonObject {
                put("kind", JsonPrimitive("icon"))
                put("artwork", JsonPrimitive(java.util.Base64.getEncoder().encodeToString(change.png)))
                put("color", JsonPrimitive(change.color))
            }, headers = mapOf("Content-Type" to "application/json"))
        }
    }
}

/** Artwork for a custom icon as it is sent: upright, its long side at most [MAX_SIDE], a PNG (transparency kept) of at most [MAX_BYTES]. */
object EntityIconArtwork {
    const val MAX_SIDE = 1024
    const val MAX_BYTES = 8 * 1024 * 1024

    /** [open] is called more than once (bounds, orientation, pixels). Throws [java.io.IOException] when it isn't an image or comes out too large. */
    fun prepare(open: () -> java.io.InputStream): ByteArray {
        val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        open().use { android.graphics.BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw java.io.IOException("Not an image")
        val orientation = try {
            open().use { androidx.exifinterface.media.ExifInterface(it).getAttributeInt(androidx.exifinterface.media.ExifInterface.TAG_ORIENTATION, androidx.exifinterface.media.ExifInterface.ORIENTATION_NORMAL) }
        } catch (_: java.io.IOException) {
            androidx.exifinterface.media.ExifInterface.ORIENTATION_NORMAL
        }
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_SIDE) sample *= 2
        val decoded = open().use { android.graphics.BitmapFactory.decodeStream(it, null, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample }) }
            ?: throw java.io.IOException("Not an image")
        val scale = minOf(1f, MAX_SIDE.toFloat() / maxOf(decoded.width, decoded.height))
        val matrix = android.graphics.Matrix().apply {
            postScale(scale, scale)
            when (orientation) {
                androidx.exifinterface.media.ExifInterface.ORIENTATION_ROTATE_90 -> postRotate(90f)
                androidx.exifinterface.media.ExifInterface.ORIENTATION_ROTATE_180 -> postRotate(180f)
                androidx.exifinterface.media.ExifInterface.ORIENTATION_ROTATE_270 -> postRotate(270f)
            }
        }
        val upright = if (matrix.isIdentity) decoded else android.graphics.Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
        val bytes = java.io.ByteArrayOutputStream().use { stream ->
            if (!upright.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, stream)) throw java.io.IOException("PNG encode failed")
            stream.toByteArray()
        }
        if (upright !== decoded) upright.recycle()
        decoded.recycle()
        if (bytes.size > MAX_BYTES) throw java.io.IOException("Artwork too large")
        return bytes
    }
}
