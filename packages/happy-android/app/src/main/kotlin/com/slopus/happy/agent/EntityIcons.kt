package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import java.security.MessageDigest

/**
 * The icon of its own a task, a Happy Space or a channel wears (happy-cluster
 * API.md "Pictures of tasks, Spaces and channels"): the wire's `avatar`, a picture
 * (`{ kind: "image", thumbhash, source }`), an icon (`{ kind: "icon", source, name?, color,
 * darkColor?, thumbhash }`), art (`{ kind: "art", name, thumbhash }`) or an emoji (`{ kind:
 * "emoji", emoji, thumbhash }`), the last three its [look]. Either is read from [path]
 * at a size ([sized]), which serves an icon already drawn in its colour with its margin, as bots'
 * pictures are ([AgentPictures]). A built-in icon or art is read where every wearer of it
 * reads it, so one copy is kept however many wear it ([worn]). Null where it has none, or where the server
 * says nothing of one (before `capabilities.entityAvatars`).
 */
@Immutable
data class EntityIcon(
    val path: String,
    val thumbhash: String?,
    val look: EntityIconLook? = null,
    /** A tinted icon's lighter tone for dark mode (`darkColor`), its tile's tint there; null where the server gives none. */
    val darkColor: String? = null,
) {
    /** Its wire `avatar` again, as [of] reads it, for a cache to keep. */
    fun toJson(): JsonObject = buildJsonObject {
        when (look) {
            null -> put("kind", JsonPrimitive("image"))
            is EntityIconLook.Catalog -> { put("kind", JsonPrimitive("icon")); put("source", JsonPrimitive("catalog")); put("name", JsonPrimitive(look.name)); put("color", JsonPrimitive(look.color)) }
            is EntityIconLook.Custom -> { put("kind", JsonPrimitive("icon")); put("source", JsonPrimitive("custom")); put("color", JsonPrimitive(look.color)) }
            is EntityIconLook.Art -> { put("kind", JsonPrimitive("art")); put("name", JsonPrimitive(look.name)) }
            is EntityIconLook.Emoji -> { put("kind", JsonPrimitive("emoji")); put("emoji", JsonPrimitive(look.emoji)) }
        }
        darkColor?.let { put("darkColor", JsonPrimitive(it)) }
        thumbhash?.let { put("thumbhash", JsonPrimitive(it)) }
    }

    companion object {
        fun taskPath(taskId: String) = "/v0/tasks/${AgentClient.escape(taskId)}/avatar"
        fun spacePath(spaceId: String) = "/v0/spaces/${AgentClient.escape(spaceId)}/avatar"
        fun channelPath(channelId: String) = "/v0/messaging/channels/${AgentClient.escape(channelId)}/avatar"
        fun botPath(botId: String) = "/v0/bots/${AgentClient.escape(botId)}/avatar"
        fun automatonPath(automatonId: String) = "/v0/automata/${AgentClient.escape(automatonId)}/avatar"
        fun artifactPath(artifactId: String) = "/v0/artifacts/${AgentClient.escape(artifactId)}/image"
        fun repositoryPath(repositoryId: String) = "/v0/repositories/${AgentClient.escape(repositoryId)}/avatar"
        const val NODE_PATH = "/v0/node/avatar"

        /**
         * [look] as what is served at [own] wears it. A catalog icon or art is the same picture on
         * whatever wears it, and is read at the address the server draws it at for all of them:
         * the picker's, so one copy is kept. A team's own icon is read at [own] with a version of
         * its ThumbHash and colour, so a changed one is never read from the old one's copy. An
         * emoji, which is never read, stays at [own].
         */
        fun worn(own: String, thumbhash: String?, look: EntityIconLook, darkColor: String? = null): EntityIcon {
            val path = when (look) {
                is EntityIconLook.Catalog -> look.copy(color = look.color.lowercase()).path
                is EntityIconLook.Art -> look.path
                is EntityIconLook.Custom -> own + (if ('?' in own) "&" else "?") + "v=" + version("${thumbhash.orEmpty()}|${look.color.lowercase()}")
                is EntityIconLook.Emoji -> own
            }
            return EntityIcon(path, thumbhash, look, darkColor)
        }

        private fun version(of: String): String =
            MessageDigest.getInstance("SHA-256").digest(of.toByteArray()).take(6).joinToString("") { "%02x".format(it) }

        /** [avatar] as the wire carries it, its picture read from [path] ([worn]); a kind this app doesn't know is none. */
        fun of(path: String, avatar: JsonElement?): EntityIcon? {
            val o = avatar as? JsonObject ?: return null
            return when (o.string("kind")) {
                "image" -> EntityIcon(path, o.string("thumbhash"))
                "icon", "art", "emoji" -> EntityIconLook.of(o)?.let { worn(path, o.string("thumbhash"), it, o.string("darkColor")) }
                else -> null
            }
        }

        /** The sizes `GET …/avatar?size=` serves, square PNGs: the smallest at least what is asked. */
        private val SIZES = intArrayOf(64, 128, 256, 512)

        /** [path] asked at [px] pixels, rounded up to a size the server serves, so equal answers share one cache entry. */
        fun sized(path: String, px: Int): String =
            path + (if ('?' in path) "&" else "?") + "size=" + (SIZES.firstOrNull { it >= px } ?: SIZES.last())

        /** [path] in dark mode's lighter tone where [dark] (`theme=dark`); a picture, art and emoji read the same either way. */
        fun themed(path: String, dark: Boolean): String = if (dark) path + (if ('?' in path) "&" else "?") + "theme=dark" else path

        /** A task's (its JSON as the catalog keeps it, `changes.avatar` merged in). */
        fun task(task: JsonObject): EntityIcon? = task.string("id")?.let { of(taskPath(it), task["avatar"]) }

        /** A bot's, its `avatar` as tasks' (`capabilities.entityPictures`); a picture from before then, with no `kind`, is a picture. */
        fun bot(bot: JsonObject): EntityIcon? = bot.string("id")?.let { pictured(botPath(it), bot["avatar"]) }

        /**
         * [avatar] at [path] where a picture from before every kind (`capabilities.entityAvatarsEverywhere`)
         * has no `kind`: an automaton's, an artifact's, a repository's, the server's, a bot's.
         */
        fun pictured(path: String, avatar: JsonElement?): EntityIcon? {
            val o = avatar as? JsonObject ?: return null
            return if (o.string("kind") == null) EntityIcon(path, o.string("thumbhash")) else of(path, o)
        }
    }
}

