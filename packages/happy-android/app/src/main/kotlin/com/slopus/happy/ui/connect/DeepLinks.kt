package com.slopus.happy.ui.connect

import android.content.Intent
import com.slopus.happy.auth.TERMINAL_URL_PREFIX
import com.slopus.happy.auth.terminalPublicKey
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.connection.CloudInviteLink
import com.slopus.happy.connection.PhoneCode
import com.slopus.happy.connection.ComputerCode
import com.slopus.happy.connection.PairingLink
import com.slopus.happy.guest.GuestInvitation
import com.slopus.happy.push.ACTION_OPEN_PUSH
import com.slopus.happy.push.EXTRA_PUSH_SESSION_ID
import com.slopus.happy.shares.ShareItem
import com.slopus.happy.ui.RestoreManualRoute
import com.slopus.happy.ui.RestoreRoute
import com.slopus.happy.ui.ServerRoute
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.connection.AgentVoiceTags
import com.slopus.happy.ui.files.MessageDetailRoute
import com.slopus.happy.ui.files.SessionChangesRoute
import com.slopus.happy.ui.files.SessionFileRoute
import com.slopus.happy.ui.home.NewSessionRoute
import com.slopus.happy.ui.machine.MachineRoute
import com.slopus.happy.ui.onboarding.OnboardingSettingsRoute
import com.slopus.happy.ui.onboarding.TroubleshootRoute
import com.slopus.happy.ui.session.SessionInfoRoute
import com.slopus.happy.ui.settings.AccountRoute
import com.slopus.happy.ui.settings.AgentsRoute
import com.slopus.happy.ui.settings.AppearanceRoute
import com.slopus.happy.ui.settings.ChangelogRoute
import com.slopus.happy.ui.settings.LanguageRoute
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder
import java.util.Base64

/** Where a link from outside the app goes. */
sealed interface DeepLink {
    /**
     * terminal/index.tsx: the confirm screen for `happy://terminal?<key>`.
     * [publicKey] is the first search parameter's name, as the screen reads
     * it; null shows "Invalid Connection Link".
     */
    data class Terminal(val publicKey: String?) : DeepLink {
        // A malformed key must not switch to a saved account or offer the Accept button.
        internal val validKey = publicKey?.takeIf { terminalPublicKey(TERMINAL_URL_PREFIX + it) != null }
    }

    /**
     * terminal/connect.tsx: the CLI's web link (`/terminal/connect#key=…`).
     * Outside a browser it only says to use a browser or the scanner.
     */
    data object TerminalWeb : DeepLink

    /** session/[id]: an app link or a notification for a session. */
    data class Session(val id: String) : DeepLink

    /**
     * Any other app screen, as its navigation route. [signedOut] marks the
     * screens that work without an account (server, restore, troubleshoot,
     * changelog, onboarding settings), which open signed out too.
     */
    data class Screen(val route: Any, val signedOut: Boolean = false) : DeepLink

    /**
     * `happy://direct?…`: an agent offering to connect over Happy Protocol V2.
     * Opens signed in or out. The code is a secret, so it never prints.
     */
    data class AgentPairing(val code: String) : DeepLink {
        override fun toString() = "AgentPairing(…)"
    }

    /**
     * `happy://<instanceId>/…` (edge SSO contract §7): [link] on the
     * connection whose installation is [instanceId], and on no other.
     * [pushUserId] additionally pins a Cloud notification to its exact server member.
     */
    data class Instance(val instanceId: String, val link: HappyLink, val pushUserId: String? = null) : DeepLink

    /**
     * `https://<server>.<WEB>/<path>`, a Happy Cloud server's web app link
     * ([com.slopus.happy.agent.CloudWebLinks]): [link] on this person's
     * connection to the server named [server], and on no other.
     */
    data class OnCloudServer(val server: String, val link: HappyLink) : DeepLink

    /** [link] on [connectionId], taken by that connection's back stack once it is open (an [Instance] or [OnCloudServer] link's, after switching to it). */
    data class OnConnection(val connectionId: String, val link: HappyLink) : DeepLink

    /**
     * A tap on a share's notification: [item] as home's sidebar opens it, on
     * the connection that is [pushUserId]'s to [instanceId] and on no other;
     * null for a kind of item this app doesn't know. [connectionId]: that
     * connection, once it is found, whose own back stack takes this when it
     * is open.
     */
    data class Shared(val instanceId: String, val pushUserId: String, val item: ShareItem?, val connectionId: String? = null) : DeepLink

    /**
     * `https://app.happy.engineering/bot/invite/<token>`: someone's bot,
     * to chat with as a guest ([com.slopus.happy.guest.GuestInvitation]).
     * Opens signed in or out. The link is the capability, so it never prints.
     */
    data class GuestInvite(val url: String) : DeepLink {
        override fun toString() = "GuestInvite(…)"
    }

