package com.slopus.happy.connection

import kotlinx.coroutines.flow.StateFlow
import java.net.URI
import java.net.URISyntaxException

/**
 * What a link at an invite's address holds: the [CloudInvite], or nothing
 * usable ([Malformed]), which the invite screen says without asking the
 * API anything.
 */
sealed interface CloudInviteLink {
    /** At an invite's address with no fragment, or one that isn't a bare token (misshapen, or doubled). */
    data object Malformed : CloudInviteLink

    companion object {
        /** The app's own scheme and where the web join page's "Open in Happy" points: `happy://cloud/join#<token>`. */
        private const val SCHEME = "happy"
        private const val SCHEME_HOST = "cloud"
        private const val PATH = "/join"

        /** Where invite links are sent from now on, `https://join.happy.engineering/#<token>`: the host's own page, `/`. */
        const val JOIN_HOST = "join.happy.engineering"

        /** A Happy Cloud server's name, the label left of the web host in its own invite link; lowercase as the cluster makes them. */
        private val SERVER_NAME = Regex("[a-z0-9][a-z0-9-]{1,30}[a-z0-9]", RegexOption.IGNORE_CASE)
        private const val JOIN_PATH = "/"

        /**
         * [link] as an invite link, by the one grammar every Happy client
         * reads: a server's own `https://<name>.<webHost>/join#<token>`,
         * `https://join.happy.engineering/#<token>` (the raw path
         * exactly `/`), or the older `https://<webHost>/join#<token>` and
         * `happy://cloud/join#<token>` (the raw path exactly `/join`: no
         * `/join/`, nothing percent-encoded), the scheme and host in any
         * case, and the token the whole fragment. A query is
         * ignored: links get decorated (`?utm_source=`), and a token is
         * never read from one.
         *
         * Null for anything that isn't that address: another host or path
         * (the web host's `/` is the server picker and every other path of
         * `<name>.<webHost>` a server's web app), a host more than one name
         * deep, user info, a port, and wherever the build has
         * no Happy Cloud (a null [webHost]). At that address, a fragment
         * that is missing, misshapen or doubled (`#a#b`) is [Malformed].
         */
        fun of(link: String, webHost: String? = HappyCloud.webHost): CloudInviteLink? {
            if (webHost == null) return null
            // Split by hand: a second `#` is no URI at all, and at this address it must still say "Invalid invitation".
            val parts = link.trim().split('#', limit = 2)
            // The query goes unread, so nothing in it (a space, a brace) can make the address unreadable.
            val uri = try {
                URI(parts[0].substringBefore('?'))
            } catch (_: URISyntaxException) {
                return null
            }
            val host = uri.host ?: return null
            val path = when (uri.scheme?.lowercase()) {
                "https" -> when {
                    host.equals(JOIN_HOST, ignoreCase = true) -> JOIN_PATH
                    host.equals(webHost, ignoreCase = true) -> PATH
                    // A server's own invite link (Steve, 2026-12-13): https://<name>.<webHost>/join#<token>.
                    host.endsWith(".$webHost", ignoreCase = true) &&
                        SERVER_NAME.matches(host.dropLast(webHost.length + 1)) -> PATH
                    else -> null
                }
                SCHEME -> PATH.takeIf { host.equals(SCHEME_HOST, ignoreCase = true) }
                else -> null
            }
            // The authority is the host and nothing more: no user info, and no port, not even an empty one.
            if (path == null || uri.rawAuthority != host || uri.rawPath != path) return null
            return parts.getOrNull(1)?.takeIf(CloudInvite.TOKEN::matches)?.let(::CloudInvite) ?: Malformed
        }
    }
}

/**
 * A private invite to a Happy Cloud server, from its link
 * ([CloudInviteLink.of]). The token rides in the fragment, which a browser
 * never sends, and it is the whole capability, so it is held in memory
 * only, never prints, and goes nowhere but the API's preview and accept.
 */
data class CloudInvite(val token: String) : CloudInviteLink {
    override fun toString() = "CloudInvite(…)"

    companion object {
        internal val TOKEN = Regex("[A-Za-z0-9_-]{43}")

        /** [link]'s invite; null for any link that isn't one, and for one whose token is missing or misshapen. */
        fun parse(link: String, webHost: String? = HappyCloud.webHost): CloudInvite? = CloudInviteLink.of(link, webHost) as? CloudInvite
    }
}

/**
 * What the accounts service says of an invite (`POST /v1/invites/preview`):
 * the server it opens (its name, display name and picture only; no id or
 * address until the accept), the name of the role it gives, the server's
 * own words ("Viewer"), and when the invite runs out ([expiresAt], epoch
 * milliseconds; null when the service didn't say).
 */
data class CloudInvitePreview(val server: CloudServer, val roleName: String?, val inviter: CloudInviter? = null, val expiresAt: Long? = null)

/** Who sent the invite: their name, and their picture as a data: URL when they have one. */
data class CloudInviter(val name: String, val image: String?)

/**
 * A preview's picture: the bytes of a base64 `data:image/…` URL, which is
 * how the preview sends it. Null for anything else.
 */
fun inviteImage(url: String): ByteArray? {
    val match = DATA_IMAGE.matchEntire(url) ?: return null
    if (match.groupValues[1].length > MAX_IMAGE_BASE64) return null
    return try {
        java.util.Base64.getDecoder().decode(match.groupValues[1])
    } catch (_: IllegalArgumentException) {
        null
    }
}

private val DATA_IMAGE = Regex("data:image/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)", RegexOption.IGNORE_CASE)
private const val MAX_IMAGE_BASE64 = 8 * 1024 * 1024

/** Why an invite can't be used, from the accounts service's `code`. */
sealed interface CloudInviteRefusal {
    data object Expired : CloudInviteRefusal
    data object Revoked : CloudInviteRefusal
    /** A link used as many times as it allows (`exhausted`). */
    data object UsedUp : CloudInviteRefusal
    /** An invite for one address, already taken, perhaps by this account (`accepted`). */
    data object Accepted : CloudInviteRefusal
    /** No such invite (`invalid`), or a link with no usable token ([CloudInviteLink.Malformed]). */
    data object Unknown : CloudInviteRefusal
    /** The invite was sent to another address; [emailHint] is the service's masked form of it. */
    data class EmailMismatch(val emailHint: String?) : CloudInviteRefusal
}

/**
 * A preview or accept the service refused for a reason the person can act
 * on. [sentence] is the service's own words for it (its `error`), shown
 * under the refusal's title as they came; null when it sent none.
 */
class CloudInviteException(val refusal: CloudInviteRefusal, val sentence: String? = null) : Exception(refusal.toString())

/** An invite's calls to the accounts service, and who the account is signed in as ([CloudAccount]'s). */
interface CloudInviteService {
    /**
     * The sign-in the account's session came from, by its number; null
     * signed out. A refresh keeps it; signing out, or in again (as anyone),
     * changes it.
     */
    val signIn: StateFlow<Long?>

    /** The number of the latest sign-in begun, by any way in: one begun after this was read has a higher one, whenever it lands. */
    fun signInMark(): Long

    suspend fun previewInvite(invite: CloudInvite): CloudInvitePreview

    /** Accepts for the account [signIn] signed in, and no other: should it no longer be the one signed in, [CloudException.Reason.SignInRequired], nothing sent as anyone else. */
    suspend fun acceptInvite(invite: CloudInvite, signIn: Long): CloudServer
}
