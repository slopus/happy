package com.slopus.happy.content

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.agent.IntentOverlay
import com.slopus.happy.agent.TaskAccess
import com.slopus.happy.agent.string
import com.slopus.happy.artifacts.ArtifactSource
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/** A task with content as its page shows it: the task's own name, picture and privacy, and whether the person may write to it. */
@Immutable
data class ContentTask(
    val kind: ContentKind,
    val agentId: String,
    val taskId: String?,
    /** Null while it has no name of its own yet. */
    val title: String? = null,
    val icon: EntityIcon? = null,
    val writes: Boolean = false,
    val private: Boolean = false,
    /** Its creator's alone until its first name, content or message, which publishes it. */
    val draft: Boolean = false,
    /** Null while its task isn't here, and for one with no owner. */
    val ownerUserId: String? = null,
    /** A private one other people have too: it reads as shared. */
    val shared: Boolean = false,
) {
    companion object {
        const val MAX_TITLE = 100

        /** [typed] as a name the server takes: one line, trimmed, at most [MAX_TITLE]; null for nothing. */
        fun title(typed: String): String? = typed.replace(Regex("\\s+"), " ").trim().take(MAX_TITLE).trim().ifEmpty { null }

        /** [agentId]'s, as [catalog] and what is on its way ([intents]) have it; null for an ordinary task's. [mayWrite]: the person's role writes at all. */
        fun of(catalog: AgentCatalog, agentId: String, intents: IntentOverlay, bringing: Set<String>, mayWrite: Boolean): ContentTask? {
            val task = catalog.taskOf(agentId)
            val kind = catalog.contentOf(agentId, task) ?: return null
            val taskId = task?.string("id")
            val name = taskId?.let(intents.titles::get) ?: if (task != null) task.string("name") else catalog.agents[agentId]?.string("title")
            val edits = (task?.get("canEdit") as? JsonPrimitive)?.content != "false"
            return ContentTask(
                kind, agentId, taskId, AgentFeed.contentTitle(name), task?.let(EntityIcon::task),
                writes = mayWrite && edits && TaskAccess.of(catalog, agentId, bringing)?.writable != false,
                private = catalog.isPrivate(task),
                draft = task != null && catalog.isDraft(agentId),
                ownerUserId = task?.string("ownerUserId"),
                shared = catalog.isPrivate(task) && catalog.sharedWith(task).isNotEmpty(),
            )
        }
    }
}

/** What the page of an agent shows. */
@Immutable
sealed interface ContentShown {
    /** Not known yet whether its task has content. */
    data object Asking : ContentShown
    /** An ordinary conversation. */
    data object Plain : ContentShown
    data class Content(val task: ContentTask) : ContentShown
}

/**
 * One the person can no longer read: made private by its owner, kept from
 * them by a policy, or gone. [agents] is its task's and those under it;
 * [quiet] where they deleted it themselves.
 */
@Immutable
data class LostContent(val agentId: String, val kind: ContentKind, val title: String?, val agents: Set<String>, val quiet: Boolean = false)

/** A new name that didn't take, whose page may have closed since, with the server's reason, blank where it gave none. */
@Immutable
data class TitleRefused(val agentId: String, val title: String, val reason: String)

/**
 * What a server's tasks with content have in common on this phone, whatever
 * their kind: what the server offers ([offer]), and that nothing of one stays
 * here once the person may no longer read it. Their content is their own
 * modules'; everything else about them is the task's.
 *
 * A task's own events say when it left the person. A policy, a role or a
 * team may take it with no word of it, so those have the server's snapshot
 * read again ([reread]), and one this phone knows that a snapshot doesn't
 * have ([settled]) is asked for by itself: only an answer that it isn't
 * theirs is a loss ([lost]), and then it is forgotten at once ([forget]). A
 * failed read forgets nothing, and is asked again.
 */