    /**
     * A Happy Cloud server's private invite, `https://WEB/join#<token>` or
     * `happy://cloud/join#<token>` ([CloudInviteLink.of]): its invite
     * screen, which shows the invite before any sign-in; one with no
     * usable token opens there too, as an invalid invitation. Opens whether
     * or not the app has an account. The token never prints.
     */
    data class CloudServerInvite(val invite: CloudInviteLink) : DeepLink

    /**
     * `happy://cloud/servers` ([isCloudServersLink]), where the web join
     * page sends someone who joined there: Happy Cloud as the account
     * menu's Connect opens it, so the account's servers, loaded then (the
     * one just joined among them), or its sign-in when signed out. Opens
     * whether or not the app has an account.
     */
    data object CloudServers : DeepLink

    /** A computer signing this phone in ([PhoneCode]); the code waits in memory. A broken fragment opens the invalid-code message. */
    class PhoneSignIn(val code: PhoneCode?) : DeepLink

    /** A computer asking to be signed in from this phone ([ComputerCode]); the code waits in memory. A broken fragment opens the invalid-code message. */
    class ComputerSignIn(val code: ComputerCode?) : DeepLink

    /** A named Happy Cloud server, on either its App Link or app-scheme URL. */
    data class CloudServer(val name: String) : DeepLink

    /** `/`, and app paths with no screen on Android (excluded features, or none at all): Home. */
    data object Home : DeepLink
}

/**
 * Turns a link into a route the way expo-router does for happy-app: the
 * `happy` scheme treats the host as the first path segment
 * (`happy://terminal?k` and `happy:///terminal?k` are both `/terminal`), and
 * `https://app.happy.engineering/<path>` (app.config.js's production intent
 * filter) is the same path. Every app path maps to its screen; a path
 * Android has no screen for opens Home. Null for links that aren't the
 * app's (another scheme or host, or not a URL), and for Happy URLs
 * ([HappyUrls]) not locked to a server: from outside the app, only an
 * external `happy://<instanceId>/…` link, the link.happy.page share link
 * carrying one, or a Happy Cloud server's web app link to one
 * (`https://<server>.<WEB>/…`), opens, and a malformed one never.
 */
fun parseDeepLink(link: String): DeepLink? {
    if (HappyCode.isAgentPairing(link)) return DeepLink.AgentPairing(PairingLink.canonical(link.trim()))
    if (link.trim().startsWith(PhoneCode.PREFIX)) return DeepLink.PhoneSignIn(PhoneCode.parse(link.trim()))
    if (link.trim().startsWith(ComputerCode.PREFIX)) return DeepLink.ComputerSignIn(ComputerCode.parse(link.trim()))
    // A computer's sign-in for the phone to approve is retired: it opens nothing.
    if (PhoneCode.isRetired(link.trim())) return null
    GuestInvitation.parse(link)?.let { return DeepLink.GuestInvite(it.url) }
    CloudInviteLink.of(link)?.let { return DeepLink.CloudServerInvite(it) }
    if (isCloudServersLink(link)) return DeepLink.CloudServers
    // A link.happy.page share link opens as the instance link it carries; any other address on that host is the web's.
    com.slopus.happy.agent.HappyShareLinks.parse(link.trim())?.let { share ->
        return HappyUrls.parse(share.url)?.let { url -> url.instanceId?.let { DeepLink.Instance(it, url.link) } }
    }
    // A Happy Cloud server's web app link opens on that server, by name.
    com.slopus.happy.agent.CloudWebLinks.parse(link.trim())?.let { url -> return DeepLink.OnCloudServer(url.server!!, url.link) }
    // happy-app's own `happy://settings/…` paths keep their screens: from outside, a settings link opens only in its instance form.
    if (HappyUrls.owns(link.trim()) && !APP_SETTINGS.containsMatchIn(link.trim())) {
        val url = HappyUrls.parse(link.trim()) ?: return null
        return url.instanceId?.let { DeepLink.Instance(it, url.link) }
    }
    val uri = try {
        URI(link.trim())
    } catch (_: URISyntaxException) {
        return null
    }
    parseCloudServerLink(uri)?.let { return it }
    // A malformed Cloud URL isn't an app-home link.
    if (uri.scheme.equals("happy", true) && uri.host.equals("cloud", true) && uri.path.orEmpty().startsWith("/servers/")) return null
    val segments = when (uri.scheme?.lowercase()) {
        SCHEME -> listOfNotNull(uri.host) + uri.rawPath.orEmpty().split('/')
        "https" -> if (uri.host?.lowercase() == APP_LINK_HOST) uri.rawPath.orEmpty().split('/') else return null
        else -> return null
    }.filter { it.isNotEmpty() }.map(::decode)
    return route(segments, uri.rawQuery) ?: DeepLink.Home
}

