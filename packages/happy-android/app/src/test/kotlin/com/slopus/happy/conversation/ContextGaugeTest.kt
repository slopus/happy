package com.slopus.happy.conversation

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** The catalog's context windows, and iOS AccountUsageWarningTests (083c30df4). */
class ContextGaugeTest {
    private val catalog = ModeCatalog.parse(
        Json.parseToJsonElement(
            """{"config":{"models":{"m":{"name":"M","contextWindow":200000,"autoCompactWindow":160000},"big":{"name":"Big","contextWindow":1000000},"custom":{"name":"Custom"}},""" +
                """"providers":{"codex":{"type":"codex","enabled":true,"models":[{"id":"m","enabled":true},{"id":"big","enabled":true},{"id":"custom","enabled":true}]}},""" +
                """"defaults":{"providerId":"codex","modelId":"m","effort":"high","permissionMode":"auto"}}}""",
        ).jsonObject,
    )
    private fun mode(model: String) = Mode("codex", model, "high", null, "auto")

    @Test fun `the catalog keeps each model's window and where it compacts`() {
        assertEquals(ContextWindow(200000, 160000), catalog.windows["m"])
        assertEquals(ContextWindow(1000000, null), catalog.windows["big"])
        assertNull(catalog.windows["custom"])
    }

    @Test fun `usage projects each account and warns of the week before the session`() {
        val usage = AccountUsage.project(
            Json.parseToJsonElement(
                """{"providers":[""" +
                    """{"providerId":"a","refreshedAt":1000,"usage":{"planName":"Pro","windows":{"fiveHour":{"usedPercent":95,"resetsAt":5000},"weekly":{"usedPercent":80,"resetsAt":9000}}}},""" +
                    """{"providerId":"b","usage":{"planName":"Pro","exhausted":true,"windows":{"fiveHour":{"usedPercent":100,"resetsAt":5000},"weekly":{"usedPercent":40}}}},""" +
                    """{"providerId":"c","usage":{"planName":"Pro","windows":{"fiveHour":{"usedPercent":10},"weekly":{"usedPercent":30}}}},""" +
                    """{"providerId":"d","signIn":"signed_out"},""" +
                    """{"providerId":"e"}""" +
                    """]}""",
            ).jsonObject,
        )
        assertEquals(setOf("a", "b", "c", "d"), usage.keys)
        // The week is low, so it is the one warned of though the session is lower.
        val a = usage.getValue("a").warning!!
        assertEquals(AccountUsage.Window.Kind.Week, a.window.kind)
        assertEquals(20, a.left)
        assertEquals(AccountUsage.Tone.Low, a.tone)
        assertEquals(1000L, usage.getValue("a").updatedAt)
        // A window holding a spent account back is critical whatever its number.
        val b = usage.getValue("b")
        assertEquals(true, b.limited)
        assertEquals(5000L, b.limitResets)
        assertEquals(AccountUsage.Window.Kind.Session, b.warning!!.window.kind)
        assertEquals(AccountUsage.Tone.Critical, b.warning!!.tone)
        assertFalse(b.week!!.blocking)
        assertNull(usage.getValue("c").warning)
        assertEquals(true, usage.getValue("d").signedOut)
        assertEquals(AccountUsage.Tone.Critical, AccountUsage.tone(9, false))
        assertEquals(AccountUsage.Tone.Low, AccountUsage.tone(24, false))
        assertEquals(AccountUsage.Tone.Ample, AccountUsage.tone(25, false))
    }
}
