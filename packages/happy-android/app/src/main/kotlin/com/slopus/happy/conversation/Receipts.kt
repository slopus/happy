package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Read receipts as they apply to the reader in one conversation (happy-cluster's §5.4, `Receipts`):
 * [enabled] the server's and the conversation's switches together, [conversation] the
 * conversation's own, [readTimes] whether read times are kept and shown here, [sendReceipts] the
 * reader's own switch, and [canChange] whether they may change the conversation's.
 */
@Immutable
data class ReceiptPolicy(
    val enabled: Boolean,
    val conversation: Boolean,
    val readTimes: Boolean,
    val readTimesDays: Int,
    val sendReceipts: Boolean,
    val canChange: Boolean,
) {
    companion object {
        fun parse(value: JsonElement?): ReceiptPolicy? {
            val o = value.obj ?: return null
            return ReceiptPolicy(
                enabled = o["enabled"].bool ?: return null,
                conversation = o["conversation"].bool ?: true,
                readTimes = o["readTimes"].bool ?: false,
                readTimesDays = o["readTimesDays"].long?.toInt() ?: 0,
                sendReceipts = o["sendReceipts"].bool ?: true,
                canChange = o["canChange"].bool ?: false,
            )
        }
    }
}

/**
 * Where one message stands (§5.1), as the server computes it: [Sent] committed (one tick),
 * [Agent] read by the conversation's agent and nobody else, [People] read by at least one person
 * besides its author (two ticks, the agent's or not).
 */
enum class ReceiptState(val wire: String) {
    Sent("sent"), Agent("agent"), People("people");

    companion object {
        fun of(wire: String?): ReceiptState? = entries.firstOrNull { it.wire == wire }
    }
}

/** One person who read a message, and when ("by then", up to a minute late); [at] null where read times aren't kept. */
@Immutable
data class PersonRead(val userId: String, val at: Long?)

/**
 * Who read one message (`…/messages/{id}/reads`): the agent ([agent], when it took it in, [agentAt]
 * null where times aren't kept), the [people] (at most 100, [peopleCount] of them in all, [more]
 * past those listed), and the [policy] as the answer says it.
 */
@Immutable
data class MessageReads(
    val messageId: String,
    val state: ReceiptState,
    val agent: Boolean,
    val agentAt: Long?,
    val people: List<PersonRead>,
    val peopleCount: Int,
    val more: Boolean,
    val policy: ReceiptPolicy?,
) {
    /** Those read who aren't listed: "+N more". */
    val unlisted: Int get() = (peopleCount - people.size).coerceAtLeast(0)

    companion object {
        fun parse(o: JsonObject): MessageReads? {
            val agent = o["agent"].obj
            return MessageReads(
                messageId = o["messageId"].str ?: return null,
                state = ReceiptState.of(o["state"].str) ?: return null,
                agent = agent != null,
                agentAt = readAt(agent?.get("at")),
                people = o["people"].arr.orEmpty().mapNotNull { p -> p.obj?.let { PersonRead(it["userId"].str ?: return@mapNotNull null, readAt(it["at"])) } },
                peopleCount = o["peopleCount"].long?.toInt() ?: 0,
                more = o["more"].bool == true,
                policy = ReceiptPolicy.parse(o["receipts"]),
            )
        }
    }
}

/** A read's time in epoch milliseconds, from milliseconds or an ISO-8601 instant; null where none is kept. */
internal fun readAt(value: JsonElement?): Long? = value.long ?: value.str?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() }.getOrNull() }

/**
 * One conversation's receipts for the reader's own messages on screen, under [path]
 * (`/v0/agents/{id}` or `/v0/messaging/channels/{id}`). The server computes every state
 * (§5.2): nothing here compares positions. Asked for the messages [show]n when [follow]ing
 * starts, on every reconnect, on `receipts.updated` naming the conversation whose switch covers it
 * ([switches]: a subtask's is its root's) and `receipts.reset`, for messages as they come on screen
 * without a state asked since the last change, and at most every [debounceMs] on a seen event
 * naming it ([names]) or a [nudge] (a message of the reader's taken into a run). Events carry no
 * receipts: each only says when to ask again. Asks go one at a time, and an answer asked before
 * the switch, a reset or a reconnect ([epoch]) is dropped, so what was turned off never comes back.
 */
