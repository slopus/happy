package com.slopus.happy.connection

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import okhttp3.FormBody
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.net.URI
import java.net.URLDecoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.TimeUnit

/**
 * Why signing in to a team server failed, or why one wants signing in
 * again. [text] is what the person reads.
 */
class ServerAuthException(val reason: Reason, cause: Throwable? = null) : Exception(reason.name, cause) {
    /** How the connection failed, where it did ([NetworkFailure.of]). */
    val failure: NetworkFailure? get() = NetworkFailure.of(cause)

    enum class Reason {
        /** Not an `https://` origin (a path, a query or `http:` included). */
        InvalidAddress,
        /** `GET /v0/authentication` is 404, or lists no sign-in this app knows. */
        NoSignIn,
        /** Discovery was redirected or refused by something that isn't Happy: the load balancer authenticates it. */
        EdgeBlocked,
        Unreachable,
        /** A Happy Cloud server's sign-in went on past its time ([ServerSignInFlow.CONNECT_MILLIS]). */
        TimedOut,
        /** The authorization server said no, or the person closed the page. */
        Denied,
        /** The callback is for no sign-in in progress (state mismatch, or the app was restarted). */
        Expired,
        /** The token endpoint answered something that isn't a bearer token. */
        InvalidToken,
        /** The daemon doesn't accept the token it issued. */
        Rejected,
        /** The access token expired and can't be refreshed: sign in again. */
        SignInRequired,
        /** The server at the code's address is another installation than the code names, or names none (edge SSO §8). */
        WrongServer,
        /** The method's token or refresh URL isn't on its authorization URL's origin: the code and verifier would go elsewhere. */
        CrossOrigin,
        /** The token's `aud` names no audience that is this server: it was issued for another (or isn't a JWT). */
        WrongAudience,
    }
}

/**
 * happy-agent's "needs sign-in" rule (edge SSO contract §3), for servers
 * signed in with OAuth: behind an SSO load balancer a refusal may come from
 * the edge rather than the daemon, so only the daemon's own JSON errors are
 * taken as what they say.
 */
object SignInRule {
    /** A daemon error: `application/json` whose body is an object with string `error` and `code`. */
    fun isHappyError(contentType: String?, body: ByteArray): Boolean {
        if (contentType?.substringBefore(';')?.trim()?.equals("application/json", ignoreCase = true) != true) return false
        val root = runCatching { Json.parseToJsonElement(body.decodeToString()) as? JsonObject }.getOrNull() ?: return false
        return root["error"].isString() && root["code"].isString()
    }

    /** A redirect (any 3xx but 304 Not Modified), any 401, or a 403 that isn't the daemon's: the person must sign in (again). */
    fun requiresSignIn(status: Int, contentType: String?, body: ByteArray): Boolean =
        (status in 300..399 && status != 304) || status == 401 || (status == 403 && !isHappyError(contentType, body))

    fun requiresSignIn(response: TransportResponse): Boolean =
        requiresSignIn(response.status, response.headers["content-type"], response.body)

    /** The profile gate: a good token, no profile saved yet, `403 {"code":"profile_required"}`. The person adds a name. */
    fun requiresProfile(status: Int, contentType: String?, body: ByteArray): Boolean {
        if (status != 403 || !isHappyError(contentType, body)) return false
        val root = runCatching { Json.parseToJsonElement(body.decodeToString()) as? JsonObject }.getOrNull()
        return (root?.get("code") as? JsonPrimitive)?.content == "profile_required"
    }

    fun requiresProfile(response: TransportResponse): Boolean =
        requiresProfile(response.status, response.headers["content-type"], response.body)

    private fun kotlinx.serialization.json.JsonElement?.isString() = (this as? JsonPrimitive)?.isString == true
}

/**
 * One `oauth` sign-in method from `GET /v0/authentication` (API.md, and
 * the edge SSO contract's `resource`). The URLs come from a daemon the app
 * doesn't trust with credentials: they are only ever sent the code and
 * tokens of a sign-in started with them.
 */
