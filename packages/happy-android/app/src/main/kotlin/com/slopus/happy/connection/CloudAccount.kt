package com.slopus.happy.connection

import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.analytics.SignInError
import com.slopus.happy.cloudflow.Home
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import com.slopus.happy.auth.ExpoSecureStore
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** A server the account is on (`GET /v1/servers`). */
@Serializable
data class CloudServer(
    val id: String,
    val name: String,
    val url: String,
    /** The account's role there; the accounts service no longer lists it since roles moved to the server (`GET /v0/permissions`). */
    val role: String? = null,
    val createdAt: String? = null,
    /** The server's own name for itself (its node name); [name] until it has one. */
    val displayName: String? = null,
    val image: CloudServerImage? = null,
    /** Its onboarding chat is open: the flow opens the chat, not the server ([CloudOnboardingChat]). */
    @SerialName("onboarding_chat_open") val onboardingChatOpen: Boolean = false,
    /**
     * The account's private server, its alone (`"private": true`, absent on a team's). An account has at most
     * one; it is listed first, and without a display name of its own it is "Personal" (happy-cluster docs/private-servers.md).
     */
    @SerialName("private") val isPrivate: Boolean = false,
) {
    /** The server's origin, as its connection keeps it; null for a URL that isn't one. */
    val origin: String? get() = runCatching { ServerAuthClient.parseAddress(url).value }.getOrNull()
    val owner: Boolean get() = role == "owner"
    val title: String get() = displayName?.takeIf { it.isNotBlank() } ?: name

    /** Its display name, if it has one of its own (not just [name]). */
    val ownDisplayName: String? get() = displayName?.takeIf { it.isNotBlank() && it != name }

    /**
     * Its name as the app says it: its display name, and a private server's generated host label never ([personal],
     * "Personal", without one). The steps and the server list say the same.
     */
    fun shownTitle(personal: String): String = if (isPrivate) ownDisplayName ?: personal else title
}

/** A server's picture: its ThumbHash to paint first, and its bytes at [url] on the API's origin, with the account's session. */
@Serializable
data class CloudServerImage(val thumbhash: String? = null, val width: Int? = null, val height: Int? = null, val url: String)

/**
 * A way to sign in to the account, by the accounts service's `provider`
 * hint. Apple and GitHub are web sign-ins on Android (Apple has no native
 * one here). Google signs in on the phone through Credential Manager
 * ([CloudAccount.signInWithGoogle]), and on the web where it has no account
 * to offer. Email is no provider: its code is asked for and typed in the
 * app ([CloudAccount.startEmail], [CloudAccount.verifyEmail]).
 */
enum class CloudProvider(val id: String) { Apple("apple"), GitHub("github"), Google("google") }

/** The account as the API names it (`GET /v1/me`). */
@Serializable
data class CloudMe(
    val id: String,
    val name: String?,
    val email: String?,
    val username: String? = null,
)

/**
 * A fresh key for one server create the person asked for (`POST /v1/servers`'s `idempotency_key`): a UUID v4,
 * made once as the create starts and sent on every retry of it, never again for another.
 */
fun newIdempotencyKey(): String = java.util.UUID.randomUUID().toString()

/** What `GET /v1/servers/availability` says of a name. */
enum class CloudName { Available, Taken, Reserved, Invalid }

/**
 * Why a Happy Cloud call failed, from its `code` where it gave one, with
 * the service's own sentence ([error]) where it said one.
 */
class CloudException(val reason: Reason, val error: String? = null) : Exception(reason.name) {
    /** How the connection failed, where it did ([NetworkFailure.of]). */
    val failure: NetworkFailure? get() = NetworkFailure.of(cause)

    enum class Reason {
        Taken,
        Invalid,
        NotFound,
        SignInRequired,
        Unreachable,
        Failed,
        /** `409 limit`: no more servers for this account while Happy Cloud has a waitlist; [error] says so. */
        Limit,
    }
}

/** How a test account's password sign-in went ([CloudAccount.signInWithPassword]). */
sealed interface PasswordSignIn {
    data object SignedIn : PasswordSignIn

    /** A wrong login or password, or a disabled account: the service says the same for all three. */
    data object Wrong : PasswordSignIn

    /** Too many wrong tries; it opens again in [minutes]. */
    data class Locked(val minutes: Long) : PasswordSignIn

    data class Failed(val reason: CloudException.Reason) : PasswordSignIn
}

/** How asking for an email code ([CloudAccount.startEmail]) or typing it ([CloudAccount.verifyEmail]) went. */
sealed interface EmailSignIn {
    /** The code is on its way to the address. */
    data object Sent : EmailSignIn

    data object SignedIn : EmailSignIn

    /** `invalid_email`: not an address the service takes. */
    data object InvalidEmail : EmailSignIn

    /** `invalid_code`: wrong, or expired; the service doesn't say which. */
    data object InvalidCode : EmailSignIn

    /** `unavailable`: the service couldn't reach its email sign-in just now. */
    data object Unavailable : EmailSignIn

    /** `unsupported_provider`: this service has no email sign-in; [message] is its own words, shown as they came. */
    data class Unsupported(val message: String?) : EmailSignIn

    /** `429 rate_limited`: nothing more for [seconds]; [message] is the service's own words. */
    data class RateLimited(val seconds: Long, val message: String?) : EmailSignIn

    data class Failed(val reason: CloudException.Reason) : EmailSignIn
}

/**
 * How the account's sign-ins are told to analytics ([CloudAccount]'s
 * `report`). [signedIn], as one works ([again]: after its session ended),
 * answers what tells its `sign_in_completed`, given whether the app's own
 * first list of servers after it was empty (null: none was listed); or
 * null while analytics is off, and then nothing waits. [failed] with why.
 * [started] as one begins (a provider pressed, an email's code asked for),
 * [cancelled] as one begun is left with no answer. Each with the way it
 * was made (`way`), null for none of them (a test account's password).
 */
class CloudSignInReport(
    val signedIn: (again: Boolean, way: CloudLastSignIn.Method?) -> ((isNewAccount: Boolean?) -> Unit)?,
    val failed: (SignInError, way: CloudLastSignIn.Method?) -> Unit,
    val started: (again: Boolean, way: CloudLastSignIn.Method?) -> Unit = { _, _ -> },
    val cancelled: (again: Boolean, way: CloudLastSignIn.Method?) -> Unit = { _, _ -> },
)

