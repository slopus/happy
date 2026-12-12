package com.slopus.happy.onboarding

import android.content.SharedPreferences
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.HappyCloud
import kotlinx.serialization.json.JsonObject
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.update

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

    private val joins = MutableStateFlow<Set<String>>(emptySet())
    private val profiles = ConcurrentHashMap.newKeySet<String>()

    /** Servers [joined] and not yet taken: one already open takes its join as it comes. */
    val joining: StateFlow<Set<String>> = joins.asStateFlow()

    /** [server] joined (or created) on this phone, new to it: its walk ends where the server lands the person. */
    fun joined(server: String) {
        joins.update { it + server }
    }

    /** [server]'s profile made as it was joined (Create your profile at sign-in): its walk starts past it. */
    fun profiled(server: String) {
        profiles += server
    }

    /** Whether [server] was [joined] and [profiled] since it last opened; taken once, as it opens. */
    fun takeJoin(server: String?): Pair<Boolean, Boolean> {
        if (server == null) return false to false
        val joined = joins.getAndUpdate { it - server }.contains(server)
        return joined to profiles.remove(server)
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

    /** The picture waiting for [server], taken once: whoever takes it gives it to the server. */
    fun takePicture(server: String?): ByteArray? = server?.let(pictures::remove)

    companion object {
        const val PREFS_NAME = "cloud_onboarding"
        private const val ONBOARDING = "onboarding.v1."
        private const val TITLE = "title.v1."
    }
}
