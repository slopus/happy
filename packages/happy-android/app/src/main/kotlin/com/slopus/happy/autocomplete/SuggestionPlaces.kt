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
import com.slopus.happy.agent.VaultAccess
import com.slopus.happy.agent.VaultList
import com.slopus.happy.agent.isArchived
import com.slopus.happy.chat.str
import com.slopus.happy.messaging.Channel
import com.slopus.happy.references.HappyReferences
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject

/** One of the reader's Surfaces on a local daemon an `@` offers. */
@Immutable
data class MentionSurface(val id: String, val name: String, val type: String)

/** One of Happy Cloud's vaults an `@` offers. */
@Immutable
data class MentionVault(val id: String, val name: String)

/** One of a Happy Cloud server's computers an `@` offers: its system ([os], `macos`) and where it stood when the list was read. */
@Immutable
data class MentionComputer(val id: String, val name: String, val os: String? = null, val status: com.slopus.happy.agent.ComputeStatus? = null)

/** One of a Happy Cloud server's repositories an `@` offers; [place] is its host and path (`github.com/acme/web`). */
@Immutable
data class MentionRepository(val id: String, val name: String, val place: String? = null)

/**
 * One of the reader's conversations an `@` offers: a bot, a task, a
 * project chat ([detail] its project) or an automaton's ([automaton]).
 */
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
    val automaton: Boolean = false,
)

/** One of the reader's artifacts an `@` offers, by its [type] (`markdown`, `html`, `image`…). */
@Immutable
data class MentionArtifact(val id: String, val title: String, val type: String)

/** One of the reader's Spaces an `@` offers, with its own picture where it has one. */
@Immutable
data class MentionSpace(val id: String, val title: String, val icon: com.slopus.happy.agent.EntityIcon? = null)

/** A channel `#` offers: [joined] by the reader, else a public one the phone has seen. Never a DM. */
@Immutable
data class MentionChannel(val id: String, val name: String, val private: Boolean = false, val joined: Boolean = true)

/**
 * Everything the composer's `@` and `#` name besides people, as the app
 * lists them (desktop's happyAgentMentionPlaces.ts, and Steve's: "just like
 * in tasks"): the reader's tasks, bots, project chats and automata, their
 * artifacts, Spaces and vaults (a local daemon's Surfaces), and the channels.
 */
