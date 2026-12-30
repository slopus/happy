package com.slopus.happy.connection

import android.content.SharedPreferences
import com.slopus.happy.auth.ExpoSecureStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.UUID

/** A paired agent as listed beside relay accounts. Holds no secret. */
@Serializable
data class AgentConnection(
    val id: String,
    val name: String,
    val thumbhash: String? = null,
    /** The agent's own picture, kept on this phone, and the ETag it came with. */
    val avatarFile: String? = null,
    val avatarETag: String? = null,
    /** Its avatar's icon, art or emoji (`config.node.avatar`), drawn on its tile over [avatarFile]; null for a picture or none. */
    val face: kotlinx.serialization.json.JsonObject? = null,
    /** `config.node.canEdit` when last read: the person may change the server's picture; null from an older server. */
    val nodeCanEdit: Boolean? = null,
    /** The agent removed this phone (401/403); it must be paired again. */
    val revoked: Boolean = false,
    val addedAt: Long,
    /** A team server signed in with OAuth (edge SSO), not a paired agent: its origin. */
    val server: String? = null,
    /** The team server's sign-in expired and couldn't be refreshed: the person signs in again. */
    val signInRequired: Boolean = false,
    /** Signed in, but the team server has no profile for the person yet: they give a name (with [signInRequired]). */
    val profileRequired: Boolean = false,
    /** Health's `instanceId` when last read: external `happy://<instanceId>/…` links open here (edge SSO §7). */
    val instanceId: String? = null,
    /**
     * The team server's member signed in here ([OAuthCredential.userId]). A
     * connection is one person's on one server: another person signing in
     * gets one of their own, never this one's sessions, caches or cursor.
     * On a pairing, the member its daemon says it acts for (`profile.userId`
     * when last read): none on a standalone daemon.
     */
    val userId: String? = null,
    /** Last health response's daemon version, shown separately from this phone's build. */
    val daemonVersion: String? = null,
    val protocol: Int? = null,
    /** A Happy Cloud server's state for its members, as its last refusal or `GET /v0/server/access` said: waitlisted or banned, home is that screen. */
    val access: ServerAccess = ServerAccess.Active,
    /** Health's `capabilities.pushRegistrations` when last read: the server keeps phones to notify (`/v0/cloud/push`). */
    val pushRegistrations: Boolean = false,
    /**
     * A pairing's daemon has said whom it acts for: a bootstrap was read
     * whose `profile.userId` was there, a member or null ([userId]). Until
     * then a pairing has no member at all, and takes no part in push.
     */
    val memberRead: Boolean = false,
    /** The device's home notice for a server that let this connection in. */
    val waitlistNotice: Boolean = false,
    /** This installation has dismissed the notice or already continued into onboarding. */
    val waitlistNoticeSeen: Boolean = false,
    /**
     * Its home waits on a computer ("Continue setup on your computer",
     * [com.slopus.happy.agent.AgentSession.setupCompleted]). Paired on this
     * phone ([PairingFlow]), until the computer says its own setup is done;
     * or a Happy Cloud server whose setup was handed to a computer
     * ([com.slopus.happy.agent.AgentSession.awaitComputerSetup]),
     * until the server says this person's onboarding is finished. Cleared
     * by any answer but an explicit "not done", and by the person's Open
     * anyway; never set for a connection kept another way.
     */
    val awaitsSetup: Boolean = false,
    /** Local cache namespace. Re-signing in replaces it, renewing the token keeps it. */
    val signIn: Long = 0,
    /** Null for legacy, QR-only and non-Cloud connections. */
    val membership: CloudMembership? = null,
) {
    val onboardingKey: String get() = "$id.$signIn"

    /**
     * A team server's session ended (not just a name owed): the phone shows
     * only its Sign in, and nothing of it is kept here (credentials,
     * catalog, conversations, outbox, media) until the person signs in again.
     */
    val sessionEnded: Boolean get() = server != null && signInRequired && !profileRequired

    /**
     * A Happy Cloud server that keeps its member on its waitlist: kept
     * signed in, so it is ready the moment it lets them in, but never the
     * open account, and listed apart in the account menu.
     */
    val waitlisted: Boolean get() = access == ServerAccess.Waitlisted

    /** Kept while on the waitlist; the server hasn't yet given the signed-in member a profile id. */
    val needsKeptCloudProfile: Boolean get() = access == ServerAccess.Active && userId == null && !sessionEnded && HappyCloud.isServer(server)
}

