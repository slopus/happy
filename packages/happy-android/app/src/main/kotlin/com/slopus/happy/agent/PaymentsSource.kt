package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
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
    ) : BillingState
}

/**
 * A team's payments as the Billing page reads them (desktop's
 * `happyAgentPaymentsStore`, its reads only): the account and the ledger's
 * newest page, read at once, again on `payments.updated`, each reconnect's
 * `hello` and [refresh] (the page resuming); older pages on [more]. Reads
 * run one at a time; one asked for during another runs once after it. The
 * phone buys nothing and changes nothing.
 */
class PaymentsSource(
    private val backend: PaymentsBackend,
    events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
) {
    private val mutableState = MutableStateFlow<BillingState>(BillingState.Loading)
    val state: StateFlow<BillingState> = mutableState.asStateFlow()

    private val asked = Channel<Unit>(Channel.CONFLATED)

    init {
        // Subscribed before the first read is sent, so a change between the two is read too.
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            events.collect { if (it.type == EVENT || it.type == AgentEvent.HELLO) refresh() }
        }
        scope.launch { for (ask in asked) load() }
        refresh()
    }

    fun refresh() {
        asked.trySend(Unit)
    }

    private suspend fun load() {
        val before = mutableState.value
        mutableState.value = try {
            val account = backend.account()
            val head = backend.ledger(null, LEDGER_PAGE, account.currency)
            // A newer head keeps the older pages already read below it.
            val ready = mutableState.value as? BillingState.Ready
            val known = head.entries.mapTo(HashSet()) { it.id }
            val older = ready?.ledger.orEmpty().filter { it.id !in known }
            val continues = older.isNotEmpty() && head.entries.size == LEDGER_PAGE
            BillingState.Ready(
                account,
                if (continues) head.entries + older else head.entries,
                if (continues) ready?.nextCursor else head.nextCursor,
                ready?.loadingMore == true,
            )
        } catch (e: CancellationException) {
            throw e
        } catch (e: AgentApiException) {
            if (e.status == 403 || e.status == 404) BillingState.Refused
            else before.takeIf { it is BillingState.Ready } ?: BillingState.Failed
        } catch (_: Exception) {
            before.takeIf { it is BillingState.Ready } ?: BillingState.Failed
        }
    }

    /** The next older page of the ledger; a failed read leaves Show older to try again. */
    fun more() {
        val ready = mutableState.value as? BillingState.Ready ?: return
        val cursor = ready.nextCursor ?: return
        if (ready.loadingMore) return
        mutableState.value = ready.copy(loadingMore = true)
        scope.launch {
            try {
                val page = backend.ledger(cursor, LEDGER_PAGE, ready.account.currency)
                mutableState.update { state ->
                    val now = state as? BillingState.Ready ?: return@update state
                    val known = now.ledger.mapTo(HashSet()) { it.id }
                    now.copy(ledger = now.ledger + page.entries.filter { it.id !in known }, nextCursor = page.nextCursor, loadingMore = false)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                mutableState.update { (it as? BillingState.Ready)?.copy(loadingMore = false) ?: it }
            }
        }
    }

    companion object {
        const val EVENT = "payments.updated"
        const val LEDGER_PAGE = 50
    }
}
