package com.slopus.happy.onboarding

import android.content.SharedPreferences
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.HappyCloud
import kotlinx.serialization.json.JsonObject
import java.util.concurrent.ConcurrentHashMap

/**
 * What the phone keeps of a Happy Cloud server's onboarding, by the
 * server's address: the servers created here, whose creator lands in the
 * Chief of Staff once onboarding is done (desktop's `happy.cloud.created.v1`:
 * Cloud doesn't say who created a server), kept until they have; and the
 * picture Create your server was given, kept in memory until the creator's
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

    fun created(server: String?): Boolean = server != null && server in read()

    /** [server] just created here, with the [picture] it was given (a JPEG). */
    fun create(server: String, picture: ByteArray?) {
        prefs.edit().putStringSet(CREATED, read() + server).apply()
        picture?.let { pictures[server] = it }
    }

    /** Its creator landed: the Chief of Staff no longer waits for them. */
    fun landed(server: String?) {
        if (server == null || server !in read()) return
        prefs.edit().putStringSet(CREATED, read() - server).apply()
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

    private fun read(): Set<String> = prefs.getStringSet(CREATED, null).orEmpty()

    companion object {
        const val PREFS_NAME = "cloud_onboarding"
        private const val CREATED = "created.v1"
        private const val ONBOARDING = "onboarding.v1."
        private const val TITLE = "title.v1."
    }
}
