package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import java.time.Instant

/**
 * An invite the server has made (`GET /v0/invites`), pending or done: a
 * [link] anyone holding it may use, or an [email] bound to one address. Its
 * link is shown only once, when it is made; the server keeps none. Times are
 * Unix milliseconds, 0 where the server sent none.
 */
@Immutable
data class ServerInvite(
    val id: String,
    val status: Status,
    val email: String? = null,
    val teams: List<String> = emptyList(),
    val owner: Boolean = false,
    val createdAt: Long = 0,
    val expiresAt: Long = 0,
    val createdBy: String? = null,
    val acceptedBy: String? = null,
    val uses: Int = 0,
    val maxUses: Int? = null,
    /** When an email invite's email last went out; null for a link. */
    val lastSentAt: Long? = null,
    /** How an email invite's last email went: `sent`, `failed` or `sending`; null for a link. */
    val delivery: String? = null,
) {
    /** Only a pending invite can still be used or revoked. */
    enum class Status { Pending, Accepted, Expired, Revoked, Exhausted }

    val link: Boolean get() = email == null

    /** Whether its email may go out again at [now]: a pending email invite, a minute after it last went. */
    fun resendable(now: Long): Boolean = status == Status.Pending && email != null && (lastSentAt == null || now - lastSentAt >= RESEND_AFTER_MS)

    companion object {
        /** How long after an email goes out the server sends it again. */
        const val RESEND_AFTER_MS = 60_000L

        /** [body]'s `invites`, newest first as the server lists them; one without an id or a status it knows is left out. */
        fun parse(body: JsonObject): List<ServerInvite> = (body["invites"] as? JsonArray).orEmpty().mapNotNull { element ->
            val invite = element as? JsonObject ?: return@mapNotNull null
            val id = invite.text("id") ?: return@mapNotNull null
            val status = when (invite.text("status")) {
                "pending" -> Status.Pending
                "accepted" -> Status.Accepted
                "expired" -> Status.Expired
                "revoked" -> Status.Revoked
                "exhausted" -> Status.Exhausted
                else -> return@mapNotNull null
            }
            ServerInvite(
                id = id,
                status = status,
                email = invite.text("email")?.takeIf(String::isNotBlank),
                teams = (invite["teams"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.contentOrNull },
                owner = (invite["owner"] as? JsonPrimitive)?.booleanOrNull ?: (invite.text("role") == "owner"),
                createdAt = invite.time("createdAt"),
                expiresAt = invite.time("expiresAt"),
                createdBy = invite.text("createdBy"),
                acceptedBy = invite.text("acceptedBy"),
                uses = (invite["uses"] as? JsonPrimitive)?.intOrNull ?: 0,
                maxUses = (invite["maxUses"] as? JsonPrimitive)?.intOrNull,
                lastSentAt = invite.time("lastSentAt").takeIf { it > 0 },
                delivery = invite.text("deliveryStatus"),
            )
        }

        private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

        /** An ISO 8601 time (the server's), or Unix milliseconds. */
        private fun JsonObject.time(key: String): Long {
            val value = this[key] as? JsonPrimitive ?: return 0
            if (!value.isString) return value.contentOrNull?.toLongOrNull() ?: 0
            return runCatching { Instant.parse(value.content).toEpochMilli() }.getOrDefault(0)
        }
    }
}

/** A Happy Cloud server's invites (`/v0/invites`, `members.manage`). Making one is [com.slopus.happy.onboarding.TeamInvites]. */
object ServerInvites {
    suspend fun list(client: AgentClient): List<ServerInvite> = ServerInvite.parse(client.decode<JsonObject>("GET", "/v0/invites"))

    /** Revokes invite [id]: nobody joins with it any more; who joined stays. */
    suspend fun revoke(client: AgentClient, id: String) {
        client.send("DELETE", "/v0/invites/${AgentClient.escape(id)}")
    }

    /**
     * Emails pending email invite [id] again, under a fresh link; whether the
     * email went out this time (`deliveryStatus` other than `failed`).
     */
    suspend fun resend(client: AgentClient, id: String): Boolean {
        val answer = client.decode<JsonObject>("POST", "/v0/invites/${AgentClient.escape(id)}/resend", JsonObject(emptyMap()))
        val invite = answer["invite"] as? JsonObject
        return (invite?.get("deliveryStatus") as? JsonPrimitive)?.contentOrNull != "failed"
    }

    /**
     * Whether [event] may change the invites: one made or revoked, someone
     * joining with one, a team removed from their grants, or a reconnect.
     * Nothing is sent when one is accepted or runs out, or its email's
     * delivery changes, so the sheet also reads them again while open
     * ([InviteSource.POLL_MS]).
     */
    fun changes(event: AgentEvent): Boolean =
        event.type == AgentEvent.HELLO || event.type.startsWith("invite.") || event.type.startsWith("member.") || event.type == "team.removed"
}

/**
 * The invites as the invite sheet shows them, read while it is open and
 * again on every event that may change them ([ServerInvites.changes]); a
 * failed read keeps what was shown.
 */
class InviteSource(
    private val read: suspend () -> List<ServerInvite>,
    events: SharedFlow<AgentEvent>,
    private val scope: CoroutineScope,
) {
    sealed interface State {
        data object Loading : State
        data class Loaded(val invites: List<ServerInvite>) : State
        data object Failed : State
    }

    private val state = MutableStateFlow<State>(State.Loading)
    val invites: StateFlow<State> = state.asStateFlow()

    /** Bumped by every read started: an answer to an older read, overtaken, is dropped. Touched on the scope's one thread. */
    private var generation = 0

    init {
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            events.collect { if (ServerInvites.changes(it)) reload() }
        }
        scope.launch { reload() }
    }

    fun retry() {
        scope.launch { reload() }
    }

    private suspend fun reload() {
        val mine = ++generation
        val next = try {
            State.Loaded(read())
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            state.value.takeIf { it is State.Loaded } ?: State.Failed
        }
        if (mine == generation) state.value = next
    }

    companion object {
        /** How often an open invite sheet reads them again, for what no event says (accepted, expired, delivery). */
        const val POLL_MS = 10_000L
    }
}
