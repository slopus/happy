package com.slopus.happy.connection

import com.slopus.happy.auth.ExpoSecureStore
import com.slopus.happy.crypto.Sodium
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.security.MessageDigest
import java.util.Base64

/** Persisted with the server profile and its grant. Neither an address nor a server's member ID identifies the directory account. */
@Serializable
data class CloudMembership(val deployment: String, val accountId: String, val serverId: String)

/** All that the picker gets to see of a stored login. */
data class CloudProfile(val me: CloudMe, val signedIn: Boolean, val hasKey: Boolean)

/** A process's session. A new sign-in gets a new object, even for the same account. */
internal class CloudSession(val me: CloudMe?, val method: CloudLastSignIn.Method?, access: AccessToken?, refresh: String?) {
    @Volatile var access = access
    @Volatile var refresh = refresh
    val rotating = Mutex()
    var renewal: Job? = null
}

/**
 * One Keystore-sealed directory per trusted pair of origins. The pending key is committed *before* the first proof
 * goes out. A lost answer, a crash or a failed session exchange reuses it. Moving it into a login is one commit.
 * Access tokens, requests and timers never enter this representation.
 */
@Serializable
private class Directory(val deployment: String, val logins: List<Login> = emptyList(), val pendingKey: String? = null) {
    fun replacing(id: String, login: Login?, pending: String? = pendingKey) =
        Directory(deployment, logins.filterNot { it.me.id == id } + listOfNotNull(login), pending)
}

@Serializable
private class Login(val me: CloudMe, val method: String?, val refresh: String?, val seed: String?) {
    fun rotated(token: String?) = Login(me, method, token, seed)
    fun open(access: AccessToken? = null) = CloudSession(me, CloudLastSignIn.Method.of(method), access, refresh)
}

/**
 * The app owns all the grants, including while no picker is open. [changes] serializes disk commits only. Each
 * login has its own refresh lock, so a slow server cannot delay another account. The identity check under
 * [changes] keeps an old answer from restoring a removed or replaced grant.
 */
