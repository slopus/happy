package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** What [CreditTopUp] asks of the server, all of it behind `payments.manage` but the promotion. */
interface CreditBackend {
    suspend fun account(): PaymentsAccount
    /** Payments, once the server has read the card and the open top-ups back from Stripe. */
    suspend fun sync(): PaymentsAccount
    /** The card bonus; null where there is none. */
    suspend fun bonus(): Promotion?
    /** The top-up of [amount] under [key], opened now or before. [PaymentsUnavailable] where the server takes no payments now. */
    suspend fun open(amount: Money, key: String): TopUp.Opened
}

class ClusterCredit(private val client: AgentClient) : CreditBackend {
    override suspend fun account() = ClusterPayments(client).account()
    override suspend fun sync() = CardSetup.sync(client)
    override suspend fun bonus() = Promotion.read(client, Promotion.CARD_BONUS)
    override suspend fun open(amount: Money, key: String) = TopUp.open(client, amount, key)
}

/**
 * One visit to Add credit, opened from a turn that failed because the team's
 * Happy credits ran out: onboarding's top-up without an onboarding gate. A
 * team with no card is offered one first while the card bonus is available.
 *
 * Paid is only what the server says of a top-up opened here: that it holds
 * some credit proves nothing, since a run is refused with a little left too.
 */
class CreditTopUp(
    private val backend: CreditBackend,
    saved: List<String> = emptyList(),
    /** The server added credit, at this moment of its clock (Unix milliseconds). */
    private val onAdded: (at: Long) -> Unit = {},
) {
    enum class Step { Loading, Failed, Refused, Card, Credit }

    @Immutable
    data class State(
        val step: Step = Step.Loading,
        val currency: String = "usd",
        val promotion: Promotion? = null,
        /** The server has the payment: done. */
        val paid: Boolean = false,
        /** Stripe took the payment and the server hasn't heard that it went through. */
        val pending: Boolean = false,
        /** The last top-up ended unpaid: expired, or its payment failed. */
        val ended: Boolean = false,
        /** What the card added here earned, once the server granted it. */
        val bonus: Money? = null,
    )

    private data class Open(val key: String, val amount: Money, val id: String, /** Asked for by its key already: not again for an event, which asking may cause. */ val asked: Boolean = false)

    private val mutableState = MutableStateFlow(State())
    val state: StateFlow<State> = mutableState.asStateFlow()
    private val lock = Mutex()
    private val visit = saved.getOrNull(0) ?: java.util.UUID.randomUUID().toString()
    /** One more after each top-up that ended, whose key would only answer it again. */
    @Volatile private var attempt = saved.getOrNull(1)?.toIntOrNull() ?: 0
    /** The card's step was passed, with a card or without. */
    @Volatile private var pastCard = saved.getOrNull(2) == "true"
    /** The server has a card added here. */
    @Volatile var cardAdded = saved.getOrNull(3) == "true"
        private set
    /** Every top-up opened here and not known to have ended, the latest last: any of them may be the one paid. */
    @Volatile private var open: List<Open> = saved.drop(4).chunked(4).filter { it.size == 4 }
        .mapNotNull { (key, minor, currency, id) -> minor.toLongOrNull()?.let { Open(key, Money(it, currency), id) } }

    /** The visit, for a process that dies while Stripe's page is over the app. */
    fun saved(): List<String> = listOf(visit, attempt.toString(), pastCard.toString(), cardAdded.toString()) +
        open.flatMap { listOf(it.key, it.amount.minor.toString(), it.amount.currency, it.id) }

    /** Reads where the team stands and chooses the first step. */
    suspend fun load() {
        mutableState.update { it.copy(step = Step.Loading) }
        try {
            coroutineScope {
                val bonus = async { backend.bonus() }
                val account = backend.account()
                val promotion = bonus.await()
                val offersCard = !pastCard && account.enabled && !account.hasCard && promotion?.status == Promotion.Status.Available
                mutableState.update { it.copy(step = if (offersCard) Step.Card else Step.Credit, currency = account.currency, promotion = promotion) }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            val refused = e is AgentApiException && (e.status == 401 || e.status == 403)
            mutableState.update { it.copy(step = if (refused) Step.Refused else Step.Failed) }
        }
    }

    /** On to the top-up without a card: Stripe's page takes one. */
    fun skipCard() {
        pastCard = true
        mutableState.update { it.copy(step = Step.Credit) }
    }

    /** On to the top-up once the server has a card. */
    suspend fun checkCard() = lock.withLock {
        if (cardAdded) return@withLock
        val account = backend.sync()
        if (!account.hasCard) return@withLock
        cardAdded = true
        pastCard = true
        if (account.standing.hasCredit) readBonus()
        mutableState.update { it.copy(step = Step.Credit) }
    }

    private suspend fun readBonus() {
        val promotion = backend.bonus()?.takeIf { it.status == Promotion.Status.Claimed } ?: return
        mutableState.update { it.copy(promotion = promotion, bonus = promotion.reward.credit) }
        promotion.claimedAt?.let(onAdded)
    }

    /** Stripe's page paying [amount]; null where that top-up is paid already. */
    suspend fun start(amount: Money): String? = lock.withLock {
        var top = backend.open(amount, key(amount))
        if (top.state == TopUp.State.Ended) {
            open = open.filter { it.key != key(amount) }
            attempt++
            top = backend.open(amount, key(amount))
        }
        if (top.state == TopUp.State.Paid) {
            paid(top)
            return@withLock null
        }
        val url = top.url ?: throw IllegalStateException("no Stripe address")
        open = open.filter { it.key != key(amount) } + Open(key(amount), amount, top.id)
        mutableState.update { it.copy(pending = false, ended = false) }
        url
    }

    /**
     * Asks the server whether a top-up opened here was paid. [said]: Stripe
     * sent the person back saying it was, so one still open is
     * [State.pending]. [event]: nobody asked, only something changed.
     */
    suspend fun check(said: Boolean = false, event: Boolean = false) = lock.withLock {
        if (state.value.paid) return@withLock
        if (open.isEmpty()) {
            if (cardAdded && state.value.bonus == null) readBonus()
            return@withLock
        }
        val waiting = backend.sync().pendingTopUps.mapTo(HashSet()) { it.id }
        for (one in open) {
            if (one.id in waiting || event && one.asked) continue
            // Neither paid nor ended by the list alone: its key says which.
            val top = backend.open(one.amount, one.key)
            when (top.state) {
                TopUp.State.Paid -> return@withLock paid(top)
                TopUp.State.Open -> open = open.map { if (it.key == one.key) it.copy(asked = true) else it }
                TopUp.State.Ended -> {
                    val latest = one.key == open.last().key
                    open = open.filter { it.key != one.key }
                    attempt++
                    if (latest) mutableState.update { it.copy(pending = false, ended = true) }
                }
            }
        }
        if (said && open.isNotEmpty() && !state.value.ended) mutableState.update { it.copy(pending = true) }
    }

    private fun paid(top: TopUp.Opened) {
        onAdded(top.createdAt)
        mutableState.update { it.copy(paid = true, pending = false, ended = false) }
    }

    /** The same for the same amount, so asking again answers the same top-up and page. */
    private fun key(amount: Money) = "$visit-${amount.minor}" + if (attempt == 0) "" else "-$attempt"
}
