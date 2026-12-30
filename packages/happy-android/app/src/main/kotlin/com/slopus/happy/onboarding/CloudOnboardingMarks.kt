package com.slopus.happy.onboarding

import android.content.SharedPreferences
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.HappyCloud
import kotlinx.serialization.json.JsonObject
import java.util.concurrent.ConcurrentHashMap

/** Server names and photos belong to an origin. Older servers' cached walks and phone marks
 * belong to one sign-in ([com.slopus.happy.connection.AgentConnection.onboardingKey]).
 * Never persist a handoff, a session binding or the result of a modern walk. */
class CloudOnboardingMarks(private val prefs: SharedPreferences) {
    private val pictures = ConcurrentHashMap<String, ByteArray>()

    /** [server] just created here, with the [picture] it was given (a JPEG). */
    fun create(server: String, picture: ByteArray?) {
        picture?.let { pictures[server] = it }
    }

    fun onboarding(key: String): CloudOnboarding? {
        val kept = prefs.getString(ONBOARDING + key, null) ?: return null
        return runCatching {
            val json = AgentClient.json.parseToJsonElement(kept) as JsonObject
            if (OnboardingApi.hasOpenChat(json)) return null
            CloudOnboarding.parse(json)
        }.getOrNull()?.takeIf { it.desktopHandoff == null }
    }

    fun keepOnboarding(key: String, answer: JsonObject) {
        // Keep only the fact that this sign-in understands handoffs. After a restart a partial
        // response cannot clear a wait by pretending to be an old server.
        if ("desktopHandoff" in answer) {
            if (!prefs.contains(MODERN + key) || prefs.contains(ONBOARDING + key) || prefs.contains(COMPUTER + key)) {
                prefs.edit().remove(ONBOARDING + key).remove(COMPUTER + key).putBoolean(MODERN + key, true).apply()
            }
            return
        }
        require(!prefs.contains(MODERN + key))
        val text = answer.toString()
        if (prefs.getString(ONBOARDING + key, null) != text) prefs.edit().putString(ONBOARDING + key, text).apply()
    }

    /** [server]'s name as its team sees it (Happy Cloud's display name), kept when the phone joins or makes it. */
    fun title(server: String?): String? = server?.let { prefs.getString(TITLE + it, null) }

    fun keepTitle(server: String, title: String) {
        if (prefs.getString(TITLE + server, null) != title) prefs.edit().putString(TITLE + server, title).apply()
    }

    /** How the steps name [server], as desktop's do: its display name, else its bare name. */
    fun name(server: String?): String? = title(server) ?: HappyCloud.serverName(server)

    /** How far this phone took Continue on your computer for [key]; null: not yet. */
    fun computerStep(key: String?): ComputerStepMark? =
        key?.let { prefs.getString(COMPUTER + it, null) }?.let { kept -> ComputerStepMark.entries.firstOrNull { it.name == kept } }

    /** A computer was signed in to [key] from this phone. */
    fun computerSignedIn(key: String) = prefs.edit().putString(COMPUTER + key, ComputerStepMark.SignedIn.name).apply()

    /** Continue on your computer was skipped for [key]; never over a computer signed in. */
    fun computerSkipped(key: String) {
        if (computerStep(key) == null) prefs.edit().putString(COMPUTER + key, ComputerStepMark.Skipped.name).apply()
    }

    /**
     * A walk was under way on [key] when last seen: launched into it, home is
     * covered from its first frame until the walk is over it or the server
     * says nothing is left ([OnboardingFlow.walks]).
     */
    fun walking(key: String): Boolean = prefs.getBoolean(WALKING + key, false)

    fun keepWalking(key: String, walking: Boolean) {
        if (walking(key) == walking) return
        if (walking) prefs.edit().putBoolean(WALKING + key, true).apply() else prefs.edit().remove(WALKING + key).apply()
    }

    /** The picture waiting for [server], taken once: whoever takes it gives it to the server. */
    fun takePicture(server: String?): ByteArray? = server?.let(pictures::remove)

    companion object {
        const val PREFS_NAME = "cloud_onboarding"
        private const val MODERN = "handoffAware.v1."
        private const val ONBOARDING = "onboarding.v1."
        private const val TITLE = "title.v1."
        private const val COMPUTER = "computer.v1."
        private const val WALKING = "walking.v1."
    }
}
