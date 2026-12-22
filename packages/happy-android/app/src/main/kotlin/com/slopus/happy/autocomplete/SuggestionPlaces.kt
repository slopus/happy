package com.slopus.happy.autocomplete

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.agent.SurfaceType
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.agent.isArchived
import com.slopus.happy.chat.str
import com.slopus.happy.messaging.Channel
import com.slopus.happy.references.HappyReferences
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject

/** One of the reader's Surfaces an `@` offers. */
@Immutable
data class MentionSurface(val id: String, val name: String, val type: String)

/** One of the reader's bots, tasks or project chats an `@` offers; [detail] is a project chat's project. */
@Immutable
data class MentionAgent(
    val agentId: String,
    val name: String,
    val kind: ConversationKind,
    val detail: String? = null,
    val picture: String? = null,
    val thumbhash: String? = null,
    val seed: String? = null,
    val happy: Boolean = false,
)

/** A channel `#` offers: [joined] by the reader, else a public one the phone has seen. Never a DM. */
@Immutable
data class MentionChannel(val id: String, val name: String, val private: Boolean = false, val joined: Boolean = true)

/**
 * What the composer's `@` and `#` name besides people (desktop's
 * happyAgentMentionPlaces.ts): the reader's Surfaces, their bots, tasks and
 * project chats, and the channels. Read when a list is asked for.
 */
@Immutable
data class MentionPlaces(
    val surfaces: List<MentionSurface> = emptyList(),
    val agents: List<MentionAgent> = emptyList(),
    val channels: List<MentionChannel> = emptyList(),
) {
    companion object {
        val Empty = MentionPlaces()

        /**
         * From [catalog] (its Surfaces the reader joined, shown here, not
         * archived, and not pointing at an artifact, bot or task, which is
         * mentioned as itself), home's [feed] (its bots, tasks and project
         * chats, in its order) and [channels] ([com.slopus.happy.messaging.MessagingList.linkable]).
         */
        fun of(catalog: AgentCatalog, feed: AgentFeed, channels: List<Pair<Channel, Boolean>> = emptyList()): MentionPlaces {
            val surfaces = catalog.surfaces.values
                .filter { surface ->
                    !surface.isArchived() && surface["target"] == null && SurfaceType.shown(surface["type"].str.orEmpty()) &&
                        (surface["members"] as? JsonArray).orEmpty().any { (it as? JsonObject)?.get("userId").str == catalog.userId }
                }
                .mapNotNull { surface ->
                    val id = surface["id"].str ?: return@mapNotNull null
                    MentionSurface(id, surface["name"].str.orEmpty(), surface["type"].str.orEmpty())
                }
                .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })
            val agents = ArrayList<MentionAgent>()
            var project: String? = null
            for (row in feed.rows) {
                when (row) {
                    is AgentFeedRow.Folder -> if (row.depth == 0) project = row.name
                    is AgentFeedRow.Section -> project = null
                    is AgentFeedRow.Conversation -> {
                        if (row.kind == ConversationKind.Subtask || row.draft) continue
                        val title = row.title?.trim().orEmpty()
                        if (title.isEmpty()) continue
                        agents += MentionAgent(
                            row.agentId, title, row.kind, project.takeIf { row.kind == ConversationKind.Project },
                            row.picture, row.thumbhash, row.seed, row.happy,
                        )
                    }
                    else -> Unit
                }
            }
            return MentionPlaces(
                surfaces,
                agents,
                channels(channels),
            )
        }

        /** [linkable] as `#` offers them. */
        fun channels(linkable: List<Pair<Channel, Boolean>>): List<MentionChannel> =
            linkable.map { (channel, joined) -> MentionChannel(channel.id, channel.name.orEmpty(), channel.isPrivate, joined) }
    }
}

/**
 * What the composers of one connection offer besides people: [places] as
 * they are now, and [channels], every channel the reader can open, read
 * from the server as a `#` opens (its public ones once while the app runs);
 * null where the server has no channels.
 */
