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
import kotlinx.coroutines.flow.distinctUntilChanged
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
 * At launch, foreground, sign-in, after a purchase and after Restore, a
 * paid purchase this account hasn't sent yet goes once to one of its Happy
 * Cloud servers, if that server's health says it takes them. Otherwise
 * nothing is sent or shown, and the next of those moments asks again; so do
 * a 503 and no network. There is no timer and no retry of its own.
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

        /** The server confirmed it. */
        data class Linked(val subscription: StoreSubscription, val servers: List<CreditServer>) : State {
            /** The server that gets the credits; null while one has to be chosen. */
            val server: CreditServer? get() = servers.takeUnless { subscription.needsServer }?.firstOrNull { it.id == subscription.serverId }
        }
    }

    /** The picker that is up: which of [servers] gets [subscription]'s credits. */
    @Immutable
    data class Choosing(val subscription: StoreSubscription, val servers: List<CreditServer>, val saving: String? = null, val failed: Boolean = false)

    /** What became of one purchase for one account; none kept: not sent yet. */
    private enum class Record(val word: String) {
        Linked("linked"),

        /** Linked, and the person hasn't been asked which server gets the credits. */
        Asks("asks"),
        Elsewhere("elsewhere"),
        Refused("refused"),
    }

    private class Of<T>(val account: String, val value: T)

    private val asked = Channel<Unit>(Channel.CONFLATED)
    private val looks = AtomicBoolean()
    /** Paid purchases the store told of, until they are settled: its list may not have them yet. */
    private val told = MutableStateFlow<List<StorePurchase>>(emptyList())
    /** Counts servers chosen: a list read before one is older than it. */
    private val choices = AtomicLong()
    /** The marks whose question the picker answers. */
    @Volatile private var asks: Of<Set<String>> = Of("", emptySet())

    private val found = MutableStateFlow<Of<State>?>(null)
    private val picker = MutableStateFlow<Of<Choosing>?>(null)

    val state: StateFlow<State> = combine(found, account) { found, account -> found?.takeIf { it.account == account?.key }?.value ?: State.None }
        .stateIn(scope, SharingStarted.Eagerly, State.None)

    /** The picker, while one is up for the account signed in. */
    val choosing: StateFlow<Choosing?> = combine(picker, account) { picker, account -> picker?.takeIf { it.account == account?.key }?.value }
        .stateIn(scope, SharingStarted.Eagerly, null)

    init {
        if (store != null) {
            // Listening before anything can be bought.
            scope.launch(start = CoroutineStart.UNDISPATCHED) {
                store.updates.collect { update ->
                    val paid = (update as? StoreUpdate.Purchases)?.purchases.orEmpty().filter { it.purchased }
                    if (paid.isEmpty()) return@collect
                    told.update { known -> known.filter { old -> paid.none { it.token == old.token } } + paid }
                    asked.trySend(Unit)
                }
            }
            scope.launch {
                // Launch, foreground, signing in, and another account or server of it.
                combine(account, foreground) { account, front -> account.takeIf { front } }.distinctUntilChanged()
                    .collect { if (it != null) asked.trySend(Unit) }
            }
            scope.launch {
                for (ask in asked) {
                    try {
                        pass(store, looks.getAndSet(false))
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        // Waits for the next launch, foreground, sign-in or purchase.
                    }
                }
            }
        }
    }

    /** Restore ran: what the store holds may be new to this account. */
    fun restored() {
        asked.trySend(Unit)
    }

    /** Support Happy's page shows: how the subscription stands is read again. */
    fun look() {
        looks.set(true)
        asked.trySend(Unit)
    }

    private suspend fun pass(store: SubscriptionStore, look: Boolean) {
        val account = account.value ?: return
        if (!foreground.value) return
        val held = store.owned().orEmpty().filter { it.purchased }
        val purchases = held + told.value.filter { known -> held.none { it.token == known.token } }
        val unsent = purchases.filter { record(account, it) == null && it.products.isNotEmpty() }
        val due = purchases.any { record(account, it) == Record.Asks } && picker.value?.account != account.key
        if (!look && !due && unsent.isEmpty()) return
        val choice = choices.get()
        val (takes, backend) = reach(account) { it.takesGoogle() to it } ?: return
        if (!takes) return show(account, State.None)
        var answer: StoreSubscriptions? = null
        for (purchase in unsent) {
            // Another account was opened meanwhile: nothing of this one's is sent any more.
            if (this.account.value?.key != account.key) return
            val record = try {
                val confirmed = backend.linkGoogle(purchase.token, purchase.products.first())
                answer = confirmed
                if (confirmed.subscriptions.any { it.needsServer }) Record.Asks else Record.Linked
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
        val links = answer ?: if (look || due) backend.list() else null
        if (choice != choices.get()) return
        val linked = links?.let { said ->
            said.subscriptions.filter { it.google && it.status != StoreSubscription.Status.Ended && it.status != StoreSubscription.Status.Unknown }
                .maxByOrNull { it.paidThrough }?.let { State.Linked(it, said.servers) }
        }
        show(account, linked ?: if (purchases.any { record(account, it) == Record.Elsewhere }) State.Elsewhere else State.None)
        val waiting = purchases.filter { record(account, it) == Record.Asks }.mapTo(HashSet()) { mark(account, it) }
        asks = Of(account.key, waiting)
        if (waiting.isEmpty() || links == null) return
        when {
            // Chosen on another device, or over.
            linked?.subscription?.needsServer != true || linked.servers.isEmpty() -> settle(account.key)
            // One that is up stays as the person has it.
            picker.value?.account != account.key -> choose(account.key, linked)
        }
    }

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
        found.value = Of(account.key, state)
    }

    private fun choose(key: String, linked: State.Linked) {
        picker.value = Of(key, Choosing(linked.subscription, linked.servers))
    }

    /** Support Happy's Choose server or Change server. */
    fun chooseServer() {
        val shown = found.value ?: return
        if (shown.account == account.value?.key) (shown.value as? State.Linked)?.let { choose(shown.account, it) }
    }

    /** The picker closed with nothing chosen: not asked again by itself, and still there on Support Happy's page. */
    fun dismissChoice() {
        val shown = picker.value ?: return
        picker.value = null
        settle(shown.account)
    }

    /** [serverId] gets the credits from now on. The picker closes once the server says so, and says it when it couldn't. */
    fun choose(serverId: String) {
        val shown = picker.value ?: return
        val account = account.value?.takeIf { it.key == shown.account } ?: return
        if (shown.value.saving != null) return
        val id = shown.value.subscription.id
        val saving = Of(shown.account, shown.value.copy(saving = serverId, failed = false))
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
                picker.compareAndSet(saving, Of(shown.account, shown.value.copy(saving = null, failed = true)))
                return@launch
            }
            choices.incrementAndGet()
            show(account, State.Linked(subscription, answer.servers))
            settle(shown.account)
            picker.compareAndSet(saving, null)
        }
    }

    /** The question of [key]'s linked purchases is answered, or was waved away. */
    private fun settle(key: String) {
        val waiting = asks.takeIf { it.account == key }?.value.orEmpty()
        if (waiting.isEmpty()) return
        preferences.edit().apply { waiting.forEach { putString(it, Record.Linked.word) } }.apply()
        asks = Of(key, emptySet())
    }

    private fun record(account: LinkAccount, purchase: StorePurchase): Record? =
        preferences.getString(mark(account, purchase), null)?.let { word -> Record.entries.firstOrNull { it.word == word } }

    private fun mark(account: LinkAccount, purchase: StorePurchase): String =
        MessageDigest.getInstance("SHA-256").digest("${account.key}\n${purchase.token}".toByteArray()).joinToString("") { "%02x".format(it) }

    companion object {
        const val PREFS_NAME = "store-link"
    }
}