class ReceiptBoard(
    private val path: String,
    private val call: suspend (method: String, path: String, body: JsonElement?) -> JsonObject,
    private val events: SharedFlow<AgentEvent>,
    private val names: (AgentEvent) -> Boolean,
    private val switches: (AgentEvent) -> Boolean = names,
    private val debounceMs: Long = DEBOUNCE_MS,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val policyState = MutableStateFlow<ReceiptPolicy?>(null)
    /** The receipts as the last answer said them; null until one comes. */
    val policy: StateFlow<ReceiptPolicy?> = policyState.asStateFlow()

    private val statesState = MutableStateFlow<Map<String, ReceiptState>>(emptyMap())
    /** Each asked message's state, by message ID; one not here reads [ReceiptState.Sent]. */
    val states: StateFlow<Map<String, ReceiptState>> = statesState.asStateFlow()

    private val epochState = MutableStateFlow(0L)
    /**
     * Moves whenever what was said may no longer hold (the conversation's switch, a reset, a
     * reconnect): who read a message is asked again with nothing kept from before.
     */
    val epoch: StateFlow<Long> = epochState.asStateFlow()

    @Volatile private var shown: List<String> = emptyList()
    /** Those asked since the last ask for all: a message coming back on screen outside it is asked again. */
    @Volatile private var fresh: Set<String> = emptySet()
    /** The [epoch] the last whole answer was asked in: until one comes for the current one, what is held may be revoked. */
    @Volatile private var confirmed = 0L
    private val asks = Channel<Ask>(Channel.UNLIMITED)
    @Volatile private var lastAsked = 0L
    @Volatile private var soonQueued = false

    private enum class Ask { All, New, Soon }

    /** The reader's own messages the server holds, on screen now; those not yet asked about are asked at once. */
    fun show(messageIds: List<String>) {
        val next = messageIds.distinct()
        if (next == shown) return
        shown = next
        if (next.any { it !in fresh }) asks.trySend(Ask.New)
    }

    private fun invalidate() {
        epochState.update { it + 1 }
        fresh = emptySet()
        // Anything said before may have been taken back: every message reads sent until asked again.
        statesState.value = emptyMap()
    }

    /** A message of the reader's was taken into a run: asked again, at most every [debounceMs]. */
    fun nudge() {
        asks.trySend(Ask.Soon)
    }

    /** Asks while followed, until cancelled. */
    suspend fun follow() = coroutineScope {
        // Asked at once, with whatever was shown before following as the same ask.
        asks.trySend(Ask.All)
        launch {
            events
                .filter { it.type == AgentEvent.HELLO || it.type == RESET || it.type == UPDATED && switches(it) || it.type in SEEN && names(it) }
                .collect { event ->
                    if (event.type in SEEN) asks.trySend(Ask.Soon)
                    else {
                        invalidate()
                        asks.trySend(Ask.All)
                    }
                }
        }
        for (first in asks) {
            // Those waiting together are one ask: asking for all covers the rest.
            val waiting = HashSet<Ask>().apply {
                add(first)
                while (true) add(asks.tryReceive().getOrNull() ?: break)
            }
            if (Ask.All in waiting) {
                readAll()
                continue
            }
            if (Ask.New in waiting) read(shown.filter { it !in fresh })
            if (Ask.Soon in waiting && !soonQueued) {
                val wait = lastAsked + debounceMs - now()
                if (wait > 0) {
                    // Every seen event of the burst is this one ask.
                    soonQueued = true
                    launch {
                        delay(wait)
                        soonQueued = false
                        asks.trySend(Ask.All)
                    }
                } else readAll()
            }
        }
    }

    /** Asks for every message on screen; those off screen are asked again when they come back. */
    private suspend fun readAll() {
        fresh = emptySet()
        read(shown)
    }

    private suspend fun read(ids: List<String>) {
        val epoch = epochState.value
        // Nothing on screen still asks for the policy alone after a change, so a stale one never stands.
        if (ids.isEmpty() && epoch == confirmed) return
        lastAsked = now()
        try {
            for (chunk in if (ids.isEmpty()) listOf(emptyList()) else ids.chunked(MOST)) {
                val query = if (chunk.isEmpty()) "" else "?messageIds=${chunk.joinToString(",") { ConversationApi.escape(it) }}"
                val answer = call("GET", "$path/receipts$query", null)
                // Asked before a change: the ask for all that follows it says what holds.
                if (epochState.value != epoch) return
                ReceiptPolicy.parse(answer["receipts"])?.let { policyState.value = it }
                val read = answer["messages"].arr.orEmpty().mapNotNull { m ->
                    val o = m.obj ?: return@mapNotNull null
                    val id = o["messageId"].str ?: return@mapNotNull null
                    id to (ReceiptState.of(o["state"].str) ?: ReceiptState.Sent)
                }.toMap()
                // One left out of the answer isn't the reader's to ask about: it reads sent.
                statesState.update { it + chunk.associateWith { id -> read[id] ?: ReceiptState.Sent } }
                fresh = fresh + chunk
            }
            confirmed = epoch
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            // After a change nothing held is shown, it may have been taken back: one tick and no
            // Info until an answer comes. Otherwise kept as they were; the next event asks again.
            if (epochState.value != confirmed) {
                statesState.value = emptyMap()
                policyState.value = null
            }
        }
    }

    /**
     * Who read [messageId], asked each time it is opened; null where [epoch] moved meanwhile (ask
     * again), throws where the server refuses.
     */
    suspend fun reads(messageId: String): MessageReads? {
        val epoch = epochState.value
        val answer = call("GET", "$path/messages/${ConversationApi.escape(messageId)}/reads", null)
        val reads = MessageReads.parse(answer) ?: throw IllegalStateException("No reads")
        if (epochState.value != epoch) return null
        reads.policy?.let { policyState.value = it }
        statesState.update { it + (messageId to reads.state) }
        return reads
    }

    /** The receipts as they apply here, asked naming no message (a settings page's switch); kept as it was where the server refuses. */
    suspend fun askPolicy() {
        val epoch = epochState.value
        try {
            val policy = ReceiptPolicy.parse(call("GET", "$path/receipts", null)["receipts"])
            if (epochState.value == epoch) policy?.let { policyState.value = it }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
        }
    }

    /**
     * Turns the conversation's receipts on or off ([ReceiptPolicy.canChange]), shown at once and put
     * back where the server refuses (then thrown); every state is asked again.
     */
    suspend fun setEnabled(enabled: Boolean) {
        val before = policyState.value
        invalidate()
        before?.let { policyState.value = it.copy(conversation = enabled) }
        val body = JsonObject(mapOf("enabled" to JsonPrimitive(enabled), "mutationId" to JsonPrimitive(com.slopus.happy.agent.AgentClient.newId())))
        try {
            ReceiptPolicy.parse(call("PUT", "$path/receipts", body)["receipts"])?.let { policyState.value = it }
        } catch (e: Exception) {
            if (policyState.value?.conversation == enabled) policyState.value = before
            invalidate()
            asks.trySend(Ask.All)
            throw e
        }
        asks.trySend(Ask.All)
    }

    companion object {
        const val UPDATED = "receipts.updated"
        const val RESET = "receipts.reset"
        val SEEN = setOf("conversation.seen", "messaging.seen.updated")
        const val DEBOUNCE_MS = 2_000L
        const val MOST = 100

        /** The user setting that says whether the person shares their reads (§5.4). */
        const val SEND_SETTING = "receipts.send"
    }
}

/** What a transcript draws of the receipts: each own message's [states], and whether they're on here at all ([enabled]). */
@Immutable
data class ReceiptsShown(val states: Map<String, ReceiptState>, val enabled: Boolean)

/**
 * [rows] with each of the reader's own committed messages wearing its [states] entry (sent where it
 * has none), so its bubble draws one tick or two ([ConversationRow.User.receipt]); as they were
 * where receipts aren't kept ([states] null).
 */
fun withReceipts(rows: List<ConversationRow>, states: Map<String, ReceiptState>?, enabled: Boolean): List<ConversationRow> {
    states ?: return rows
    return rows.map { row ->
        if (row !is ConversationRow.User || !ownCommitted(row)) row
        else {
            val state = if (enabled) states[row.messageId] ?: ReceiptState.Sent else ReceiptState.Sent
            if (row.receipt == state) row else row.copy(receipt = state)
        }
    }
}

/** The reader's own message the server holds: theirs, and neither on its way nor refused. */
fun ownCommitted(row: ConversationRow.User): Boolean =
    row.person?.own != false && (row.delivery == Delivery.Sent || row.delivery == Delivery.Pending)
