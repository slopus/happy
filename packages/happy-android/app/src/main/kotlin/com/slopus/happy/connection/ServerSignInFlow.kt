package com.slopus.happy.connection

import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.AnalyticsAccount
import com.slopus.happy.analytics.AnalyticsAccounts
import com.slopus.happy.analytics.AnalyticsEvent
import com.slopus.happy.analytics.CloudJoinVia
import com.slopus.happy.analytics.OnboardingSurface
import com.slopus.happy.analytics.SignedInWith
import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.analytics.SignInError
import com.slopus.happy.analytics.SignInMethod
import com.slopus.happy.analytics.SignInFlow
import com.slopus.happy.analytics.JoinError
import com.slopus.happy.analytics.JoinFailedVia
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject

/** Where one team server sign-in stands, as its screen draws it. */
sealed interface ServerSignInState {
    data class Checking(val server: String) : ServerSignInState

    /** The server's sign-in, shown with the authorization server's host before the browser opens. */
    data class Ready(val server: String, val method: OAuthMethod) : ServerSignInState

    /** The browser is open; the app waits for it to come back. */
    data class InBrowser(val server: String, val method: OAuthMethod) : ServerSignInState

    data class Finishing(val server: String) : ServerSignInState

    /**
     * A Happy Cloud server, with the account signed out: its token is the
     * account's, so the account signs in first ([ServerSignInFlow.awaitAccount]),
     * and [ServerSignInFlow.retry] goes on from there.
     */
    data class AccountRequired(val server: String) : ServerSignInState

    /**
     * A new team member: the server needs a name before it lets them in.
     * [suggested] is the server's (on Happy Cloud, the account's) to start
     * from; [photo] the picture chosen, a prepared JPEG sent after the name
     * (compared by reference). [saving] lasts through both.
     */
    data class NeedsName(
        val server: String,
        val saving: Boolean = false,
        val failed: Boolean = false,
        val suggested: String? = null,
        val photo: ByteArray? = null,
        /** The email the server suggested with the name, saved with it: where a name falls back from ([nameFromEmail]). */
        val email: String? = null,
    ) : ServerSignInState

    /** Kept; [photoFailed]: the name was saved and the picture chosen with it wasn't. */
    data class Done(val account: AgentConnection, val photoFailed: Boolean = false, val profiled: Boolean = false) : ServerSignInState

    data class Failed(val server: String?, val reason: ServerAuthException.Reason) : ServerSignInState

    /**
     * A Happy Cloud server that doesn't let its member in ([ServerAccess]):
     * on its waitlist, asked again ([ServerSignInFlow.recheck]) until it
     * does, or banned. The grant is held meanwhile.
     */
    data class Restricted(val server: String, val access: ServerAccess) : ServerSignInState
}

/** The server this sign-in is for; null once done, or when it failed before it had one. */
val ServerSignInState.server: String? get() = when (this) {
    is ServerSignInState.Checking -> server.takeIf { it.isNotEmpty() }
    is ServerSignInState.Ready -> server
    is ServerSignInState.InBrowser -> server
    is ServerSignInState.Finishing -> server
    is ServerSignInState.AccountRequired -> server
    is ServerSignInState.NeedsName -> server
    is ServerSignInState.Done -> null
    is ServerSignInState.Failed -> server
    is ServerSignInState.Restricted -> server
}

/** A sign-in under way, as Happy Cloud's connect flow follows it: where it stands, and a new member's profile. */
interface SignInSteps {
    val state: StateFlow<ServerSignInState>
    fun choosePhoto(jpeg: ByteArray)
    fun submitName(name: String)
    fun close()
}

