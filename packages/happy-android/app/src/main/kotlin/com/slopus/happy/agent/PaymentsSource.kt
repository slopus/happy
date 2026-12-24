package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import com.slopus.happy.connection.AgentConnectionException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** What the Billing page shows. */
@Immutable
sealed interface BillingState {
    /** Before the first answer, so "nothing yet" is never said early. */
    data object Loading : BillingState

    /** The first read failed; a later one that works replaces it. */
    data object Failed : BillingState

    /** The server refused (no `payments.manage` any more, or no payments at all): nothing to show. */
    data object Refused : BillingState

    @Immutable
    data class Ready(
        val account: PaymentsAccount,
        val ledger: List<LedgerEntry>,
        /** Where the next older page starts; null when there is none. */
        val nextCursor: String?,
        val loadingMore: Boolean = false,
        val subscriptions: SubscriptionList = SubscriptionList.Unsupported,
        val refreshing: Boolean = false,
        val pending: SubscriptionChange? = null,
        val feedback: SubscriptionFeedback? = null,
    ) : BillingState {
        val busy: Boolean get() = refreshing || loadingMore || pending != null

        fun subscription(id: String): ServerSubscription? =
            (subscriptions as? SubscriptionList.Available)?.rows?.find { it.id == id }
    }
}

/** A failure to read subscriptions must not hide credit and ledger, or leave stale actions available. */
@Immutable
sealed interface SubscriptionList {
    data object Unsupported : SubscriptionList
    data object Failed : SubscriptionList
    @Immutable data class Available(val rows: List<ServerSubscription>) : SubscriptionList
}

@Immutable
data class SubscriptionFeedback(val id: String, val result: Result, val version: Long? = null) {
    enum class Result { Changed, Failed, RetryRequested }
}

/** Scope both reads and writes to the open connection, including already pushed pages. */
class BillingAccess(
    private val connectionId: String,
    private val openId: StateFlow<String?>,
    private val permissions: StateFlow<ServerPermissions>,
) {
    private fun allowed(id: String?, grants: ServerPermissions) = id == connectionId && grants.allows(Permission.PAYMENTS_MANAGE)
    val allowed: Boolean get() = allowed(openId.value, permissions.value)
    val changes = combine(openId, permissions, ::allowed).distinctUntilChanged()
}

/**
 * Billing and its detail share one reader for their lifetime on the stack. Reads
 * are conflated. A confirmed change is claimed once, never replayed, and followed
 * by a read even if the response was lost. Switching accounts or losing access
 * cancels the reader, forgets the page and discards any unsubmitted change.
 */