internal class CloudSessions(
    private val scope: CoroutineScope,
    private val store: ExpoSecureStore?,
    private val origin: AgentOrigin,
    private val api: AgentOrigin,
    private val now: () -> Long,
    private val rotate: suspend (String) -> Pair<AccessToken, OAuthCredential>,
    private val expired: (CloudSession) -> Unit,
) {
    val deployment = "${origin.value}\n${api.value}"
    private val key = base64(MessageDigest.getInstance("SHA-256").digest(deployment.encodeToByteArray()))
    private val changes = Mutex()
    private var directory = Directory(deployment)
    @Volatile private var live = emptyMap<String, CloudSession>()
    private val rows = MutableStateFlow(emptyList<CloudProfile>())
    val profiles = rows.asStateFlow()
    private val loaded = MutableStateFlow(store == null)
    val ready = loaded.asStateFlow()
    private val failed = MutableStateFlow(false)
    val locked = failed.asStateFlow()

    fun session(id: String): CloudSession? = live[id]
    fun owns(binding: CloudMembership?) = binding != null && binding.deployment == deployment

    suspend fun restore() = withContext(Dispatchers.IO) {
        changes.withLock {
            if (store == null || (loaded.value && !failed.value)) return@withLock
            try {
                if (store.contains(key)) {
                    val saved = checkNotNull(store.getItem(key, keep = true, retry = true))
                    directory = Json.decodeFromString(Directory.serializer(), saved).also { check(it.deployment == deployment) }
                }
                live = directory.logins.filter { it.refresh != null }.associate { it.me.id to it.open() }
                failed.value = false
                publish()
                live.values.forEach { schedule(it, 0) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Never replace a sealed but unreadable directory with an empty one.
                failed.value = true
            } finally {
                loaded.value = true
            }
        }
    }

    private fun publish() {
        rows.value = directory.logins.map { CloudProfile(it.me, live.containsKey(it.me.id), it.seed != null) }
    }

    private fun save(next: Directory) {
        if (!loaded.value || failed.value) throw CloudException(CloudException.Reason.Failed)
        try {
            store?.setItem(key, Json.encodeToString(Directory.serializer(), next))
        } catch (_: Exception) {
            throw CloudException(CloudException.Reason.Unreachable)
        }
        directory = next
    }

    /** Null [id] explicitly creates a new account. A known id must always have its own key. */
    suspend fun anonymousKey(id: String?): String = withContext(Dispatchers.IO) {
        changes.withLock {
            if (store == null || !loaded.value || failed.value) throw CloudException(CloudException.Reason.Failed)
            if (id != null) directory.logins.firstOrNull { it.me.id == id }?.seed ?: throw CloudException(CloudException.Reason.Failed)
            else directory.pendingKey ?: CloudAccount.nonce().also { save(Directory(deployment, directory.logins, it)) }
        }
    }

    suspend fun add(me: CloudMe, method: CloudLastSignIn.Method?, access: AccessToken, refresh: String, seed: String?, current: () -> Boolean): CloudSession =
        withContext(Dispatchers.IO) {
            changes.withLock {
                if (!current()) throw CloudException(CloudException.Reason.SignInRequired)
                val existing = directory.logins.firstOrNull { it.me.id == me.id }
                if (seed != null && seed != directory.pendingKey && seed != existing?.seed) throw CloudException(CloudException.Reason.Failed)
                val login = Login(me, method?.id, refresh, seed ?: existing?.seed)
                save(directory.replacing(me.id, login, directory.pendingKey?.takeUnless { it == seed }))
                live[me.id]?.renewal?.cancel()
                login.open(access).also {
                    live = live + (me.id to it)
                    schedule(it)
                    publish()
                }
            }
        }

    /** Invalidate only the exact login that was refused. An anonymous key survives until explicitly removed. */
    suspend fun remove(id: String, deleteKey: Boolean, refused: CloudSession? = null): String? = withContext(Dispatchers.IO) {
        changes.withLock {
            val active = live[id]
            if (refused != null && active !== refused) return@withLock null
            val old = directory.logins.firstOrNull { it.me.id == id } ?: return@withLock null
            val keep = refused != null || (old.seed != null && !deleteKey)
            save(directory.replacing(id, if (keep) old.rotated(null) else null))
            active?.renewal?.cancel()
            live = live - id
            publish()
            if (active != null) expired(active)
            active?.refresh
        }
    }

    fun foreground() {
        live.values.forEach { login ->
            if (!fresh(login.access)) scope.launch { tryRenew(login) }
        }
    }

    fun fresh(token: AccessToken?) = token != null && (token.expiresAtMillis == null || token.expiresAtMillis - now() > MARGIN)

    private fun schedule(login: CloudSession, after: Long = ((login.access?.expiresAtMillis ?: now()) - now() - MARGIN).coerceAtLeast(1_000)) {
        login.renewal?.cancel()
        login.renewal = scope.launch {
            delay(after)
            tryRenew(login)
        }
    }

    private suspend fun tryRenew(login: CloudSession) {
        try {
            renew(login, null)
        } catch (_: CloudException) {
            // Transient failures schedule their retry under the refresh lock.
        }
    }

    /** [stale] is the particular access token refused by the API. Timer, foreground and demand all meet here. */
    suspend fun renew(login: CloudSession, stale: AccessToken?): AccessToken = login.rotating.withLock {
        val id = login.me?.id
        fun current() = id == null || live[id] === login
        if (!current()) throw CloudException(CloudException.Reason.SignInRequired)
        login.access?.takeIf { it !== stale && fresh(it) }?.let { return@withLock it }
        // Once the POST leaves, finish the rotating write even if the picker is dismissed.
        withContext(NonCancellable + Dispatchers.IO) {
            try {
                val refresh = login.refresh ?: throw ServerAuthException(ServerAuthException.Reason.SignInRequired)
                val (access, next) = rotate(refresh)
                changes.withLock {
                    if (!current()) throw CloudException(CloudException.Reason.SignInRequired)
                    // Keep the newly minted refresh in memory even if the Keystore is temporarily busy.
                    login.refresh = next.refreshToken
                    if (id != null) {
                        val old = directory.logins.first { it.me.id == id }
                        save(directory.replacing(id, old.rotated(next.refreshToken)))
                    }
                    login.access = AccessToken(access.value, access.expiresAtMillis ?: (now() + 3_600_000L))
                    if (id != null) schedule(login)
                    checkNotNull(login.access)
                }
            } catch (e: ServerAuthException) {
                if (e.reason != ServerAuthException.Reason.Unreachable) {
                    if (id != null) remove(id, deleteKey = false, refused = login) else expired(login)
                    throw CloudException(CloudException.Reason.SignInRequired).initCause(e)
                }
                changes.withLock { if (id != null && current()) schedule(login, RETRY) }
                throw CloudException(CloudException.Reason.Unreachable).initCause(e)
            } catch (e: CloudException) {
                changes.withLock { if (id != null && current()) schedule(login, RETRY) }
                throw e
            }
        }
    }

    companion object {
        const val PREFS = "happy-account-sessions"
        private const val MARGIN = 120_000L
        private const val RETRY = 15_000L
        private fun base64(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

        fun proof(issuer: AgentOrigin, encodedSeed: String, seconds: Long): JsonObject {
            val seed = Base64.getUrlDecoder().decode(encodedSeed)
            val keys = try { Sodium.signSeedKeypair(seed) } finally { seed.fill(0) }
            return try {
                val publicKey = base64(keys.publicKey)
                val nonce = CloudAccount.nonce()
                val message = "happy-anonymous-auth:v1\n${issuer.value.trimEnd('/')}\n$publicKey\n$seconds\n$nonce"
                buildJsonObject {
                    put("publicKey", publicKey)
                    put("timestamp", seconds)
                    put("nonce", nonce)
                    put("signature", base64(Sodium.signDetached(message.encodeToByteArray(), keys.secretKey)))
                }
            } finally {
                keys.secretKey.fill(0)
            }
        }
    }
}
