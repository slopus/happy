package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonElement

/**
 * `AgentContextUsage`: the provider's latest measurement of one agent's
 * conversation context, from the bootstrap and then replaced whole by each
 * `agent.context.updated`.
 */
@Immutable
data class ContextMeasurement(
    val approximate: Boolean,
    val contextTokens: Double,
    /** The configured hard limit; null for a custom model with no known limit. */
    val contextWindow: Double?,
    val modelId: String?,
    val providerId: String,
) {
    companion object {
        fun parse(value: JsonElement?): ContextMeasurement? {
            val o = value.obj ?: return null
            return ContextMeasurement(
                approximate = o["approximate"].bool ?: false,
                contextTokens = o["contextTokens"].num ?: return null,
                contextWindow = o["contextWindow"].num,
                modelId = o["modelId"].str,
                providerId = o["providerId"].str ?: return null,
            )
        }
    }
}

/** A model's own context window and where the daemon compacts it, as `GET /v0/config` defines the model. */
@Immutable
data class ContextWindow(val tokens: Long?, val autoCompact: Long?)