/** Where the Happy Cloud account stands. */
sealed interface CloudAccountState {
    /** [expired]: it was signed in, and its session ended (its refresh was refused, or the API refused it twice). */
    data class SignedOut(val expired: Boolean = false) : CloudAccountState

    /** The account's sign-in page is open; the app waits for it to come back. */
    data object InBrowser : CloudAccountState

    data object Finishing : CloudAccountState

    data object SignedIn : CloudAccountState

    /** [failure]: how the connection failed, where it did; the page words it ([com.slopus.happy.ui.connection.networkProblem]). */
    data class Failed(val reason: ServerAuthException.Reason, val failure: NetworkFailure? = null) : CloudAccountState
}

/**
 * The person's Happy Cloud account (accounts split, contract v1). [origin],
 * the accounts service, only signs them in: the authorization code flow
 * and PKCE in the system browser (`scope=openid`, no `resource`), or its
 * `/v2/auth` routes with no browser, for a five-minute identity token whose
 * `aud` names this app (`happy`). [api], the cluster's, turns that into the
 * account's session (`POST /v1/session`): an access token and a rotating
 * refresh token, sealed by Android Keystore, for picking, creating or joining
 * servers, each of which then gets a server token of its own
 * ([serverToken]), the long-lived session. The access token is refreshed at
 * [api]'s `/token` as it runs out and once on a 401; a refresh refused, or
 * a second 401, signs the account out ([CloudAccountState.SignedOut]
 * `expired`), while one that couldn't be asked (offline, a 5xx, a 429)
 * keeps it. The session goes only to [api], never to a server or [origin].
 */
