package com.slopus.happy.feedback

import com.slopus.happy.agent.HappyUrls
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Where the person was when they wrote a report; what its form says about the link sent along. */
@Serializable
enum class FeedbackPlaceKind { Chat, Page }

/** An open page, named by its [link] and never by its title or contents. */
@Serializable
data class FeedbackPlace(
    val kind: FeedbackPlaceKind,
    /** `happy://…` */
    val link: String,
    /** The Happy Cloud server it is on, by its host's first label (`acme`); null on any other Happy Agent. */
    val serverName: String? = null,
    /** The `instanceId` that server's health gives; null until the app knows it, and off Happy Cloud. */
    val serverId: String? = null,
)

/** What goes along with a report besides its text and the app it is written in. */
@Serializable
data class FeedbackContext(val agentVersion: String? = null, val place: FeedbackPlace? = null) {
    /**
     * This as the intake takes it: one bad field there refuses the whole
     * report, and sending it again can't help. A server name or id that isn't
     * one goes as null, a place whose link isn't one goes whole, and the
     * version is cut. The form shows, and a report carries, only what this gives.
     */
    fun checked(): FeedbackContext = FeedbackContext(
        agentVersion = FeedbackLimits.version(agentVersion),
        place = place?.takeIf { it.link.length <= FeedbackLimits.LINK && LINK.matches(it.link) }?.let { place ->
            place.copy(serverName = place.serverName?.takeIf(SERVER_NAME::matches), serverId = place.serverId?.takeIf(HappyUrls::isInstanceId))
        },
    )

    private companion object {
        /** Printable ASCII without spaces, on the two forms the intake knows. */
        val LINK = Regex("(happy://|https://link\\.happy\\.page/)[!-~]+")
        val SERVER_NAME = Regex("[a-z0-9][a-z0-9-]{1,30}[a-z0-9]")
    }
}

/** The intake's limits (happy-cluster's `hc-accounts/src/feedback.rs`), counted in characters, not UTF-16 units. */
object FeedbackLimits {
    const val TEXT = 10_000
    const val VERSION = 100
    const val LINK = 500

    /** [text] as it is sent: trimmed, and without the NUL no report may have. */
    fun text(text: String): String = text.replace("\u0000", "").trim()

    fun tooLong(trimmed: String): Boolean = trimmed.length > TEXT && trimmed.codePointCount(0, trimmed.length) > TEXT

    fun version(version: String?): String? {
        val words = version?.let(::text)?.takeIf { it.isNotEmpty() } ?: return null
        return if (words.codePointCount(0, words.length) <= VERSION) words else words.substring(0, words.offsetByCodePoints(0, VERSION))
    }
}

/**
 * One report, exactly as `POST /v0/feedback` takes it: a field the intake
 * doesn't know refuses the report, so nothing is added here without it. It
 * never holds a name, an email, an account or anything a chat says.
 */
@Serializable
data class FeedbackReport(
    /** One per written report and the same on every retry of it: a UUID in lowercase. */
    val id: String,
    val text: String,
    val appVersion: String?,
    val os: String?,
    val agentVersion: String?,
    val sentFrom: SentFrom?,
    val client: String = "android",
) {
    @Serializable
    data class SentFrom(val serverName: String?, val serverId: String?, val link: String)

    /** The request's body: plain UTF-8, nothing escaped that JSON needn't (10,000 escaped emoji wouldn't fit its 64 KiB). */
    fun body(): ByteArray = json.encodeToString(serializer(), this).toByteArray(Charsets.UTF_8)

    private companion object {
        val json = Json { encodeDefaults = true; explicitNulls = true }
    }
}