@Immutable
data class MentionPlaces(
    val surfaces: List<MentionSurface> = emptyList(),
    val agents: List<MentionAgent> = emptyList(),
    val channels: List<MentionChannel> = emptyList(),
    val artifacts: List<MentionArtifact> = emptyList(),
    val spaces: List<MentionSpace> = emptyList(),
    val vaults: List<MentionVault> = emptyList(),
    /** Every app on the server opens `happy://vaults/<id>` (its `vaultLinks`); else a vault is linked as `happy://surfaces/<id>`. */
    val vaultLinks: Boolean = false,
    /** A Happy Cloud server's, empty until the first `@` reads them, and always without its `computeLinks`. */
    val computers: List<MentionComputer> = emptyList(),
    val repositories: List<MentionRepository> = emptyList(),
) {
    companion object {
        val Empty = MentionPlaces()

        /**
         * From [catalog] (on [cloud], its vaults the reader may open; on a local
         * daemon, its Surfaces the reader joined, shown here, not
         * archived, and not pointing at an artifact, bot or task, which is
         * mentioned as itself), home's [feed] (its bots, tasks, project
         * chats and the automata shared there, in its order), [automata]
         * (the ones the reader sees, not archived), the artifact catalog
         * ([artifacts], newest first), [spaces] and [channels]
         * ([com.slopus.happy.messaging.MessagingList.linkable]).
         */
        fun of(
            catalog: AgentCatalog,
            feed: AgentFeed,
            channels: List<Pair<Channel, Boolean>> = emptyList(),
            artifacts: List<com.slopus.happy.artifacts.ArtifactSummary> = emptyList(),
            spaces: List<com.slopus.happy.spaces.Space> = emptyList(),
            automata: List<com.slopus.happy.shares.AutomatonInfo> = emptyList(),
            cloud: Boolean = false,
            vaultLinks: Boolean = false,
            computers: List<MentionComputer> = emptyList(),
            repositories: List<MentionRepository> = emptyList(),
        ): MentionPlaces {
            val vaults = if (!cloud) emptyList() else VaultList.of(catalog, cloud = true).vaults
                .filter { it.access != VaultAccess.None && it.name.isNotBlank() }.map { MentionVault(it.id, it.name) }
            val surfaces = if (cloud) emptyList() else catalog.surfaces.values
                .filter { surface ->
                    !surface.isArchived() && surface["target"] == null && SurfaceType.shown(surface["type"].str.orEmpty()) &&
                        (surface["members"] as? JsonArray).orEmpty().any { (it as? JsonObject)?.get("userId").str == catalog.userId }
                }
                .mapNotNull { surface ->
                    val id = surface["id"].str ?: return@mapNotNull null
                    MentionSurface(id, surface["name"].str.orEmpty(), surface["type"].str.orEmpty())
                }
                .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })
            val agents = LinkedHashMap<String, MentionAgent>()
            var project: String? = null
            for (row in feed.rows) {
                when (row) {
                    is AgentFeedRow.Folder -> if (row.depth == 0) project = row.name
                    is AgentFeedRow.Section -> project = null
                    is AgentFeedRow.Conversation -> {
                        if (row.kind == ConversationKind.Subtask || row.draft) continue
                        val title = row.title?.trim().orEmpty()
                        if (title.isEmpty()) continue
                        agents.putIfAbsent(
                            row.agentId,
                            MentionAgent(
                                row.agentId, title, row.kind, project.takeIf { row.kind == ConversationKind.Project },
                                row.picture, row.thumbhash, row.seed, row.happy,
                            ),
                        )
                    }
                    else -> Unit
                }
            }
            for (automaton in automata) {
                val agentId = automaton.agentId ?: continue
                if (automaton.archived || automaton.name.isBlank()) continue
                agents.putIfAbsent(
                    agentId,
                    MentionAgent(agentId, automaton.name.trim(), ConversationKind.Task, thumbhash = automaton.thumbhash, seed = automaton.id, automaton = true),
                )
            }
            return MentionPlaces(
                surfaces,
                agents.values.toList(),
                channels(channels),
                artifacts.filter { it.title.isNotBlank() }.map { MentionArtifact(it.id, it.title.trim(), it.type) },
                spaces.filter { it.title.isNotBlank() }.map { MentionSpace(it.id, it.title.trim(), it.icon) },
                vaults,
                vaultLinks,
                if (cloud) computers else emptyList(),
                if (cloud) repositories else emptyList(),
            )
        }

        /** [linkable] as `#` offers them. */
        fun channels(linkable: List<Pair<Channel, Boolean>>): List<MentionChannel> =
            linkable.map { (channel, joined) -> MentionChannel(channel.id, channel.name.orEmpty(), channel.isPrivate, joined) }
    }
}

/**
 * What the composers of one connection offer besides people: [places] as
 * they are now (a list showing follows them as they load), [ask] to read
 * what isn't read yet (Spaces, as their own screen does, and a Happy Cloud server's computers and repositories), as `@` opens, and
 * [channels], every channel the reader can open, read from the server as a
 * `#` opens (its public ones once while the app runs); null where the
 * server has no channels.
 */
class MentionSource(
    val places: kotlinx.coroutines.flow.StateFlow<MentionPlaces>,
    val channels: (suspend () -> List<MentionChannel>)? = null,
    val ask: () -> Unit = {},
)

/**
 * The composer's `@` and `#` list, one logic for every composer (an agent
 * chat's, new work's, a channel's or DM's): what differs is only the chat's
 * [people] (those [present] here first, [self] never), the chat itself
 * ([current], never offered), and the rows that [lead] a word (a channel's
 * `@happy` and `@channel`). Everything else comes from [source].
 */
class Mentions(
    private val source: MentionSource?,
    private val people: () -> Collection<TeamUser>,
    private val present: () -> Set<String> = { emptySet() },
    private val self: () -> String? = { null },
    private val current: String? = null,
    private val lead: (String) -> List<Suggestion> = { emptyList() },
) {
    private val places: MentionPlaces get() = source?.places?.value ?: MentionPlaces.Empty

    /** The `@` or `#` word at [selection], or null: `# Heading` is Markdown, and `#` needs channels. */
    fun query(text: String, selection: TextSelection): String? =
        findActiveWord(text, selection, PREFIXES)?.activeWord?.let(::channelWord)
            ?.takeIf { !it.startsWith("#") || source?.channels != null || places.channels.isNotEmpty() }

    suspend fun suggestions(query: String): List<Suggestion> {
        if (query.startsWith("#")) return searchChannels(query.substring(1), source?.channels?.invoke() ?: places.channels)
        source?.ask?.invoke()
        val typed = query.removePrefix("@")
        return lead(typed) + searchMentions(typed, people(), places, self(), present(), current)
    }

    /** Asks again as what the list holds loads or changes. */
    val updates: kotlinx.coroutines.flow.Flow<*>? get() = source?.places

    companion object {
        val PREFIXES = listOf('@', '#')
    }
}