private val cloudServerPath = Regex("/servers/([a-z0-9][a-z0-9-]{1,30}[a-z0-9])")

/** The exact destinations allowed in a link push. No encoded paths, ports, user info or other payload. */
internal fun parseCloudServerLink(url: String): DeepLink.CloudServer? = try {
    parseCloudServerLink(URI(url))
} catch (_: URISyntaxException) {
    null
}

private fun parseCloudServerLink(uri: URI): DeepLink.CloudServer? {
    val host = uri.host ?: return null
    if (uri.rawAuthority != host || uri.rawQuery != null || uri.rawFragment != null) return null
    if (!(uri.scheme.equals("https", true) && host.equals("happybases.com", true)) &&
        !(uri.scheme.equals("happy", true) && host.equals("cloud", true))) return null
    return cloudServerPath.matchEntire(uri.rawPath.orEmpty())?.let { DeepLink.CloudServer(it.groupValues[1]) }
}

/**
 * Whether [link] is `happy://cloud/servers`, exactly: the scheme and host
 * in any case, the raw path `/servers` and nothing more (no `/servers/`,
 * nothing percent-encoded), no user info or port. A query or a fragment is
 * ignored, and never read: nothing rides on this link.
 */
internal fun isCloudServersLink(link: String): Boolean {
    val uri = try {
        URI(link.trim().substringBefore('#').substringBefore('?'))
    } catch (_: URISyntaxException) {
        return false
    }
    val host = uri.host ?: return false
    return uri.scheme.equals(SCHEME, ignoreCase = true) && host.equals("cloud", ignoreCase = true) && uri.rawAuthority == host && uri.rawPath == "/servers"
}

/** An unlocked `happy://settings…`, which is happy-app's path before it is a Happy settings link. */
private val APP_SETTINGS = Regex("^happy://settings(?:[/?#]|$)", RegexOption.IGNORE_CASE)

/** app/(app)'s file routes. Static segments win over `[id]`, as in expo-router (`session/recent`). */
private fun route(segments: List<String>, rawQuery: String?): DeepLink? {
    val query by lazy { queryParams(rawQuery) }
    fun screen(route: Any) = DeepLink.Screen(route)
    fun signedOut(route: Any) = DeepLink.Screen(route, signedOut = true)
    return when (segments) {
        listOf("terminal") -> DeepLink.Terminal(firstParamName(rawQuery))
        listOf("terminal", "connect") -> DeepLink.TerminalWeb
        listOf("new") -> screen(NewSessionRoute)
        listOf("settings") -> screen(SettingsRoute())
        listOf("settings", "account") -> screen(AccountRoute())
        listOf("settings", "appearance") -> screen(AppearanceRoute)
        listOf("settings", "agents") -> screen(AgentsRoute)
        listOf("settings", "language") -> screen(LanguageRoute())
        // Voice is a row of Settings (its page needs the account): Settings, at that row.
        listOf("settings", "voice") -> screen(SettingsRoute(reveal = AgentVoiceTags.ROW))
        listOf("server") -> signedOut(ServerRoute)
        listOf("restore") -> signedOut(RestoreRoute)
        listOf("restore", "manual") -> signedOut(RestoreManualRoute)
        listOf("troubleshoot") -> signedOut(TroubleshootRoute)
        listOf("changelog") -> signedOut(ChangelogRoute)
        listOf("onboarding", "settings") -> signedOut(OnboardingSettingsRoute)
        else -> when {
            segments.size == 2 && segments[0] == "machine" -> screen(MachineRoute(segments[1]))
            segments.size < 2 || segments[0] != "session" || segments[1] == "recent" -> null
            else -> sessionRoute(segments[1], segments.drop(2), query)
        }
    }
}

/** session/[id] and the screens under it. */
private fun sessionRoute(id: String, rest: List<String>, query: Map<String, String>): DeepLink? = when {
    rest.isEmpty() -> DeepLink.Session(id)
    rest == listOf("info") -> DeepLink.Screen(SessionInfoRoute(id))
    rest == listOf("changes") -> DeepLink.Screen(SessionChangesRoute(id, query["file"]))
    rest == listOf("file") -> query["path"]?.let { path ->
        DeepLink.Screen(SessionFileRoute(id, decodeFilePath(path), query["line"]?.toIntOrNull(), query["column"]?.toIntOrNull()))
    }
    rest.size == 2 && rest[0] == "message" -> DeepLink.Screen(MessageDetailRoute(id, rest[1], query["file"]))
    else -> null
}

/**
 * file.tsx's `atob(path)`: the path as happy-app's `btoa` wrote it (Latin-1
 * bytes, not percent-encoded, so a `+` may arrive as a space); the raw value
 * if it isn't base64.
 */
