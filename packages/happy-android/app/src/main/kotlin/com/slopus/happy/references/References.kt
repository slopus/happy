package com.slopus.happy.references

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.HappyUrl
import com.slopus.happy.agent.isArchived
import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject

/**
 * What each Happy reference in a message reads as now, and what it opens:
 * iOS `References` (happy-desktop's `messageReferencesCreate`), over the
 * bots and tasks this phone holds. An agent reads as its conversation's
 * name (a bot's or task's own as the bot's or task's), a workspace as the
 * bot, task or subtask it holds, an artifact as its current title, a person
 * as "@" and their name, set apart when it is the reader, a channel the
 * reader can open as "#" and its name. An agent the
 * lists don't hold reads as it was read by its ID ([agentTitles]): its
 * title, "an agent you don't have access to" where the reader may not see
 * it (a link that says so when tapped, never "deleted"), else inert. What else they don't hold (a project, a service, a kind this
 * build doesn't know) is inert words that say what it was.
 */
@Immutable
data class References(
    val agents: Map<String, Entity> = emptyMap(),
    val workspaces: Map<String, Entity> = emptyMap(),
    val artifacts: Map<String, Artifact> = emptyMap(),
    /** The artifacts read so far as their lists know them, by ID: a chat's card shows its preview from this. */
    val summaries: Map<String, ArtifactSummary> = emptyMap(),
    /** The conversation's own subagents, by ID, as titled ("" untitled): a hidden one reads as its title, and opens nothing. */
    val subagents: Map<String, String> = emptyMap(),
    /** The people a message may mention, by user ID, as named. */
    val users: Map<String, String> = emptyMap(),
    /** The person reading: their mentions are set apart. */
    val me: String? = null,
    /** People the computer doesn't know; any other unnamed one is still being read. */
    val missingUsers: Set<String> = emptySet(),
    val words: ReferenceWords = ReferenceWords.English,
    /** The channels and DMs the person is in and, on a local daemon, their Surfaces, by ID, as named ("" unnamed). */
    val surfaces: Map<String, String> = emptyMap(),
    /** Agents the lists don't hold, as read by ID (`GET /v0/agents/:id`); absent until read. */
    val agentTitles: Map<String, AgentTitle> = emptyMap(),
    /** The channels the reader can open, by ID, as named: those they are in and the public ones the phone has seen; never a DM. */
    val channels: Map<String, String> = emptyMap(),
    /** The Spaces the reader joined, by ID, as titled: a link to one reads as its title now. */
    val spaces: Map<String, String> = emptyMap(),
    /** A Happy Cloud server's quests, by ID, as named: a quest link (`happy://quests/<id>`) reads as one and opens its task's conversation. */
    val quests: Map<String, String> = emptyMap(),
    /** Happy Cloud's vaults the reader sees, by ID, as named ("" unnamed). */
    val vaults: Map<String, String> = emptyMap(),
    /** Happy Cloud's, where a `happy://surfaces/<id>` link is an old one to a vault, a channel or DM, or an artifact. */
    val cloud: Boolean = false,
    /** Happy Cloud's vaults haven't been read yet: what isn't among [vaults] may still be one. */
    val vaultsUnread: Boolean = false,
    /** The server's `links` flag ([com.slopus.happy.links.PlaceLink]): without it a link an agent showed is an ordinary call. */
    val links: Boolean = false,
    /** A Happy Cloud server's computers the reader sees, by ID, as named; null until read, which the first one named asks for. */
    val computers: Map<String, String>? = emptyMap(),
    /** A Happy Cloud server's repositories the reader sees, by ID, as named; null until read, as [computers]. */
    val repositories: Map<String, String>? = emptyMap(),
) {
    /** Something a reference can open: a conversation. */
    data class Entity(val label: String, val agentId: String)

    /** An artifact's title as read: absent until read. */
    sealed interface Artifact {
        data class Active(val title: String, val type: String, val latestVersion: Int) : Artifact
        data class Deleted(val title: String) : Artifact
        data object Missing : Artifact
    }

    /** An agent as read by its ID (desktop's `happyAgentAgentTitlesStore`). */
    sealed interface AgentTitle {
        /** The reader may open it. */
        data class Ready(val title: String) : AgentTitle
        /** It is there, but not the reader's to see (`403 no_access`). */
        data object Private : AgentTitle
        /** Nobody has it, or it is someone's draft (`404`, and a private one on a server from before `no_access`). */
        data object Missing : AgentTitle
    }

    sealed interface View {
        val label: String

        /**
         * Opens: a name to tap. [reading] while an artifact's title is on its way.
         * [noAccess]: an agent that is there but not the reader's to see; a tap says so and goes nowhere.
         */
        data class Link(override val label: String, val reading: Boolean = false, val noAccess: Boolean = false) : View
        /** Opens nothing: plain words. */
        data class Text(override val label: String) : View
        /** A person named in the message: "@" and their name, set apart, and more so when it is the person reading ([me]). */
        data class Mention(override val label: String, val me: Boolean) : View
    }

    /** Words for a reference nobody can resolve, such as "an unavailable artifact". */
    fun placeholder(reference: HappyReferences.Reference): String = words.unavailable(reference.kind.takeUnless { cloud && it == "surface" }.orEmpty())

    /** What [reference] reads as now. */
    fun view(reference: HappyReferences.Reference): View {
        val inert = View.Text(placeholder(reference))
        return when (reference.kind) {
            "artifact" -> when (val read = artifacts[reference.id]) {
                null -> View.Link(words.artifact, reading = true)
                Artifact.Missing -> inert
                // A deleted artifact serves nothing, so it is named and not offered.
                is Artifact.Deleted -> read.title.trim().takeIf { it.isNotEmpty() }?.let(View::Text) ?: inert
                is Artifact.Active -> View.Link(read.title.trim().ifEmpty { words.untitledArtifact })
            }
            "agent", "workspace" -> {
                val entity = (if (reference.kind == "agent") agents else workspaces)[reference.id]
                if (entity == null) {
                    if (reference.kind != "agent") return inert
                    // desktop's `messageReferencesCreate`: a subagent is named, as "Subagent" untitled.
                    subagents[reference.id]?.let { title -> return View.Text(title.trim().ifEmpty { words.subagent }) }
                    when (val read = agentTitles[reference.id]) {
                        is AgentTitle.Ready -> View.Link(read.title.trim().ifEmpty { words.untitledAgent })
                        AgentTitle.Private -> View.Link(words.noAccessAgent, noAccess = true)
                        AgentTitle.Missing, null -> inert
                    }
                } else {
                    View.Link(entity.label.trim().ifEmpty { if (reference.kind == "agent") words.untitledAgent else words.untitledWorkspace })
                }
            }
            "user" -> {
                val name = users[reference.id]?.trim().orEmpty()
                when {
                    name.isNotEmpty() -> View.Mention("@$name", me = reference.id == me)
                    reference.id in missingUsers -> inert
                    else -> View.Mention("@…", me = reference.id == me)
                }
            }
            "surface" -> (surfaces[reference.id] ?: vaults[reference.id])?.let { name -> View.Link(name.trim().ifEmpty { words.untitledSurface }) }
                // Documents, todo lists and calendars became artifacts under their IDs.
                ?: (artifacts[reference.id] as? Artifact.Active)?.takeIf { cloud }?.let { View.Link(it.title.trim().ifEmpty { words.untitledArtifact }) }
                ?: inert
            "vault" -> vaults[reference.id]?.let { name -> View.Link(name.trim().ifEmpty { words.untitledSurface }) } ?: inert
            // One that is hidden reads as one that is gone; until the list is read, as its kind alone.
            "computer", "repository" -> {
                val names = if (reference.kind == "computer") computers else repositories
                if (names == null) View.Text(words.reading[reference.kind] ?: inert.label)
                else names[reference.id]?.let { name -> View.Link(name.trim().ifEmpty { words.untitledSurface }) } ?: inert
            }
            // A channel is "#" and its live name, a chip that opens it.
            "channel" -> channels[reference.id]?.trim()?.removePrefix("#")?.takeIf { it.isNotEmpty() }?.let { View.Link("#$it") } ?: inert
            // A Happy Cloud server's quest, where it shows them; Happy Agent's projects aren't on this phone. Services open nowhere yet.
            "quest" -> quest(reference.id)?.let { name -> View.Link(name.trim().ifEmpty { words.untitledSurface }) } ?: inert
            else -> inert
        }
    }

    /**
     * The reference a link to [url] names when this connection holds it, read
     * from the address (a Happy URL, a share link or a Happy Cloud web app
     * link; [here] says whether the server a locked one names is this
     * connection): an in-app link, desktop's `link` view. Null for another
     * server's, for what isn't held (archived, a project, a person) and for
     * any other address.
     */
    fun resolve(url: String, here: (HappyUrl) -> Boolean): HappyReferences.Reference? {
        val (reference, target) = HappyReferences.reference(url) ?: return null
        if (target.locked && !here(target)) return null
        return reference.takeIf { view(it) is View.Link }
    }

    /** Whether a link to [url] names a conversation [resolve] finds whose work runs now, one of [busy]'s agent IDs: its label shimmers. */
    fun busy(url: String, here: (HappyUrl) -> Boolean, busy: Set<String>): Boolean {
        if (busy.isEmpty()) return false
        val reference = resolve(url, here) ?: return false
        return entity(reference)?.agentId in busy
    }

    /** What the quest [id] is called, one its list leaves out (archived) by its conversation; null for one this reader can't open. */
    fun quest(id: String): String? = quests[id] ?: agents[id]?.label

    /** The conversation a reference opens, for an agent or a workspace. */
    fun entity(reference: HappyReferences.Reference): Entity? = when (reference.kind) {
        "agent" -> agents[reference.id] ?: (agentTitles[reference.id] as? AgentTitle.Ready)?.let { Entity(it.title, reference.id) }
        "workspace" -> workspaces[reference.id]
        else -> null
    }

    /** Where a forwarded message's original is, as this reader sees it: what it is called now ("" where it has no name), and the message a tap opens. */
    data class Place(val kind: Kind, val name: String, val opens: com.slopus.happy.agent.HappyLink.Message) {
        enum class Kind { Conversation, Channel, Dm }
    }

    /** [origin] as a place this reader can open; null for one they can't, or that hasn't been read yet. */
    fun place(origin: com.slopus.happy.messaging.ForwardedOrigin): Place? {
        if (origin.agentId != null) {
            val entity = entity(HappyReferences.Reference("agent", origin.id)) ?: return null
            return Place(Place.Kind.Conversation, entity.label.trim(), com.slopus.happy.agent.HappyLink.Message(com.slopus.happy.agent.HappyLink.MessagePlace.Agent(origin.id), origin.messageId))
        }
        // A channel the reader is in is named as "#name", a DM as its people's names.
        val name = (channels[origin.id] ?: surfaces[origin.id])?.trim() ?: return null
        val dm = origin.id !in channels && !name.startsWith("#")
        return Place(
            if (dm) Place.Kind.Dm else Place.Kind.Channel, if (dm) name else name.removePrefix("#").trim(),
            com.slopus.happy.agent.HappyLink.Message(com.slopus.happy.agent.HappyLink.MessagePlace.Channel(origin.id), origin.messageId),
        )
    }

    /** The artifacts [text] names whose titles haven't been read. */
    fun unread(text: String): List<String> = named(text, "<happy-artifact", "artifact") { it !in artifacts } + formerSurfaces(text)

    /** On Happy Cloud, what old `surfaces/<id>` links name that is no vault, channel or DM here: an artifact by that ID, perhaps. */
    private fun formerSurfaces(text: String): List<String> =
        if (!cloud || vaultsUnread) emptyList() else named(text, "<happy-surface", "surface") { it !in surfaces && it !in vaults && it !in artifacts }

    /** The people [text] mentions whose names haven't been read. */
    fun unknownUsers(text: String): List<String> = named(text, "<happy-user", "user") { it !in users }

    /** Whether [text] links a channel [channels] doesn't name. */
    fun unknownChannels(text: String): Boolean {
        if (!text.contains("channels/", ignoreCase = true)) return false
        return HappyMarkdownLinks.matches(text).any { match -> !match.image && HappyReferences.channel(match.url)?.let { it !in channels } == true }
    }

    /** Whether [text] links a Space [spaces] doesn't name. */
    fun unknownSpaces(text: String): Boolean {
        if (!text.contains("spaces/", ignoreCase = true)) return false
        return HappyMarkdownLinks.matches(text).any { match -> !match.image && (match.link?.link as? com.slopus.happy.agent.HappyLink.Space)?.let { it.id !in spaces } == true }
    }

    /** Whether [text] names a computer [computers] doesn't hold. */
    fun unknownComputers(text: String): Boolean = named(text, "<happy-computer", "computer") { computers?.containsKey(it) != true }.isNotEmpty()

    /** Whether [text] names a repository [repositories] doesn't hold. */
    fun unknownRepositories(text: String): Boolean = named(text, "<happy-repository", "repository") { repositories?.containsKey(it) != true }.isNotEmpty()

    /** The agents [text] names that neither the lists nor a read by ID hold. */
    fun unknownAgents(text: String): List<String> =
        named(text, "<happy-agent", "agent") { it !in agents && it !in subagents && it !in agentTitles }

    private inline fun named(text: String, tag: String, kind: String, wanted: (String) -> Boolean): List<String> {
        if (!text.contains(tag)) return emptyList()
        val ids = ArrayList<String>()
        for (segment in HappyReferences.parse(text)) {
            val reference = (segment as? HappyReferences.Segment.Tag)?.reference ?: continue
            if (reference.kind == kind && wanted(reference.id) && reference.id !in ids) ids += reference.id
        }
        return ids
    }

    companion object {
        /** Whether [text] may hold a reference at all, a tag, a Happy link or a share link: most messages don't, and are never parsed for one. */
        fun mayHold(text: String): Boolean =
            text.contains("<happy-") || text.contains("happy:", ignoreCase = true) || text.contains("happy-file:", ignoreCase = true) ||
                text.contains(com.slopus.happy.agent.HappyShareLinks.PREFIX) || com.slopus.happy.agent.CloudWebLinks.mayHold(text)

        /**
         * `messageReferenceEntities`, from the bots and tasks [catalog] holds,
         * each owner's agent as the catalog has it newest, with its active subtasks.
         */
        /**
         * A local daemon's Surfaces a reference can name, by ID, as named: the ones the
         * person is in and hasn't archived (desktop's catalog names, home's list).
         */
        fun surfaces(catalog: AgentCatalog): Map<String, String> = catalog.surfaces.values
            .filter { !it.isArchived() }
            .filter { surface -> (surface["members"] as? JsonArray).orEmpty().any { (it as? JsonObject)?.get("userId").str == catalog.userId } }
            .mapNotNull { surface -> surface["id"].str?.let { it to surface["name"].str.orEmpty() } }
            .toMap()

        fun entities(catalog: AgentCatalog): Pair<Map<String, Entity>, Map<String, Entity>> {
            val agents = HashMap<String, Entity>()
            val workspaces = HashMap<String, Entity>()
            val subtasks = ArrayList<JsonObject>()
            fun active(resource: JsonObject) = !resource.isArchived() && (resource["status"].str ?: "active") == "active"
            fun collect(agent: JsonObject) {
                for (child in (agent["subtasks"] as? JsonArray).orEmpty()) {
                    val embedded = child as? JsonObject ?: continue
                    val subtask = embedded["id"].str?.let(catalog.agents::get) ?: embedded
                    if (subtask.isArchived()) continue
                    subtasks += subtask
                    collect(subtask)
                }
            }
            for (owner in catalog.bots.values.filter(::active) + catalog.tasks.values.filter(::active)) {
                val embedded = owner["agent"] as? JsonObject ?: continue
                val agentId = embedded["id"].str ?: continue
                val agent = catalog.agents[agentId] ?: embedded
                val name = owner["name"].str.orEmpty()
                agents[agentId] = Entity(name, agentId)
                (owner["workspaceId"].str ?: agent["workspaceId"].str)?.let { workspaces[it] = Entity(name, agentId) }
                collect(agent)
            }
            for (subtask in subtasks) {
                val agentId = subtask["id"].str ?: continue
                val title = subtask["title"].str.orEmpty()
                agents[agentId] = Entity(title, agentId)
                subtask["workspaceId"].str?.let { if (it !in workspaces) workspaces[it] = Entity(title, agentId) }
            }
            return agents to workspaces
        }

        /** An artifact object (`GET /v0/artifacts/:id`) as a reference reads it. */
        fun artifact(artifact: JsonObject): Artifact {
            val title = artifact["title"].str.orEmpty()
            if (artifact["status"].str == "deleted") return Artifact.Deleted(title)
            return Artifact.Active(title, artifact["type"].str.orEmpty(), artifact["latestVersion"].num?.toInt() ?: 1)
        }
    }
}

