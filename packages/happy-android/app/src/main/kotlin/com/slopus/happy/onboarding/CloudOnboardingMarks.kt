package com.slopus.happy.onboarding

import android.content.SharedPreferences
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.HappyCloud
import kotlinx.serialization.json.JsonObject
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.ConcurrentHashMap

/**
 * What the phone keeps of a Happy Cloud server's onboarding, by the
 * server's address: the picture Create your server was given, kept in memory until the creator's
 * profile is saved, when it becomes the server's; and each server's
 * onboarding as it last answered (`GET /v0/onboarding`, read before a join
 * keeps the server too), which its session starts from: a launch shows a
 * step or nothing from its first frame, never a screen waiting for the
 * network.
 */
class CloudOnboardingMarks(private val prefs: SharedPreferences) {
    private val pictures = ConcurrentHashMap<String, ByteArray>()
    private val cameFrom = ConcurrentHashMap<String, String>()

    /** [server] is being joined here while [open] (an account's id; null: none) is open: its onboarding's Exit goes back there. */
    fun joining(server: String, open: String?) {
        cameFrom[server] = open.orEmpty()
    }

    /** What was open when [server] was joined here; null when not joined since the app started. */
    fun cameFrom(server: String): CameFrom? = cameFrom[server]?.let { if (it.isEmpty()) CameFrom.Nothing else CameFrom.Account(it) }

    sealed interface CameFrom {
        data class Account(val id: String) : CameFrom
        /** The first screen. */
        data object Nothing : CameFrom
    }

    /** [server] just created here, with the [picture] it was given (a JPEG). */
    fun create(server: String, picture: ByteArray?) {
        picture?.let { pictures[server] = it }
    }

    /** [server]'s onboarding as it last answered on this phone; null when none was kept, or it can't be read. */
    fun onboarding(server: String): CloudOnboarding? {
        val kept = prefs.getString(ONBOARDING + server, null) ?: return null
        return runCatching { CloudOnboarding.parse(AgentClient.json.parseToJsonElement(kept) as JsonObject) }.getOrNull()
    }

    fun keepOnboarding(server: String, answer: JsonObject) {
        val text = answer.toString()
        if (prefs.getString(ONBOARDING + server, null) != text) prefs.edit().putString(ONBOARDING + server, text).apply()
    }

    /** [server]'s name as its team sees it (Happy Cloud's display name), kept when the phone joins or makes it. */
    fun title(server: String?): String? = server?.let { prefs.getString(TITLE + it, null) }

    fun keepTitle(server: String, title: String) {
        if (prefs.getString(TITLE + server, null) != title) prefs.edit().putString(TITLE + server, title).apply()
    }

    /** How the steps name [server], as desktop's do: its display name, else its bare name. */
    fun name(server: String?): String? = title(server) ?: HappyCloud.serverName(server)

    private val offers = MutableStateFlow(prefs.all.keys.filter { it.startsWith(DESKTOP) && prefs.getString(it, null) == OFFERED }.map { it.removePrefix(DESKTOP) }.toSet())

    /**
     * The servers whose Setup Desktop is waiting to be answered: offered
     * once, as the last step of onboarding walked on this phone, until Skip
     * for now or a computer signed in from here ([desktopSettled]). Kept, so
     * a phone closed on it offers it again, and never twice.
     */
    val desktopOffers: StateFlow<Set<String>> = offers.asStateFlow()

    /** Onboarding on [server] was walked here to its end: Setup Desktop is offered, unless it was answered before. */
    @Synchronized
    fun offerDesktop(server: String) {
        if (prefs.getString(DESKTOP + server, null) != null) return
        prefs.edit().putString(DESKTOP + server, OFFERED).apply()
        offers.value = offers.value + server
    }

    /**
     * Setup Desktop on [server] answered for good: skipped, a computer signed
     * in to it from this phone, or the phone itself signed in by a computer
     * (which needs no offer). Never offered after this.
     */
    @Synchronized
    fun desktopSettled(server: String) {
        if (prefs.getString(DESKTOP + server, null) == SETTLED) return
        prefs.edit().putString(DESKTOP + server, SETTLED).apply()
        offers.value = offers.value - server
    }

    /** The picture waiting for [server], taken once: whoever takes it gives it to the server. */
    fun takePicture(server: String?): ByteArray? = server?.let(pictures::remove)

    companion object {
        const val PREFS_NAME = "cloud_onboarding"
        private const val ONBOARDING = "onboarding.v1."
        private const val TITLE = "title.v1."
        private const val DESKTOP = "desktop.v1."
        private const val OFFERED = "offered"
        private const val SETTLED = "settled"
    }
}
