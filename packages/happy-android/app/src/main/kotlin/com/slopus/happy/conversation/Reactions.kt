package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Who reacted or pinned (happy-cluster's §8): a person or an agent, by ID. */
@Immutable
data class Reactor(val agent: Boolean, val id: String) {
    fun json(): JsonObject = buildJsonObject {
        put("kind", if (agent) "agent" else "user")
        put("id", id)
    }

    companion object {
        fun parse(value: JsonElement?): Reactor? {
            val o = value.obj ?: return null
            val id = o["id"].str ?: return null
            return when (o["kind"].str) {
                "user" -> Reactor(false, id)
                "agent" -> Reactor(true, id)
                else -> null
            }
        }
    }
}

/** One emoji on a message: how many, and the first reactors in the order they reacted. */
@Immutable
data class Reaction(val emoji: String, val count: Int, val reactors: List<Reactor>)

/**
 * A message's reactions as the server last said, ordered by each emoji's first reaction: [mine] is
 * the reader's own emoji, [revision] orders the changes (an event applies only past it).
 */
@Immutable
data class Reactions(val list: List<Reaction>, val mine: Set<String>, val revision: Long) {
    val isEmpty: Boolean get() = list.isEmpty()

    /** The reader's [emoji] added or taken back, as this phone shows it before the server answers. */
    fun toggled(emoji: String, me: Reactor): Reactions {
        val adding = emoji !in mine
        val list = if (adding) {
            val at = list.indexOfFirst { it.emoji == emoji }
            if (at < 0) list + Reaction(emoji, 1, listOf(me))
            else list.toMutableList().also { it[at] = it[at].copy(count = it[at].count + 1, reactors = it[at].reactors + me) }
        } else {
            list.mapNotNull { reaction ->
                if (reaction.emoji != emoji) reaction
                else reaction.copy(count = reaction.count - 1, reactors = reaction.reactors - me).takeIf { it.count > 0 }
            }
        }
        return copy(list = list, mine = if (adding) mine + emoji else mine - emoji)
    }

    /**
     * A `*.reactions.updated` event's whole list at [revision], laid over these only past their own;
     * its `change` moves [mine] when the reactor is [me].
     */
    fun updated(payload: JsonObject, me: Reactor?): Reactions? {
        val revision = payload["revision"].long ?: return null
        if (revision <= this.revision) return null
        val list = parseList(payload["reactions"]) ?: return null
        val change = payload["change"].obj
        val emoji = change?.get("emoji").str
        val mine = if (emoji != null && me != null && Reactor.parse(change?.get("reactor")) == me) {
            if (change?.get("added").bool == true) mine + emoji else mine - emoji
        } else mine
        return Reactions(list, mine.filterTo(LinkedHashSet()) { own -> list.any { it.emoji == own } }, revision)
    }

    /** As a message carries them on the wire, so the phone keeps them with it. */
    fun putInto(message: kotlinx.serialization.json.JsonObjectBuilder) {
        message.put("reactions", JsonArray(list.map { reaction ->
            buildJsonObject {
                put("emoji", reaction.emoji)
                put("count", reaction.count)
                put("reactors", JsonArray(reaction.reactors.map(Reactor::json)))
            }
        }))
        message.put("myReactions", JsonArray(mine.map(::JsonPrimitive)))
        message.put("reactionsRevision", revision)
    }

    companion object {
        val NONE = Reactions(emptyList(), emptySet(), 0)

        /** What the people's own row of emoji offers first, Telegram's quick reactions. */
        val QUICK = listOf("👍", "❤️", "😂", "😮", "😢", "🙏")

        /** A message's `reactions`, `myReactions` and `reactionsRevision`; null where it carries none. */
        fun of(message: JsonObject): Reactions? {
            val list = parseList(message["reactions"]) ?: return null
            val mine = message["myReactions"].arr.orEmpty().mapNotNullTo(LinkedHashSet()) { it.str }
            return Reactions(list, mine, message["reactionsRevision"].long ?: 0)
        }

        /** A route's answer, `{reactions, myReactions}`, at [revision]: the answer carries none of its own. */
        fun answer(answer: JsonObject, revision: Long): Reactions? = of(answer)?.copy(revision = revision)

        private fun parseList(value: JsonElement?): List<Reaction>? = value.arr?.mapNotNull { item ->
            val o = item.obj ?: return@mapNotNull null
            val emoji = o["emoji"].str?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            Reaction(emoji, o["count"].num?.toInt() ?: 0, o["reactors"].arr.orEmpty().mapNotNull(Reactor::parse))
        }
    }
}
