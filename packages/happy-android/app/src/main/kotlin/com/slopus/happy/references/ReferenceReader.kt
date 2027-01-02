package com.slopus.happy.references

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.decode
import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.coroutines.CoroutineContext

/**
 * One connection's [References], live (iOS Store's `references`): the
 * entities from its [catalog], and the artifact titles, people's names and
 * agents the catalog doesn't hold that its messages named, read once each
 * when a message is first built ([read]) and kept for as long as the
 * connection. An `artifact.updated`
 * or `artifact.deleted` changes a title already read, and a new version
 * is read again, so a card's preview follows it.
 */
class ReferenceReader(
    private val scope: CoroutineScope,
    catalog: StateFlow<AgentCatalog>,
    events: Flow<AgentEvent>,
    /** `GET /v0/artifacts/:id`'s artifact. */
    private val readArtifact: suspend (String) -> JsonObject,
    /** `GET /v0/users?ids=`'s names, by ID, for at most a hundred IDs; one it leaves out is nobody's. */
    private val readUsers: suspend (List<String>) -> Map<String, String>,
    /** `GET /v0/agents/:id`'s agent. */
    private val readAgent: suspend (String) -> JsonObject,
    /** The team directory's names as they load: a name read before it came fills in when it does. */
    directory: Flow<Map<String, String>> = flowOf(emptyMap()),
    /** Where names read by ID are kept: the connection's, so a DM names its people from the same reads. */
    private val users: MutableStateFlow<Map<String, String>> = MutableStateFlow(emptyMap()),
    /** The channels the reader can open, by ID, as named ([References.channels]): Happy Messaging's, where the server has it. */
    channels: Flow<Map<String, String>> = flowOf(emptyMap()),
    /** Asks for the public channels, once, when a message links one [channels] doesn't name. */
    private val readChannels: () -> Unit = {},
    /** The Spaces the reader joined, by ID, as titled ([References.spaces]). */
    spaces: Flow<Map<String, String>> = flowOf(emptyMap()),
    /** Asks for the Spaces, once, when a message links one [spaces] doesn't name. */
    private val readSpaces: () -> Unit = {},
    /** The channels and DMs the person is in, by ID, as named: a channel's or DM's link (`surfaces/<id>`) reads as it. */
    chats: Flow<Map<String, String>> = flowOf(emptyMap()),
    /** A Happy Cloud server's quests, by ID, as named ([References.quests]); none where it shows none. */
    quests: Flow<Map<String, String>> = flowOf(emptyMap()),
    /** A Happy Cloud server's computers and repositories the reader sees, by ID, as named ([References.computers]); null until read. */
    computers: Flow<Map<String, String>?> = flowOf(emptyMap()),
    repositories: Flow<Map<String, String>?> = flowOf(emptyMap()),
    /** Asks for the computers, and for the repositories, when a message names one they don't hold. */
    private val readComputers: () -> Unit = {},
    private val readRepositories: () -> Unit = {},
    /** Whether the server's links are on ([References.links]). */
    links: Flow<Boolean> = flowOf(false),
    /** A Happy Cloud server's: its vaults are the catalog's own, and it has no Surfaces ([References.cloud]). */
    private val cloud: Boolean = false,
    private val io: CoroutineContext = Dispatchers.IO,
    /** Where the readings are put together. */
    compute: CoroutineContext = Dispatchers.Default,
) {
    private val artifacts = MutableStateFlow<Map<String, References.Artifact>>(emptyMap())
    private val summaries = MutableStateFlow<Map<String, ArtifactSummary>>(emptyMap())
    private val missingUsers = MutableStateFlow<Set<String>>(emptySet())
    private val agentTitles = MutableStateFlow<Map<String, References.AgentTitle>>(emptyMap())
    private val wordState = MutableStateFlow(ReferenceWords.English)
    private val artifactReads = HashSet<String>()
    private val userReads = HashSet<String>()
    private val agentReads = HashSet<String>()

    private data class Places(val channels: Map<String, String>, val spaces: Map<String, String>, val chats: Map<String, String>, val quests: Map<String, String>, val links: Boolean)

    private data class Compute(val computers: Map<String, String>?, val repositories: Map<String, String>?)

    private class Entities(
        val agents: Map<String, References.Entity>,
        val workspaces: Map<String, References.Entity>,
        val me: String?,
        val surfaces: Map<String, String>,
        val vaults: com.slopus.happy.agent.VaultList,
    ) {
        val vaultNames = vaults.vaults.associate { it.id to it.name }
        override fun equals(other: Any?) =
            other is Entities && other.agents == agents && other.workspaces == workspaces && other.me == me && other.surfaces == surfaces && other.vaults == vaults
        override fun hashCode() = agents.hashCode() * 31 + workspaces.hashCode()
    }

    private fun entities(catalog: AgentCatalog) =
        References.entities(catalog).let { (agents, workspaces) -> Entities(agents, workspaces, catalog.userId, References.surfaces(catalog), if (cloud) com.slopus.happy.agent.VaultList.of(catalog, cloud = true) else com.slopus.happy.agent.VaultList()) }

    /** What references read as now; equal readings are the same instance, so a row built with one is built again only when it changes. */
    val references: StateFlow<References> = combine(
        catalog.map(::entities).distinctUntilChanged(),
        combine(combine(artifacts, summaries, agentTitles, ::Triple), combine(channels.distinctUntilChanged(), spaces.distinctUntilChanged(), chats.distinctUntilChanged(), quests.distinctUntilChanged(), links, ::Places), ::Pair),
        combine(directory.distinctUntilChanged(), users) { known, read -> known + read },
        combine(missingUsers, combine(computers, repositories, ::Compute).distinctUntilChanged(), ::Pair), wordState,
    ) { entities, (read, places), users, (missing, compute), words ->
        val (channels, spaces, chats, quests, links) = places
        val (artifacts, summaries, agentTitles) = read
        References(
            entities.agents, entities.workspaces, artifacts, summaries, users = users, me = entities.me, missingUsers = missing, words = words,
            surfaces = chats + entities.surfaces, agentTitles = agentTitles, channels = channels, spaces = spaces, quests = quests,
            vaults = entities.vaultNames, cloud = cloud, vaultsUnread = cloud && !entities.vaults.loaded, links = links,
            computers = compute.computers, repositories = compute.repositories,
        )
    }
        .distinctUntilChanged()
        .flowOn(compute)
        .stateIn(scope, SharingStarted.Eagerly, entities(catalog.value).let { References(it.agents, it.workspaces, me = it.me, surfaces = it.surfaces, vaults = it.vaultNames, cloud = cloud, vaultsUnread = cloud && !it.vaults.loaded) })

    /**
     * The conversations whose work runs now, by agent ID, as home's rows
     * shimmer ([com.slopus.happy.agent.AgentFeedRow.Conversation.running]):
     * a link to one shimmers while it works. Apart from [references], so a
     * turn starting or ending builds no row again.
     */
    val busy: StateFlow<Set<String>> = catalog
        .map { now -> AgentFeed.derive(now).conversations.filter { it.running }.mapTo(HashSet()) { it.agentId } as Set<String> }
        .distinctUntilChanged()
        .flowOn(compute)
        .stateIn(scope, SharingStarted.Eagerly, emptySet())

    init {
        scope.launch { events.collect(::take) }
    }

    /** The words the app reads unnamed references in, from its strings. */
    fun setWords(words: ReferenceWords) {
        wordState.value = words
    }

    /** Reads the artifacts, people and agents [text] names that haven't been read yet, once each. Any thread. */
    fun read(text: String) {
        if (!References.mayHold(text)) return
        val now = references.value
        val titles = now.unread(text)
        val people = now.unknownUsers(text).filter { it !in now.missingUsers }
        val agents = now.unknownAgents(text)
        if (titles.isNotEmpty()) readArtifacts(titles)
        if (people.isNotEmpty()) askPeople(people)
        if (agents.isNotEmpty()) readAgents(agents)
        if (now.unknownChannels(text)) readChannels()
        if (now.unknownSpaces(text)) readSpaces()
        if (now.unknownComputers(text)) readComputers()
        if (now.unknownRepositories(text)) readRepositories()
    }

    /**
     * Reads the artifacts and agents the new sidebar places that nothing here
     * names yet ([com.slopus.happy.ui.connection.sidebarEntryRows]), once
     * each; [known] artifacts are the catalog's. Any thread.
     */
    fun readEntries(artifacts: Collection<String>, agents: Collection<String>, known: Set<String>) {
        val now = references.value
        artifacts.filter { it !in known && it !in now.artifacts }.takeIf { it.isNotEmpty() }?.let(::readArtifacts)
        agents.filter { it !in now.agents && it !in now.agentTitles }.takeIf { it.isNotEmpty() }?.let(::readAgents)
    }

    /** Reads the agents among [origins] that nothing names yet, as [read] does those a message names. Any thread. */
    fun readOrigins(origins: List<com.slopus.happy.messaging.ForwardedOrigin>) {
        val now = references.value
        val agents = origins.mapNotNull { it.agentId }.distinct().filter { it !in now.agents && it !in now.agentTitles }
        if (agents.isNotEmpty()) readAgents(agents)
    }

    /** Reads [ids]' titles and summaries, whether or not they were read before; one read at a time each. */
    fun readArtifacts(ids: List<String>) {
        val wanted = synchronized(artifactReads) { ids.filter(artifactReads::add) }
        if (wanted.isEmpty()) return
        scope.launch(io) {
            for (id in wanted) {
                var summary: ArtifactSummary? = null
                val read = try {
                    readArtifact(id).let { artifact ->
                        summary = ArtifactSummary.parse(JsonObject(artifact + ("id" to JsonPrimitive(id))))
                        References.artifact(artifact)
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: AgentApiException) {
                    if (e.status == 404) References.Artifact.Missing else null
                } catch (_: Exception) {
                    null
                }
                synchronized(artifactReads) { artifactReads.remove(id) }
                // Not read (offline, refused): asked again by the next message that names it.
                if (read != null) {
                    summaries.update { held -> summary?.let { held + (id to it) } ?: (held - id) }
                    artifacts.update { it + (id to read) }
                }
            }
        }
    }

    /** Reads the names of [ids] that nothing names yet and that aren't known to be nobody's: a DM's people. Any thread. */
    fun readPeople(ids: Collection<String>) {
        val named = references.value.users
        val read = users.value
        val missing = missingUsers.value
        val wanted = ids.filter { it !in named && it !in read && it !in missing }.distinct()
        if (wanted.isNotEmpty()) askPeople(wanted)
    }

    private fun askPeople(ids: List<String>) {
        val wanted = synchronized(userReads) { ids.filter(userReads::add) }
        if (wanted.isEmpty()) return
        scope.launch(io) {
            val names = HashMap<String, String>()
            val answered = ArrayList<String>()
            for (batch in wanted.chunked(100)) {
                try {
                    names.putAll(readUsers(batch))
                    answered += batch
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    // Not read (offline, refused): nobody in it is taken for missing, and the next message asks again.
                }
            }
            synchronized(userReads) { userReads.removeAll(wanted.toSet()) }
            users.update { held -> held + names.filterValues { it.isNotEmpty() } }
            // An answer that named nobody may be a computer without people; only one that named some says who it doesn't know.
            if (names.isNotEmpty()) missingUsers.update { it + answered.filter { id -> names[id].isNullOrEmpty() } }
        }
    }

    /**
     * Reads [ids], agents the catalog doesn't hold, by ID: a title to open,
     * private (`403 no_access`) or missing (`404`). Any other answer is
     * forgotten, and the next message that names it asks again.
     */
    private fun readAgents(ids: List<String>) {
        val wanted = synchronized(agentReads) { ids.filter(agentReads::add) }
        if (wanted.isEmpty()) return
        scope.launch(io) {
            for (id in wanted) {
                val read = try {
                    References.AgentTitle.Ready(readAgent(id)["title"].str.orEmpty())
                } catch (e: CancellationException) {
                    throw e
                } catch (e: AgentApiException) {
                    when {
                        e.status == 403 && e.code == "no_access" -> References.AgentTitle.Private
                        e.status == 404 -> References.AgentTitle.Missing
                        else -> null
                    }
                } catch (_: Exception) {
                    null
                }
                synchronized(agentReads) { agentReads.remove(id) }
                if (read != null) agentTitles.update { it + (id to read) }
            }
        }
    }

    /** An artifact a message named changed: its title, or its deletion, follows; a new version is read again for its preview. */
    private fun take(event: AgentEvent) {
        if (event.type != "artifact.updated" && event.type != "artifact.deleted") return
        val id = event.data["artifactId"].str ?: return
        val changes = event.data["changes"].obj ?: JsonObject(emptyMap())
        val deleted = event.type == "artifact.deleted" || changes["status"].str == "deleted"
        artifacts.update { held ->
            val before = held[id] ?: return@update held
            val after = when {
                deleted -> References.Artifact.Deleted(
                    when (before) {
                        is References.Artifact.Active -> before.title
                        is References.Artifact.Deleted -> before.title
                        References.Artifact.Missing -> ""
                    },
                )
                before is References.Artifact.Active -> before.copy(
                    title = changes["title"].str ?: before.title,
                    latestVersion = changes["latestVersion"].num?.toInt() ?: before.latestVersion,
                )
                else -> before
            }
            if (after == before) held else held + (id to after)
        }
        if (deleted) {
            summaries.update { it - id }
        } else if (changes["latestVersion"] != null && artifacts.value[id] is References.Artifact.Active) {
            readArtifacts(listOf(id))
        }
    }

}