class CloudAccount(
    private val scope: CoroutineScope,
    val origin: AgentOrigin,
    val api: AgentOrigin,
    private val auth: ServerAuthClient,
    http: OkHttpClient,
    private val now: () -> Long = System::currentTimeMillis,
    /**
     * Told how each sign-in ended, for analytics: `sign_in_completed` once
     * the session began (with whether the app's own next [servers] read
     * found none), `sign_in_failed` with why; leaving one tells nothing.
     * Nothing is ever read for it alone.
     */
    private val report: CloudSignInReport? = null,
    private val store: ExpoSecureStore? = null,
) : CloudInviteService {
    private val http = http.newBuilder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    private val mutableState = MutableStateFlow<CloudAccountState>(CloudAccountState.SignedOut())
    val state: StateFlow<CloudAccountState> = mutableState.asStateFlow()

    private var pending: PendingOAuth? = null
    /** [pending]'s number among the sign-ins begun ([signInMark]). */
    private var pendingAttempt = 0L
    @Volatile private var session: Session? = null
    /** Sign-ins begun so far, by any way in: each takes the next number as it starts. */
    private val attempts = java.util.concurrent.atomic.AtomicLong()
    private val mutableSignIn = MutableStateFlow<Long?>(null)

    /**
     * The sign-in the session came from, by its number; null signed out.
     * It is who the account is: a refresh keeps it, and signing out, or in
     * again, changes it. A call pinned to one ([acceptInvite],
     * [serverToken]) is never sent under another's session.
     */
    override val signIn: StateFlow<Long?> = mutableSignIn.asStateFlow()

    /** The number of the latest sign-in begun: one begun after this was read has a higher one, whenever it lands. */
    override fun signInMark(): Long = attempts.get()

    private class Session(val grant: CloudSession, val signIn: Long)

    private val sessions = CloudSessions(scope, store, origin, api, now, rotate = { token ->
        auth.refresh(OAuthCredential(method.id, CLIENT_ID, tokenUrl, token, "${api.value}/"), api, account = true)
    }, expired = ::expired)
    val profiles get() = sessions.profiles
    val ready get() = sessions.ready
    val locked get() = sessions.locked
    val selected get() = session?.grant?.me

    suspend fun restore(open: CloudMembership? = null) {
        val mark = attempts.get()
        sessions.restore()
        // Restore only the account behind the open server, or an unambiguous sole account. Never count this
        // as consent to an invite's sign-in, or replace a selection made while the Keystore was opening.
        val id = if (open != null) open.takeIf(sessions::owns)?.accountId else profiles.value.singleOrNull()?.me?.id
        if (mark == 0L && id != null && attempts.compareAndSet(mark, 1L)) sessions.session(id)?.let { choose(it, 1L) }
    }

    fun foregrounded() = sessions.foreground()
    fun belongsTo(binding: CloudMembership?, id: String) = sessions.owns(binding) && binding?.accountId == id
    fun membership(serverId: String) = selected?.let { CloudMembership(sessions.deployment, it.id, serverId) }

    /** A tap on an old list must never transfer to a later sign-in, even for the same ID. */
    internal fun choose(profile: CloudProfile): Long? {
        val saved = sessions.session(profile) ?: return null
        val attempt = attempts.incrementAndGet()
        choose(saved, attempt)
        return session?.takeIf { it.signIn == attempt && it.grant === saved }?.signIn
    }

    fun choose(id: String): Boolean {
        val saved = sessions.session(id) ?: return false
        choose(saved, attempts.incrementAndGet())
        return true
    }

    @Synchronized
    private fun choose(saved: CloudSession, attempt: Long) {
        if (attempt != attempts.get() || (saved.me != null && sessions.session(saved.me.id) !== saved)) return
        pending = null
        signInMethod = saved.method
        hold(Session(saved, attempt))
        mutableState.value = CloudAccountState.SignedIn
    }

    /** The way each sign-in begun was made, by its number, until it lands. */
    private val methods = java.util.concurrent.ConcurrentHashMap<Long, CloudLastSignIn.Method>()

    /**
     * The way the session was made (Apple, Google, GitHub, email), for the
     * label the phone keeps of it ([CloudLastSignIn]); null signed out, or
     * signed in with a test account's password.
     */
    @Volatile var signInMethod: CloudLastSignIn.Method? = null
        private set

    /** The last session ended on its own ([expire]): the next sign-in is that account signed in again. */
    @Volatile private var ended = false

    /** The next sign-in is the account whose session ended signing in again ([ended]), for analytics' `surface`. */
    val signsInAgain: Boolean get() = ended

    /** The first list of servers read in a sign-in, by its number: whether it was empty. */
    private val listed = MutableStateFlow<Pair<Long, Boolean>?>(null)

    /** The session, and with it [signIn], changes here only. */
    private fun hold(next: Session?) {
        synchronized(images) { images.evictAll() }
        session = next
        if (next == null) signInMethod = null
        mutableSignIn.value = next?.signIn
    }

    /** The accounts service's identity-only sign-in: the contract fixes its endpoints, so nothing is discovered. */
    private val method = OAuthMethod(
        id = "happy-accounts",
        name = "Happy Cloud",
        authorizationUrl = "${origin.value}/authorize",
        tokenUrl = "${origin.value}/token",
        clientId = CLIENT_ID,
        scope = "openid",
    )

    /** Where every Happy Cloud session refreshes, the account's and its servers' alike. */
    private val tokenUrl = "${api.value}/token"

    /**
     * [provider]'s sign-in, starting a fresh one each time: the PKCE request
     * with `provider=apple`, `github` or `google`, which makes the accounts
     * service skip its chooser and redirect straight to that provider (an
     * unknown provider shows the chooser).
     */
    fun browserUrl(provider: CloudProvider, continuingGoogle: Boolean = false): String {
        val next = auth.begin(origin, method, ServerSignInFlow.REDIRECT_URI)
        val way = CloudLastSignIn.Method.of(provider)
        if (mutableState.value == CloudAccountState.InBrowser && methods[pendingAttempt] != way) browserGivenUp()
        methods.remove(pendingAttempt)
        pending = next
        pendingAttempt = attempts.incrementAndGet()
        methods[pendingAttempt] = way
        // Opened again while the page is out: the same attempt, told once.
        if (!continuingGoogle && mutableState.value != CloudAccountState.InBrowser) report?.started?.invoke(ended, way)
        mutableState.value = CloudAccountState.InBrowser
        return next.authorizeUrl.toHttpUrl().newBuilder().addQueryParameter("provider", provider.id).build().toString()
    }

    /**
     * The browser's sign-in ended with no redirect: its tab closed, the
     * browser couldn't open, or the app came back without an answer. Back to
     * signed out, every button ready again; one already finishing goes on.
     */
    fun browserGivenUp() {
        if (mutableState.value != CloudAccountState.InBrowser) return
        val way = methods.remove(pendingAttempt)
        pending = null
        mutableState.value = CloudAccountState.SignedOut()
        report?.cancelled?.invoke(ended, way)
    }

    /** The browser came back to the redirect URI with [uri]; one that isn't this sign-in's is ignored. */
    fun callback(uri: String) {
        val pending = pending ?: return
        if (!pending.isCallback(uri) || ServerAuthClient.query(uri)?.get("state") != pending.state || mutableState.value != CloudAccountState.InBrowser) return
        this.pending = null
        val attempt = pendingAttempt
        val way = methods[attempt]
        mutableState.value = CloudAccountState.Finishing
        scope.launch {
            val result = try {
                startSession(auth.identity(pending, uri), attempt)
            } catch (e: CancellationException) {
                throw e
            } catch (e: ServerAuthException) {
                CloudAccountState.Failed(e.reason, e.failure)
            } catch (e: Exception) {
                CloudAccountState.Failed(ServerAuthException.Reason.Unreachable, NetworkFailure.of(e))
            }
            if (attempts.get() == attempt) {
                mutableState.value = result
                told(result, way)
            }
        }
    }

    /**
     * Signs in with a test account's [login] and [password] (`POST
     * /v2/auth/password`, no browser), for the same session as the
     * browser's sign-in. Test accounts exist only when an operator makes one.
     * The password goes to [origin] in this one request and is kept nowhere.
     */
    suspend fun signInWithPassword(login: String, password: String): PasswordSignIn {
        report?.started?.invoke(ended, null)
        val attempt = attempts.incrementAndGet()
        val (status, body) = try {
            send("POST", origin, "/v2/auth/password", JsonObject(mapOf("login" to JsonPrimitive(login), "password" to JsonPrimitive(password))), token = null)
        } catch (e: CancellationException) {
            report?.cancelled?.invoke(ended, null)
            throw e
        } catch (e: CloudException) {
            told(e.reason, null)
            return PasswordSignIn.Failed(e.reason)
        }
        return when {
            status == 200 -> signedInWith(body, attempt)?.let { PasswordSignIn.Failed(it) } ?: PasswordSignIn.SignedIn
            status == 429 -> PasswordSignIn.Locked((((body?.get("retryAfter") as? JsonPrimitive)?.contentOrNull?.toLongOrNull() ?: LOCKOUT_SECONDS) + 59) / 60)
            status == 401 || status == 400 -> PasswordSignIn.Wrong
            status >= 500 -> PasswordSignIn.Failed(CloudException.Reason.Unreachable)
            else -> PasswordSignIn.Failed(CloudException.Reason.Failed)
        }.also { result ->
            when (result) {
                is PasswordSignIn.Failed -> told(result.reason, null)
                is PasswordSignIn.Locked -> report?.failed(SignInError.RateLimited, null)
                PasswordSignIn.Wrong -> report?.failed(SignInError.Rejected, null)
                PasswordSignIn.SignedIn -> Unit
            }
        }
    }

    /**
     * Signs in with Google on the phone: [credential] asks Credential Manager
     * for an ID token bound to a fresh random nonce, and `POST
     * /v2/auth/native` trades it, with the same raw nonce, for an identity
     * token and so the same session as the browser's. The
     * welcome waits ([CloudAccountState.Finishing]) from the sheet's opening
     * to the answer; a cancel goes back to signed out, saying nothing. Returns
     * false when the phone had no Google sign-in to offer (no account, no
     * Google Play services), for the browser's instead.
     */
    suspend fun signInWithGoogle(credential: suspend (nonce: String) -> GoogleCredential): Boolean {
        // A second press before the first one's sheet: that one goes on.
        if (mutableState.value == CloudAccountState.Finishing) return true
        pending = null
        val attempt = attempts.incrementAndGet()
        methods[attempt] = CloudLastSignIn.Method.Google
        report?.started?.invoke(ended, CloudLastSignIn.Method.Google)
        mutableState.value = CloudAccountState.Finishing
        try {
            val nonce = nonce()
            val got = credential(nonce)
            if (got == GoogleCredential.Cancelled) report?.cancelled?.invoke(ended, CloudLastSignIn.Method.Google)
            val result = when (got) {
                is GoogleCredential.Token -> signInNatively(CloudProvider.Google, got.idToken, nonce, attempt)
                GoogleCredential.Cancelled, GoogleCredential.Unavailable -> CloudAccountState.SignedOut()
                GoogleCredential.Failed -> CloudAccountState.Failed(ServerAuthException.Reason.Denied)
            }
            if (attempts.get() != attempt) return true
            mutableState.value = result
            told(result, CloudLastSignIn.Method.Google)
            return got != GoogleCredential.Unavailable
        } finally {
            // Left before an answer (the screen went): not waiting any more.
            if (attempts.get() == attempt && mutableState.value == CloudAccountState.Finishing) {
                report?.cancelled?.invoke(ended, CloudLastSignIn.Method.Google)
                mutableState.value = CloudAccountState.SignedOut()
            }
        }
    }

    /** `POST /v2/auth/native`: a 401 is the ID token refused, never a session ending; nothing was signed in yet. */
    private suspend fun signInNatively(provider: CloudProvider, idToken: String, nonce: String, attempt: Long): CloudAccountState {
        val body = JsonObject(mapOf("provider" to JsonPrimitive(provider.id), "idToken" to JsonPrimitive(idToken), "nonce" to JsonPrimitive(nonce)))
        val (status, root) = try {
            send("POST", origin, "/v2/auth/native", body, token = null)
        } catch (e: CloudException) {
            return CloudAccountState.Failed(ServerAuthException.Reason.Unreachable, e.failure)
        }
        return when {
            status == 200 -> try {
                startSession(ServerAuthClient.identityToken(root, CLIENT_ID), attempt)
            } catch (e: ServerAuthException) {
                CloudAccountState.Failed(e.reason)
            }
            status == 401 -> CloudAccountState.Failed(ServerAuthException.Reason.Rejected)
            status >= 500 -> CloudAccountState.Failed(ServerAuthException.Reason.Unreachable)
            else -> CloudAccountState.Failed(ServerAuthException.Reason.Denied)
        }
    }

    /**
     * The account's session for [idToken] (`POST /v1/session` at [api]),
     * its access token checked to be [api]'s. A 401 is the identity token
     * refused (`invalid_token`); nothing was signed in yet. [attempt] is
     * the sign-in's number, taken as it began ([signInMark]), and the
     * session's [signIn].
     */
    private suspend fun startSession(idToken: String, attempt: Long): CloudAccountState {
        val (status, root) = try {
            send("POST", api, "/v1/session", JsonObject(mapOf("id_token" to JsonPrimitive(idToken))), token = null)
        } catch (e: CloudException) {
            return CloudAccountState.Failed(ServerAuthException.Reason.Unreachable, e.failure)
        }
        fun field(key: String) = (root?.get(key) as? JsonPrimitive)?.contentOrNull
        return when {
            status == 200 -> {
                val token = field("access_token")?.takeIf { it.isNotEmpty() } ?: return CloudAccountState.Failed(ServerAuthException.Reason.InvalidToken)
                if (!ServerAuthClient.audienceIs(token, api)) return CloudAccountState.Failed(ServerAuthException.Reason.WrongAudience)
                val life = field("expires_in")?.toLongOrNull()?.takeIf { it > 0 }?.let { it * 1000 } ?: ACCESS_MILLIS
                val access = AccessToken(token, now() + life)
                val refresh = field("refresh_token")?.takeIf { it.isNotBlank() } ?: return CloudAccountState.Failed(ServerAuthException.Reason.InvalidToken)
                val method = methods.remove(attempt)
                val grant = try {
                    if (store == null) CloudSession(null, method, access, refresh).also { it.renewedAt = now() } else {
                        val me = send("GET", api, "/v1/me", null, token)
                        if (me.status != 200) throw CloudException(CloudException.Reason.Unreachable)
                        val identity = readMe(me.body)
                        sessions.add(identity, method, access, refresh) { attempts.get() == attempt }
                    }
                } catch (e: CloudException) {
                    revoke(refresh, CLIENT_ID)
                    return CloudAccountState.Failed(if (e.reason == CloudException.Reason.Unreachable) ServerAuthException.Reason.Unreachable else ServerAuthException.Reason.Denied)
                }
                if (attempt != attempts.get()) return mutableState.value
                methods.clear()
                choose(grant, attempt)
                completed(attempt)
                CloudAccountState.SignedIn
            }
            status == 401 -> CloudAccountState.Failed(ServerAuthException.Reason.Rejected)
            status >= 500 || status == 429 -> CloudAccountState.Failed(ServerAuthException.Reason.Unreachable)
            else -> CloudAccountState.Failed(ServerAuthException.Reason.Denied)
        }
    }

    /**
     * Emails a one-time code to [email] (`POST /v2/auth/email/start`, no
     * browser), for [verifyEmail]. Asking again sends a new one: a [resend],
     * which begins no sign-in of its own.
     */
    suspend fun startEmail(email: String, resend: Boolean = false): EmailSignIn {
        if (!resend) report?.started?.invoke(ended, CloudLastSignIn.Method.Email)
        val answer = try {
            send("POST", origin, "/v2/auth/email/start", JsonObject(mapOf("email" to JsonPrimitive(email))), token = null)
        } catch (e: CloudException) {
            return EmailSignIn.Failed(e.reason).also { if (!resend) told(it) }
        } catch (e: CancellationException) {
            if (!resend) cancelEmail()
            throw e
        }
        return if (answer.status in 200..299) EmailSignIn.Sent else emailRefusal(answer).also { if (!resend) told(it) }
    }

    fun cancelEmail() {
        report?.cancelled?.invoke(ended, CloudLastSignIn.Method.Email)
    }

    /**
     * Signs in with the [code] emailed to [email] (`POST
     * /v2/auth/email/verify`), for the same session as the browser's
     * sign-in, as the password's is.
     */
    suspend fun verifyEmail(email: String, code: String, retry: Boolean = false): EmailSignIn {
        if (retry) report?.started?.invoke(ended, CloudLastSignIn.Method.Email)
        val attempt = attempts.incrementAndGet()
        methods[attempt] = CloudLastSignIn.Method.Email
        val answer = try {
            send("POST", origin, "/v2/auth/email/verify", JsonObject(mapOf("email" to JsonPrimitive(email), "code" to JsonPrimitive(code))), token = null)
        } catch (e: CloudException) {
            return EmailSignIn.Failed(e.reason).also(::told)
        }
        if (answer.status == 200) return signedInWith(answer.body, attempt)?.let { EmailSignIn.Failed(it).also(::told) } ?: EmailSignIn.SignedIn
        return emailRefusal(answer).also(::told)
    }

    /** Why the email sign-in said no, by its `code`; a 429 waits for `Retry-After`, or its `retryAfter`. */
    private fun emailRefusal(answer: Answer): EmailSignIn {
        fun field(key: String) = (answer.body?.get(key) as? JsonPrimitive)?.contentOrNull
        val message = field("error")?.takeIf { it.isNotBlank() }
        return when {
            answer.status == 429 -> EmailSignIn.RateLimited(answer.retryAfter ?: field("retryAfter")?.toLongOrNull()?.takeIf { it > 0 } ?: EMAIL_WAIT_SECONDS, message)
            field("code") == "invalid_email" -> EmailSignIn.InvalidEmail
            field("code") == "invalid_code" -> EmailSignIn.InvalidCode
            field("code") == "unsupported_provider" -> EmailSignIn.Unsupported(message)
            field("code") == "unavailable" -> EmailSignIn.Unavailable
            answer.status >= 500 -> EmailSignIn.Failed(CloudException.Reason.Unreachable)
            else -> EmailSignIn.Failed(CloudException.Reason.Failed)
        }
    }

    /** A password's or email code's `{id_token}` answer, traded for the session as the browser's is; why not, when it couldn't be. */
    private suspend fun signedInWith(body: JsonObject?, attempt: Long): CloudException.Reason? {
        val state = try {
            startSession(ServerAuthClient.identityToken(body, CLIENT_ID), attempt)
        } catch (_: ServerAuthException) {
            return CloudException.Reason.Failed
        }
        if (state is CloudAccountState.Failed) {
            return if (state.reason == ServerAuthException.Reason.Unreachable) CloudException.Reason.Unreachable else CloudException.Reason.Failed
        }
        if (attempts.get() != attempt) return CloudException.Reason.SignInRequired
        mutableState.value = state
        return null
    }

    /**
     * A sign-in that worked, number [attempt]: `sign_in_completed`, a new
     * account when the app's first list of servers after it is empty
     * ([listed]), left out when the app lists none within [LIST_WAIT_MILLIS].
     */
    private fun completed(attempt: Long) {
        val report = report ?: return
        val again = ended
        ended = false
        val tell = report.signedIn(again, signInMethod) ?: return
        scope.launch {
            val empty = withTimeoutOrNull(LIST_WAIT_MILLIS) { listed.first { it?.first == attempt } }?.second
            // The session began even if it ended before the list arrived.
            tell(empty)
        }
    }

    /** A sign-in's failure, made [way], as `sign_in_failed`; anything else tells nothing. */
    private fun told(state: CloudAccountState, way: CloudLastSignIn.Method?) {
        if (state is CloudAccountState.Failed) report?.failed(AnalyticsReasons.signIn(state.reason), way)
    }

    private fun told(reason: CloudException.Reason, way: CloudLastSignIn.Method?) {
        report?.failed(
            when (reason) {
                CloudException.Reason.Unreachable -> SignInError.Unreachable
                CloudException.Reason.SignInRequired -> SignInError.Expired
                CloudException.Reason.Failed -> SignInError.Unknown
                CloudException.Reason.Taken, CloudException.Reason.Invalid, CloudException.Reason.NotFound, CloudException.Reason.Limit -> SignInError.Rejected
            },
            way,
        )
    }

    /** An email sign-in's failure, sending the code or checking it. */
    private fun told(result: EmailSignIn) {
        val way = CloudLastSignIn.Method.Email
        when (result) {
            is EmailSignIn.Failed -> told(result.reason, way)
            EmailSignIn.InvalidEmail, EmailSignIn.InvalidCode -> report?.failed(SignInError.Rejected, way)
            is EmailSignIn.RateLimited -> report?.failed(SignInError.RateLimited, way)
            EmailSignIn.Unavailable -> report?.failed(SignInError.ServerError, way)
            is EmailSignIn.Unsupported -> report?.failed(SignInError.NoSignIn, way)
            EmailSignIn.Sent, EmailSignIn.SignedIn -> Unit
        }
    }

    /** After a failure, or the page closed: back to signed out, to sign in again. */
    fun reset() {
        pending = null
        if (mutableState.value != CloudAccountState.SignedIn) mutableState.value = CloudAccountState.SignedOut()
    }

    fun signedIn(): Boolean {
        val grant = session?.grant ?: return false
        if (mutableState.value != CloudAccountState.SignedIn) return false
        if (hasValidSession()) return true
        expired(grant)
        grant.me?.let { scope.launch { sessions.remove(it.id, refused = grant) } }
        return false
    }

    /** The welcome reads this without expiring a session while composing. A rotation starts a new idle window. */
    internal fun hasValidSession(): Boolean = mutableState.value == CloudAccountState.SignedIn &&
        session?.grant?.let { grant -> grant.renewedAt?.let { now() - it < 30L * 24 * 3_600_000 } ?: true } == true

    /** Ends only the picker. The app continues rotating every saved account. */
    @Synchronized
    fun leavePicker() {
        attempts.incrementAndGet()
        hold(null)
        pending = null
        mutableState.value = CloudAccountState.SignedOut()
    }

    fun signOut() {
        val grant = session?.grant
        leavePicker()
        if (grant?.me != null) scope.launch { signOut(grant.me.id) }
        else grant?.refresh?.let { revoke(it, CLIENT_ID) }
    }

    suspend fun signOut(id: String) {
        sessions.remove(id)?.let { revoke(it, CLIENT_ID) }
        if (session == null && mutableState.value is CloudAccountState.SignedOut) mutableState.value = CloudAccountState.SignedOut()
    }

    @Synchronized
    private fun expired(grant: CloudSession) {
        if (session?.grant !== grant) return
        ended = true
        hold(null)
        pending = null
        mutableState.value = CloudAccountState.SignedOut(expired = true)
    }

    suspend fun me(): CloudMe = readMe(call("GET", "/v1/me").second)

    private fun readMe(body: JsonObject?): CloudMe {
        val account = body?.get("account") as? JsonObject ?: throw CloudException(CloudException.Reason.Failed)
        fun text(key: String) = (account[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() }
        return CloudMe(text("id") ?: throw CloudException(CloudException.Reason.Failed), text("name"), text("email"), text("username"))
    }

    /**
     * `GET /v1/servers` as the connect flow reads it: whether a server made now waits (`server_waitlist`, false when missing),
     * the servers, whether the onboarding chat is on (`onboarding_chat`, false when missing) and the servers whose chat is open.
     */
    suspend fun home(): Home<CloudServer, Unit> = readHome(call("GET", "/v1/servers").second, mutableSignIn.value)

    /** An independent read. No selected account is needed, changed, or consulted for authorization. */
    internal suspend fun home(profile: CloudProfile): Home<CloudServer, Unit> {
        val grant = saved(profile)
        val answer = authenticated(grant, null) { send("GET", api, "/v1/servers", null, it).let { result -> result.status to result.body } }
        val body = checked(answer.first, answer.second).second
        if (readMe(body).id != profile.me.id) throw CloudException(CloudException.Reason.Failed)
        val home = readHome(body, session?.takeIf { it.grant === grant }?.signIn)
        saved(profile)
        return home
    }

    /**
     * [profile]'s list, or why there is none within [limit]. The request
     * itself can't be cut short, so it is only waited for that long.
     */
    internal suspend fun list(profile: CloudProfile, limit: Long): CloudList {
        if (!profile.signedIn) return CloudList.Unread(CloudException.Reason.SignInRequired)
        val asked = scope.async {
            try {
                CloudList.Read(home(profile))
            } catch (e: CancellationException) {
                throw e
            } catch (e: CloudException) {
                CloudList.Unread(e.reason)
            } catch (_: Exception) {
                CloudList.Unread(CloudException.Reason.Failed)
            }
        }
        return try {
            withTimeoutOrNull(limit) { asked.await() } ?: CloudList.Unread(CloudException.Reason.Unreachable)
        } finally {
            asked.cancel()
        }
    }

    /** Every account's list, read at once, each within [limit]. */
    internal suspend fun lists(limit: Long): CloudLists = coroutineScope {
        CloudLists(profiles.value.map { it to async { list(it, limit) } }.associate { (profile, list) -> profile.me.id to list.await() })
    }

    private fun saved(profile: CloudProfile) = sessions.session(profile) ?: throw CloudException(CloudException.Reason.SignInRequired)

    private fun readHome(body: JsonObject, attempt: Long?): Home<CloudServer, Unit> {
        val servers = json.decodeFromJsonElement(ServerList.serializer(), body).servers.distinctBy { it.id }
        // The first list in a sign-in says whether its account was new ([completed]).
        if (attempt != null && listed.value?.first != attempt) listed.value = attempt to servers.isEmpty()
        fun flag(key: String) = (body[key] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull == true
        return Home(flag("server_waitlist"), servers, Unit, chat = flag("onboarding_chat"), chats = servers.filter { it.onboardingChatOpen })
    }

    suspend fun servers(): List<CloudServer> = home().servers

    suspend fun availability(name: String, signIn: Long? = null): CloudName {
        val body = call("GET", "/v1/servers/availability?name=${java.net.URLEncoder.encode(name, "UTF-8")}", signIn = signIn).second
        if ((body["available"] as? JsonPrimitive)?.booleanOrNull == true) return CloudName.Available
        return when ((body["reason"] as? JsonPrimitive)?.contentOrNull) {
            "taken" -> CloudName.Taken
            "reserved" -> CloudName.Reserved
            else -> CloudName.Invalid
        }
    }

    /**
     * A new server named [name], the person its owner. While Happy Cloud has
     * a waitlist an account holds one server at most: another is [CloudException.Reason.Limit].
     * [idempotencyKey] is the create's own ([newIdempotencyKey]), the same on every retry of it:
     * the API answers the server that key made rather than making another.
     */
    suspend fun create(name: String, idempotencyKey: String, signIn: Long? = null): CloudServer =
        server(call("POST", "/v1/servers", JsonObject(mapOf("name" to JsonPrimitive(name), "idempotency_key" to JsonPrimitive(idempotencyKey))), signIn).second)

    /**
     * What [invite] opens (`POST /v1/invites/preview`, no session, so it
     * reads before the sign-in): the server and the role it gives.
     * Throws [CloudInviteException] for an invite that can't be used.
     */
    override suspend fun previewInvite(invite: CloudInvite): CloudInvitePreview {
        val answer = send("POST", api, "/v1/invites/preview", JsonObject(mapOf("token" to JsonPrimitive(invite.token))), token = null, limit = MAX_PREVIEW)
        val body = inviteAnswer(answer)
        fun text(obj: JsonObject?, key: String) = (obj?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() }
        val server = body["server"] as? JsonObject
        val name = text(server, "name") ?: throw CloudException(CloudException.Reason.Failed)
        // Its picture comes inline, as a data: URL; the server has no id or address until the accept.
        val image = text(server, "image")?.let { CloudServerImage(url = it) }
        val inviter = (body["inviter"] as? JsonObject)?.let { who -> text(who, "name")?.let { CloudInviter(it, text(who, "image")) } }
        // RFC 3339; one that can't be read is left out, and the offer says nothing of it.
        val expiresAt = text(body, "expiresAt")?.let { runCatching { java.time.OffsetDateTime.parse(it).toInstant().toEpochMilli() }.getOrNull() }
        return CloudInvitePreview(CloudServer(id = "", name = name, url = "", displayName = text(server, "displayName"), image = image), text(body, "roleName"), inviter, expiresAt)
    }

    /**
     * Accepts [invite] (`POST /v1/invites/accept`) for the account
     * [signIn] signed in, and no other: the server it is on now. Should
     * that account have signed out, or another signed in, before the
     * request or between it and its one retry after a 401, nothing more
     * is sent and it is [CloudException.Reason.SignInRequired]; whoever
     * is signed in by then stays so.
     */
    override suspend fun acceptInvite(invite: CloudInvite, signIn: Long): CloudServer =
        server(inviteAnswer(authorized("POST", "/v1/invites/accept", JsonObject(mapOf("token" to JsonPrimitive(invite.token))), signIn)))

    /** An invite call's body, or why it was refused: the invite's own reasons as [CloudInviteException], the rest as [CloudException]. */
    private fun inviteAnswer(answer: Answer): JsonObject {
        val body = answer.body
        if (answer.status in 200..299) return body ?: throw CloudException(CloudException.Reason.Failed)
        fun field(key: String) = (body?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.content
        val refusal = when (field("code")) {
            "expired" -> CloudInviteRefusal.Expired
            "revoked" -> CloudInviteRefusal.Revoked
            "exhausted" -> CloudInviteRefusal.UsedUp
            "accepted" -> CloudInviteRefusal.Accepted
            "invalid" -> CloudInviteRefusal.Unknown
            "email_mismatch" -> CloudInviteRefusal.EmailMismatch(field("emailHint")?.takeIf { it.isNotBlank() })
            else -> null
        }
        // Its own sentence for why (`error`), shown as it came; a long or empty one is no sentence.
        if (refusal != null) throw CloudInviteException(refusal, field("error")?.trim()?.takeIf { it.isNotEmpty() && it.length <= MAX_SENTENCE })
        throw CloudException(if (answer.status >= 500) CloudException.Reason.Unreachable else CloudException.Reason.Failed)
    }

    /**
     * A token for the Happy Cloud server at [origin] (`POST
     * /v1/servers/:id/token` under the account's session, no browser), and
     * the credential its connection keeps, the long-lived session: refreshed
     * with [api]'s `refresh_token` grant, `resource` the server, and no
     * account session. [id] is the
     * server's when known; otherwise it is found in the account's servers.
     * With [signIn] it is that account's token or none (an invite's
     * server, for the account that accepted it): another account signed
     * in since is refused as SignInRequired, nothing asked.
     * Throws [ServerAuthException], as a browser sign-in would.
     */
    suspend fun serverToken(origin: AgentOrigin, id: String? = null, signIn: Long? = null): Pair<OAuthGrant, OAuthCredential> {
        val pinned = signIn ?: this.signIn.value ?: throw ServerAuthException(ServerAuthException.Reason.SignInRequired)
        val server: String
        val owner: CloudMe?
        val body = try {
            owner = session(pinned).grant.me
            server = id ?: servers().firstOrNull { it.origin == origin.value }?.id ?: throw CloudException(CloudException.Reason.NotFound)
            call("POST", "/v1/servers/${java.net.URLEncoder.encode(server, "UTF-8")}/token", JsonObject(emptyMap()), pinned).second.also { session(pinned) }
        } catch (e: CloudException) {
            throw ServerAuthException(
                when (e.reason) {
                    CloudException.Reason.SignInRequired -> ServerAuthException.Reason.SignInRequired
                    CloudException.Reason.Unreachable -> ServerAuthException.Reason.Unreachable
                    else -> ServerAuthException.Reason.Denied
                },
                e,
            )
        }
        fun text(key: String) = (body[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() }
        val access = text("access_token") ?: throw ServerAuthException(ServerAuthException.Reason.InvalidToken)
        val expiresIn = (body["expires_in"] as? JsonPrimitive)?.contentOrNull?.toLongOrNull()?.takeIf { it > 0 }
        if (!ServerAuthClient.audienceIs(access, origin)) throw ServerAuthException(ServerAuthException.Reason.WrongAudience)
        val refresh = text("refresh_token")
        return OAuthGrant(AccessToken(access, expiresIn?.let { now() + it * 1000 }), refresh) to
            OAuthCredential(methodId = method.id, clientId = method.clientId, refreshUrl = tokenUrl, refreshToken = refresh, resource = "${origin.value}/",
                membership = owner?.let { CloudMembership(sessions.deployment, it.id, server) })
    }

    /** A server session [api] issued for [origin] outside [serverToken] (a computer signing this phone in): refreshed as that one is. */
    internal fun serverCredential(origin: AgentOrigin, refreshToken: String) =
        OAuthCredential(methodId = method.id, clientId = method.clientId, refreshUrl = tokenUrl, refreshToken = refreshToken, resource = "${origin.value}/")

    /**
     * Whether [credential] is a session [api] issued, refreshed at its
     * `/token`. A cloud server's credential from an earlier build (refreshed
     * at the accounts service, which no longer does) isn't: the launch ends
     * it ([AgentConnections.endSessions], accounts contract C9).
     */
    fun issued(credential: OAuthCredential): Boolean = credential.refreshUrl == tokenUrl

    /**
     * Revokes a cloud server's session (RFC 7009 `POST /revoke` at [api],
     * the refresh token and `client_id`, no account session) as the person
     * removes it from the phone. Only a credential [api] issued is sent
     * there; any other is no business of this service.
     */
    fun revoke(credential: OAuthCredential) {
        val token = credential.refreshToken ?: return
        if (!issued(credential)) return
        revoke(token, credential.clientId)
    }

    /** Best effort, in the account's scope, so nothing waits on it. */
    private fun revoke(token: String, clientId: String) {
        scope.launch(Dispatchers.IO) {
            val form = okhttp3.FormBody.Builder().add("token", token).add("token_type_hint", "refresh_token").add("client_id", clientId).build()
            try {
                http.newCall(Request.Builder().url("${api.value}/revoke").post(form).build()).execute().close()
            } catch (_: IOException) {
                // Offline: the refresh token still runs out in its 30 days, and the person can sign out everywhere.
            }
        }
    }

    private fun segment(id: String) = java.net.URLEncoder.encode(id, "UTF-8")

    /**
     * A server picture's bytes, kept in memory: its URL names its digest, so
     * it never changes. Null when it can't be had. The account's session goes
     * only to [api], so a URL anywhere else isn't asked.
     */
    suspend fun image(url: String): ByteArray? = image(url, signIn.value)

    internal suspend fun image(url: String, signIn: Long?): ByteArray? {
        val current = session?.takeIf { signIn == it.signIn } ?: return null
        return image(url, current.grant, current.signIn)
    }

    internal suspend fun image(profile: CloudProfile, url: String): ByteArray? =
        sessions.session(profile)?.let { image(url, it, null) }

    private suspend fun image(url: String, grant: CloudSession, signIn: Long?): ByteArray? {
        val key = "${grant.revision}:$url"
        synchronized(images) { images.get(key) }?.let { return it }
        val target = url.toHttpUrlOrNull()?.takeIf { it.scheme == "https" && it.host == api.host && it.port == api.port } ?: return null
        val bytes = try {
            val (code, bytes) = authenticated(grant, signIn) { fetch(target.toString(), it) }
            bytes.takeIf { code == 200 }
        } catch (_: CloudException) {
            null
        } ?: return null
        synchronized(images) { images.put(key, bytes) }
        return bytes
    }

    private val images = android.util.LruCache<String, ByteArray>(32)

    private suspend fun fetch(url: String, token: String): Pair<Int, ByteArray?> = withContext(Dispatchers.IO) {
        try {
            http.newCall(Request.Builder().url(url).header("Authorization", "Bearer $token").build()).execute().use { response ->
                response.code to (if (response.isSuccessful) response.body.bytes().takeIf { it.size <= MAX_IMAGE } else null)
            }
        } catch (e: IOException) {
            throw CloudException(CloudException.Reason.Unreachable).initCause(e)
        }
    }

    /**
     * One request to the API under the account's session, for a module that reads its own answers
     * ([CloudOnboardingChat]): the status and the JSON object, if it was one. A session that is over
     * is SignInRequired, offline Unreachable, as every call's.
     */
    internal suspend fun request(verb: String, path: String, body: JsonObject? = null, headers: Map<String, String> = emptyMap(), signIn: Long? = null): Pair<Int, JsonObject?> =
        authorized(verb, path, body, signIn, headers).let { it.status to it.body }

    private fun server(body: JsonObject): CloudServer =
        json.decodeFromJsonElement(CloudServer.serializer(), body["server"]?.jsonObject ?: throw CloudException(CloudException.Reason.Failed))

    /** One API request under the account's session ([authorized]), its body or why not. */
    private suspend fun call(verb: String, path: String, body: JsonObject? = null, signIn: Long? = null): Pair<Int, JsonObject> {
        val (status, root) = authorized(verb, path, body, signIn)
        return checked(status, root)
    }

    private fun checked(status: Int, root: JsonObject?): Pair<Int, JsonObject> {
        if (status in 200..299) return status to (root ?: throw CloudException(CloudException.Reason.Failed))
        throw CloudException(
            when ((root?.get("code") as? JsonPrimitive)?.contentOrNull) {
                "taken" -> CloudException.Reason.Taken
                "invalid" -> CloudException.Reason.Invalid
                "not_found" -> CloudException.Reason.NotFound
                "limit" -> CloudException.Reason.Limit
                else -> if (status >= 500) CloudException.Reason.Unreachable else CloudException.Reason.Failed
            },
            (root?.get("error") as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() },
        )
    }

    /**
     * One request to [api] under the account's session: refreshed first
     * when its access token is (nearly) up, and once on a 401, then sent
     * again. A second 401 ends the session. It is one account's request
     * from start to end: [signIn]'s when given, else whoever is signed in
     * as it starts. Should that account sign out, or another sign in,
     * before it is sent again, it isn't: SignInRequired, and the session
     * there by then is left alone.
     */
    private suspend fun authorized(verb: String, path: String, body: JsonObject?, signIn: Long? = null, headers: Map<String, String> = emptyMap()): Answer {
        val current = session(signIn)
        return authenticated(current.grant, current.signIn) { token ->
            send(verb, api, path, body, token, headers = headers).let { it.status to it }
        }.second
    }

    /** Group reads pin just the saved login. Selected actions additionally pin their exact selection. */
    private suspend fun <T> authenticated(grant: CloudSession, signIn: Long?, send: suspend (String) -> Pair<Int, T>): Pair<Int, T> {
        fun checkLogin() {
            if (signIn != null) session(signIn)
            if (grant.me != null && sessions.session(grant.me.id) !== grant) throw CloudException(CloudException.Reason.SignInRequired)
        }
        suspend fun request(token: AccessToken): Pair<Int, T> {
            checkLogin()
            return send(token.value).also { checkLogin() }
        }
        val used = grant.access?.takeIf(sessions::fresh) ?: sessions.renew(grant, null)
        val answer = request(used)
        if (answer.first != 401) return answer
        val again = request(sessions.renew(grant, used))
        if (again.first == 401) {
            if (grant.me != null) sessions.remove(grant.me.id, refused = grant) else expired(grant)
            throw CloudException(CloudException.Reason.SignInRequired)
        }
        return again
    }

    /** An API answer: its status, its JSON object if it was one, and a `Retry-After` in seconds. */
    private data class Answer(val status: Int, val body: JsonObject?, val retryAfter: Long? = null)

    private suspend fun send(
        verb: String, at: AgentOrigin, path: String, body: JsonObject?, token: String?, limit: Long = MAX_BODY, headers: Map<String, String> = emptyMap(),
    ): Answer = withContext(Dispatchers.IO) {
        val request = Request.Builder().url("${at.value}$path")
            .header("Accept", "application/json")
            .apply { headers.forEach { (name, value) -> header(name, value) } }
            .apply { if (token != null) header("Authorization", "Bearer $token") }
            .method(verb, body?.let { json.encodeToString(JsonObject.serializer(), it).toRequestBody("application/json".toMediaType()) })
            .build()
        try {
            http.newCall(request).execute().use { response ->
                Answer(
                    response.code,
                    runCatching { json.parseToJsonElement(response.peekBody(limit).string()) as? JsonObject }.getOrNull(),
                    response.header("Retry-After")?.trim()?.toLongOrNull()?.takeIf { it > 0 },
                )
            }
        } catch (e: IOException) {
            throw CloudException(CloudException.Reason.Unreachable).initCause(e)
        }
    }

    private fun session(signIn: Long?): Session = session?.takeIf { signIn == null || it.signIn == signIn }
        ?: throw CloudException(CloudException.Reason.SignInRequired)

    @Serializable private class ServerList(val servers: List<CloudServer>)


    companion object {
        private const val MAX_BODY = 1024L * 1024
        /**
         * An invite preview's bound: it carries the server's picture and the
         * inviter's inline, as base64 data: URLs, and Desktop takes pictures
         * of up to 2 MiB each, about 5.4 MiB of the body as base64. 8 MiB is
         * that with room; a body over it can't be read and fails as any other.
         */
        private const val MAX_PREVIEW = 8L * 1024 * 1024
        /** The longest refusal sentence shown as the service's own. */
        private const val MAX_SENTENCE = 240
        private const val MAX_IMAGE = 8 * 1024 * 1024
        /** The app's client id at the accounts service, and the `aud` its identity tokens name. */
        const val CLIENT_ID = "happy"
        /** The session's access token's life when [api] doesn't say (an hour). */
        private const val ACCESS_MILLIS = 3_600_000L
        /** A lockout's length when a 429 doesn't say (test accounts: 15 minutes). */
        private const val LOCKOUT_SECONDS = 900L
        /** How long a sign-in's `sign_in_completed` waits for the app's own list of servers before it goes without `is_new_account`. */
        private const val LIST_WAIT_MILLIS = 10_000L
        /** An email 429's wait when it says none: a resend's own cooldown. */
        private const val EMAIL_WAIT_SECONDS = 60L
        private val json = Json { ignoreUnknownKeys = true }

        /** A native sign-in's nonce: 32 random bytes, base64url. Google puts it in the ID token as given, and the service checks it is the one sent. */
        internal fun nonce(): String {
            val bytes = ByteArray(32).also(java.security.SecureRandom()::nextBytes)
            return java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        }
    }
}