@Serializable
data class OAuthMethod(
    val id: String,
    val name: String,
    val authorizationUrl: String,
    val tokenUrl: String,
    val refreshUrl: String? = null,
    val clientId: String,
    val scope: String? = null,
    val resource: String? = null,
) {
    /**
     * Whether the token and refresh URLs are on the authorization URL's
     * origin (scheme, host and port, parsed): a server can't pair the real
     * authorization page with a token endpoint of its own, which would get
     * the code and the verifier.
     */
    val oneSite: Boolean get() {
        val authorization = authorizationUrl.toHttpUrlOrNull() ?: return false
        fun same(url: String?) = url?.toHttpUrlOrNull()?.let { it.scheme == authorization.scheme && it.host == authorization.host && it.port == authorization.port } == true
        return same(tokenUrl) && (refreshUrl == null || same(refreshUrl))
    }

    /** The authorization server's host, shown before the browser opens. */
    val authorizationHost: String get() = authorizationUrl.toHttpUrlOrNull()?.host.orEmpty()
}

/**
 * What a team server's refresh needs, recorded at sign-in and kept
 * Keystore-encrypted with the connection: the refresh token goes only to
 * this [refreshUrl] with this [clientId] and [resource], never to a URL a
 * daemon advertises afterwards. No refresh token or URL: the person signs
 * in again when the access token expires.
 */
@Serializable
data class OAuthCredential(
    val methodId: String,
    val clientId: String,
    val refreshUrl: String? = null,
    val refreshToken: String? = null,
    val resource: String? = null,
    /** Who signed in: `GET /v0/authentication`'s `userId`, once the member has a profile. */
    val userId: String? = null,
) {
    val canRefresh: Boolean get() = refreshUrl != null && refreshToken != null
    override fun toString() = "OAuthCredential(methodId=$methodId, clientId=$clientId, canRefresh=$canRefresh)"
}

/** A new member's profile as the server suggests it: their [name] to prefill, and an [email] saved with it. */
data class ProfileSuggestion(val name: String?, val email: String?)

/** An access token, held in memory only, and when it stops working. */
class AccessToken(val value: String, val expiresAtMillis: Long?) {
    override fun toString() = "AccessToken(expiresAt=$expiresAtMillis)"
}

/** A token endpoint's answer: the access token and, for [OAuthCredential], a refresh token if one came. */
class OAuthGrant(val access: AccessToken, val refreshToken: String?) {
    override fun toString() = "OAuthGrant($access, refresh=${refreshToken != null})"
}

/**
 * One sign-in in progress (RFC 6749, 7636, 8252): the PKCE verifier and
 * [state] stay in memory, in this object; the browser gets [authorizeUrl].
 */
class PendingOAuth internal constructor(
    val origin: AgentOrigin,
    val method: OAuthMethod,
    val redirectUri: String,
    val state: String,
    internal val verifier: String,
) {
    val authorizeUrl: String = method.authorizationUrl.toHttpUrlOrNull()!!.newBuilder()
        .addQueryParameter("response_type", "code")
        .addQueryParameter("client_id", method.clientId)
        .addQueryParameter("redirect_uri", redirectUri)
        .addQueryParameter("state", state)
        .addQueryParameter("code_challenge", challenge(verifier))
        .addQueryParameter("code_challenge_method", "S256")
        .apply { method.scope?.let { addQueryParameter("scope", it) } }
        .apply { method.resource?.let { addQueryParameter("resource", it) } }
        .build().toString()

    /** Whether [callback] is the redirect for this app (scheme and path, nothing after them but the query). */
    fun isCallback(callback: String): Boolean = callback.substringBefore('?').substringBefore('#') == redirectUri

    override fun toString() = "PendingOAuth(${origin.value}, ${method.id})"

    companion object {
        fun challenge(verifier: String): String =
            base64Url(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))

        internal fun base64Url(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }
}

/**
 * Team server sign-in over HTTPS with OkHttp: discovery, the code exchange
 * and refresh. Nothing here follows a redirect, and no request carries a
 * credential anywhere but its body or `Authorization` header.
 */