/**
 * The words references read as where nothing names them: what an artifact
 * still being read is called, the untitled names, and the placeholders for
 * what nobody can resolve. [English] is iOS's and desktop's; the app gives
 * its own from its strings.
 */
@Immutable
data class ReferenceWords(
    val artifact: String,
    val untitledArtifact: String,
    val untitledAgent: String,
    val untitledWorkspace: String,
    val subagent: String,
    /** By kind; [unavailableReference] for any other. */
    val unavailableKinds: Map<String, String>,
    val unavailableReference: String,
    /** A vault, a project or a local daemon's Surface with no name (desktop's). */
    val untitledSurface: String = "Untitled",
    /** An agent that is there but not the reader's to see, as running words. */
    val noAccessAgent: String = "an agent you don't have access to",
    /** What a computer or repository is called while its list is being read, by kind. */
    val reading: Map<String, String> = mapOf("computer" to "computer", "repository" to "repository"),
) {
    fun unavailable(kind: String): String = unavailableKinds[kind] ?: unavailableReference

    companion object {
        val English = ReferenceWords(
            artifact = "artifact",
            untitledArtifact = "Untitled artifact",
            untitledAgent = "Untitled agent",
            untitledWorkspace = "Untitled workspace",
            subagent = "Subagent",
            unavailableKinds = HappyReferences.knownKinds.associateWith { "an unavailable $it" },
            unavailableReference = "an unavailable reference",
        )
    }
}