/**
 * Signing in to a team server behind an SSO load balancer (edge SSO
 * contract): from a server QR code desktop shows ([ServerInvite]), the
 * only way a phone adds one, `GET /v0/authentication`, the authorization
 * code flow with PKCE in the system browser (a Custom Tab, never a
 * WebView), back through [REDIRECT_URI], the code exchanged, the token
 * checked with the server, a name if the person is new there, health's
 * `instanceId` checked against [expectedInstance], and the server kept as
 * an agent connection. [replacing] signs an existing one in again. The
 * verifier and state live only in this object: a sign-in the app was
 * killed during starts over. Closing records how it ended, whatever
 * retries came before, as the server's ([AnalyticsAccounts]): a team
 * server's `sign_in_completed` (and, for one release, `team_server_signed_in`),
 * a Happy Cloud server new to the phone its `cloud_server_joined`
 * ([joinedVia]), either one's `sign_in_failed`, or `sign_in_cancelled` when a team sign-in is left.
 */
class ServerSignInFlow(
    private val scope: CoroutineScope,
    private val connections: AgentConnections,
    private val auth: ServerAuthClient,
    val replacing: String? = null,
    /** The installation the server must be: the code's, or the one signing in again was. Null: not checked (an older daemon has none). */
    private val expectedInstance: String? = null,
    /** Another member signed in again on [replacing]: the id of the connection of their own that took its place. */
    private val onReplaced: (String) -> Unit = {},
    /** A Happy Cloud server's onboarding, read before it is kept, so it opens on its first step ([com.slopus.happy.onboarding.CloudOnboardingMarks.keepOnboarding]). */
    private val keepOnboarding: (String, JsonObject) -> Unit = { _, _ -> },
    /** Where the sign-in began, for a team server's `sign_in_completed`. */
    private val surface: OnboardingSurface = OnboardingSurface.AddAccount,
    /** How a Happy Cloud server came to be signed in to; null for one just created, which `cloud_server_created` told. */
    private val joinedVia: CloudJoinVia? = CloudJoinVia.SignIn,
    private val record: (AnalyticsEvent, AnalyticsAccount) -> Unit = Analytics::record,
) : SignInSteps {
    private val mutableState = MutableStateFlow<ServerSignInState>(ServerSignInState.Checking(""))
    override val state: StateFlow<ServerSignInState> = mutableState.asStateFlow()

    /** Where the sign-in began, as analytics reads it: [replacing]'s is that account signed in again. */
    val began: OnboardingSurface get() = if (replacing != null) OnboardingSurface.SignInAgain else surface

    private var origin: AgentOrigin? = null
    private var method: OAuthMethod? = null
    private var pending: PendingOAuth? = null
    private var grant: Pair<OAuthGrant, OAuthCredential>? = null

    /** This grant's health named [expectedInstance] ([verify]). */
    private var verified = false

    /** Who this grant signed in, once the server says (a new member: after their name is saved). */
    private var member: String? = null

    /** A new member's profile as the server suggests it: the name shown, the email saved with theirs. */
    private var suggestion: ProfileSuggestion? = null
    private var job: Job? = null
    private var reported = false
    /** The server had no profile for the person: they were asked for a name. */
    private var newMember = false
    /** A team server's sign-in page was opened: `sign_in_started` told. */
    private var begun = false
    /** The sign-in added a connection this phone didn't have: a Happy Cloud server's is its join. */
    private var added = false

    /** The server, waitlisted, is kept on the phone already ([keepWaitlisted]). */
    private var waitlistKept: String? = null
    internal val keptWaitlistId: String? get() = waitlistKept

    /** Where [startWith] gets its token, kept for [retry]. */
    private var tokenSource: (suspend (AgentOrigin) -> Pair<OAuthGrant, OAuthCredential>)? = null

    /**
     * [replacing] is signed in but has no profile on its server yet (the
     * profile gate): asks for the name with the token it has, no browser,
     * from the server's suggestion when it can be read.
     */
    fun onboard(address: String) {
        val parsed = try {
            ServerAuthClient.parseAddress(address)
        } catch (e: ServerAuthException) {
            mutableState.value = ServerSignInState.Failed(null, e.reason)
            return
        }
        origin = parsed
        mutableState.value = ServerSignInState.Finishing(address)
        job?.cancel()
        job = scope.launch {
            suggestion = try {
                replacing?.let { id -> connections.credentials(id)?.let { connections.bearer(id, it) } }?.let { auth.suggestedProfile(parsed, it) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            newMember = true
            mutableState.value = ServerSignInState.NeedsName(address, suggested = suggestion?.name, email = suggestion?.email)
        }
    }

    /**
     * Starts signing in to [address]: a scanned code's origin, or a server
     * signing in again. Never a Happy Cloud server's, whose token is the
     * account's ([startWith], [awaitAccount]): what it advertises is no
     * sign-in an app can use.
     */
    fun start(address: String) {
        val parsed = try {
            ServerAuthClient.parseAddress(address)
        } catch (e: ServerAuthException) {
            mutableState.value = ServerSignInState.Failed(null, e.reason)
            return
        }
        origin = parsed
        if (HappyCloud.isServer(parsed.value)) {
            mutableState.value = ServerSignInState.Failed(parsed.value, ServerAuthException.Reason.SignInRequired)
            return
        }
        mutableState.value = ServerSignInState.Checking(parsed.value)
        run(parsed.value) {
            // Display order: the first sign-in this app knows is the server's own choice.
            val first = auth.discover(parsed).first()
            // Refused before the browser: its token endpoint would be another site's.
            if (!first.oneSite) throw ServerAuthException(ServerAuthException.Reason.CrossOrigin)
            method = first
            mutableState.value = ServerSignInState.Ready(parsed.value, first)
        }
    }

    /** The page the browser opens, starting a fresh sign-in each time; null when nothing is ready to sign in to. */
    fun browserUrl(): String? {
        val origin = origin ?: return null
        val method = method ?: return null
        val next = try {
            auth.begin(origin, method, REDIRECT_URI)
        } catch (e: ServerAuthException) {
            mutableState.value = ServerSignInState.Failed(origin.value, e.reason)
            return null
        }
        pending = next
        // A team server's page opened: its sign-in begun, once however often the page is opened again.
        if (!begun) {
            begun = true
            record(AnalyticsEvent.SignInStarted(SignInFlow.TeamServer, began), AnalyticsAccounts.server(origin.value))
        }
        mutableState.value = ServerSignInState.InBrowser(origin.value, method)
        return next.authorizeUrl
    }

    /** The browser came back to the redirect URI with [uri]. One that isn't this sign-in's is ignored. */
    fun callback(uri: String) {
        val pending = pending ?: return
        // A page left open from an earlier try comes back with another state: not this sign-in's.
        // A malformed one (any app can send it) is not this sign-in's either.
        if (!pending.isCallback(uri) || ServerAuthClient.query(uri)?.get("state") != pending.state || mutableState.value !is ServerSignInState.InBrowser) return
        this.pending = null
        val server = pending.origin.value
        mutableState.value = ServerSignInState.Finishing(server)
        run(server) { signedIn(pending.origin, auth.complete(pending, uri)) }
    }

    /**
     * Signs in to [address] with a token got without a browser: a Happy
     * Cloud server's, from the account ([CloudAccount.serverToken]). Then as
     * after the browser: checked with the server, a name if new, kept.
     */
    fun startWith(address: String, token: suspend (AgentOrigin) -> Pair<OAuthGrant, OAuthCredential>) {
        tokenSource = token
        val parsed = try {
            ServerAuthClient.parseAddress(address)
        } catch (e: ServerAuthException) {
            mutableState.value = ServerSignInState.Failed(null, e.reason)
            return
        }
        origin = parsed
        mutableState.value = ServerSignInState.Finishing(parsed.value)
        // Never a wait without end: past its time it has failed, to try again.
        run(parsed.value, limit = CONNECT_MILLIS) { signedIn(parsed, token(parsed)) }
    }

    /**
     * [startWith], once the Happy Cloud account is signed in: until then
     * [ServerSignInState.AccountRequired], and [retry] starts it. False,
     * with nothing changed, where there is no token source to wait with.
     */
    fun awaitAccount(address: String? = origin?.value, token: (suspend (AgentOrigin) -> Pair<OAuthGrant, OAuthCredential>)? = tokenSource): Boolean {
        tokenSource = token ?: return false
        val parsed = try {
            ServerAuthClient.parseAddress(address ?: return false)
        } catch (e: ServerAuthException) {
            mutableState.value = ServerSignInState.Failed(null, e.reason)
            return true
        }
        job?.cancel()
        origin = parsed
        mutableState.value = ServerSignInState.AccountRequired(parsed.value)
        return true
    }

    /** Resume the admitted server with its kept sign-in, not a second account token or a browser. */
    fun resumeKept(address: String, id: String) {
        waitlistKept = id
        startWith(address) {
            try {
                connections.serverGrant(id) ?: throw ServerAuthException(ServerAuthException.Reason.SignInRequired)
            } catch (e: AgentConnectionException) {
                if (e.reason == AgentConnectionException.Reason.SignInRequired) throw ServerAuthException(ServerAuthException.Reason.SignInRequired, e)
                throw e
            }
        }
    }

    /**
     * A grant for [origin] in hand: on Happy Cloud, let in first (a server
     * may hold its members on a waitlist); then checked with the server,
     * kept, or a new member asked for a name first.
     */
    private suspend fun signedIn(origin: AgentOrigin, signedIn: Pair<OAuthGrant, OAuthCredential>) {
        grant = signedIn
        verified = false
        if (tokenSource != null && !admitted(origin)) return
        enter(origin)
    }

    /** The grant held, let in: checked with the server, then kept, or a new member asked for a name first. */
    private suspend fun enter(origin: AgentOrigin) {
        val token = grant?.first?.access?.value ?: return
        val (authenticated, userId) = auth.check(origin, token)
        if (!authenticated) throw ServerAuthException(ServerAuthException.Reason.Rejected)
        member = userId
        if (userId != null) return finish()
        // A new member: checked before the name, so none is saved on another server, unless health is behind the profile gate too.
        verify(origin, token, beforeProfile = true)
        suggestion = auth.suggestedProfile(origin, token)
        newMember = true
        mutableState.value = ServerSignInState.NeedsName(origin.value, suggested = suggestion?.name, email = suggestion?.email)
    }

    /** Whether the Happy Cloud server at [origin] lets the grant held in; when it doesn't, that is the screen. */
    private suspend fun admitted(origin: AgentOrigin): Boolean {
        var token = grant?.first?.access?.value ?: return false
        val access = try {
            auth.access(origin, token)
        } catch (e: ServerAuthException) {
            if (e.reason != ServerAuthException.Reason.SignInRequired) throw e
            token = renewed(token) ?: throw e
            auth.access(origin, token)
        }
        if (access == ServerAccess.Active) return true
        if (access == ServerAccess.Waitlisted && HappyCloud.isServer(origin.value)) keepWaitlisted(origin)
        mutableState.value = ServerSignInState.Restricted(origin.value, access)
        return false
    }

    /**
     * Keeps the Happy Cloud server at [origin], waitlisted, signed in with
     * the grant held: across a restart it is still there, and ready the
     * moment the server lets its member in. Once kept, not again; one that
     * can't be kept leaves the waitlist on screen as it was.
     */
    private suspend fun keepWaitlisted(origin: AgentOrigin) {
        if (waitlistKept != null) return
        val (granted, credential) = grant ?: return
        try {
            val kept = connections.keepServer(
                origin, credential, granted.access,
                fallbackName = HappyCloud.handle(origin.value) ?: origin.host,
                replacing = replacing,
                admission = ServerAccess.Waitlisted,
            )
            waitlistKept = kept.account.id
            if (kept.added) added = true
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("ServerSignIn", "Couldn't keep waitlist sign-in: ${e.javaClass.simpleName}")
        }
    }

    /**
     * A waitlisted server asked again with the grant held (its screen asks
     * every so often while shown, and on coming back): in, as if at once,
     * when it lets the member in. One not reached stays as it was.
     */
    fun recheck() {
        val origin = origin ?: return
        val restricted = mutableState.value as? ServerSignInState.Restricted ?: return
        if (grant == null || job?.isActive == true) return
        run(origin.value) {
            val admitted = try {
                val kept = waitlistKept
                if (kept == null) admitted(origin) else when (val access = connections.recheckAccess(kept)) {
                    null -> {
                        if (connections.accounts.value.any { it.id == kept && it.sessionEnded }) {
                            mutableState.value = ServerSignInState.Failed(origin.value, ServerAuthException.Reason.SignInRequired)
                        }
                        false
                    }
                    ServerAccess.Active -> {
                        grant = connections.serverGrant(kept) ?: throw ServerAuthException(ServerAuthException.Reason.SignInRequired)
                        true
                    }
                    else -> {
                        mutableState.value = restricted.copy(access = access)
                        false
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                mutableState.value = restricted
                return@run
            }
            if (!admitted) return@run
            mutableState.value = ServerSignInState.Finishing(origin.value)
            enter(origin)
        }
    }

    /** [jpeg], a prepared picture, as the new member's: sent once their name is. */
    override fun choosePhoto(jpeg: ByteArray) {
        val asking = mutableState.value as? ServerSignInState.NeedsName ?: return
        if (!asking.saving) mutableState.value = asking.copy(photo = jpeg)
    }

    /**
     * A new member's name, with the email the server suggested, saved
     * before the server is kept; then the picture they chose, if any, as
     * the daemon takes nothing else before the name. A picture that doesn't
     * go up doesn't keep them out ([ServerSignInState.Done.photoFailed]).
     */
    override fun submitName(name: String) {
        val origin = origin ?: return
        val asking = mutableState.value as? ServerSignInState.NeedsName ?: return
        if (asking.saving) return
        val granted = grant?.first?.access
        if (granted == null && replacing == null) return
        val trimmed = name.trim().takeIf { it.isNotEmpty() } ?: return
        val email = suggestion?.email
        mutableState.value = asking.copy(saving = true, failed = false)
        job = scope.launch {
            var token = ""
            // The access token expired while the person typed: refreshed once, and sent again.
            suspend fun send(request: suspend (String) -> Unit) {
                try {
                    request(token)
                } catch (e: ServerAuthException) {
                    if (e.reason != ServerAuthException.Reason.SignInRequired) throw e
                    token = renewed(token) ?: throw e
                    request(token)
                }
            }
            try {
                token = granted?.value ?: replacing?.let { id ->
                    connections.bearer(id, connections.credentials(id) ?: throw ServerAuthException(ServerAuthException.Reason.SignInRequired))
                }!!
                send { auth.saveName(origin, it, trimmed, email) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                mutableState.value = asking.copy(saving = false, failed = true)
                return@launch
            }
            val photoFailed = asking.photo?.let { jpeg ->
                try {
                    send { auth.savePhoto(origin, it, jpeg) }
                    false
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    true
                }
            } ?: false
            try {
                finish(photoFailed, profiled = true)
            } catch (e: CancellationException) {
                throw e
            } catch (e: ServerAuthException) {
                mutableState.value = ServerSignInState.Failed(origin.value, e.reason)
            } catch (_: Exception) {
                mutableState.value = ServerSignInState.Failed(origin.value, ServerAuthException.Reason.Unreachable)
            }
        }
    }

    /** A newer token than [stale]: the fresh grant's refreshed (and kept, as it rotates), or the connection's. */
    private suspend fun renewed(stale: String): String? {
        waitlistKept?.let { id ->
            val token = connections.renew(id, stale)
            grant = connections.serverGrant(id)
            return token
        }
        val (_, credential) = grant ?: return replacing?.let { connections.renew(it, stale) }
        if (!credential.canRefresh) return null
        val (access, next) = auth.refresh(credential, origin ?: return null)
        grant = OAuthGrant(access, next.refreshToken) to next
        return access.value
    }

    /** After a failure: the server's sign-in if it was found, else the server asked again. Without an address there is nothing to retry. */
    fun retry() {
        val origin = origin ?: return
        tokenSource?.let { return startWith(origin.value, it) }
        val method = method
        if (method != null) mutableState.value = ServerSignInState.Ready(origin.value, method) else start(origin.value)
    }

    override fun close() {
        job?.cancel()
        pending = null
        grant = null
        if (reported) return
        reported = true
        val cloud = HappyCloud.isServer(origin?.value)
        val method = if (cloud) SignInMethod.HappyCloud else SignInMethod.TeamServer
        // Only a connection new to this phone is a join.
        val state = mutableState.value
        val events = when (state) {
            is ServerSignInState.Done -> when {
                cloud -> listOfNotNull(joinedVia?.takeIf { added }?.let(AnalyticsEvent::CloudServerJoined))
                else -> listOf(
                    AnalyticsEvent.SignInCompleted(SignedInWith.TeamServer, isNewAccount = newMember, began),
                    AnalyticsEvent.TeamServerSignedIn,
                )
            }
            is ServerSignInState.Failed -> listOfNotNull(
                AnalyticsEvent.SignInFailed(method, AnalyticsReasons.signIn(state.reason)),
                // A Happy Cloud server that would have been added: its join failed.
                joinFailedVia?.takeIf { cloud && replacing == null }?.let {
                    AnalyticsEvent.CloudServerJoinFailed(it, if (state.reason == ServerAuthException.Reason.Unreachable) JoinError.Unreachable else JoinError.Unknown)
                },
            )
            // A person can also leave during the callback or at the name prompt.
            else -> when {
                state is ServerSignInState.NeedsName && state.failed -> listOf(AnalyticsEvent.SignInFailed(method, SignInError.ProfileRequired))
                begun -> listOf(AnalyticsEvent.SignInCancelled(SignInFlow.TeamServer, began))
                else -> emptyList()
            }
        }
        val account = (state as? ServerSignInState.Done)?.account?.let { AnalyticsAccounts.of(it) } ?: AnalyticsAccounts.server(origin?.value)
        events.forEach { record(it, account) }
    }

    /** How a Happy Cloud server that couldn't be added was being added, as `cloud_server_join_failed` names it. */
    private val joinFailedVia: JoinFailedVia? get() = when (joinedVia) {
        CloudJoinVia.InviteLink -> JoinFailedVia.InviteLink
        CloudJoinVia.SignIn -> JoinFailedVia.SignIn
        CloudJoinVia.InviteCode, null -> null
    }

    private suspend fun finish(photoFailed: Boolean = false, profiled: Boolean = false) {
        val origin = origin ?: return
        val onboarded = replacing.takeIf { grant == null }
        if (onboarded != null) {
            // Onboarded with the token it had: the connection goes on as it was.
            connections.update(onboarded) { it.copy(signInRequired = false, profileRequired = false) }
            connections.accounts.value.firstOrNull { it.id == onboarded }?.let { mutableState.value = ServerSignInState.Done(it, photoFailed, profiled) }
            return
        }
        val (granted, credential) = grant ?: return
        if (!verified) verify(origin, granted.access.value)
        // Kept as this member's: another's connection on this server is never reused.
        val userId = member ?: auth.check(origin, granted.access.value).let { (authenticated, userId) -> userId.takeIf { authenticated } }
            ?: throw ServerAuthException(ServerAuthException.Reason.Rejected)
        // Its onboarding first, given up after a few seconds: home then reads it itself.
        val onboarding = if (HappyCloud.isServer(origin.value)) withTimeoutOrNull(ONBOARDING_READ_MILLIS) { auth.onboarding(origin, granted.access.value) } else null
        val kept = connections.keepServer(origin, credential.copy(userId = userId), granted.access, fallbackName = HappyCloud.handle(origin.value) ?: origin.host, replacing = replacing)
        val account = kept.account
        onboarding?.let { keepOnboarding(account.onboardingKey, it) }
        // Kept while waitlisted, it was added then.
        added = kept.added || added
        grant = null
        mutableState.value = ServerSignInState.Done(account, photoFailed, profiled)
        if (replacing != null && account.id != replacing) onReplaced(account.id)
    }

    /**
     * Keeps the sign-in only if health at [origin] names [expectedInstance]
     * (contract §8): the code's installation, or the one signing in again
     * was. Otherwise the credential is dropped and it is WrongServer, as it
     * is for a health that names none. [beforeProfile]: a new member's
     * health may be behind the profile gate, and is then checked after the
     * name instead.
     */
    private suspend fun verify(origin: AgentOrigin, token: String, beforeProfile: Boolean = false) {
        if (expectedInstance == null) {
            verified = true
            return
        }
        val instanceId = try {
            auth.instanceId(origin, token)
        } catch (e: ServerAuthException) {
            if (beforeProfile && e.reason == ServerAuthException.Reason.SignInRequired) return
            throw e
        }
        if (instanceId != expectedInstance) {
            grant = null
            throw ServerAuthException(ServerAuthException.Reason.WrongServer)
        }
        verified = true
    }

    /**
     * [block] as the sign-in's one job, its failure said. Past [limit] it
     * has failed (TimedOut) at once and is let go, whatever it is waiting
     * on: a request blocked on its socket can't be cut short, but nothing
     * it answers late changes the screen.
     */
    private fun run(server: String, limit: Long? = null, block: suspend () -> Unit) {
        job?.cancel()
        val attempt = scope.launch {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: ServerAuthException) {
                // Let go of (timed out, or another attempt): what it says late is no one's.
                if (isActive) mutableState.value = ServerSignInState.Failed(server, e.reason)
            } catch (_: Exception) {
                if (isActive) mutableState.value = ServerSignInState.Failed(server, ServerAuthException.Reason.Unreachable)
            }
        }
        job = attempt
        if (limit != null) {
            scope.launch {
                delay(limit)
                val waiting = mutableState.value.let { it is ServerSignInState.Checking || it is ServerSignInState.Finishing }
                if (job === attempt && attempt.isActive && waiting) {
                    attempt.cancel()
                    mutableState.value = ServerSignInState.Failed(server, ServerAuthException.Reason.TimedOut)
                }
            }
        }
    }

    companion object {
        /**
         * The redirect URI, the same on every platform and flavor (edge SSO
         * contract §2): what admins allow-list. `happy` is the app's own
         * scheme; MainActivity takes this host and path before Happy links.
         */
        const val REDIRECT_URI = "happy://oauth/callback"
        /** [REDIRECT_URI]'s scheme, which an Auth Tab hands back to the app. */
        const val REDIRECT_SCHEME = "happy"

        fun isRedirect(uri: String): Boolean = uri.substringBefore('?').substringBefore('#') == REDIRECT_URI

        private const val ONBOARDING_READ_MILLIS = 4_000L
        /** How long a Happy Cloud server's sign-in may go on: desktop's invite accept's. */
        const val CONNECT_MILLIS = 30_000L
    }
}

/**
 * A name for a new member who has none to give (an account signed up with its email alone): the email's local part,
 * its `+tag` dropped and its dots, dashes and underscores read as spaces, each word capitalised (`sam.lee+happy@…` is
 * "Sam Lee"). Null where there is no email, or nothing of a name in it.
 */
fun nameFromEmail(email: String?): String? {
    val local = email?.substringBefore('@')?.substringBefore('+')?.trim().orEmpty()
    val words = local.split('.', '_', '-', ' ').filter { it.isNotBlank() }
    if (words.isEmpty()) return null
    return words.joinToString(" ") { word -> word.replaceFirstChar { it.titlecase() } }.take(MAX_SUGGESTED_NAME)
}

private const val MAX_SUGGESTED_NAME = 60