class ContentTasks(
    private val scope: CoroutineScope,
    events: SharedFlow<AgentEvent>,
    config: Flow<JsonObject?>,
    private val catalog: StateFlow<AgentCatalog>,
    kept: suspend () -> JsonObject?,
    private val keep: suspend (JsonObject) -> Unit,
    /** Whether the person may read the agent; throws where the server doesn't say. */
    private val readable: suspend (agentId: String) -> Boolean,
    private val reread: suspend () -> Unit,
    /** Takes everything of the task off this phone, and answers the agents that went. */
    private val forget: suspend (agentId: String, ContentKind?) -> Set<String>,
    private val retryAfter: Long = 1_000,
) {
    private val offerState = MutableStateFlow<ContentOffer?>(null)
    /** What the server offers, as last known; null until it is, on this phone's first connection. */
    val offer: StateFlow<ContentOffer?> = offerState.asStateFlow()
    /** Whether the server's tasks show [kind] as their content now. */
    fun shows(kind: ContentKind): Boolean = offerState.value?.on?.contains(kind) == true

    private val lostState = MutableStateFlow<List<LostContent>>(emptyList())
    /** Those lost, until the pages that showed them closed ([told]). */
    val lost: StateFlow<List<LostContent>> = lostState.asStateFlow()

    private val readOnlyState = MutableStateFlow<Set<String>>(emptySet())
    /** Those whose changes the server refused, though the task said the person may write; until it is read anew. */
    val readOnly: StateFlow<Set<String>> = readOnlyState.asStateFlow()

    private val plainState = MutableStateFlow<Set<String>>(emptySet())
    /** Those whose content turned out to be of a sort this app doesn't know, which their `about` doesn't say: plain tasks here. */
    val plain: StateFlow<Set<String>> = plainState.asStateFlow()

    private val refusedState = MutableStateFlow<TitleRefused?>(null)
    /** The last name that didn't take, until the person was told. */
    val titleRefused: StateFlow<TitleRefused?> = refusedState.asStateFlow()

    private val lock = Mutex()
    /** Every one whose content may be on this phone, by its kind; kept through a kill, and while the flag is off. */
    private var held: Map<String, ContentKind> = emptyMap()
    /** Those whose loss couldn't be settled yet. */
    private var unsure: Set<String> = emptySet()
    /** Tasks' agents, which outlive the catalog's copy for the event that says a task is gone. */
    private val agentsOfTasks = java.util.concurrent.ConcurrentHashMap<String, String>()
    /** Their names, by agent, which outlive a snapshot that no longer has them, to say what was lost. In memory only. */
    private val names = java.util.concurrent.ConcurrentHashMap<String, String>()

    private val loading = scope.launch {
        val value = kept() ?: return@launch
        lock.withLock {
            held = value[HELD].obj.orEmpty().mapNotNull { (id, kind) -> ContentKind.entries.firstOrNull { it.wire == kind.str }?.let { id to it } }.toMap()
            if (offerState.value == null) value[ON].str?.let { on ->
                // Kept before quests were tasks, it says of documents and todo lists alone.
                val shown = value[SHOWN].arr?.let(::kindsOf) ?: if (on == "true") ContentKind.entries.filter { it.flag == DOCUMENTS_FEATURE_FLAG } else emptyList()
                offerState.value = ContentOffer(shown.toSet(), kindsOf(value[KINDS].arr.orEmpty()))
            }
        }
    }

    init {
        scope.launch {
            config.collect { read ->
                val next = ContentOffer.of(read ?: return@collect)
                loading.join()
                lock.withLock { if (offerState.value != next) { offerState.value = next; keepAll() } }
            }
        }
        scope.launch {
            catalog.collect { now ->
                for ((id, task) in now.tasks) if (task.containsKey("about")) (task["agent"].obj?.string("id"))?.let { agentId ->
                    agentsOfTasks[id] = agentId
                    AgentFeed.contentTitle(task.string("name"))?.let { names[agentId] = it }
                }
            }
        }
        scope.launch {
            events.collect { event ->
                when {
                    event.type == AgentEvent.HELLO -> lock.withLock { unsure }.forEach { id -> scope.launch { check(id) } }
                    event.type == "task.left" -> event.data["membership"].obj?.string("taskId")?.let { taskId ->
                        // Of a task this phone never read: it may be that of an agent it did, whose task only a snapshot names.
                        val left = agentOf(taskId)?.let(::listOf) ?: catalog.value.let { now -> now.contents().keys.filter { now.taskOf(it) == null } }
                        left.forEach { id -> scope.launch { check(id) } }
                    }
                    // Told to its owner alone, whose own doing it is.
                    event.type == "task.deleted" -> event.data.string("taskId")?.let(::agentOf)?.let { id -> scope.launch { lose(id, quiet = true) } }
                    event.type == ArtifactSource.Task.UPDATED -> event.data.string("taskArtifactId")?.let { id -> plainState.update { it - id } }
                    // Teams and roles have the session read the snapshot again already.
                    event.type == "policies.changed" || event.type == "member.updated" -> if (known().isNotEmpty()) scope.launch { reread() }
                }
            }
        }
    }

    private fun agentOf(taskId: String): String? = agentsOfTasks[taskId] ?: catalog.value.tasks[taskId]?.takeIf { it.containsKey("about") }?.get("agent").obj?.string("id")

    private suspend fun keepAll() = keep(buildJsonObject {
        offerState.value?.let { offer ->
            put(ON, JsonPrimitive(offer.on.any { it.flag == DOCUMENTS_FEATURE_FLAG }.toString()))
            put(SHOWN, JsonArray(offer.on.map { JsonPrimitive(it.wire) }))
            put(KINDS, JsonArray(offer.kinds.map { JsonPrimitive(it.wire) }))
        }
        put(HELD, JsonObject(held.mapValues { JsonPrimitive(it.value.wire) }))
    })

    private fun kindsOf(kept: List<kotlinx.serialization.json.JsonElement>) = kept.mapNotNull { kind -> ContentKind.entries.firstOrNull { it.wire == kind.str } }

    private suspend fun known(): Set<String> = lock.withLock { held.keys } + catalog.value.contents().keys

    /** What [agentId]'s task is called, or was as last known; null for one without a name. */
    fun titleOf(agentId: String): String? = catalog.value.let { now ->
        val task = now.taskOf(agentId)
        AgentFeed.contentTitle(if (task != null) task.string("name") else now.agents[agentId]?.string("title")) ?: names[agentId]
    }

    /** [agentId]'s content is about to be read on this phone. */
    fun opened(agentId: String, kind: ContentKind) {
        scope.launch {
            loading.join()
            lock.withLock {
                if (held[agentId] == kind) return@withLock
                held = held + (agentId to kind)
                keepAll()
            }
        }
    }

    /** The server's snapshot is in the catalog: what it doesn't have of what this phone knows is asked for. */
    fun settled() {
        readOnlyState.value = emptySet()
        plainState.value = emptySet()
        scope.launch {
            loading.join()
            val listed = catalog.value.tasks.values.mapNotNullTo(HashSet()) { it["agent"].obj?.string("id") }
            for (id in known() - listed) check(id)
        }
    }

    /** [agents] left a list the server keeps of what the person may read: each this phone knows is asked for, as nothing else may say it is no longer theirs. */
    fun unlisted(agents: Set<String>) {
        if (agents.isNotEmpty()) scope.launch {
            loading.join()
            for (id in agents intersect known()) check(id)
        }
    }

    /** Asks whether [agentId] is still the person's to read; a request that fails is made again, now a few times and then with each connection. */
    suspend fun check(agentId: String) {
        loading.join()
        var wait = retryAfter
        repeat(TRIES) { attempt ->
            val answer = try {
                readable(agentId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            if (answer == false) return lose(agentId)
            if (answer == true) {
                lock.withLock { unsure = unsure - agentId }
                return
            }
            lock.withLock { unsure = unsure + agentId }
            if (attempt < TRIES - 1) delay(wait)
            wait *= 2
        }
    }

    /** What the server answered for [agentId]'s content is that the person may not change it, or that it isn't there: which of them, its task says. */
    fun refused(agentId: String) {
        readOnlyState.update { it + agentId }
        scope.launch { check(agentId) }
    }

    /** [agentId]'s content turned out to be one this app can't show ([plain]), until it changes. */
    fun plain(agentId: String) = plainState.update { it + agentId }

    private suspend fun lose(agentId: String, quiet: Boolean = false) {
        loading.join()
        // The page may go as it is forgotten, which must not leave it half done; a kill between is asked again.
        withContext(NonCancellable) {
            lock.withLock {
                val now = catalog.value
                val kind = now.contentOf(agentId) ?: held[agentId]
                val title = titleOf(agentId)
                unsure = unsure - agentId
                val gone = forget(agentId, kind)
                if (kind != null) lostState.update { list -> list.filter { it.agentId != agentId } + LostContent(agentId, kind, title, gone + agentId, quiet) }
                readOnlyState.update { it - agentId }
                plainState.update { it - agentId }
                if (agentId in held) {
                    held = held - agentId
                    keepAll()
                }
            }
        }
    }

    /** Whatever showed [lost] has closed. */
    fun told(lost: LostContent) = lostState.update { it - lost }

    fun titleRefused(refused: TitleRefused?) { refusedState.value = refused }

    private companion object {
        const val TRIES = 3
        const val HELD = "held"
        /** Whether documents and todo lists are on: all an older build reads. */
        const val ON = "on"
        /** The kinds that are on, whatever their flag. */
        const val SHOWN = "shown"
        const val KINDS = "kinds"
    }
}