/**
 * A built-in avatar the server draws. [Tinted] is an icon (`kind: "icon"`) in its one colour
 * (lower-case `#rrggbb`), two-tone as Material's are with a sixth of margin on each side: its
 * `source` says [Catalog], one of the server's own by name, or [Custom] artwork of the team's,
 * which only the server knows how to draw. [Art] (`kind: "art"`) is a coloured picture of the
 * server's by name, drawn as it is, and [Emoji] (`kind: "emoji"`) one emoji, drawn by the phone
 * in its own emoji font, never read from the server.
 */
@Immutable
sealed interface EntityIconLook {
    /** An icon the server tints in [color]; the tile under it wears that colour too. */
    sealed interface Tinted : EntityIconLook {
        val color: String
    }

    /** `source: "catalog"`: the server's icon [name]. */
    data class Catalog(val name: String, override val color: String) : Tinted {
        /** Where the server serves it drawn (`GET /v0/entity-icons/{name}.png`), for the picker's tiles and all that wear it; ask it [EntityIcon.sized]. */
        val path: String get() = "/v0/entity-icons/${AgentClient.escape(name)}.png?color=${AgentClient.escape(color)}"
    }

    /** `source: "custom"`: artwork of the team's; the picker may only tint it again. */
    data class Custom(override val color: String) : Tinted

    /** `kind: "art"`: the server's coloured art [name] (`capabilities.entityArt`). */
    data class Art(val name: String) : EntityIconLook {
        /** Its grid tile (`GET /v0/entity-icons/art/{name}.png`); ask it [EntityIcon.sized]. */
        val path: String get() = "/v0/entity-icons/art/${AgentClient.escape(name)}.png"
    }

    /** `kind: "emoji"`: one [emoji] (`capabilities.entityEmoji`). */
    data class Emoji(val emoji: String) : EntityIconLook