class MentionSource(
    val places: kotlinx.coroutines.flow.StateFlow<MentionPlaces>,
    val channels: (suspend () -> List<MentionChannel>)? = null,
)

/** happyAgentMentionPlaces.ts `MENTION_PLACES_LIMIT`: each group an `@` or `#` word offers holds at most this many. */
const val PLACES_LIMIT = 5

/** [word] as a query, unless it is a `#` word holding a space: `# Heading` stays Markdown and offers nothing. */
fun channelWord(word: String): String? = word.takeUnless { it.startsWith('#') && it.any(Char::isWhitespace) }

/**
 * What an `@` word offers (Steve: the chat's people first, then anyone on
 * the server): [people] whose name holds [query], those [present] in this
 * chat first and then everyone else, at most [limit] of each, in their own
 * order and [self] left out; then the reader's Surfaces, then their bots,
 * tasks and project chats, [current] left out, at most [limit] of each, as
 * desktop's happyAgentMentionPlaces.ts does. Each is the link that names it.
 * A blank query offers the first of each.
 */
fun searchMentions(
    query: String,
    people: Collection<TeamUser>,
    places: MentionPlaces,
    self: String? = null,
    present: Set<String> = emptySet(),
    current: String? = null,
    limit: Int = PLACES_LIMIT,
): List<Suggestion> {
    val needle = query.trim().lowercase()
    fun matches(name: String) = name.isNotBlank() && name.lowercase().contains(needle)
    // Stable, so each group keeps its own order.
    fun persons(users: Sequence<TeamUser>) = users.distinctBy { it.id }.filter { it.id != self && matches(it.name) }
        .mapNotNull { user -> mentionMarkdown(user)?.let { Suggestion.Person(user, it) } }.take(limit).toList()
    val folks = persons(people.asSequence().filter { it.id in present }) + persons(people.asSequence().filter { it.id !in present })
    val surfaces = places.surfaces.asSequence().filter { matches(it.name) }
        .mapNotNull { surface -> referenceMarkdown(HappyReferenceKind.Surface, surface.id, surface.name)?.let { Suggestion.SurfacePlace(surface, it) } }
        .take(limit).toList()
    val agents = places.agents.asSequence().filter { it.agentId != current && matches(it.name) }
        .mapNotNull { agent -> referenceMarkdown(HappyReferenceKind.Agent, agent.agentId, agent.name)?.let { Suggestion.AgentPlace(agent, it) } }
        .take(limit).toList()
    return folks + surfaces + agents
}

/**
 * What a `#` word offers: the [channels] whose name holds [query] in any
 * letter case, those the reader is in first, at most [limit]; each as its
 * link, `[name](happy://channels/<id>)`.
 */
fun searchChannels(query: String, channels: List<MentionChannel>, limit: Int = PLACES_LIMIT): List<Suggestion> {
    val needle = query.trim().removePrefix("#").lowercase()
    return channels.asSequence()
        .filter { it.name.isNotBlank() && it.name.lowercase().contains(needle) }
        .sortedByDescending { it.joined }
        .mapNotNull { channel -> referenceMarkdown(HappyReferenceKind.Channel, channel.id, channel.name.removePrefix("#"))?.let { Suggestion.ChannelReference(channel, it) } }
        .take(limit)
        .toList()
}

/** `[name](happy://<kind>/<id>)`, labelled so it reads on any surface that can't look it up; null for an ID the grammar can't carry or a name that reads as nothing. */
fun referenceMarkdown(kind: HappyReferenceKind, id: String, name: String): String? {
    val url = runCatching { HappyUrls.format(HappyLink.Reference(kind, id)) }.getOrNull() ?: return null
    val label = HappyReferences.label(name)
    return if (label.isEmpty()) null else "[$label]($url)"
}
