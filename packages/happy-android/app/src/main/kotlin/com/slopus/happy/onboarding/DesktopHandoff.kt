package com.slopus.happy.onboarding

import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonObject

/** Session-specific, read from Cloud onboarding. Only the source phone ever sees Pending and Waiting. */
data class DesktopHandoff(
    val state: State,
    val required: Boolean,
    val expiresAt: Long? = null,
    val handoffId: String? = null,
) {
    enum class State(val wire: String) {
        None("none"), Pending("pending"), Waiting("waiting"), Desktop("desktop"), Paired("paired"), Complete("complete"),
    }

    val waiting: Boolean get() = state == State.Pending || state == State.Waiting

    companion object {
        fun parse(json: JsonObject): DesktopHandoff {
            // A malformed response cannot turn a current wait into an older server's `finished`.
            val state = State.entries.first { it.wire == json["state"].str }
            return DesktopHandoff(state, requireNotNull(json["required"].bool), json["expiresAt"].long, json["handoffId"].str)
        }
    }
}
