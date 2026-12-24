package com.slopus.happy.clienttools

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** What this app declares fits the contract's limits, and reads its arguments as its schemas say. */
@RunWith(AndroidJUnit4::class)
class ClientToolRegistryTest {
    private val tools = ClientToolRegistry.tools(listOf("home", "files", "settings"))
    private fun args(vararg values: Pair<String, JsonElement>) = JsonObject(values.toMap())
    private fun read(name: String, vararg values: Pair<String, String>) = tools.first { it.name == name }.prepare(JsonObject(values.toMap().mapValues { JsonPrimitive(it.value) })).details.map { it.value }
    private fun refused(name: String, vararg values: Pair<String, JsonElement>) {
        assertThrows(ClientToolRefusal::class.java) { tools.first { it.name == name }.prepare(args(*values)) }
    }

    @Test
    fun theDeclarationsFitTheContract() {
        assertTrue(tools.size <= 64)
        assertEquals(tools.size, tools.map { it.name }.toSet().size)
        for (tool in tools) {
            assertTrue(tool.name, Regex("[a-z][a-z0-9_]{0,63}").matches(tool.name))
            assertTrue(tool.name, tool.description.length in 1..1_024)
            assertTrue(tool.name, tool.timeoutMillis in 1_000..120_000)
            assertEquals(tool.name, JsonPrimitive("object"), tool.input.schema["type"])
            assertTrue(tool.name, tool.input.schema.toString().encodeToByteArray().size <= 8 * 1024)
            for (key in listOf("\$ref", "\$dynamicRef", "\$recursiveRef", "unevaluated", "pattern")) assertFalse("${tool.name}: $key", key in tool.input.schema.toString())
        }
        assertTrue(JsonArray(tools.map { it.wire }).toString().encodeToByteArray().size <= 64 * 1024)
        assertEquals(
            listOf("get_current_view read never", "open_link view never", "switch_tab view never", "create_draft write never", "open_web_page view always"),
            tools.map { "${it.name} ${it.effect.wire} ${it.confirmation.wire}" },
        )
    }

    @Test
    fun argumentsAreCheckedAgain() {
        refused("switch_tab")
        refused("switch_tab", "tab" to JsonPrimitive("memory"))
        refused("create_draft", "text" to JsonPrimitive("  "))
        refused("create_draft", "text" to JsonPrimitive(7))
        refused("create_draft", "text" to JsonPrimitive("x".repeat(ClientToolRegistry.MAX_DRAFT + 1)))
        assertEquals(listOf("Hello", "a1"), read("create_draft", "text" to "Hello", "agentId" to "a1"))
        assertEquals(1, tools.first { it.name == "create_draft" }.prepare(args("text" to JsonPrimitive("Hi"), "agentId" to JsonNull)).details.size)
        refused("open_link", "url" to JsonPrimitive("https://example.com"))
        refused("open_link", "url" to JsonPrimitive("happy://nowhere/at all"))
        assertEquals(listOf("happy://agents/a1"), read("open_link", "url" to "happy://agents/a1"))
    }

    /** What the person reads is what opens: ASCII, https, with nothing posing as the site. */
    @Test
    fun aWebPageIsShownByTheAddressItOpens() {
        for (url in listOf("http://example.com", "example.com", "javascript:alert(1)", "file:///etc/hosts", "intent://x#Intent;end", "https://bank.example@evil.example/", "https://a:b@evil.example/")) {
            refused("open_web_page", "url" to JsonPrimitive(url))
        }
        assertEquals(listOf("https://example.com/a?b=1#c"), read("open_web_page", "url" to "https://EXAMPLE.com/a?b=1#c"))
        val lookalike = read("open_web_page", "url" to "https://ex\u0430mple.com/#\u202Emoc.knab").single()
        assertTrue(lookalike, lookalike.startsWith("https://xn--") && lookalike.all { it.code in 0x21..0x7e })
    }

    @Test
    fun framesAreReadEntryByEntry() {
        val call = ClientToolsWire.called("""{"call":{"id":"k1","agentId":"a1","tool":"open_link","arguments":{"url":"happy://agents/a1"},"confirm":false,"attended":true,"confirmMs":5,"timeoutMs":6,"createdAt":7,"later":true}}""")!!
        assertEquals(listOf("k1", "a1", "open_link", false, true, 5L, 6L), listOf(call.id, call.agentId, call.tool, call.confirm, call.attended, call.confirmMs, call.timeoutMs))
        // Without the server's word, the person is asked.
        assertTrue(ClientToolsWire.called("""{"call":{"id":"k1","agentId":"a1","tool":"open_link"}}""")!!.let { it.confirm && !it.attended })
        assertNull(ClientToolsWire.called("not json"))
        assertNull(ClientToolsWire.called("""{"call":{"tool":"x"}}"""))
        assertEquals("k1", ClientToolsWire.cancelled("""{"callId":"k1","reason":"timeout"}"""))
        assertNull(ClientToolsWire.cancelled("{}"))
    }

    @Test
    fun aCallIsBegunOncePerProcessAndTheOldestAreForgotten() {
        val ledger = ClientToolLedger(limit = 2)
        assertTrue(ledger.begin("a"))
        assertFalse(ledger.begin("a"))
        ledger.answered("a", ClientToolOutcome.Denied)
        assertEquals(ClientToolOutcome.Denied, ledger.answer("a"))
        ledger.begin("b"); ledger.begin("c")
        assertNull(ledger.answer("a"))
    }

    @Test
    fun whatIsAllowedIsKeptPerConnectionAndGoesWithIt() {
        val prefs = ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("allow-test", Context.MODE_PRIVATE).also { it.edit().clear().commit() }
        ClientToolAllowances(prefs).apply { allow("c1", "open_link"); allow("c1", "open_web_page"); allow("c2", "open_link"); revoke("c1", "open_link") }
        val again = ClientToolAllowances(prefs)
        assertEquals(mapOf("c1" to setOf("open_web_page"), "c2" to setOf("open_link")), again.allowed.value)
        again.keepOnly(setOf("c2"))
        assertEquals(setOf("c2"), ClientToolAllowances(prefs).allowed.value.keys)
    }
}