internal fun decodeFilePath(encoded: String): String = try {
    String(Base64.getDecoder().decode(encoded.replace(' ', '+')), Charsets.ISO_8859_1)
} catch (_: IllegalArgumentException) {
    encoded
}

/** URLSearchParams: each name's first value, `+` and `%xx` decoded. */
private fun queryParams(rawQuery: String?): Map<String, String> {
    val params = LinkedHashMap<String, String>()
    for (pair in rawQuery.orEmpty().split('&')) {
        if (pair.isEmpty()) continue
        val name = decode(pair.substringBefore('='))
        params.putIfAbsent(name, if ('=' in pair) decode(pair.substringAfter('=')) else "")
    }
    return params
}

/** `Object.keys(useLocalSearchParams())[0]`: the name of the first query parameter. */
private fun firstParamName(rawQuery: String?): String? {
    val name = rawQuery?.substringBefore('&')?.substringBefore('=') ?: return null
    return decode(name).takeIf { it.isNotEmpty() }
}

private fun decode(value: String): String = try {
    URLDecoder.decode(value, "UTF-8") // The Charset overload is API 33.
} catch (_: IllegalArgumentException) {
    value
}

private const val SCHEME = "happy"
const val APP_LINK_HOST = "app.happy.engineering"

/**
 * Links handed to the app from outside, waiting for the UI to take them.
 * MainActivity offers every launching and new intent (links, and taps on
 * push notifications, see [com.slopus.happy.push.pushTapIntent]); HappyApp consumes
 * them through [DeepLinkEffect] once the signed-in screens are up.
 */
object DeepLinks {
    private val inbox = MutableStateFlow<DeepLink?>(null)

    val pending: StateFlow<DeepLink?> = inbox.asStateFlow()

    /** Takes a VIEW intent's link or a notification tap's session. True if it was one the app handles. */
    fun offer(intent: Intent?): Boolean {
        if (intent?.action == ACTION_OPEN_PUSH) {
            if (intent.hasExtra(com.slopus.happy.push.EXTRA_PUSH_CLOUD_LINK)) {
                val notice = com.slopus.happy.push.CloudLinkPush.parse(intent.getStringExtra(com.slopus.happy.push.EXTRA_PUSH_CLOUD_LINK)) ?: return false
                offer(notice.link)
                return true
            }
            if (intent.hasExtra(com.slopus.happy.push.EXTRA_PUSH_CLOUD)) {
                val notice = com.slopus.happy.push.CloudPushNotification.parse(intent.getStringExtra(com.slopus.happy.push.EXTRA_PUSH_CLOUD)) ?: return false
                offer(notice.deepLink ?: return false)
                return true
            }
            val sessionId = intent.getStringExtra(EXTRA_PUSH_SESSION_ID) ?: return false
            offer(DeepLink.Session(sessionId))
            return true
        }
        com.slopus.happy.share.ShareTargets.opened(intent)?.let {
            offer(it)
            return true
        }
        if (intent?.action != Intent.ACTION_VIEW) return false
        val link = intent.dataString?.let(::parseDeepLink) ?: return false
        if (link is DeepLink.PhoneSignIn || link is DeepLink.ComputerSignIn || link is DeepLink.AgentPairing || link is DeepLink.Terminal) {
            // A one-time code the system kept with the task: opening the app from Recents is not that link again.
            if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return false
            intent.data = null
        }
        offer(link)
        return true
    }

    fun offer(link: DeepLink) {
        inbox.value = link
    }

    /**
     * A Happy Cloud invite met inside the app (a tap in a chat or in guest
     * content, a page's navigation in the in-app browser): handed to the
     * path a link from outside takes, in memory, for its invite screen.
     * True when [url] is at an invite's address ([CloudInviteLink.of]),
     * well-formed or not; it then goes nowhere else: no browser, in the app
     * or out, no navigation route, no page history. Every way the app opens
     * a link asks this first.
     */
    fun offerCloudInvite(url: String): Boolean {
        val invite = CloudInviteLink.of(url) ?: return false
        offer(DeepLink.CloudServerInvite(invite))
        return true
    }

    /** Takes [link] off the inbox if it is still the pending one. */
    fun consume(link: DeepLink): Boolean = inbox.compareAndSet(link, null)
}

/** Cloud invitations and phone sign-in have their own authentication and consent. */
internal fun DeepLink.requiresWelcomeSignIn(): Boolean = when (this) {
    is DeepLink.AgentPairing, is DeepLink.Terminal, is DeepLink.ComputerSignIn -> true
    is DeepLink.Screen -> route is com.slopus.happy.ui.RestoreRoute || route is com.slopus.happy.ui.RestoreManualRoute || route is com.slopus.happy.ui.ServerRoute
    else -> false
}