class PaymentsSource(
    private val backend: PaymentsBackend,
    events: SharedFlow<AgentEvent>,
    scope: CoroutineScope,
    private val access: BillingAccess,
) {
    private val mutableState = MutableStateFlow<BillingState>(BillingState.Loading)
    val state: StateFlow<BillingState> = mutableState.asStateFlow()
    private val asked = Channel<Unit>(Channel.CONFLATED)

    init {
        // Subscribed before the first read is sent, so a change between the two is read too.
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            events.collect { if (it.type == EVENT || it.type == AgentEvent.HELLO) refresh() }
        }
        scope.launch {
            access.changes.collectLatest { allowed ->
                mutableState.value = if (allowed) BillingState.Loading else BillingState.Refused
                if (!allowed) return@collectLatest
                refresh()
                for (ask in asked) {
                    if (!access.allowed) continue
                    // A refresh can arrive while another read is finishing. Mark the next read busy too.
                    val ready = mutableState.getAndUpdate {
                        if (it is BillingState.Ready && !it.busy) it.copy(refreshing = true) else it
                    } as? BillingState.Ready
                    val next = try {
                        if (ready?.loadingMore == true) {
                            if (ready.refreshing) asked.trySend(Unit)
                            older(ready)
                        } else load(ready)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        when {
                            e.refused() || (e is AgentApiException && e.status == 404) -> BillingState.Refused
                            ready?.loadingMore == true -> ready.copy(loadingMore = false)
                            ready != null -> ready.copy(
                                subscriptions = if (ready.subscriptions == SubscriptionList.Unsupported) SubscriptionList.Unsupported else SubscriptionList.Failed,
                                refreshing = false, pending = null,
                            )
                            else -> BillingState.Failed
                        }
                    }
                    currentCoroutineContext().ensureActive()
                    if (access.allowed) mutableState.value = next
                }
            }
        }
    }

    fun refresh() {
        mutableState.update { if (it is BillingState.Ready) it.copy(refreshing = true) else it }
        asked.trySend(Unit)
    }

    /** A confirmation is valid only for the exact same row, quote, access and generation. */
    fun change(change: SubscriptionChange) {
        val ready = mutableState.value as? BillingState.Ready ?: return
        val row = change.subscription
        if (ready.busy || !access.allowed || !row.allows(change.action) || ready.subscription(row.id) != row) return
        if (mutableState.compareAndSet(ready, ready.copy(pending = change, feedback = null))) asked.trySend(Unit)
    }

    private suspend fun load(before: BillingState.Ready?): BillingState.Ready {
        val feedback = if (before?.pending != null) submit(before.pending) else before?.feedback
        val account = backend.account()
        val head = backend.ledger(null, LEDGER_PAGE, account.currency)
        val subscriptions = try {
            backend.subscriptions()?.let(SubscriptionList::Available) ?: SubscriptionList.Unsupported
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e.refused()) throw e
            SubscriptionList.Failed
        }
        // A newer head keeps the older pages already read below it.
        val known = head.entries.mapTo(HashSet()) { it.id }
        val older = before?.ledger.orEmpty().filter { it.id !in known }
        val continues = older.isNotEmpty() && head.entries.size == LEDGER_PAGE
        return BillingState.Ready(
            account,
            if (continues) head.entries + older else head.entries,
            if (continues) before?.nextCursor else head.nextCursor,
            subscriptions = subscriptions,
            feedback = feedback?.takeIf { message ->
                val row = (subscriptions as? SubscriptionList.Available)?.rows?.find { it.id == message.id }
                row != null && (message.version == null || message.version == row.version)
            },
        )
    }

    private suspend fun submit(change: SubscriptionChange): SubscriptionFeedback? {
        val result = try {
            val updated = backend.change(change)
            if (change.action != ServerSubscription.Action.Retry || !updated.inGrace) return null
            return SubscriptionFeedback(updated.id, SubscriptionFeedback.Result.RetryRequested, updated.version)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (e.refused()) throw e
            if (e is AgentApiException && (e.status == 404 || e.status == 409)) SubscriptionFeedback.Result.Changed
            else SubscriptionFeedback.Result.Failed
        }
        return SubscriptionFeedback(change.subscription.id, result)
    }

    /** The next older page of the ledger; a failed read leaves Show older to try again. */
    fun more() {
        val ready = mutableState.value as? BillingState.Ready ?: return
        if (ready.nextCursor == null || ready.busy || !access.allowed) return
        if (mutableState.compareAndSet(ready, ready.copy(loadingMore = true))) asked.trySend(Unit)
    }

    private suspend fun older(ready: BillingState.Ready): BillingState.Ready {
        val page = backend.ledger(ready.nextCursor, LEDGER_PAGE, ready.account.currency)
        val known = ready.ledger.mapTo(HashSet()) { it.id }
        return ready.copy(ledger = ready.ledger + page.entries.filter { it.id !in known }, nextCursor = page.nextCursor, loadingMore = false)
    }

    private fun Exception.refused() = when (this) {
        is AgentApiException -> status == 401 || status == 403
        is AgentConnectionException -> reason != AgentConnectionException.Reason.Unavailable && reason != AgentConnectionException.Reason.InvalidResponse
        else -> false
    }

    companion object {
        const val EVENT = "payments.updated"
        const val LEDGER_PAGE = 50
    }
}