/** A server's connection as [AgentConnections.keepServer] kept it: [added] when this phone had no connection of this member there. */
data class KeptServer(val account: AgentConnection, val added: Boolean)

/**
 * The paired agents (iOS's AgentConnections). Each one's credentials
 * (address, port, device id and token) are kept in a Keystore-encrypted
 * store of their own, never in the React Native app's credential item; the
 * registry beside them holds only the cached name, avatar placeholder,
 * revocation and order; each agent's picture is a file in [pictures]
 * (none kept without one). Nothing here touches a relay account.
 */
class AgentConnections(
    private val secrets: ExpoSecureStore,
    private val registry: SharedPreferences,
    private val makeTransport: (AgentConnectionCredentials) -> Transport = { agentTransport(it.address, it.port, it.publicUrl, it.tailcatAvailable != false) },
    private val now: () -> Long = System::currentTimeMillis,
    private val pictures: File? = null,
    /** Refreshes team servers' access tokens; without it they sign in again when one expires. */
    private val serverAuth: ServerAuthClient? = null,
) {
    private val lock = Mutex()
    /** Team servers' access tokens: in memory only, by connection id. */
    private val tokens = mutableMapOf<String, AccessToken>()
    /** Renewals under way, by connection id: one at a time each, shared by whoever needs its token. Under [tokens]. */
    private val renewals = mutableMapOf<String, Deferred<String>>()
    private val renewalScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val checkingAccess = mutableMapOf<String, Mutex>()
    /** Each connection's current grant, counted up by every sign-in: a refresh of an older one is dropped. */
    private val generations = MutableStateFlow<Map<String, Long>>(emptyMap())
    private val state = MutableStateFlow(read(registry))
    private val endpointLock = Any()
    private val endpoints = mutableMapOf<String, AgentEndpoint>()
    private val diagnosticTransports = TransportDiagnosticsRegistry()

    init {
        // Credentials whose entry went in a disconnect the process didn't live to finish, or whose session ended
        // before ending one forgot them ([AgentConnection.sessionEnded]).
        val kept = state.value.filterNot { it.sessionEnded }.mapTo(HashSet()) { it.id }
        secrets.keys().filterNot { it in kept }.forEach(secrets::deleteItem)
    }

    internal fun transport(id: String, credentials: AgentConnectionCredentials, make: (AgentConnectionCredentials) -> Transport): Transport {
        val endpoint = synchronized(endpointLock) {
            endpoints.getOrPut(id) { AgentEndpoint(credentials) { next -> saveEndpoint(id, next) } }
        }
        return diagnosticTransports.track(id, AgentEndpointTransport(endpoint, make))
    }

    suspend fun diagnostics(id: String): List<TransportDiagnostics> = diagnosticTransports.snapshot(id)

    private suspend fun saveEndpoint(id: String, next: AgentConnectionCredentials) = lock.withLock {
        withContext(Dispatchers.IO) {
            if (state.value.none { it.id == id } || read(id)?.deviceToken != next.deviceToken) throw CancellationException("connection removed")
            secrets.setItem(id, json.encodeToString(AgentConnectionCredentials.serializer(), next))
        }
    }

    /** Oldest first. */
    val accounts: StateFlow<List<AgentConnection>> = state.asStateFlow()

    /** The credentials of [id], read from the secure store; null when gone. */
    suspend fun credentials(id: String): AgentConnectionCredentials? = withContext(Dispatchers.IO) { read(id) }

    /**
     * [id]'s credentials to link with. A team server's that are gone (their
     * Keystore key missing: restored or moved to another phone, which never
     * carries it) leave it signed out, "Sign in again", rather than revoked.
     * [afterRead] runs between the first read and the check (tests).
     */
    suspend fun linkCredentials(id: String, afterRead: suspend () -> Unit = {}): AgentConnectionCredentials? {
        val grant = grant(id)
        credentials(id)?.let { return it }
        afterRead()
        if (state.value.firstOrNull { it.id == id }?.server == null) return null
        // Read again and signed out under one hold of the lock: a sign-in that landed since stands.
        val signedIn = lock.withLock {
            withContext(Dispatchers.IO) { read(id) } ?: run {
                if (grant(id) == grant) endSession(id)
                null
            }
        }
        return signedIn ?: throw AgentConnectionException(AgentConnectionException.Reason.SignInRequired)
    }

    /**
     * What [id]'s placeholder picture is picked by (happy-ios's
     * `placeholderSeed(for:)`): its computer's address, the same on every
     * phone paired with it; null when its credentials are gone. A Happy
     * Cloud server is picked by its bare name ([HappyCloud.serverName]), as
     * desktop's rail and the server list pick it.
     */
    suspend fun placeholderSeed(id: String): String? = credentials(id)?.let { credential ->
        HappyCloud.serverName(credential.publicUrl.takeIf { credential.oauth != null }) ?: "agent:${credential.address}"
    }

    /**
     * Keeps a freshly paired agent. Its own name and avatar are read first
     * when it answers; otherwise it is listed under [fallbackName] (the
     * pairing code's) until it does. Re-reading the same completed handshake
     * updates its entry; a fresh pairing has its own device ID and account.
     * An agent that refuses the new token is not kept.
     */
    suspend fun add(credentials: AgentConnectionCredentials, fallbackName: String, fresh: Boolean = false): AgentConnection = lock.withLock {
        withContext(Dispatchers.IO) {
            val id = state.value.firstOrNull { existing ->
                read(existing.id)?.let { it.address == credentials.address && it.deviceId == credentials.deviceId && it.deviceToken == credentials.deviceToken } == true
            }?.id ?: "agent-connection-${UUID.randomUUID()}"
            // Re-reading a completed handshake is idempotent: keep its live
            // endpoint (including any newer discovery) and stable clients.
            // A different token gets a new account lifetime, never a retired
            // endpoint still held by an existing AgentSession.
            val savedCredentials = read(id) ?: credentials
            val transport = makeTransport(credentials)
            val agent = try {
                AgentIdentity.refresh(transport, credentials.deviceToken, fallbackName)
            } catch (e: CancellationException) {
                throw e
            } catch (e: AgentConnectionException) {
                if (e.reason == AgentConnectionException.Reason.Revoked) throw e
                null
            } catch (_: Exception) {
                null // Unreachable for now: kept under the code's name.
            } finally {
                transport.close()
            }
            secrets.setItem(id, json.encodeToString(AgentConnectionCredentials.serializer(), savedCredentials))
            val previous = state.value.firstOrNull { it.id == id }
            val account = keep(
                AgentConnection(
                    id = id,
                    name = agent?.name ?: previous?.name ?: fallbackName,
                    thumbhash = agent?.thumbhash ?: previous?.thumbhash,
                    face = if (agent != null) agent.face else previous?.face,
                    nodeCanEdit = agent?.canEdit ?: previous?.nodeCanEdit,
                    avatarFile = previous?.avatarFile,
                    avatarETag = previous?.avatarETag,
                    addedAt = previous?.addedAt ?: now(),
                    instanceId = agent?.instanceId ?: previous?.instanceId,
                    userId = previous?.userId,
                    daemonVersion = agent?.daemonVersion ?: previous?.daemonVersion,
                    protocol = agent?.protocol ?: previous?.protocol,
                    pushRegistrations = agent?.pushRegistrations ?: previous?.pushRegistrations ?: false,
                    memberRead = previous?.memberRead ?: false,
                    awaitsSetup = previous?.awaitsSetup ?: fresh,
                ),
                agent?.avatar ?: NodeAvatar.Unchanged,
            )
            write(state.value.filterNot { it.id == id } + account)
            account
        }
    }

    /** Updates what is shown for [id] after a refresh, [avatar] kept or let go; a removed account stays removed. */
    suspend fun update(id: String, avatar: NodeAvatar = NodeAvatar.Unchanged, transform: (AgentConnection) -> AgentConnection) = lock.withLock {
        change(id, avatar, transform)
    }

    /** [update], holding [lock]. */
    private suspend fun change(id: String, avatar: NodeAvatar = NodeAvatar.Unchanged, transform: (AgentConnection) -> AgentConnection) =
        withContext(Dispatchers.IO) {
            val list = state.value
            val index = list.indexOfFirst { it.id == id }.takeIf { it >= 0 } ?: return@withContext
            val next = keep(transform(list[index]), avatar)
            if (next != list[index]) write(list.toMutableList().also { it[index] = next })
        }

    /**
     * Keeps a team server signed in with OAuth ([origin], edge SSO): its
     * [credential] (the refresh token, Keystore-encrypted like a device
     * token, and who signed in) and [access] (in memory). A connection is
     * one member's on one server, as on iOS: the same member signing in to
     * a server already on the phone, or [replacing] one, renews it in place;
     * another member gets a new connection, and the one they replaced (its
     * session, caches and cursor) is wiped. Its name is the server's own
     * once it answers, else [fallbackName].
     */
    suspend fun addServer(origin: AgentOrigin, credential: OAuthCredential, access: AccessToken, fallbackName: String, replacing: String? = null): AgentConnection =
        keepServer(origin, credential, access, fallbackName, replacing).account

    /**
     * [addServer], saying whether the connection is new to this phone
     * ([KeptServer.added]) or one it had, kept again. [admission] is what
     * the server said of the member: a Happy Cloud server's waitlist is kept
     * too, signed in, before the server knows who they are (no
     * [OAuthCredential.userId] yet); the sign-in that follows its let-in
     * takes that connection over.
     */
    suspend fun keepServer(
        origin: AgentOrigin,
        credential: OAuthCredential,
        access: AccessToken,
        fallbackName: String,
        replacing: String? = null,
        admission: ServerAccess = ServerAccess.Active,
    ): KeptServer {
        fun credentials(oauth: OAuthCredential) = AgentConnectionCredentials(
            address = origin.host,
            port = origin.port,
            deviceId = "",
            deviceToken = "",
            publicUrl = origin.value,
            tailcatAvailable = false,
            oauth = oauth,
        )
        // Who the server is, asked before anything here changes: cancelled or failed, everything stays as it was.
        val agent = withContext(Dispatchers.IO) {
            val transport = makeTransport(credentials(credential))
            try {
                AgentIdentity.refresh(transport, access.value, fallbackName, oauth = true)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            } finally {
                withContext(NonCancellable) { transport.close() }
            }
        }
        return lock.withLock {
            withContext(Dispatchers.IO) {
                val userId = credential.userId
                // A directory grant can only take over that account's own server. In particular, a waitlisted
                // member has no userId and QR/legacy sessions have no directory association at all.
                fun sameUser(account: AgentConnection) = account.server == origin.value && userId != null && account.userId == userId
                // A computer's code names the member, never an account: it signs in again the one connection an account
                // here joined as that member, rather than listing the server twice.
                val membership = credential.membership ?: state.value.filter(::sameUser).let { mine -> mine.singleOrNull()?.membership }
                fun matches(account: AgentConnection) = account.server == origin.value && account.membership == membership
                fun sameMember(account: AgentConnection) = matches(account) && (membership != null || sameUser(account))
                val replaced = state.value.firstOrNull { it.id == replacing && matches(it) }
                val existing = replaced?.takeIf(::sameMember) ?: state.value.firstOrNull(::sameMember)
                    ?: state.value.firstOrNull { matches(it) && it.userId == null }
                val dropped = replaced?.takeIf { it.id != existing?.id }
                val id = existing?.id ?: "agent-connection-${UUID.randomUUID()}"
                // This member's credential first: if it can't be kept, nothing else changes.
                secrets.setItem(id, json.encodeToString(AgentConnectionCredentials.serializer(), credentials(credential.copy(membership = membership))))
                withContext(NonCancellable) {
                    val account = keep(
                        AgentConnection(
                            id = id,
                            name = agent?.name ?: existing?.name ?: fallbackName,
                            thumbhash = agent?.thumbhash ?: existing?.thumbhash,
                            face = if (agent != null) agent.face else existing?.face,
                            nodeCanEdit = agent?.canEdit ?: existing?.nodeCanEdit,
                            avatarFile = existing?.avatarFile,
                            avatarETag = existing?.avatarETag,
                            addedAt = existing?.addedAt ?: now(),
                            server = origin.value,
                            membership = membership,
                            instanceId = agent?.instanceId ?: existing?.instanceId,
                            userId = userId,
                            daemonVersion = agent?.daemonVersion ?: existing?.daemonVersion,
                            protocol = agent?.protocol ?: existing?.protocol,
                            access = admission,
                            pushRegistrations = agent?.pushRegistrations ?: existing?.pushRegistrations ?: false,
                            waitlistNoticeSeen = existing?.waitlistNoticeSeen ?: false,
                            signIn = (existing?.signIn ?: 0L) + 1,
                        ),
                        agent?.avatar ?: NodeAvatar.Unchanged,
                    )
                    synchronized(tokens) {
                        generations.value += id to ((generations.value[id] ?: 0) + 1)
                        tokens[id] = access
                    }
                    // One write: the list changes once, from the replaced member's to this one's; then theirs is let go.
                    write(state.value.filterNot { it.id == id || it.id == dropped?.id } + account)
                    if (dropped != null) forget(dropped, keepEntry = true)
                    KeptServer(account, added = existing == null)
                }
            }
        }
    }

    /**
     * What [id]'s requests are authorized with: a paired agent's device
     * token, or a team server's access token, refreshed first when it is
     * missing or within a minute of expiring. Throws
     * [AgentConnectionException]: SignInRequired when it can't be refreshed,
     * Unavailable when the refresh URL can't be reached.
     */
    suspend fun bearer(id: String, credentials: AgentConnectionCredentials): String {
        if (credentials.oauth == null) return credentials.deviceToken
        synchronized(tokens) { tokens[id] }?.takeIf(::fresh)?.let { return it.value }
        return refresh(id, stale = null)
    }

    /**
     * [id]'s team server wants signing in again ([profileRequired]: only a
     * name): its links wait, and home says so, until the person has.
     */
    suspend fun signedOut(id: String, profileRequired: Boolean = false, grant: Long? = null) = lock.withLock {
        // Refused under an older sign-in than [id]'s now: the newer one stands.
        if (grant != null && grant != grant(id)) return@withLock
        if (profileRequired) change(id) { it.copy(signInRequired = true, profileRequired = true) } else endSession(id)
    }

    /**
     * Ends the session of every team server whose kept credential [ends]
     * picks, as a refused refresh would ([endSession]); at launch, Happy
     * Cloud's from an earlier build (accounts contract C9).
     */
    suspend fun endSessions(ends: (AgentConnection, OAuthCredential) -> Boolean) = lock.withLock {
        for (account in state.value) {
            if (account.sessionEnded) continue
            val credential = withContext(Dispatchers.IO) { read(account.id)?.oauth } ?: continue
            if (ends(account, credential)) endSession(account.id)
        }
    }

    /**
     * [id]'s session ended: signed out, and its tokens and credentials
     * forgotten here, so nothing of the session is left on the phone ([AgentConnection.sessionEnded]);
     * its sessions and caches go with it in [com.slopus.happy.agent.AgentSessions]. Holding [lock].
     */
    private suspend fun endSession(id: String) {
        synchronized(tokens) {
            tokens.remove(id)
            generations.value += id to ((generations.value[id] ?: 0L) + 1)
        }
        withContext(Dispatchers.IO) { secrets.deleteItem(id) }
        change(id) { it.copy(signInRequired = true, profileRequired = false, awaitsSetup = false) }
    }

    /**
     * [id]'s current sign-in, counted up by each one: what a request is
     * made under, so that its failure signs out only that sign-in
     * ([signedOut]), never one that landed meanwhile.
     */
    fun grant(id: String): Long = synchronized(tokens) { generations.value[id] ?: 0 }

    /** A new sign-in may retain the same member, connection id and running AgentSession. */
    internal fun grants(id: String) = generations.map { it[id] ?: 0 }.distinctUntilChanged()

    /** After [stale] was refused with a 401: a newer token, refreshed unless another request already did. */
    suspend fun renew(id: String, stale: String): String = refresh(id, stale)

    /**
     * Asks [id]'s Happy Cloud server again whether it lets its member in
     * (`GET /v0/server/access`, its token renewed once on a 401) and keeps
     * the answer ([AgentConnection.access]): home leaves the waitlist once
     * it does. Null, and nothing changed, when it isn't reached or [id] has
     * no server sign-in.
     */
    suspend fun recheckAccess(id: String): ServerAccess? {
        val gate = synchronized(checkingAccess) { checkingAccess.getOrPut(id) { Mutex() } }
        return gate.withLock { checkAccess(id) }
    }

    private suspend fun checkAccess(id: String): ServerAccess? {
        val auth = serverAuth ?: return null
        val origin = state.value.firstOrNull { it.id == id }?.takeUnless { it.sessionEnded }
            ?.server?.let(HappyCloud::originOf) ?: return null
        val generation = grant(id)
        val access = try {
            val credentials = credentials(id)?.takeIf { it.oauth != null } ?: return null
            val token = bearer(id, credentials)
            try {
                auth.access(origin, token)
            } catch (e: ServerAuthException) {
                if (e.reason != ServerAuthException.Reason.SignInRequired) throw e
                auth.access(origin, renew(id, token))
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Offline, an expired grant, and unreadable local storage must not block the other servers.
            // No URL, response body or credential belongs in the log.
            android.util.Log.d("ServerAccess", "Access check failed: ${e.javaClass.simpleName}")
            return null
        }
        return lock.withLock {
            if (generation != grant(id) || state.value.none { it.id == id && !it.sessionEnded }) return@withLock null
            change(id) {
                it.copy(access = access, waitlistNotice = when {
                    access != ServerAccess.Active -> false
                    it.waitlisted && HappyCloud.isServer(it.server) -> !it.waitlistNoticeSeen
                    else -> it.waitlistNotice
                })
            }
            access
        }
    }

    /** Startup and resume are quiet: keep every answer, without selecting an account. */
    suspend fun recheckWaitlisted() = coroutineScope {
        accounts.value.filter { it.waitlisted }.forEach { account -> launch { recheckAccess(account.id) } }
    }

    suspend fun dismissWaitlistNotice(id: String) = update(id) { it.copy(waitlistNotice = false, waitlistNoticeSeen = true) }

    /** The sign-in screen and background checks share one refresh token, including after rotation. */
    internal suspend fun serverGrant(id: String): Pair<OAuthGrant, OAuthCredential>? {
        val credentials = credentials(id)?.takeIf { it.oauth != null } ?: return null
        bearer(id, credentials)
        return lock.withLock {
            val saved = credentials(id)?.oauth ?: return@withLock null
            val access = synchronized(tokens) { tokens[id] } ?: return@withLock null
            OAuthGrant(access, saved.refreshToken) to saved
        }
    }

    private fun fresh(token: AccessToken) = token.expiresAtMillis == null || token.expiresAtMillis - now() > REFRESH_MARGIN_MILLIS

    /**
     * The renewal under way for [id], or a new one. It is no caller's own:
     * a caller that goes (its screen left, its link back) goes at once and
     * leaves it to finish and keep the rotated refresh token, which is spent
     * once asked; and callers that came while it hung fail with it, not
     * each after a hang of their own.
     */
    private suspend fun refresh(id: String, stale: String?): String {
        val renewal = synchronized(tokens) {
            tokens[id]?.takeIf { it.value != stale && fresh(it) }?.let { return it.value }
            renewals[id]?.takeIf { it.isActive } ?: renewalScope.async { renewed(id, stale) }.also { renewals[id] = it }
        }
        return renewal.await()
    }

    private suspend fun renewed(id: String, stale: String?): String {
        synchronized(tokens) { tokens[id] }?.takeIf { it.value != stale && fresh(it) }?.let { return it.value }
        val generation = grant(id)
        val credential = credentials(id)?.oauth ?: throw AgentConnectionException(AgentConnectionException.Reason.SignInRequired)
        val (access, next) = try {
            val server = state.value.firstOrNull { it.id == id }?.server?.let { runCatching { AgentOrigin.parse(it) }.getOrNull() }
                ?: throw ServerAuthException(ServerAuthException.Reason.SignInRequired)
            serverAuth?.refresh(credential, server) ?: throw ServerAuthException(ServerAuthException.Reason.SignInRequired)
        } catch (e: ServerAuthException) {
            if (e.reason == ServerAuthException.Reason.Unreachable) {
                throw AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(e)
            }
            // Checked and signed out under one hold of the lock, so no sign-in lands in between.
            val signedOutHere = lock.withLock {
                current(id, generation, credential).also { current ->
                    if (current) endSession(id)
                }
            }
            if (signedOutHere) throw AgentConnectionException(AgentConnectionException.Reason.SignInRequired).initCause(e)
            // A sign-in landed meanwhile and stands: an older grant's refusal is no auth failure, and the request goes on with the new token.
            return synchronized(tokens) { tokens[id] }?.value ?: throw AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(e)
        }
        return lock.withLock {
            // A sign-in landed while this refresh was out: its grant stands, this one is dropped.
            if (!current(id, generation, credential)) {
                // Not an auth failure: the newer sign-in's token, or try again.
                return@withLock synchronized(tokens) { tokens[id] }?.value ?: throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
            }
            if (next != credential) {
                // A rotated refresh token: the old one may already be spent.
                withContext(Dispatchers.IO) {
                    val saved = read(id) ?: return@withContext
                    secrets.setItem(id, json.encodeToString(AgentConnectionCredentials.serializer(), saved.copy(oauth = next)))
                }
            }
            synchronized(tokens) { tokens[id] = access }
            access.value
        }
    }

    /** Whether [credential], read at [generation], is still [id]'s grant. */
    private suspend fun current(id: String, generation: Long, credential: OAuthCredential): Boolean =
        grant(id) == generation && withContext(Dispatchers.IO) { read(id)?.oauth } == credential

    /**
     * [account] with [avatar] in its file: new bytes go to a file named by
     * their hash, so a picture's path changes with it and no cache shows the
     * old one; the file it replaces is deleted.
     */
    private fun keep(account: AgentConnection, avatar: NodeAvatar): AgentConnection {
        val dir = pictures ?: return account
        val next = when (avatar) {
            NodeAvatar.Unchanged -> return account
            NodeAvatar.None -> account.copy(avatarFile = null, avatarETag = null)
            is NodeAvatar.Picture -> {
                val digest = MessageDigest.getInstance("SHA-256").digest(avatar.bytes).take(8).joinToString("") { "%02x".format(it) }
                val file = File(dir, "${account.id}-$digest")
                try {
                    dir.mkdirs()
                    if (!file.exists()) File(dir, "${file.name}.tmp").also { it.writeBytes(avatar.bytes) }.renameTo(file)
                } catch (_: IOException) {
                }
                if (!file.exists()) return account
                account.copy(avatarFile = file.path, avatarETag = avatar.etag)
            }
        }
        account.avatarFile?.takeIf { it != next.avatarFile }?.let { File(it).delete() }
        return next
    }

    /**
     * Forgets the agent on this phone. A device token can't reach the
     * agent's device management, so the agent keeps listing this
     * phone until it is removed there (API.md, "Credentials on the
     * connector's socket").
     */
    suspend fun remove(id: String) = lock.withLock {
        withContext(Dispatchers.IO) {
            val account = state.value.firstOrNull { it.id == id }
            if (account != null) forget(account)
        }
    }

    /**
     * [account] gone from this phone: its entry first (its session and caches
     * go with it, `AgentSessions`), so a kill midway never lists it again
     * (iOS c7d74a4e8); then its endpoint, tokens, credentials and picture.
     * Holding [lock], on IO.
     */
    private suspend fun forget(account: AgentConnection, keepEntry: Boolean = false) {
        val id = account.id
        if (!keepEntry) write(state.value.filterNot { it.id == id })
        synchronized(endpointLock) { endpoints.remove(id) }?.retire()
        synchronized(tokens) {
            tokens.remove(id)
            generations.value -= id
        }
        secrets.deleteItem(id)
        account.avatarFile?.let { File(it).delete() }
    }

    private fun read(id: String): AgentConnectionCredentials? = read(secrets, id)

    private fun write(list: List<AgentConnection>) {
        registry.edit().putString(KEY, json.encodeToString(list)).commit()
        state.value = list
    }

    companion object {
        /** The registry; the credentials live in [SECRETS_PREFS] under the keychain service [KEYCHAIN_SERVICE]. */
        const val REGISTRY_PREFS = "agent-connection-registry"
        const val SECRETS_PREFS = "agent-connection-credentials"
        const val KEYCHAIN_SERVICE = "agent-connection"
        private const val KEY = "accounts"
        /** A team server's access token is refreshed this long before it expires (edge SSO contract §1). */
        const val REFRESH_MARGIN_MILLIS = 60_000L
        private val json = Json { ignoreUnknownKeys = true }

        /** The connections kept in [registry], as [accounts] starts; readable before any [AgentConnections] is made ([com.slopus.happy.agent.StartupLink]). */
        fun read(registry: SharedPreferences): List<AgentConnection> = try {
            registry.getString(KEY, null)?.let { json.decodeFromString<List<AgentConnection>>(it) } ?: emptyList()
        } catch (_: Exception) {
            emptyList()
        }

        /** [id]'s credentials in [secrets]; null when gone or unreadable. Blocks on the Keystore. */
        fun read(secrets: ExpoSecureStore, id: String): AgentConnectionCredentials? = try {
            secrets.getItem(id)?.let { json.decodeFromString(AgentConnectionCredentials.serializer(), it) }
        } catch (_: Exception) {
            null
        }
    }
}
