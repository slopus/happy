package com.slopus.happy.agent

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull

/** Where a [ChatSync] pass is: [done] of [total] chats read, [failed] of them not. */
data class ChatSyncProgress(
    val running: Boolean = false,
    val done: Int = 0,
    val total: Int = 0,
    val failed: Int = 0,
    /** The person asked for it (Sync all), rather than the app's own pass: its progress is shown. */
    val asked: Boolean = false,
    /** When the last pass ended (ms since 1970); null before any. */
    val finishedAt: Long? = null,
)

/**
 * Keeps every bot's and task's chat current on the phone, not only the one
 * open: each chat that changed since this phone last read it is read the way
 * its screen reads it ([syncOne]: the kept runs, then only what came after
 * them) and kept, so opening it later shows it current at once. On the
 * app's return and from [ChatSyncJob] in the background, or when the
 * person asks (Sync all). Only reads: nothing is sent, marked read or saved.
 *
 * A chat is read when its agent's `lastActivityAt` is past the kept copy's
 * `syncedAt` (less [SKEW], the phone's clock against the computer's), or
 * when it was never kept; the rest cost nothing. Newest activity first, at
 * most [MAX_CHATS], [PARALLEL] at a time.
 */
class ChatSync(
    private val scope: CoroutineScope,
    /** Home's catalog read again where the live link isn't keeping it current; may throw (offline): the kept one is used. */
    private val refresh: suspend () -> Unit,
    private val catalog: () -> AgentCatalog,
    /** When [agentId]'s kept copy was last read whole from the computer; null if never. Blocks on disk. */
    private val keptAt: (agentId: String) -> Long?,
    /** Reads [agentId]'s chat and keeps it; true when it is current. */
    private val syncOne: suspend (agentId: String) -> Boolean,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val state = MutableStateFlow(ChatSyncProgress())
    val progress: StateFlow<ChatSyncProgress> = state.asStateFlow()

    private val passLock = Mutex()
    @Volatile private var pass: Job? = null

    /** Chats read in this process, by the activity they were current to: a chat with no messages to keep isn't read again. */
    private val readTo = HashMap<String, Long>()

    /**
     * Starts a pass unless one runs; one the person [asked] for shows its
     * progress, and reads every chat that changed even if a pass ran a
     * moment ago. The app's own passes are at most one per [MIN_GAP_MS].
     */
    fun start(asked: Boolean = false): Job? {
        val running = pass
        if (running != null && running.isActive) {
            if (asked) state.update { it.copy(asked = true) }
            return running
        }
        if (!asked && state.value.finishedAt?.let { now() - it < MIN_GAP_MS } == true) return null
        return scope.launch { run(asked) }.also { pass = it }
    }

    /** One pass, to its end ([ChatSyncJob] waits for it); a pass already running is waited for instead. */
    suspend fun run(asked: Boolean = false) {
        passLock.withLock {
            state.value = ChatSyncProgress(running = true, asked = asked, finishedAt = state.value.finishedAt)
            try {
                try { refresh() } catch (e: CancellationException) { throw e } catch (_: Exception) { /* The kept catalog, then. */ }
                val due = chats(catalog()).filter { chat -> due(chat) }
                state.update { it.copy(total = due.size) }
                val permits = Semaphore(PARALLEL)
                coroutineScope {
                    for (chat in due) launch {
                        permits.withPermit {
                            val current = try { syncOne(chat.agentId) } catch (e: CancellationException) { throw e } catch (_: Exception) { false }
                            if (current) synchronized(readTo) { readTo[chat.agentId] = chat.activityAt }
                            state.update { it.copy(done = it.done + 1, failed = it.failed + if (current) 0 else 1) }
                        }
                    }
                }
            } finally {
                state.update { it.copy(running = false, finishedAt = now()) }
            }
        }
    }

    private fun due(chat: Chat): Boolean {
        if (synchronized(readTo) { readTo[chat.agentId] }?.let { chat.activityAt <= it } == true) return false
        val kept = try { keptAt(chat.agentId) } catch (_: Exception) { null } ?: return true
        return chat.activityAt > kept - SKEW
    }

    /** A chat to keep current: its agent, and when it last did anything (the computer's clock). */
    data class Chat(val agentId: String, val activityAt: Long)

    companion object {
        const val MAX_CHATS = 80
        const val PARALLEL = 2
        /** How far the phone's clock may be ahead of the computer's before a change is missed. */
        const val SKEW = 5 * 60_000L
        /** The app's own passes, on its return, come at most this often. */
        const val MIN_GAP_MS = 2 * 60_000L

        /**
         * The chats home lists, newest activity first: every bot's and every
         * task's in the person's list (not archived, not a draft), and the
         * subtasks under them that a person sees.
         */
        fun chats(catalog: AgentCatalog, limit: Int = MAX_CHATS): List<Chat> {
            val roots = HashSet<String>()
            for (bot in catalog.bots.values) if (!bot.isArchived()) bot.agentId()?.let(roots::add)
            for ((id, task) in catalog.tasks) {
                if (task.isArchived() || id !in catalog.memberships) continue
                if ((task["draft"] as? JsonPrimitive)?.content == "true") continue
                task.agentId()?.let(roots::add)
            }
            return catalog.agents.values.mapNotNull { agent ->
                val id = agent.string("id") ?: return@mapNotNull null
                if (agent.isArchived() || (agent["userVisible"] as? JsonPrimitive)?.content == "false") return@mapNotNull null
                if (rootOf(agent, catalog.agents) !in roots) return@mapNotNull null
                Chat(id, (agent["lastActivityAt"] as? JsonPrimitive)?.longOrNull ?: 0)
            }.sortedWith(compareByDescending<Chat> { it.activityAt }.thenBy { it.agentId }).take(limit)
        }

        private fun JsonObject.agentId(): String? = (this["agent"] as? JsonObject)?.string("id")

        /** The top of [agent]'s subtask tree; an archived or missing parent leaves it out. */
        private fun rootOf(agent: JsonObject, agents: Map<String, JsonObject>): String? {
            var at = agent
            repeat(32) {
                val parent = at.string("parentAgentId") ?: return at.string("id")
                at = agents[parent]?.takeIf { !it.isArchived() } ?: return null
            }
            return null
        }
    }
}
