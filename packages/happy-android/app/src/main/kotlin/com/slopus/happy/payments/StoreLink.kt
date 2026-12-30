package com.slopus.happy.payments

import android.content.SharedPreferences
import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.CreditServer
import com.slopus.happy.agent.StoreSubscription
import com.slopus.happy.agent.StoreSubscriptions
import com.slopus.happy.agent.StoreSubscriptionsBackend
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerAccess
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * The Happy account a Play subscription is linked to: [key] tells accounts
 * apart, [connections] are its Happy Cloud servers signed in on this phone,
 * the open one first. Only one of them is ever asked to link.
 */
@Immutable
data class LinkAccount(val key: String, val connections: List<String>) {
    companion object {
        /**
         * The account now: the open Happy Cloud server's; with something
         * else open (a paired computer, a Happy CLI account), the only one
         * signed in, and none where there are several, as nothing says
         * whose the subscription is. Self-hosted servers, paired computers
         * and servers that don't let their member in never count.
         */
        fun of(accounts: List<AgentConnection>, open: String?, base: String? = HappyCloud.base): LinkAccount? {
            val cloud = accounts.filter { HappyCloud.isServer(it.server, base) }
            val usable = cloud.filter { !it.signInRequired && !it.profileRequired && !it.revoked && it.access == ServerAccess.Active && key(it) != null }
            val opened = cloud.firstOrNull { it.id == open }
            // An open server that hasn't said whose it is waits: another account is never used in its place.
            val key = (if (opened != null) key(opened) else usable.map(::key).distinct().singleOrNull()) ?: return null
            val own = usable.filter { key(it) == key }.sortedByDescending { it.id == open }
            return if (own.isEmpty()) null else LinkAccount(key, own.map { it.id })
        }

        /** The directory's account; a connection without one (a computer's code signed it in) is its member's on that server. */
        private fun key(connection: AgentConnection): String? =
            connection.membership?.let { "${it.deployment}\n${it.accountId}" } ?: connection.userId?.let { "${connection.server}\n$it" }
    }
}

/**
 * Links the Play subscription to the Happy account signed in, so that its
 * monthly credits reach one of the account's servers. A separate owner
 * beside [Subscription]: it only reads purchases ([SubscriptionStore.owned]
 * and [SubscriptionStore.updates]), never buys, acknowledges or restores,
 * tells RevenueCat nothing, and whatever fails here changes nothing there.
 * Voice's `pro` doesn't depend on it.
 *
 * At launch, foreground, sign-in, after a purchase and after Restore: the
 * store is read, and a paid purchase this account hasn't sent yet goes once
 * to one of its Happy Cloud servers, if that server's health, read then,
 * says it takes them. With nothing unsent there is no request. Without the
 * capability nothing is sent or shown, and the next of those moments asks
 * again; so do a 503 and no network. There is no timer and no retry of its
 * own. Support Happy's page only reads how the subscription stands ([look]).
 *
 * What became of a purchase is kept per account ([Record]) under one hash
 * of both ([mark]): neither the token nor the account is written down. Play
 * keeps a token through renewals, which the server follows by itself; a new
 * purchase has a new token, and is sent. The token is a secret: it goes in
 * the request's body and nowhere else, and no failure here is logged,
 * counted or shown.
 *
 * Without a [store] (no key, or the preview app, which grants `pro` itself)
 * nothing is read, asked or sent.
 */
