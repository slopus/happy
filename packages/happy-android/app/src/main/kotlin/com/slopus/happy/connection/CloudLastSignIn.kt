package com.slopus.happy.connection

import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * The label this phone keeps of the last Happy Cloud sign-in, as iOS's
 * CloudLastSignIn: the email and the way it was made (Apple, Google,
 * GitHub, email), so the welcome can say "Last used" on that way and fill
 * in the address. It is a label and nothing more: the account's session is
 * never stored (a security rule), so choosing it always starts a real
 * sign-in. Kept until Forget, as a phone can be shared.
 */
class CloudLastSignIn(private val prefs: SharedPreferences) {
    /** The sign-in ways the phone knows, by the accounts service's names. */
    enum class Method(val id: String) {
        Apple("apple"), Google("google"), GitHub("github"), Email("email");

        companion object {
            fun of(id: String?): Method? = entries.firstOrNull { it.id == id }
            fun of(provider: CloudProvider): Method = when (provider) {
                CloudProvider.Apple -> Apple
                CloudProvider.Google -> Google
                CloudProvider.GitHub -> GitHub
            }
        }
    }

    data class Label(val email: String?, val method: Method?)

    private val mutable = MutableStateFlow(read())
    /** What was kept; null when nothing was, or it was forgotten. */
    val label: StateFlow<Label?> = mutable.asStateFlow()

    private fun read(): Label? {
        val label = Label(prefs.getString(EMAIL, null)?.takeIf { it.isNotBlank() }, Method.of(prefs.getString(METHOD, null)))
        return label.takeIf { it.email != null || it.method != null }
    }

    /**
     * Keeps the newest sign-in's label. A way not known (a test account's
     * password) keeps the email alone; an email not known keeps the way.
     */
    fun remember(email: String?, method: Method?) {
        val label = Label(email?.trim()?.takeIf { it.isNotEmpty() }, method)
        if (label.email == null && label.method == null) return
        prefs.edit().putString(EMAIL, label.email).putString(METHOD, label.method?.id).apply()
        mutable.value = label
    }

    fun forget() {
        prefs.edit().remove(EMAIL).remove(METHOD).apply()
        mutable.value = null
    }

    companion object {
        const val PREFS_NAME = "happy-cloud-last-sign-in"
        private const val EMAIL = "email"
        private const val METHOD = "method"
    }
}
