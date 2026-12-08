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
import java.util.UUID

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

/** What the page is waiting on: a Stripe page's address, the cap being saved. */
enum class BillingBusy { Setup, TopUp, Portal, Cap }

/** Why the last thing asked didn't go through, in the words the page has for it. */
@Immutable
sealed interface BillingProblem {
    /** `503 payments_unavailable`: the server takes no payments right now. */
    data object Unavailable : BillingProblem
    data object Forbidden : BillingProblem
    /** A top-up outside 500..100000 minor units, or a typed amount that isn't one. */
    data object BadAmount : BillingProblem
    /** Anything else; [said] is the server's message where it gave one. */
    data class Failed(val said: String?) : BillingProblem

    companion object {
        fun of(error: Throwable): BillingProblem = when {
            error is AgentApiException && error.code == PaymentsRefusal.UNAVAILABLE -> Unavailable
            error is AgentApiException && error.status == 403 -> Forbidden
            error is AgentApiException && error.status == 400 -> Failed(error.message?.takeIf(String::isNotBlank))
            error is PaymentsRefusal && error.code == PaymentsRefusal.BAD_AMOUNT -> BadAmount
            else -> Failed(null)
        }
    }
}

/**
 * A team's payments as the Billing page follows them (desktop's
 * `happyAgentPaymentsStore`): the account and the ledger's newest page, read
 * at once, again on `payments.updated` and each reconnect's `hello`, after
 * every change and on [sync] (back from Stripe); older pages on [more].
 * Reads run one at a time; one asked for during another runs once after it.
 * Stripe's pages are opened through [open], never in the app.
 */
class PaymentsSource(
    private val backend: PaymentsBackend,
    events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
) {
    private val mutableState = MutableStateFlow<BillingState>(BillingState.Loading)
    val state: StateFlow<BillingState> = mutableState.asStateFlow()

    private val mutableBusy = MutableStateFlow<BillingBusy?>(null)
    val busy: StateFlow<BillingBusy?> = mutableBusy.asStateFlow()

    private val mutableProblem = MutableStateFlow<BillingProblem?>(null)
    val problem: StateFlow<BillingProblem?> = mutableProblem.asStateFlow()

    /** The last Stripe page the reader was sent to, while they may still be on it. */
    private val mutableOpened = MutableStateFlow<PaymentsRedirect?>(null)
    val opened: StateFlow<PaymentsRedirect?> = mutableOpened.asStateFlow()

    private val asked = Channel<Unit>(Channel.CONFLATED)

    /** One key for every attempt at the same top-up, until one opens Stripe. */
    private var topUpKey: Pair<Long, String>? = null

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

    /** Back from Stripe: the server reads Stripe again, then the page is read. A server without payments refuses it, and that's fine. */
    fun sync() {
        scope.launch {
            try {
                backend.sync()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
            }
            refresh()
        }
    }

    fun dismissProblem() {
        mutableProblem.value = null
    }

    /** Buys [minor] units of credit through Stripe Checkout; a card on file is never needed. */
    fun topUp(minor: Long?, open: (String) -> Unit) {
        val account = (mutableState.value as? BillingState.Ready)?.account ?: return
        if (minor == null || minor < TOP_UP_MIN || minor > TOP_UP_MAX) {
            mutableProblem.value = BillingProblem.BadAmount
            return
        }
        val key = topUpKey?.takeIf { it.first == minor }?.second ?: UUID.randomUUID().toString().also { topUpKey = minor to it }
        redirect(BillingBusy.TopUp, PaymentsRedirect.TopUp, open, done = { topUpKey = null }) {
            backend.topUp(Money(minor, account.currency), key)
        }
    }

    /** Saves a card through Stripe Checkout (optional: credit is bought without one). */
    fun setup(open: (String) -> Unit) = redirect(BillingBusy.Setup, PaymentsRedirect.Setup, open) { backend.setup() }

    /** Stripe's Customer Portal: change or remove the card, invoices and receipts. */
    fun portal(open: (String) -> Unit) = redirect(BillingBusy.Portal, PaymentsRedirect.Portal, open) { backend.portal() }

    private fun redirect(busy: BillingBusy, kind: PaymentsRedirect, open: (String) -> Unit, done: () -> Unit = {}, ask: suspend () -> String) {
        if (mutableState.value !is BillingState.Ready || mutableBusy.value != null) return
        mutableBusy.value = busy
        mutableProblem.value = null
        scope.launch {
            try {
                val url = ask()
                done()
                open(url)
                mutableOpened.value = kind
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                mutableProblem.value = BillingProblem.of(e)
            } finally {
                mutableBusy.value = null
            }
        }
    }

    /** Saves [typed] as the monthly cap, in major units; blank removes it. False, with nothing sent, when it isn't an amount. */
    fun saveCap(typed: String): Boolean {
        val account = (mutableState.value as? BillingState.Ready)?.account ?: return false
        if (mutableBusy.value != null) return false
        val text = typed.trim()
        val minor = if (text.isEmpty()) null else Money.parse(text, account.currency) ?: run {
            mutableProblem.value = BillingProblem.BadAmount
            return false
        }
        mutableBusy.value = BillingBusy.Cap
        mutableProblem.value = null
        scope.launch {
            try {
                val saved = backend.cap(minor?.let { Money(it, account.currency) })
                mutableState.update { (it as? BillingState.Ready)?.copy(account = saved) ?: it }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                mutableProblem.value = BillingProblem.of(e)
            } finally {
                mutableBusy.value = null
                refresh()
            }
        }
        return true
    }

    /** The next older page of the ledger. */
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
            } catch (e: Exception) {
                mutableProblem.value = BillingProblem.of(e)
                mutableState.update { (it as? BillingState.Ready)?.copy(loadingMore = false) ?: it }
            }
        }
    }

    companion object {
        const val EVENT = "payments.updated"
        /** Top-ups the server takes, in minor units. */
        const val TOP_UP_MIN = 500L
        const val TOP_UP_MAX = 100_000L
        const val LEDGER_PAGE = 50
        /** Desktop's presets, in major units. */
        val PRESETS = listOf(10L, 25L, 50L, 100L)
    }
}
