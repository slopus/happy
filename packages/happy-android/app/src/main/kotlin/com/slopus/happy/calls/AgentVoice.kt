package com.slopus.happy.calls

import android.content.SharedPreferences
import androidx.compose.runtime.Immutable
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.ServerAccess
import java.math.BigDecimal
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/** The server names the provider. Neither the label nor the ID selects an endpoint on this device. */
@Immutable
data class VoicePlugin(val pluginId: String, val name: String, val provider: String, val enabled: Boolean, val pricePerMinuteMicros: Long) {
    fun price(locale: Locale): String {
        val value = BigDecimal.valueOf(pricePerMinuteMicros, 6).stripTrailingZeros()
        return NumberFormat.getCurrencyInstance(locale).apply {
            currency = Currency.getInstance("USD")
            maximumFractionDigits = maxOf(2, value.scale())
            minimumFractionDigits = 2
        }.format(value)
    }

    companion object {
        fun parse(value: JsonElement?): VoicePlugin? {
            val json = value as? JsonObject ?: return null
            fun text(key: String) = (json[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() }
            val number = (json["pricePerMinuteMicros"] as? JsonPrimitive)?.takeUnless { it.isString }?.content ?: return null
            val rate = number.takeIf { it.all { char -> char in '0'..'9' } }?.toLongOrNull()?.takeIf { it > 0 } ?: return null
            val enabled = (json["enabled"] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull ?: return null
            return VoicePlugin(text("pluginId") ?: return null, text("name") ?: return null, text("provider") ?: return null, enabled, rate)
        }
    }
}

/** A directory entry alone never authorizes a call. Only the member's selected offer does. */
data class AgentVoiceConfig(val plugins: List<VoicePlugin> = emptyList(), val offer: VoicePlugin? = null) {
    companion object {
        fun read(config: JsonObject?, calls: Boolean, agents: Boolean): AgentVoiceConfig {
            val plugins = (config?.get("voicePlugins") as? JsonArray).orEmpty().mapNotNull(VoicePlugin::parse).distinctBy { it.pluginId }
            val offer = VoicePlugin.parse(config?.get("agentVoice"))?.takeIf { plugin ->
                plugin.enabled && callsOffered(calls, config) && agentCallsOffered(agents, config) &&
                    plugins.none { it.pluginId == plugin.pluginId && it != plugin }
            }
            return AgentVoiceConfig(plugins, offer)
        }
    }
}

/** Only a signed-in Cloud member may have a server route preference. */
internal fun AgentConnection.voiceMember(): String? {
    if (revoked || signInRequired || profileRequired || access != ServerAccess.Active) return null
    val origin = server?.takeIf { it.isNotBlank() } ?: return null
    val user = userId?.takeIf { it.isNotBlank() } ?: return null
    return "${origin.length}:$origin$user"
}

internal class VoicePreferences(private val prefs: SharedPreferences) {
    private val optedIn = MutableStateFlow(prefs.getStringSet("legacy", emptySet()).orEmpty().toSet())
    val legacy = optedIn.asStateFlow()

    fun set(member: String, enabled: Boolean) {
        val next = if (enabled) optedIn.value + member else optedIn.value - member
        prefs.edit().putStringSet("legacy", next).apply()
        optedIn.value = next
    }
}