class ServerAuthClient(
    base: OkHttpClient,
    private val random: SecureRandom = SecureRandom(),
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val http = base.newBuilder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    /**
     * The `oauth` methods [origin] offers, in its order, without a
     * credential. Throws [ServerAuthException]: NoSignIn, EdgeBlocked or
     * Unreachable.
     */
    suspend fun discover(origin: AgentOrigin): List<OAuthMethod> {
        val (status, type, body) = call(Request.Builder().url("${origin.value}/v0/authentication").header("Accept", "application/json").build())
        if (status in 300..399 || ((status == 401 || status == 403) && !SignInRule.isHappyError(type, body))) {
            throw ServerAuthException(ServerAuthException.Reason.EdgeBlocked)
        }
        if (status == 404) throw ServerAuthException(ServerAuthException.Reason.NoSignIn)
        val root = if (status == 200) parse(body) else null
        if (root == null) {
            // A login page served as 200 is the edge too; anything else is the server failing.
            throw ServerAuthException(if (status == 200) ServerAuthException.Reason.EdgeBlocked else ServerAuthException.Reason.Unreachable)
        }
        return methods(root["methods"]).ifEmpty { throw ServerAuthException(ServerAuthException.Reason.NoSignIn) }
    }

    /** `GET /v0/authentication` with [token]: whether it is valid, and the member's user ID (null until they have a profile). */
    suspend fun check(origin: AgentOrigin, token: String): Pair<Boolean, String?> {
        val (status, _, body) = call(
            Request.Builder().url("${origin.value}/v0/authentication").header("Accept", "application/json").header("Authorization", "Bearer $token").build(),
        )
        val root = (if (status == 200) parse(body) else null) ?: throw ServerAuthException(ServerAuthException.Reason.Rejected)
        val authenticated = (root["authenticated"] as? JsonPrimitive)?.booleanOrNull == true
        return authenticated to (root["userId"] as? JsonPrimitive)?.takeIf { it.isString }?.content
    }

    /**
     * Whether a Happy Cloud server lets [token]'s member in (`GET
     * /v0/server/access`): a server without the route is [ServerAccess.Active].
     * Throws SignInRequired on a 401, to refresh and ask again; Denied when
     * the server says the token is no member's (`403 forbidden`).
     */
    suspend fun access(origin: AgentOrigin, token: String): ServerAccess {
        val (status, type, body) = call(
            Request.Builder().url("${origin.value}/v0/server/access").header("Accept", "application/json").header("Authorization", "Bearer $token").build(),
        )
        if (status == 401) throw ServerAuthException(ServerAuthException.Reason.SignInRequired)
        ServerAccess.answer(status, type, body)?.let { return it }
        throw ServerAuthException(if (status == 403) ServerAuthException.Reason.Denied else ServerAuthException.Reason.Unreachable)
    }

    /**
     * What the server suggests for a member who hasn't saved a profile
     * (`GET /v0/profile` while it is the empty onboarding one; on Happy
     * Cloud, the account's name and email), as iOS's `suggestedName`. Null
     * when it can't be read: the person types their name.
     */
    suspend fun suggestedProfile(origin: AgentOrigin, token: String): ProfileSuggestion? {
        val (status, _, body) = try {
            call(Request.Builder().url("${origin.value}/v0/profile").header("Accept", "application/json").header("Authorization", "Bearer $token").build())
        } catch (_: ServerAuthException) {
            return null
        }
        val profile = (if (status == 200) parse(body) else null)?.get("profile") as? JsonObject ?: return null
        fun text(key: String) = (profile[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()?.takeIf { it.isNotEmpty() }
        return ProfileSuggestion(text("name"), text("email"))
    }

    /** `GET /v0/onboarding` as [token]'s member, as the server sent it; null when it can't be read. */
    suspend fun onboarding(origin: AgentOrigin, token: String): JsonObject? {
        val (status, _, body) = try {
            call(Request.Builder().url("${origin.value}/v0/onboarding").header("Accept", "application/json").header("Authorization", "Bearer $token").build())
        } catch (_: ServerAuthException) {
            return null
        }
        return if (status == 200) parse(body) else null
    }

    /**
     * Saves the new member's [name] (`PATCH /v0/profile`), with the [email]
     * the server suggested, if any: until a team member has a profile, the
     * daemon refuses everything else with `401`. An expired [token] is
     * SignInRequired.
     */
    suspend fun saveName(origin: AgentOrigin, token: String, name: String, email: String? = null) {
        val fields = buildMap { put("name", JsonPrimitive(name)); email?.let { put("email", JsonPrimitive(it)) } }
        val body = Json.encodeToString(JsonObject.serializer(), JsonObject(fields))
        val (status, _, _) = call(
            Request.Builder().url("${origin.value}/v0/profile")
                .header("Accept", "application/json")
                .header("Authorization", "Bearer $token")
                .patch(body.toRequestBody("application/json".toMediaType()))
                .build(),
        )
        if (status != 200) throw profileFailure(status)
    }

    /**
     * Saves [jpeg] as the new member's picture (`PUT /v0/profile/photo`),
     * once their name is: the daemon refuses it before. An expired [token]
     * is SignInRequired.
     */
    suspend fun savePhoto(origin: AgentOrigin, token: String, jpeg: ByteArray) {
        val (status, _, _) = call(
            Request.Builder().url("${origin.value}/v0/profile/photo")
                .header("Accept", "application/json")
                .header("Authorization", "Bearer $token")
                .put(jpeg.toRequestBody("image/jpeg".toMediaType()))
                .build(),
        )
        if (status != 200) throw profileFailure(status)
    }

    private fun profileFailure(status: Int) = ServerAuthException(
        when (status) {
            401 -> ServerAuthException.Reason.SignInRequired
            in 500..599 -> ServerAuthException.Reason.Unreachable
            else -> ServerAuthException.Reason.Rejected
        },
    )

    /**
     * Health's `instanceId` at [origin] with [token] (edge SSO §8): the
     * installation a server QR code names; null from a daemon without one.
     */
    suspend fun instanceId(origin: AgentOrigin, token: String): String? {
        val (status, type, body) = call(
            Request.Builder().url("${origin.value}/v0/health").header("Accept", "application/json").header("Authorization", "Bearer $token").build(),
        )
        if (SignInRule.requiresSignIn(status, type, body)) throw ServerAuthException(ServerAuthException.Reason.SignInRequired)
        if (status != 200) throw ServerAuthException(ServerAuthException.Reason.Unreachable)
        val root = parse(body) ?: throw ServerAuthException(ServerAuthException.Reason.Unreachable)
        return (root["instanceId"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf(com.slopus.happy.agent.HappyUrls::isInstanceId)
    }

    /**
     * Starts a sign-in with [method]: a fresh state and verifier, and the
     * page to open. The attempt keeps [origin] and the method's URLs, client
     * and resource as they are now; nothing is read from the server again.
     * Throws CrossOrigin for a method whose token endpoint is elsewhere.
     */
    fun begin(origin: AgentOrigin, method: OAuthMethod, redirectUri: String): PendingOAuth {
        if (!method.oneSite) throw ServerAuthException(ServerAuthException.Reason.CrossOrigin)
        return PendingOAuth(origin, method, redirectUri, state = token(16), verifier = token(48))
    }

    /**
     * The browser came back to [callback]: checks it is [pending]'s and
     * exchanges its code at the method's token endpoint, with the verifier
     * and the `resource` the sign-in started with.
     */
    suspend fun complete(pending: PendingOAuth, callback: String): Pair<OAuthGrant, OAuthCredential> {
        val method = pending.method
        val grant = token(method.tokenUrl, exchangeForm(pending, callback)) ?: throw ServerAuthException(ServerAuthException.Reason.Denied)
        if (!audienceIs(grant.access.value, pending.origin)) throw ServerAuthException(ServerAuthException.Reason.WrongAudience)
        return grant to OAuthCredential(method.id, method.clientId, method.refreshUrl, grant.refreshToken, method.resource)
    }

    /**
     * An identity-only sign-in's answer (OIDC `scope=openid`, no
     * `resource`): [callback]'s code exchanged, as [complete] does, for the
     * identity provider's `id_token`, checked (unverified; whoever it goes
     * to verifies it) to name the method's client among its audiences.
     */
    suspend fun identity(pending: PendingOAuth, callback: String): String {
        val form = exchangeForm(pending, callback)
        val body = exchange(pending.method.tokenUrl, form) ?: throw ServerAuthException(ServerAuthException.Reason.Denied)
        return identityToken(parse(body), pending.method.clientId)
    }

    /** [callback]'s code, checked to be [pending]'s, as the token endpoint's form, with the verifier and the `resource` the sign-in started with. */
    private fun exchangeForm(pending: PendingOAuth, callback: String): FormBody {
        if (!pending.isCallback(callback)) throw ServerAuthException(ServerAuthException.Reason.Expired)
        val query = query(callback) ?: throw ServerAuthException(ServerAuthException.Reason.Expired)
        if (query["state"] != pending.state) throw ServerAuthException(ServerAuthException.Reason.Expired)
        if (query["error"] != null) throw ServerAuthException(ServerAuthException.Reason.Denied)
        val code = query["code"]?.takeIf { it.isNotEmpty() } ?: throw ServerAuthException(ServerAuthException.Reason.Denied)
        val method = pending.method
        return FormBody.Builder()
            .add("grant_type", "authorization_code")
            .add("code", code)
            .add("redirect_uri", pending.redirectUri)
            .add("client_id", method.clientId)
            .add("code_verifier", pending.verifier)
            .apply { method.resource?.let { add("resource", it) } }
            .build()
    }

    /**
     * A new access token from [credential]'s refresh token, sent only to its
     * recorded refresh URL. The credential to keep comes back with it: a
     * rotated refresh token replaces the old, none keeps it. The new access
     * token is checked to be [server]'s like the first (WrongAudience).
     * Throws SignInRequired when there is no refresh token or the
     * authorization server refuses it in OAuth's own words ([REFUSALS]).
     * Any other answer isn't that server refusing: a proxy's or a hotel's
     * page, a firewall's 403, a 5xx, a 429. The grant is still good, and
     * that is Unreachable, as when nothing answered.
     */
    suspend fun refresh(credential: OAuthCredential, server: AgentOrigin): Pair<AccessToken, OAuthCredential> {
        val url = credential.refreshUrl ?: throw ServerAuthException(ServerAuthException.Reason.SignInRequired)
        val refreshToken = credential.refreshToken ?: throw ServerAuthException(ServerAuthException.Reason.SignInRequired)
        val form = FormBody.Builder()
            .add("grant_type", "refresh_token")
            .add("refresh_token", refreshToken)
            .add("client_id", credential.clientId)
            .apply { credential.resource?.let { add("resource", it) } }
            .build()
        val (status, body) = post(url, form)
        val answer = parse(body)
        if (status != 200) {
            val refused = status in 400..499 && status != 429 && (answer?.get("error") as? JsonPrimitive)?.takeIf { it.isString }?.content in REFUSALS
            throw ServerAuthException(if (refused) ServerAuthException.Reason.SignInRequired else ServerAuthException.Reason.Unreachable)
        }
        val grant = grant(answer) ?: throw ServerAuthException(ServerAuthException.Reason.Unreachable)
        if (!audienceIs(grant.access.value, server)) throw ServerAuthException(ServerAuthException.Reason.WrongAudience)
        return grant.access to credential.copy(refreshToken = grant.refreshToken ?: refreshToken)
    }

    /**
     * A code's grant from the token endpoint; null when it refused (a 4xx,
     * or a redirect, which is never followed). A 5xx or 429 is a fault that
     * passes: Unreachable.
     */
    private suspend fun token(url: String, form: FormBody): OAuthGrant? {
        val body = exchange(url, form) ?: return null
        return grant(parse(body)) ?: throw ServerAuthException(ServerAuthException.Reason.InvalidToken)
    }

    /** A token endpoint's 200 answer as a grant; null when it isn't a bearer token. */
    private fun grant(root: JsonObject?): OAuthGrant? {
        if (root == null) return null
        val access = (root["access_token"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() && it.length <= 16384 && it.none { c -> c.code <= 32 || c.code >= 127 } }
        val type = (root["token_type"] as? JsonPrimitive)?.contentOrNull
        if (access == null || !type.equals("bearer", ignoreCase = true)) return null
        val expiresIn = (root["expires_in"] as? JsonPrimitive)?.let { it.longOrNull ?: it.contentOrNull?.toLongOrNull() }?.takeIf { it > 0 }
        val refresh = (root["refresh_token"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() }
        return OAuthGrant(AccessToken(access, expiresIn?.let { now() + it * 1000 }), refresh)
    }

    /** A token endpoint's 200 body; null when it refused, as [token] says. */
    private suspend fun exchange(url: String, form: FormBody): ByteArray? {
        val (status, body) = post(url, form)
        if (status == 429) throw ServerAuthException(ServerAuthException.Reason.Unreachable)
        if (status in 300..499) return null
        if (status != 200) throw ServerAuthException(ServerAuthException.Reason.Unreachable)
        return body
    }

    private suspend fun post(url: String, form: FormBody): Pair<Int, ByteArray> {
        val target = checkedUrl(url) ?: throw ServerAuthException(ServerAuthException.Reason.InvalidToken)
        val (status, _, body) = call(Request.Builder().url(target).header("Accept", "application/json").post(form).build())
        return status to body
    }

    private suspend fun call(request: Request): Triple<Int, String?, ByteArray> = withContext(Dispatchers.IO) {
        try {
            http.newCall(request).execute().use { response ->
                Triple(response.code, response.header("Content-Type"), response.peekBody(MAX_BODY.toLong()).bytes())
            }
        } catch (e: IOException) {
            throw ServerAuthException(ServerAuthException.Reason.Unreachable, e)
        }
    }

    private fun token(bytes: Int): String = ByteArray(bytes).also(random::nextBytes).let(PendingOAuth::base64Url)

    companion object {
        private const val MAX_BODY = 1024 * 1024

        /** The `error` codes an authorization server refuses a refresh with (RFC 6749 §5.2, RFC 8707, OpenID Connect Core §3.1.2.6): the sign-in is over. */
        private val REFUSALS = setOf(
            "invalid_grant", "invalid_client", "unauthorized_client", "invalid_request", "unsupported_grant_type", "invalid_scope",
            "invalid_target", "access_denied", "login_required", "interaction_required", "consent_required", "account_selection_required",
        )
        private val json = Json { ignoreUnknownKeys = true }

        private fun parse(body: ByteArray): JsonObject? = runCatching { json.parseToJsonElement(body.decodeToString()) as? JsonObject }.getOrNull()

        /**
         * Whether [token], a JWT, is for [server]: one entry of its `aud`
         * (a string or an array; the signature isn't checked, the server
         * does that) is an absolute URL on [server]'s origin whose path, with
         * a trailing `/` when it has none, is the server's (`/`). A token
         * that isn't a JWT is for no one.
         */
        internal fun audienceIs(token: String, server: AgentOrigin): Boolean {
            val base = "${server.value}/".toHttpUrlOrNull() ?: return false
            return audiences(token).any { audience ->
                val url = audience.toHttpUrlOrNull() ?: return@any false
                url.scheme == base.scheme && url.host == base.host && url.port == base.port &&
                    url.encodedPath.let { if (it.endsWith("/")) it else "$it/" } == base.encodedPath
            }
        }

        /** A JWT's `aud`, a string or an array, unverified; none for a token that isn't a JWT. */
        private fun audiences(token: String): List<String> {
            val parts = token.split('.')
            if (parts.size != 3) return emptyList()
            val claims = try {
                parse(Base64.getUrlDecoder().decode(parts[1]))
            } catch (_: IllegalArgumentException) {
                null
            } ?: return emptyList()
            return when (val aud = claims["aud"]) {
                is JsonPrimitive -> listOfNotNull(aud.takeIf { it.isString }?.content)
                is JsonArray -> aud.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }
                else -> emptyList()
            }
        }

        /**
         * An `{id_token}` answer's token: InvalidToken when there is none
         * (or it is past any JWT's size), WrongAudience when its `aud`
         * doesn't name [clientId]. The signature isn't checked; the
         * cluster, which it goes to, does that.
         */
        internal fun identityToken(root: JsonObject?, clientId: String): String {
            val token = (root?.get("id_token") as? JsonPrimitive)?.takeIf { it.isString }?.content
                ?.takeIf { it.isNotEmpty() && it.length <= 16384 && it.none { c -> c.code <= 32 || c.code >= 127 } }
                ?: throw ServerAuthException(ServerAuthException.Reason.InvalidToken)
            if (clientId !in audiences(token)) throw ServerAuthException(ServerAuthException.Reason.WrongAudience)
            return token
        }

        /** The methods this app can use: `oauth` ones with valid URLs; others are skipped, as API.md asks. */
        internal fun methods(element: kotlinx.serialization.json.JsonElement?): List<OAuthMethod> =
            (element as? JsonArray).orEmpty().mapNotNull { item ->
                val method = item as? JsonObject ?: return@mapNotNull null
                fun text(key: String) = (method[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() }
                if (text("type") != "oauth") return@mapNotNull null
                val parsed = OAuthMethod(
                    id = text("id") ?: return@mapNotNull null,
                    name = text("name") ?: return@mapNotNull null,
                    authorizationUrl = text("authorizationUrl")?.takeIf { checkedUrl(it) != null } ?: return@mapNotNull null,
                    tokenUrl = text("tokenUrl")?.takeIf { checkedUrl(it) != null } ?: return@mapNotNull null,
                    refreshUrl = text("refreshUrl")?.takeIf { checkedUrl(it) != null },
                    clientId = text("clientId") ?: return@mapNotNull null,
                    scope = text("scope"),
                    resource = text("resource")?.takeIf { runCatching { URI(it).isAbsolute && URI(it).fragment == null }.getOrDefault(false) && it.length <= 2048 },
                )
                parsed
            }

        /** An `https` URL, or `http` on a loopback host (API.md); anything else is refused. */
        internal fun checkedUrl(text: String): HttpUrl? {
            val url = text.toHttpUrlOrNull() ?: return null
            if (url.username.isNotEmpty() || url.password.isNotEmpty()) return null
            return when (url.scheme) {
                "https" -> url
                "http" -> url.takeIf { it.host == "localhost" || it.host == "::1" || it.host.matches(Regex("""127\.\d+\.\d+\.\d+""")) }
                else -> null
            }
        }

        /**
         * A callback's query parameters, decoded; the first of each name.
         * Null for a malformed one (a bad escape): any app can send the
         * redirect URI, so it is never trusted to parse.
         */
        internal fun query(callback: String): Map<String, String>? {
            val raw = callback.substringAfter('?', "").substringBefore('#')
            if (raw.isEmpty()) return emptyMap()
            return try {
                raw.split('&').mapNotNull { part ->
                    if (part.isEmpty()) return@mapNotNull null
                    val name = URLDecoder.decode(part.substringBefore('='), "UTF-8")
                    val value = URLDecoder.decode(part.substringAfter('=', ""), "UTF-8")
                    name to value
                }.distinctBy { it.first }.toMap()
            } catch (_: IllegalArgumentException) {
                null
            }
        }

        /**
         * What the person typed as a server: `https://host[:port]`, a bare
         * host meaning https, a trailing slash allowed. A path, query,
         * credentials or plain http are not a team server address.
         */
        fun parseAddress(input: String): AgentOrigin {
            fun invalid(): Nothing = throw ServerAuthException(ServerAuthException.Reason.InvalidAddress)
            val text = input.trim().let { if ("://" in it) it else "https://$it" }
            val url = text.toHttpUrlOrNull() ?: invalid()
            if (url.scheme != "https" || url.username.isNotEmpty() || url.password.isNotEmpty() || url.encodedPath != "/" || url.query != null || url.fragment != null) invalid()
            val host = if (url.host.contains(':')) "[${url.host}]" else url.host
            return try {
                AgentOrigin.parse("https://$host" + if (url.port == 443) "" else ":${url.port}")
            } catch (_: AgentConnectionException) {
                invalid()
            }
        }
    }
}