    companion object {
        fun of(o: JsonObject): EntityIconLook? = when (o.string("kind")) {
            "art" -> o.string("name")?.let(::Art)
            "emoji" -> o.string("emoji")?.let(::Emoji)
            else -> {
                val color = o.string("color")
                when {
                    color == null -> null
                    o.string("source") == "catalog" -> o.string("name")?.let { Catalog(it, color) }
                    o.string("source") == "custom" -> Custom(color)
                    else -> null
                }
            }
        }

    }
}

/** One of the server's full-colour art, by [name], under its section's title ([section]); null for art in none. */
@Immutable
data class EntityArt(val name: String, val section: String? = null)

/** One emoji the server draws: its [name], [category] and [keywords] for the picker's search. */
@Immutable
data class EntityEmoji(val emoji: String, val name: String, val category: String, val keywords: List<String>) {
    /** Whether [query] (lower case, trimmed) finds it: in its name, a keyword, or the emoji itself. */
    fun matches(query: String): Boolean =
        query.isEmpty() || emoji == query || name.lowercase().contains(query) || keywords.any { it.lowercase().contains(query) }
}

/**
 * What a server offers, in its order (`GET /v0/entity-icons`): its icons and colours
 * (`capabilities.entityIcons`), each colour's dark-mode tone ([darkColors], parallel), its art
 * (`capabilities.entityArt`) and its emoji (`capabilities.entityEmoji`).
 */
@Immutable
data class EntityIconCatalog(
    val icons: List<String>,
    val colors: List<String>,
    val darkColors: List<String> = emptyList(),
    val art: List<EntityArt> = emptyList(),
    val emoji: List<EntityEmoji> = emptyList(),
) {
    /** [color]'s dark-mode tone, where the server gives one. */
    fun darkOf(color: String): String? = colors.indexOf(color).takeIf { it >= 0 }?.let(darkColors::getOrNull)

    companion object {
        const val PATH = "/v0/entity-icons"

        fun of(o: JsonObject): EntityIconCatalog = EntityIconCatalog(
            icons = (o["icons"] as? JsonArray).strings(),
            colors = (o["colors"] as? JsonArray).strings(),
            darkColors = (o["darkColors"] as? JsonArray).strings(),
            // Its names in picker order, each under the title of the section (`artSections: [{ id, title, names }]`) that has it.
            art = (o["art"] as? JsonArray).strings().let { names ->
                val sections = HashMap<String, String>()
                for (section in (o["artSections"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>()) {
                    val title = section.string("title")?.takeIf(String::isNotBlank) ?: continue
                    for (name in (section["names"] as? JsonArray).strings()) sections.putIfAbsent(name, title)
                }
                names.distinct().map { EntityArt(it, sections[it]) }
            },
            emoji = (o["emoji"] as? JsonArray).orEmpty().mapNotNull { e ->
                val entry = e as? JsonObject ?: return@mapNotNull null
                EntityEmoji(
                    entry.string("emoji") ?: return@mapNotNull null,
                    entry.string("name").orEmpty(),
                    entry.string("category").orEmpty(),
                    (entry["keywords"] as? JsonArray).strings(),
                )
            },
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
            is Icon -> client.send("PUT", path, body(change.look), headers = headers + ("Content-Type" to "application/json"))
        }

        /** The JSON that puts [look] (`{ kind: "icon", name?, color }`, `{ kind: "art", name }` or `{ kind: "emoji", emoji }`). */
        fun body(look: EntityIconLook): JsonObject = buildJsonObject {
            when (look) {
                is EntityIconLook.Tinted -> {
                    put("kind", JsonPrimitive("icon"))
                    // A custom icon is tinted again: its colour alone, the light one; the server keeps its dark tone.
                    (look as? EntityIconLook.Catalog)?.let { put("name", JsonPrimitive(it.name)) }
                    put("color", JsonPrimitive(look.color))
                }
                is EntityIconLook.Art -> {
                    put("kind", JsonPrimitive("art"))
                    put("name", JsonPrimitive(look.name))
                }
                is EntityIconLook.Emoji -> {
                    put("kind", JsonPrimitive("emoji"))
                    put("emoji", JsonPrimitive(look.emoji))
                }
            }
        }
    }
}
