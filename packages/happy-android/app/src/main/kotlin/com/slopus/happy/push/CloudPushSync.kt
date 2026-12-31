package com.slopus.happy.push

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Foreground/native-token/network triggers; never requests OS permission.
 * The one timer is a farewell's: while a forgotten pairing's daemon has not
 * answered, it is asked again, further and further apart.
 */
class CloudPushSync(
    private val accounts: StateFlow<List<CloudPushAccount>>,
    private val foreground: StateFlow<Boolean>,
    private val networkReturns: Flow<Unit>,
    private val registrations: CloudPushRegistrations,
    private val api: (CloudPushAccount) -> CloudPushApi?,
    private val deviceTokens: DevicePushTokenSource,
    private val exchange: suspend (String) -> HappyPushToken,
    private val notificationsAllowed: () -> Boolean,
    private val appId: String,
    private val locale: () -> String,
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
    /** Each registration the server took: onboarding's notifications gate is done by it. */
    private val registered: (CloudPushAccount) -> Unit = {},
    /** A forgotten pairing's own way to its daemon, made for one farewell; none means farewells stay queued. */
    private val farewell: ((CloudPushFarewellRoute) -> CloudPushFarewellLink)? = null,
    private val status: (() -> CloudPushStatus)? = null,
) {
    // Only reuse a registration confirmed for these exact inputs in this process. The ledger
    // survives upgrades, but contains neither the relay capability nor the current sign-in.
    private val accepted = java.util.concurrent.ConcurrentHashMap<CloudPushAccount, CloudPushRenewal>()
    private data class Trigger(val sequence: Long, val native: Boolean = false)
    private val revision = MutableStateFlow(Trigger(0))
    private val farewells = MutableStateFlow(0L)
    private var handledNative = -1L
    private var work: Job? = null
    @Volatile private var nativeToken: String? = null
    @Volatile private var wrapper: HappyPushToken? = null
    @Volatile private var wrapped: String? = null

    /** What a registration is sent with now: the relay capability for this device's token, exchanged once per token. Null without one. */
    suspend fun renewal(): CloudPushRenewal? = try {
        deviceTokens.token()?.let { native ->
            if (native != nativeToken || wrapper == null) {
                val exchanged = exchange(native)
                wrapper = exchanged
                wrapped = exchanged.value
                nativeToken = native
            }
            wrapped?.let { CloudPushRenewal(it, appId, locale()) }
        }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    /** Call after cold start. Repeated calls keep one set of collectors. */
    @Synchronized fun start(scope: CoroutineScope) {
        if (work?.isActive == true) return
        work = scope.launch(dispatcher) {
            coroutineScope {
                launch {
                    networkReturns.collect {
                        for (account in accounts.value) client(account)?.let { client -> attempt { registrations.cleanup(account, client, ::renewal) } }
                        retire()
                        refresh()
                    }
                }
                launch {
                    // What a forgotten pairing still owes its daemon: asked at the start, when the app or the network
                    // comes back and when a connection is forgotten, then after 2, 4, 8 … seconds, at most five minutes.
                    combine(farewells, foreground) { _, _ -> }.collectLatest {
                        var wait = FAREWELL_FIRST_WAIT
                        while (owed()) {
                            delay(wait)
                            wait = (wait * 2).coerceAtMost(FAREWELL_LONGEST_WAIT)
                        }
                    }
                }
                launch {
                    accounts.collect { current ->
                        attempt {
                            for (gone in registrations.accounts().filterNot { it in current }) registrations.remove(gone, null, ::renewal)
                        }
                        // A connection forgotten while its registration was in flight is only queued here.
                        retire()
                    }
                }
                combine(accounts, foreground, revision) { current, front, changed -> Triple(current, front, changed) }
                    .collectLatest { (current, front, trigger) ->
                        val nativeChange = trigger.native && trigger.sequence > handledNative
                        accepted.keys.retainAll(current.toSet())
                        if ((!front && !nativeChange) || current.isEmpty()) return@collectLatest
                        if (nativeChange) {
                            handledNative = trigger.sequence
                            accepted.clear()
                        }
                        // Authenticated cleanup does not depend on OS notification permission.
                        for (account in current) client(account)?.let { client -> attempt { registrations.cleanup(account, client, ::renewal) } }
                        val allowed = notificationsAllowed()
                        val renewal = if (allowed) renewal() else null
                        coroutineScope {
                            for (account in current) client(account)?.let { client ->
                                var id: String? = null
                                if (!allowed) {
                                    accepted.remove(account)
                                    attempt { registrations.remove(account, client, ::renewal) }
                                } else if (renewal != null) {
                                    attempt { id = ensureRegistered(account, client, renewal) }
                                }
                                // Never hold up another login's registration on this optional endpoint.
                                if (status != null) launch { attempt { report(account, id, renewal) } }
                            }
                        }
                    }
            }
        }
    }

    private suspend fun ensureRegistered(account: CloudPushAccount, client: CloudPushApi, renewal: CloudPushRenewal): String? {
        if (accepted[account] == renewal) {
            val previous = registrations.confirmed(account)
            if (previous != null && previous.expiresAt > System.currentTimeMillis() + RENEW_BEFORE) return previous.id
        }
        accepted.remove(account)
        val token = HappyPushToken.parse(renewal.token) ?: return null
        if (!registrations.register(account, client, token, renewal.appId, renewal.locale)) {
            retire()
            return null
        }
        registered(account)
        accepted[account] = renewal
        return registrations.confirmed(account)?.id
    }

    private suspend fun report(account: CloudPushAccount, id: String?, renewal: CloudPushRenewal?) {
        val snapshot = status?.invoke() ?: return
        val bound = id.takeIf { snapshot.authorization == CloudPushStatus.Authorization.Authorized }
        suspend fun send(registrationId: String?) {
            val api = client(account) ?: return
            withTimeoutOrNull(5_000) { api.report(snapshot, registrationId) }
        }
        try {
            send(bound)
        } catch (e: CloudPushException) {
            // A server upgraded after the app may have accepted the PUT before it bound sign-in families.
            if (e.status != 409 || bound == null || renewal == null || !notificationsAllowed()) return
            val api = client(account) ?: return
            accepted.remove(account)
            ensureRegistered(account, api, renewal)?.let { send(it) }
        }
    }

    /** A connection was just forgotten: its farewell is asked now. */
    fun retire() { farewells.update { it + 1 } }

    private suspend fun owed(): Boolean = try { farewell?.let { registrations.retire(it) } ?: false }
    catch (e: CancellationException) { throw e }
    catch (_: Exception) { false }

    /** Native token changed, permission was explicitly granted, or connectivity returned. */
    fun refresh(native: Boolean = false) { revision.update { Trigger(it.sequence + 1, native) } }

    private fun client(account: CloudPushAccount): CloudPushApi? = try { api(account) }
    catch (e: CancellationException) { throw e }
    catch (_: Exception) { null }

    private companion object {
        const val RENEW_BEFORE = 24L * 60 * 60 * 1000
        const val FAREWELL_FIRST_WAIT = 2_000L
        const val FAREWELL_LONGEST_WAIT = 300_000L
    }

    private suspend fun attempt(action: suspend () -> Unit) {
        try { action() } catch (e: CancellationException) { throw e } catch (_: Exception) { /* Retry on the next authorized trigger, without credential-bearing logs. */ }
    }
}