/** happyAgentMentionPlaces.ts `MENTION_PLACES_LIMIT`: each group an `@` or `#` word offers holds at most this many. */
const val PLACES_LIMIT = 5

/** [word] as a query, unless it is a `#` word holding a space: `# Heading` stays Markdown and offers nothing. */
fun channelWord(word: String): String? = word.takeUnless { it.startsWith('#') && it.any(Char::isWhitespace) }

/**
 * What an `@` word offers (Steve: the chat's people first, then anyone on
 * the server, then everything "just like in tasks"): [people] whose name
 * holds [query], those [present] in this chat first and then everyone else,
 * [self] left out, at most [limit] together, so the places below them show;
 * then the reader's tasks, bots, project chats, automata, artifacts, Spaces,
 * vaults or Surfaces, computers and repositories ([current] left out), at most [limit] of each, as desktop's
 * happyAgentMentionPlaces.ts does. Each is the link that names it. A blank
 * query offers the first of each.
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
    val folks = (people.asSequence().filter { it.id in present } + people.asSequence().filter { it.id !in present })
        .distinctBy { it.id }.filter { it.id != self && matches(it.name) }
        .mapNotNull { user -> mentionMarkdown(user)?.let { Suggestion.Person(user, it) } }.take(limit).toList()
    fun agents(kind: ConversationKind, automaton: Boolean = false) = places.agents.asSequence()
        .filter { it.kind == kind && it.automaton == automaton && it.agentId != current && matches(it.name) }
        .mapNotNull { agent -> referenceMarkdown(HappyReferenceKind.Agent, agent.agentId, agent.name)?.let { Suggestion.AgentPlace(agent, it) } }
        .take(limit).toList()
    val artifacts = places.artifacts.asSequence().filter { matches(it.title) }
        .mapNotNull { artifact -> referenceMarkdown(HappyReferenceKind.Artifact, artifact.id, artifact.title)?.let { Suggestion.ArtifactPlace(artifact, it) } }
        .take(limit).toList()
    val spaces = places.spaces.asSequence().filter { matches(it.title) }
        .mapNotNull { space -> spaceMarkdown(space.id, space.title)?.let { Suggestion.SpacePlace(space, it) } }
        .take(limit).toList()
    val surfaces = places.surfaces.asSequence().filter { matches(it.name) }
        .mapNotNull { surface -> referenceMarkdown(HappyReferenceKind.Surface, surface.id, surface.name)?.let { Suggestion.SurfacePlace(surface, it) } }
        .take(limit).toList()
    val vaultKind = if (places.vaultLinks) HappyReferenceKind.Vault else HappyReferenceKind.Surface
    val vaults = places.vaults.asSequence().filter { matches(it.name) }
        .mapNotNull { vault -> referenceMarkdown(vaultKind, vault.id, vault.name)?.let { Suggestion.VaultPlace(vault, it) } }
        .take(limit).toList()
    val computers = places.computers.asSequence().filter { matches(it.name) }
        .mapNotNull { computer -> referenceMarkdown(HappyReferenceKind.Computer, computer.id, computer.name)?.let { Suggestion.ComputerPlace(computer, it) } }
        .take(limit).toList()
    val repositories = places.repositories.asSequence().filter { matches(it.name) }
        .mapNotNull { repository -> referenceMarkdown(HappyReferenceKind.Repository, repository.id, repository.name)?.let { Suggestion.RepositoryPlace(repository, it) } }
        .take(limit).toList()
    return folks + agents(ConversationKind.Task) + agents(ConversationKind.Bot) + agents(ConversationKind.Project) +
        agents(ConversationKind.Task, automaton = true) + artifacts + spaces + vaults + surfaces + computers + repositories
}

/** `[title](happy://spaces/<id>)`, the published Space; null for an ID the grammar can't carry or a title that reads as nothing. */
fun spaceMarkdown(id: String, title: String): String? {
    val url = runCatching { HappyUrls.format(HappyLink.Space(id)) }.getOrNull() ?: return null
    val label = HappyReferences.label(title)
    return if (label.isEmpty()) null else "[$label]($url)"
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