class StoreLink(
    private val scope: CoroutineScope,
    private val store: SubscriptionStore?,
    private val account: StateFlow<LinkAccount?>,
    private val foreground: StateFlow<Boolean>,
    /** A signed-in Happy Cloud server's routes, by connection id; null for any other. */
    private val backend: (connectionId: String) -> StoreSubscriptionsBackend?,
    private val preferences: SharedPreferences,
) {
    /** What there is to say of the subscription in the open account (Support Happy's page). */
    @Immutable
    sealed interface State {
        data object None : State

        /** Another Happy account has this phone's subscription. */
        data object Elsewhere : State

        /** The server confirmed it, and its credits go to one of [servers], or wait for one. */
        data class Linked(val subscription: StoreSubscription, val servers: List<CreditServer>) : State {
            /** The server that gets the credits; null while one has to be chosen. */
            val server: CreditServer? get() = servers.takeUnless { subscription.needsServer }?.firstOrNull { it.id == subscription.serverId }

            /** Paid months are waiting for a server, whatever the status; otherwise only a subscription that goes on is promised credits. */
            internal val said: Boolean
                get() = if (subscription.needsServer) {
                    servers.isNotEmpty()
                } else {
                    server != null && (subscription.status == StoreSubscription.Status.Active || subscription.status == StoreSubscription.Status.Grace)
                }
        }
    }

    /** The picker that is up: which of [servers] gets [subscription]'s credits. */
    @Immutable
    data class Choosing(val subscription: StoreSubscription, val servers: List<CreditServer>, val saving: Boolean = false, val failed: Boolean = false)

    /** What became of one purchase for one account; none kept: not sent yet. */
    private enum class Record(val word: String) { Linked("linked"), Elsewhere("elsewhere"), Refused("refused") }

    private class Of<T>(val account: String, val value: T)

    private val asked = Channel<Unit>(Channel.CONFLATED)
    /** What the next pass does: send what is unsent, read how the subscription stands, or both. */
    private val sends = AtomicBoolean()
    private val looks = AtomicBoolean()
    /** Paid purchases the store told of, until they are settled: its list may not have them yet. */
    private val told = MutableStateFlow<List<StorePurchase>>(emptyList())
    /** Counts servers chosen: an answer asked for before one is older than it. */
    private val choices = AtomicLong()

    /** What the servers said in this run, by account: an answer stays with the account that asked. */
    private val found = MutableStateFlow<Map<String, State>>(emptyMap())
    /** The accounts whose purchase was just linked with no server for its credits, until the picker has opened for it. */
    private val questions = MutableStateFlow<Set<String>>(emptySet())
    private val picker = MutableStateFlow<Of<Choosing>?>(null)

    val state: StateFlow<State> = combine(found, account) { found, account -> found[account?.key] ?: State.None }
        .stateIn(scope, SharingStarted.Eagerly, State.None)

    /** The picker, while one is up for the account signed in. */
    val choosing: StateFlow<Choosing?> = combine(picker, account) { picker, account -> picker?.takeIf { it.account == account?.key }?.value }
        .stateIn(scope, SharingStarted.Eagerly, null)

    /** The picker has yet to open by itself for the account signed in: [ask] once nothing else is on screen. */
    val asks: StateFlow<Boolean> = combine(questions, found, account) { questions, found, account ->
        account != null && account.key in questions && (found[account.key] as? State.Linked)?.subscription?.needsServer == true
    }.stateIn(scope, SharingStarted.Eagerly, false)

    init {
        if (store != null) {
            // Listening before anything can be bought.
            scope.launch(start = CoroutineStart.UNDISPATCHED) {
                store.updates.collect { update ->
                    val paid = (update as? StoreUpdate.Purchases)?.purchases.orEmpty().filter { it.purchased }
                    if (paid.isEmpty()) return@collect
                    told.update { known -> known.filter { old -> paid.none { it.token == old.token } } + paid }
                    send()
                }
            }
            scope.launch {
                // Launch, foreground, another account, and signing in to one more server; not a move between an account's servers.
                var before: LinkAccount? = null
                combine(account, foreground) { account, front -> account.takeIf { front } }.collect { now ->
                    if (now != null && (before?.key != now.key || before?.connections?.containsAll(now.connections) != true)) send()
                    before = now
                }
            }
            scope.launch {
                // A picker left behind with its account doesn't come back with it.
                account.collect { now -> picker.update { up -> up?.takeIf { it.account == now?.key } } }
            }
            scope.launch {
                for (ask in asked) {
                    try {
                        pass(store, send = sends.getAndSet(false), look = looks.getAndSet(false))
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        // Waits for the next launch, foreground, sign-in, purchase or Restore.
                    }
                }
            }
        }
    }

    private fun send() {
        sends.set(true)
        asked.trySend(Unit)
    }

    /** Restore ran: what the store holds may be new to this account. */
    fun restored() = send()

    /** Support Happy's page shows: how the subscription stands is read again. Sends nothing. */
    fun look() {
        looks.set(true)
        asked.trySend(Unit)
    }

    private suspend fun pass(store: SubscriptionStore, send: Boolean, look: Boolean) {
        val account = account.value ?: return
        if (!foreground.value) return
        val held = store.owned().orEmpty().filter { it.purchased }
        val purchases = held + told.value.filter { known -> held.none { it.token == known.token } }
        val unsent = if (send) purchases.filter { record(account, it) == null && it.products.isNotEmpty() } else emptyList()
        if (!look && unsent.isEmpty()) return
        val choice = choices.get()
        val (takes, backend) = reach(account) { it.takesGoogle() to it } ?: return
        if (!takes) return show(account, State.None)
        var linked: State.Linked? = null
        for (purchase in unsent) {
            // Another account was opened meanwhile: nothing of this one's is sent any more.
            if (this.account.value?.key != account.key) return
            val record = try {
                val now = said(backend.linkGoogle(purchase.token, purchase.products.first()))
                if (now != null && choice == choices.get()) {
                    linked = now
                    show(account, now)
                    if (now.subscription.needsServer) questions.update { it + account.key }
                }
                Record.Linked
            } catch (e: AgentApiException) {
                when (e.status) {
                    409 -> Record.Elsewhere
                    422 -> Record.Refused
                    else -> throw e
                }
            }
            preferences.edit().putString(mark(account, purchase), record.word).apply()
            told.update { known -> known.filter { it.token != purchase.token } }
        }
        if (linked != null) return
        val listed = if (look) said(backend.list()) else null
        if (choice != choices.get()) return
        when {
            listed != null -> show(account, listed)
            purchases.any { record(account, it) == Record.Elsewhere } -> show(account, State.Elsewhere)
            look -> show(account, State.None)
        }
    }

    /** The Play subscription [answer] has something to say of. */
    private fun said(answer: StoreSubscriptions): State.Linked? =
        answer.subscriptions.filter { it.google }.map { State.Linked(it, answer.servers) }.filter { it.said }.maxByOrNull { it.subscription.paidThrough }

    /**
     * The first of [account]'s servers that answers [ask]. One this phone is
     * signed out of, or that keeps its member out, leaves it to the next;
     * one that isn't reached ends it, as the next would hang too. Null: none.
     */
    private suspend fun <T : Any> reach(account: LinkAccount, ask: suspend (StoreSubscriptionsBackend) -> T): T? {
        for (id in account.connections) {
            val server = backend(id) ?: continue
            try {
                return ask(server)
            } catch (e: AgentConnectionException) {
                if (e.reason == AgentConnectionException.Reason.Unavailable) return null
            } catch (e: AgentApiException) {
                if (e.status != 401 && e.status != 403) throw e
            }
        }
        return null
    }

    private fun show(account: LinkAccount, state: State) {
        found.update { it + (account.key to state) }
    }

    /**
     * Opens the picker by itself for a purchase just linked, at most once
     * per account and purchase: whatever becomes of it, only Support
     * Happy's page opens it again.
     */
    fun ask() {
        if (asks.value) chooseServer()
    }

    /** Support Happy's Choose Server or Change Server. */
    fun chooseServer() {
        val key = account.value?.key ?: return
        val linked = found.value[key] as? State.Linked ?: return
        questions.update { it - key }
        picker.value = Of(key, Choosing(linked.subscription, linked.servers))
    }

    /** The picker closed with nothing saved. */
    fun dismissChoice() {
        picker.value = null
    }

    /** [serverId] gets the credits from now on. The picker closes once the server says so, and says it when it couldn't. */
    fun choose(serverId: String) {
        val shown = picker.value ?: return
        val account = account.value?.takeIf { it.key == shown.account } ?: return
        if (shown.value.saving) return
        val id = shown.value.subscription.id
        val saving = Of(shown.account, shown.value.copy(saving = true, failed = false))
        if (!picker.compareAndSet(shown, saving)) return
        scope.launch {
            val answer = try {
                reach(account) { it.choose(id, serverId) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // A server the account has left since: the page lists what there is now.
                if (e is AgentApiException && e.status == 404) look()
                null
            }
            val subscription = answer?.subscriptions?.firstOrNull { it.id == id }
            if (subscription == null) {
                picker.compareAndSet(saving, Of(shown.account, shown.value.copy(saving = false, failed = true)))
                return@launch
            }
            choices.incrementAndGet()
            show(account, State.Linked(subscription, answer.servers).takeIf { it.said } ?: State.None)
            picker.compareAndSet(saving, null)
        }
    }

    private fun record(account: LinkAccount, purchase: StorePurchase): Record? =
        preferences.getString(mark(account, purchase), null)?.let { word -> Record.entries.firstOrNull { it.word == word } }

    private fun mark(account: LinkAccount, purchase: StorePurchase): String =
        MessageDigest.getInstance("SHA-256").digest("${account.key}\n${purchase.token}".toByteArray()).joinToString("") { "%02x".format(it) }

    companion object {
        const val PREFS_NAME = "store-link"
    }
}
