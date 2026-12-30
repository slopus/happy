package com.slopus.happy.calls

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.AgentConnection
import java.util.Locale
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

@RunWith(AndroidJUnit4::class)
@Config(sdk = [35])
class AgentVoiceAccessTest {
    private val plugin = """{"name":"ElevenLabs Voice","provider":"ElevenLabs","pluginId":"elevenlabs_voice","enabled":true,"pricePerMinuteMicros":120000}"""
    private fun config(offer: String = plugin, directory: String = plugin) = Json.parseToJsonElement(
        """{"featureFlags":["voice_calls","agent_calls"],"voicePlugins":[$directory],"agentVoice":$offer}""",
    ).jsonObject

    @Test fun requiresBothCapabilitiesBothFlagsAndAnEnabledMemberOffer() {
        val config = config()
        val voice = AgentVoiceConfig.read(config, true, true)
        assertEquals("elevenlabs_voice", voice.offer?.pluginId)
        assertEquals(120000L, voice.offer?.pricePerMinuteMicros)
        assertNull(AgentVoiceConfig.read(null, true, true).offer)
        assertNull(AgentVoiceConfig.read(config, false, true).offer)
        assertNull(AgentVoiceConfig.read(config, true, false).offer)
        for (flag in listOf("voice_calls", "agent_calls")) {
            val off = Json.parseToJsonElement(config.toString().replace(flag, "other")).jsonObject
            assertNull(AgentVoiceConfig.read(off, true, true).offer)
        }
        val absent = kotlinx.serialization.json.JsonObject(config - "agentVoice")
        assertNull(AgentVoiceConfig.read(absent, true, true).offer)
        assertTrue(callsOffered(true, absent))
    }

    @Test fun noPriceNoIdentityNoEntitlementOrMismatchedPluginMeansNoCall() {
        val cases = listOf("null", "{}", plugin.replace("true", "false"), plugin.replace("elevenlabs_voice", ""),
            plugin.replace("\"pluginId\"", "\"otherId\""), plugin.replace("true", "\"true\"")) +
            listOf("null", "false", "0", "-12", "1.5", "\"120000\"", "1e5", "9223372036854775808").map { plugin.replace("120000", it) }
        for (bad in cases) assertNull(bad, AgentVoiceConfig.read(config(bad, ""), true, true).offer)
        assertNull(AgentVoiceConfig.read(config(directory = plugin.replace("true", "false")), true, true).offer)
        val another = plugin.replace("elevenlabs_voice", "other_voice").replace("ElevenLabs", "Other")
        val selected = AgentVoiceConfig.read(config(another, "$plugin,$another"), true, true)
        assertEquals("other_voice", selected.offer?.pluginId)
        assertEquals(2, selected.plugins.size)
    }

    @Test fun localizedUsdPreservesFractionalCents() {
        val offer = checkNotNull(AgentVoiceConfig.read(config(), true, true).offer)
        assertEquals("$0.12", offer.price(Locale.US))
        assertEquals("$0.000001", offer.copy(pricePerMinuteMicros = 1).price(Locale.US))
        assertEquals("$1.00", offer.copy(pricePerMinuteMicros = 1_000_000).price(Locale.US))
        assertTrue(offer.price(Locale.GERMANY).contains("0,12"))
    }

    @Test fun explicitHostedChoicePersistsOnlyForThisMemberOnThisServer() {
        val account = AgentConnection("id", "Team", addedAt = 0, userId = "alice", server = "https://one.invalid")
        val member = checkNotNull(account.voiceMember())
        val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("voice-check", 0)
        val settings = VoicePreferences(prefs)
        assertFalse(member in settings.legacy.value)
        settings.set(member, true)
        val reloaded = VoicePreferences(prefs)
        assertTrue(member in reloaded.legacy.value)
        assertFalse(account.copy(userId = "bob").voiceMember() in reloaded.legacy.value)
        assertFalse(account.copy(server = "https://two.invalid").voiceMember() in reloaded.legacy.value)
        assertNull(account.copy(server = null).voiceMember())
        assertNull(account.copy(userId = null).voiceMember())
        assertNull(account.copy(signInRequired = true).voiceMember())
        assertNull(account.copy(revoked = true).voiceMember())
        assertNull(account.copy(access = com.slopus.happy.connection.ServerAccess.Waitlisted).voiceMember())
        reloaded.set(member, false)
        assertFalse(member in VoicePreferences(prefs).legacy.value)
    }
}
