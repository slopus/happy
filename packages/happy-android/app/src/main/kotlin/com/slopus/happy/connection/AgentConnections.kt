package com.slopus.happy.connection

import android.content.SharedPreferences
import com.slopus.happy.auth.ExpoSecureStore
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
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
     * The Happy Cloud account's email this server was kept with on its
     * waitlist, as the list read then said; null where none was said. Its
     * waitlist page says it, never the phone's last sign-in, which may be
     * another account's.
     */
    val cloudEmail: String? = null,
    /** The Happy Cloud account (its id) this server was kept with on its waitlist, as the list read then said; null where none was said. */
    val cloudUser: String? = null,
    /**
     * The secure store's item that holds this connection's credentials: a
     * new sign-in's is staged under a new item, then this entry is pointed
     * at it, so a write that fails or a process that ends between the two
     * leaves the old entry with the old credential. Null: the item is named
     * by [id], as every connection written before this was.
     */
    val credentialKey: String? = null,
) {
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

/**
 * Whether a sign-in may still be written for whoever asked for it
 * ([AgentConnections.keepServer]): Happy Cloud's connect flow still waiting
 * for its answer, and its page not covered. Looked at right before the
 * write, after every wait, never once at the start.
 */
interface KeepGate {
    /** Now, without waiting: the last look, under the registry's lock, right before the write. */
    fun open(): Boolean

    /** Waits until it may be written; false when it never will be (nobody waits for it any more). */
    suspend fun await(): Boolean

    companion object {
        /** Anyone else's sign-in: always wanted. */
        val Always = object : KeepGate {
            override fun open() = true

            override suspend fun await() = true
        }
    }
}

/** A sign-in nobody waits for any more ([KeepGate]): nothing of it was written. */
class KeepWithdrawnException : Exception("Nobody waits for this sign-in any more")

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
    private val refreshing = mutableMapOf<String, Mutex>()
    private val checkingAccess = mutableMapOf<String, Mutex>()
    /** Each connection's current grant, counted up by every sign-in: a refresh of an older one is dropped. */
    private val generations = mutableMapOf<String, Long>()
    private val state = MutableStateFlow(read(registry))
    private val endpointLock = Any()
    private val endpoints = mutableMapOf<String, AgentEndpoint>()
    private val diagnosticTransports = TransportDiagnosticsRegistry()

    init {
        // Credentials whose entry went in a disconnect the process didn't live to finish, or whose session ended
        // before ending one forgot them ([AgentConnection.sessionEnded]).
        // So are credentials staged for a sign-in whose entry was never committed, and those an entry pointed away from.
        val kept = state.value.filterNot { it.sessionEnded }.mapTo(HashSet(), ::credentialKey)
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
            secrets.setItem(key(id), json.encodeToString(AgentConnectionCredentials.serializer(), next))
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
    suspend fun add(credentials: AgentConnectionCredentials, fallbackName: String): AgentConnection = lock.withLock {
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
            secrets.setItem(key(id), json.encodeToString(AgentConnectionCredentials.serializer(), savedCredentials))
            val previous = state.value.firstOrNull { it.id == id }
            val account = keep(
                AgentConnection(
                    id = id,
                    name = agent?.name ?: previous?.name ?: fallbackName,
                    thumbhash = agent?.thumbhash ?: previous?.thumbhash,
                    avatarFile = previous?.avatarFile,
                    avatarETag = previous?.avatarETag,
                    addedAt = previous?.addedAt ?: now(),
                    instanceId = agent?.instanceId ?: previous?.instanceId,
                    userId = previous?.userId,
                    daemonVersion = agent?.daemonVersion ?: previous?.daemonVersion,
                    protocol = agent?.protocol ?: previous?.protocol,
                    pushRegistrations = agent?.pushRegistrations ?: previous?.pushRegistrations ?: false,
                    memberRead = previous?.memberRead ?: false,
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
     * takes that connection over. [email] and [cloudUser]: the Happy Cloud
     * account's, kept with it ([AgentConnection.cloudEmail],
     * [AgentConnection.cloudUser]). [continuing]: the connection whose own
     * grant this one renews (its kept sign-in, or one renewed through the
     * account it was kept by), which it takes over whoever it is.
     *
     * Who a waitlisted connection is kept for is known only by the Happy
     * Cloud account that kept it. One kept with no account said, or
     * another's, never takes over a connection kept on that server's
     * waitlist by an account it can't be told is its own: it is kept beside
     * it, so nobody's sign-in is overwritten, and it carries only what it
     * said itself (its email, or none), never the other's.
     *
     * Returns once the connection is stored where a restart finds it, and
     * throws when it couldn't be. A waitlisted server is stored first and
     * asked who it is after ([identify], the caller's to run): nothing
     * between the answer and the write can lose it. Any other asks first,
     * so a sign-in cancelled or failed there leaves everything as it was.
     * The credential is staged under an item of its own and the entry
     * pointed at it in one commit ([stage]): failed or ended at any point,
     * the old entry is there with its old credential, and requests go on
     * with its grant.
     */
    suspend fun keepServer(
        origin: AgentOrigin,
        credential: OAuthCredential,
        access: AccessToken,
        fallbackName: String,
        replacing: String? = null,
        admission: ServerAccess = ServerAccess.Active,
        email: String? = null,
        cloudUser: String? = null,
        continuing: String? = null,
        gate: KeepGate = KeepGate.Always,
    ): KeptServer {
        val credentials = AgentConnectionCredentials(
            address = origin.host,
            port = origin.port,
            deviceId = "",
            deviceToken = "",
            publicUrl = origin.value,
            tailcatAvailable = false,
            oauth = credential,
        )
        // Who the server is, asked before anything here changes: cancelled or failed, everything stays as it was.
        // A waitlist's sign-in is kept first instead, and asked after ([identify]).
        val agent = if (admission == ServerAccess.Waitlisted) null else identity(credentials, access, fallbackName)
        while (true) {
            if (!gate.await()) throw KeepWithdrawnException()
            keepUnder(gate, origin, credential, credentials, access, fallbackName, replacing, admission, email, cloudUser, continuing, agent)?.let { return it }
        }
    }

    /** [keepServer]'s write, under [lock], once [gate] still says so there: null, nothing written, when it doesn't (covered again since its wait). */
    private suspend fun keepUnder(
        gate: KeepGate,
        origin: AgentOrigin,
        credential: OAuthCredential,
        credentials: AgentConnectionCredentials,
        access: AccessToken,
        fallbackName: String,
        replacing: String?,
        admission: ServerAccess,
        email: String?,
        cloudUser: String?,
        continuing: String?,
        agent: AgentInfo?,
    ): KeptServer? =
        lock.withLock {
            withContext(Dispatchers.IO) {
                // The last look, after every wait: nothing is written for a flow that left, or under a cover.
                if (!gate.open()) return@withContext null
                val userId = credential.userId
                val list = state.value
                fun sameMember(account: AgentConnection) = userId != null && account.server == origin.value && account.userId == userId
                // Kept while waitlisted, before the server knew who: this sign-in's to take over.
                fun waiting(account: AgentConnection) = account.server == origin.value && account.userId == null
                // Kept by the same Happy Cloud account: its id says so where both have one, else its email.
                fun sameAccount(account: AgentConnection) = when {
                    cloudUser != null && account.cloudUser != null -> account.cloudUser == cloudUser
                    else -> email != null && account.cloudEmail != null && account.cloudEmail.equals(email, ignoreCase = true)
                }
                // A waitlist kept for someone the phone can't tell is the same takes nobody's place.
                fun mayTakeOver(account: AgentConnection) = waiting(account) && (admission != ServerAccess.Waitlisted || sameAccount(account))
                val continued = list.firstOrNull { it.id == continuing && it.server == origin.value && (it.userId == null || it.userId == userId) }
                val replaced = list.firstOrNull { it.id == replacing }
                val existing = continued
                    ?: replaced?.takeIf(::sameMember) ?: list.firstOrNull(::sameMember)
                    // Signed in again where it was asked to be: one whose sign-in ended holds nobody's to lose.
                    ?: replaced?.takeIf { mayTakeOver(it) || (waiting(it) && it.sessionEnded) } ?: list.firstOrNull(::mayTakeOver)
                // This member's own grant, renewed: what was kept with it (the account's email) is still theirs. Anyone else's isn't.
                val verified = existing != null && (existing === continued || sameMember(existing) || sameAccount(existing))
                // Another member's: nothing of theirs stays for this one to see. A waitlist kept beside one replaces nothing.
                val dropped = replaced?.takeIf { it.id != existing?.id && admission != ServerAccess.Waitlisted }
                val id = existing?.id ?: "agent-connection-${UUID.randomUUID()}"
                val account = keep(
                    AgentConnection(
                        id = id,
                        name = agent?.name ?: existing?.name ?: fallbackName,
                        thumbhash = agent?.thumbhash ?: existing?.thumbhash,
                        avatarFile = existing?.avatarFile,
                        avatarETag = existing?.avatarETag,
                        addedAt = existing?.addedAt ?: now(),
                        server = origin.value,
                        instanceId = agent?.instanceId ?: existing?.instanceId,
                        userId = userId,
                        daemonVersion = agent?.daemonVersion ?: existing?.daemonVersion,
                        protocol = agent?.protocol ?: existing?.protocol,
                        access = admission,
                        pushRegistrations = agent?.pushRegistrations ?: existing?.pushRegistrations ?: false,
                        waitlistNoticeSeen = existing?.waitlistNoticeSeen ?: false,
                        cloudEmail = email ?: existing?.cloudEmail?.takeIf { verified },
                        cloudUser = cloudUser ?: existing?.cloudUser?.takeIf { verified },
                    ),
                    agent?.avatar ?: NodeAvatar.Unchanged,
                )
                // One commit: the list changes once, from the replaced member's to this one's; then theirs is let go.
                // Committed, or it throws: the caller never takes it as kept when it isn't.
                val kept = stage(account, credentials, access) { staged -> state.value.filterNot { it.id == id || it.id == dropped?.id } + staged }
                if (dropped != null) withContext(NonCancellable) { forget(dropped, keepEntry = true) }
                KeptServer(kept, added = existing == null)
            }
        }

    /**
     * [account]'s new [credentials], kept: staged under an item of their
     * own, then the registry committed with [account] pointing at it
     * ([list] makes the whole list from it), then [access] used for its
     * requests and the item it pointed at before deleted. Until the commit
     * the old entry and its credential stand, in memory and on disk; a
     * process ending anywhere leaves one or the other whole (the item staged
     * for an entry never committed is deleted at the next start). Throws,
     * having changed nothing, when either write fails. Holding [lock], on IO.
     */
    private suspend fun stage(account: AgentConnection, credentials: AgentConnectionCredentials, access: AccessToken, list: (AgentConnection) -> List<AgentConnection>): AgentConnection =
        withContext(NonCancellable) {
            val id = account.id
            val before = state.value.firstOrNull { it.id == id }?.let(::credentialKey)
            val item = "$id.${UUID.randomUUID()}"
            // This member's credential first: if it can't be kept, nothing else changes.
            secrets.setItem(item, json.encodeToString(AgentConnectionCredentials.serializer(), credentials))
            val staged = account.copy(credentialKey = item)
            try {
                write(list(staged), durable = true)
            } catch (e: Exception) {
                secrets.deleteItem(item)
                throw e
            }
            // Committed: only now do requests go out with the new grant, and the old credential goes.
            synchronized(tokens) {
                generations[id] = (generations[id] ?: 0) + 1
                tokens[id] = access
            }
            if (before != null && before != item) secrets.deleteItem(before)
            staged
        }

    /** Who the server at [credentials] is, or null when it couldn't be asked. */
    private suspend fun identity(credentials: AgentConnectionCredentials, access: AccessToken, fallbackName: String): AgentInfo? =
        withContext(Dispatchers.IO) {
            val transport = makeTransport(credentials)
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

    /**
     * Who [id]'s server is (its name, picture, installation), asked after
     * [keepServer] stored it waitlisted, and kept on it. Nothing changes when
     * it isn't answered, or [id] was signed in again or let go meanwhile.
     */
    suspend fun identify(id: String, access: AccessToken, fallbackName: String) {
        val generation = grant(id)
        val credentials = credentials(id)?.takeIf { it.oauth != null } ?: return
        val agent = identity(credentials, access, fallbackName) ?: return
        lock.withLock {
            if (generation != grant(id)) return@withLock
            change(id, agent.avatar) {
                it.copy(
                    name = agent.name,
                    thumbhash = agent.thumbhash ?: it.thumbhash,
                    instanceId = agent.instanceId ?: it.instanceId,
                    daemonVersion = agent.daemonVersion ?: it.daemonVersion,
                    protocol = agent.protocol ?: it.protocol,
                    pushRegistrations = agent.pushRegistrations ?: it.pushRegistrations,
                )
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
        synchronized(tokens) { tokens.remove(id) }
        withContext(Dispatchers.IO) { secrets.deleteItem(key(id)) }
        change(id) { it.copy(signInRequired = true, profileRequired = false) }
    }

    /**
     * [id]'s current sign-in, counted up by each one: what a request is
     * made under, so that its failure signs out only that sign-in
     * ([signedOut]), never one that landed meanwhile.
     */
    fun grant(id: String): Long = synchronized(tokens) { generations[id] ?: 0 }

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
        return gate.withLock { readAccess(id)?.let { recordAccess(id, it) } }
    }

    /** What [id]'s server said of its member, and under which of [id]'s sign-ins ([grant]) it was asked. */
    class AccessRead(val access: ServerAccess, val generation: Long)

    /**
     * Asks [id]'s Happy Cloud server whether it lets its member in, as
     * [recheckAccess] does, keeping nothing: the connect flow's ask, whose
     * answer is recorded ([recordAccess]) only once the flow takes it.
     */
    suspend fun readAccess(id: String): AccessRead? {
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
        return AccessRead(access, generation)
    }

    /**
     * Keeps what [read] found of [id]'s access; null, and nothing changed,
     * when [id] was signed in again, signed out or let go since it was asked.
     */
    suspend fun recordAccess(id: String, read: AccessRead): ServerAccess? {
        val access = read.access
        return lock.withLock {
            if (read.generation != grant(id) || state.value.none { it.id == id && !it.sessionEnded }) return@withLock null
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

    private suspend fun refresh(id: String, stale: String?): String {
        val gate = synchronized(tokens) { refreshing.getOrPut(id) { Mutex() } }
        return gate.withLock {
            synchronized(tokens) { tokens[id] }?.takeIf { it.value != stale && fresh(it) }?.let { return@withLock it.value }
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
                return@withLock synchronized(tokens) { tokens[id] }?.value ?: throw AgentConnectionException(AgentConnectionException.Reason.Unavailable).initCause(e)
            }
            lock.withLock {
                // A sign-in landed while this refresh was out: its grant stands, this one is dropped.
                if (!current(id, generation, credential)) {
                    // Not an auth failure: the newer sign-in's token, or try again.
                    return@withLock synchronized(tokens) { tokens[id] }?.value ?: throw AgentConnectionException(AgentConnectionException.Reason.Unavailable)
                }
                if (next != credential) {
                    // A rotated refresh token: the old one may already be spent.
                    withContext(Dispatchers.IO) {
                        val saved = read(id) ?: return@withContext
                        secrets.setItem(key(id), json.encodeToString(AgentConnectionCredentials.serializer(), saved.copy(oauth = next)))
                    }
                }
                synchronized(tokens) { tokens[id] = access }
                access.value
            }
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
            generations.remove(id)
        }
        secrets.deleteItem(credentialKey(account))
        account.avatarFile?.let { File(it).delete() }
    }

    /** The secure store's item [id]'s credentials are in ([AgentConnection.credentialKey]). */
    private fun key(id: String): String = state.value.firstOrNull { it.id == id }?.let(::credentialKey) ?: id

    private fun read(id: String): AgentConnectionCredentials? = read(secrets, key(id))

    /** [list] as the registry; [durable]: committed to disk, or [IOException] and nothing changed. */
    private fun write(list: List<AgentConnection>, durable: Boolean = false) {
        val committed = registry.edit().putString(KEY, json.encodeToString(list)).commit()
        if (durable && !committed) throw IOException("The connection registry couldn't be written")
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

        /** The secure store's item [connection]'s credentials are in: its own, or, written before items were versioned, its id. */
        fun credentialKey(connection: AgentConnection): String = connection.credentialKey ?: connection.id

        /** [connection]'s credentials in [secrets]; null when gone or unreadable. Blocks on the Keystore. */
        fun read(secrets: ExpoSecureStore, connection: AgentConnection): AgentConnectionCredentials? = read(secrets, credentialKey(connection))

        /** The credentials in [secrets]' item [key]; null when gone or unreadable. Blocks on the Keystore. */
        private fun read(secrets: ExpoSecureStore, key: String): AgentConnectionCredentials? = try {
            secrets.getItem(key)?.let { json.decodeFromString(AgentConnectionCredentials.serializer(), it) }
        } catch (_: Exception) {
            null
        }
    }
}
