package com.slopus.happy.onboarding

import com.slopus.happy.chat.bool
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull

/** Session-specific, read from Cloud onboarding. Only the source phone ever sees Pending and Waiting. */
data class DesktopHandoff(
    val state: State,
    val required: Boolean,
    val expiresAt: Long? = null,
    val handoffId: String? = null,
    val pairRedeemed: Boolean = false,
    val sessionBinding: String? = null,
    /** The server's word that this person has Happy Desktop signed in to it; null from a server that doesn't say. */
    val desktop: Boolean? = null,
) {
    enum class State(val wire: String) {
        None("none"), Pending("pending"), Waiting("waiting"), Desktop("desktop"), Paired("paired"), Complete("complete"),
    }

    val waiting: Boolean get() = state == State.Pending || state == State.Waiting

    companion object {
        private val BINDING = Regex("[A-Za-z0-9_-]{43}")

        fun parse(json: JsonObject): DesktopHandoff {
            // A malformed response cannot turn a current wait into an older server's `finished`.
            val state = State.entries.first { it.wire == json["state"].str }
            val expires = json["expiresAt"]?.let { value ->
                requireNotNull((value as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull?.takeIf { it > 0 })
            }
            val id = json["handoffId"]?.let { requireNotNull(it.str?.takeIf(String::isNotBlank)) }
            val redeemed = json["pairRedeemed"]?.let { requireNotNull(it.bool) } ?: false
            require(!redeemed || state == State.None)
            val binding = json["sessionBinding"]?.let { requireNotNull(it.str?.takeIf(BINDING::matches)) }
            val desktop = json["desktop"]?.takeUnless { it is JsonNull }?.let { requireNotNull(it.bool) }
            return DesktopHandoff(state, requireNotNull(json["required"].bool), expires, id, redeemed, binding, desktop)
        }
    }
}
