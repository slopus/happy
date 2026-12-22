package com.slopus.happy.text

import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.ui.chat.compactAgo
import com.slopus.happy.ui.connection.AgentVoiceSummary
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Locale

/** Exercise the Android-only labels with the same resource selection as the screens. */
@RunWith(AndroidJUnit4::class)
class NativeQuantityTest {
    private fun resources(tag: String): Resources {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val configuration = Configuration(context.resources.configuration).apply { setLocale(Locale.forLanguageTag(tag)) }
        return context.createConfigurationContext(configuration).resources
    }

    @Test fun exactAndCompactTokens() {
        val counts = listOf(0, 1, 2, 5, 11, 21, 22, 101, 102, 121, 122)
        val forms = mapOf(
            "ru" to "токенов токен токена токенов токенов токен токена токен токена токен токена",
            "pl" to "tokenów token tokeny tokenów tokenów tokenów tokeny tokenów tokeny tokenów tokeny",
        )
        for ((tag, words) in forms) {
            val res = resources(tag)
            val expected = words.split(' ')
            for ((index, count) in counts.withIndex()) {
                assertEquals("$count ${expected[index]}", res.compactTokenCount(count.toLong(), count.toString()))
            }
        }
        val ru = resources("ru")
        assertEquals("121 токен за последний год", ru.getString(R.string.usage_tokens_year, ru.compactTokenCount(121, "121")))
        assertEquals("1,2 тыс. токенов", ru.compactTokenCount(1_221, "1,2 тыс."))
        assertEquals("1.2K tokenów", resources("pl").compactTokenCount(1_222, "1.2K"))
        assertEquals("1 token since Oct 7", resources("en").getString(R.string.usage_tokens_since, resources("en").compactTokenCount(1, "1"), "Oct 7"))
    }

    @Test fun monthAndMinuteAgreement() {
        val minute = AgentVoiceSummary(60_000L).minutesLeft
        val month = 30L * 24 * 60 * 60 * 1_000
        val cases = mapOf(
            "es" to listOf("1 mes", "2 meses", "Queda 1 min", "Quedan 2 min"),
            "ca" to listOf("1 mes", "2 mesos", "Queda 1 min", "Queden 2 min"),
            "it" to listOf("1 mese", "2 mesi", "1 min rimasto", "2 min rimasti"),
            "pt" to listOf("1 mês", "2 meses", "Resta 1 min", "Restam 2 min"),
        )
        for ((tag, expected) in cases) {
            val res = resources(tag)
            assertEquals(tag, expected, listOf(
                compactAgo(res, 0, month), compactAgo(res, 0, 2 * month),
                res.plural(R.plurals.agent_voice_minutes_left, minute, minute),
                res.plural(R.plurals.agent_voice_minutes_left, 2, 2),
            ))
        }
        val day = 86_400_000L
        assertEquals("2 tyg.", compactAgo(resources("pl"), 0, 14 * day))
        assertEquals("2 lata", compactAgo(resources("pl"), 0, 730 * day))
        assertEquals("5 лет", compactAgo(resources("ru"), 0, 5 * 365 * day))
    }

    @Test fun countsWithTwoNumbersAndPrivateServer() {
        val fr = resources("fr")
        assertEquals("Privé · uniquement pour vous", fr.getString(R.string.cloud_server_private_subtitle))
        assertEquals("Agents : 1 sur 4", fr.plural(R.plurals.compute_agents_count, 4, 1, 4))
        assertEquals("Agents : 0 sur 1", fr.plural(R.plurals.compute_agents_count, 1, 0, 1))
        assertEquals("Groups on: 1 of 1", resources("en").getString(R.string.plugins_groups_on, 1, 1))
        assertEquals("Groupes activés : 1 sur 3", fr.getString(R.string.plugins_groups_on, 1, 3))
    }
}
