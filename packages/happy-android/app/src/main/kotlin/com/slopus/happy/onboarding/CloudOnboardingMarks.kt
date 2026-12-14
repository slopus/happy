package com.slopus.happy.onboarding

import android.content.SharedPreferences
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.HappyCloud
import kotlinx.serialization.json.JsonObject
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

    /** [server] just created here, with the [picture] it was given (a JPEG). */
    fun create(server: String, picture: ByteArray?) {
        picture?.let { pictures[server] = it }
    }

    /** [server]'s onboarding as it last answered on this phone; null when none was kept, or it can't be read. */
    fun onboarding(server: String): CloudOnboarding? {
        val kept = prefs.getString(ONBOARDING + server, null) ?: return null
        return runCatching { CloudOnboarding.parse(AgentClient.json.parseToJsonElement(kept) as JsonObject) }.getOrNull()?.takeIf { it.desktopHandoff == null }
    }

    fun keepOnboarding(server: String, answer: JsonObject) {
        // These preferences are shared by the server's members and sign-ins. Never replay a
        // token family's wait or completion (nor let its previous cached walk take over).
        if ("desktopHandoff" in answer) {
            if (prefs.contains(ONBOARDING + server) || prefs.contains(COMPUTER + server)) {
                prefs.edit().remove(ONBOARDING + server).remove(COMPUTER + server).apply()
            }
            return
        }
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

    /** How far this phone took Continue on your computer for [server]; null: not yet. */
    fun computerStep(server: String?): ComputerStepMark? =
        server?.let { prefs.getString(COMPUTER + it, null) }?.let { kept -> ComputerStepMark.entries.firstOrNull { it.name == kept } }

    /** A computer was signed in to [server] from this phone. */
    fun computerSignedIn(server: String) = prefs.edit().putString(COMPUTER + server, ComputerStepMark.SignedIn.name).apply()

    /** Continue on your computer was skipped for [server]; never over a computer signed in. */
    fun computerSkipped(server: String) {
        if (computerStep(server) == null) prefs.edit().putString(COMPUTER + server, ComputerStepMark.Skipped.name).apply()
    }

    /** The picture waiting for [server], taken once: whoever takes it gives it to the server. */
    fun takePicture(server: String?): ByteArray? = server?.let(pictures::remove)

    companion object {
        const val PREFS_NAME = "cloud_onboarding"
        private const val ONBOARDING = "onboarding.v1."
        private const val TITLE = "title.v1."
        private const val COMPUTER = "computer.v1."
    }
}
