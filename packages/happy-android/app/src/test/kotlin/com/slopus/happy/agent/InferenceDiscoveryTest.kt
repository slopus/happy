package com.slopus.happy.agent

import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.ui.connection.FoundSignIn
import com.slopus.happy.ui.connection.foundOn
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A look at the person's own computer for AI sign-ins (`/v0/computers/{id}/inference-discovery`), as the phone's AI
 * card lists it (Kirill, 2026-12-19: every card approvable from the phone, as on Desktop): "Claude Max on MacBook",
 * imported with a tap, each row turning in place.
 */
class InferenceDiscoveryTest {
    @Test fun onlyTheOnboardingSearchIsTaggedAndTheComputerIdStaysOneSegment() = runBlocking {
        val requests = mutableListOf<Pair<String, String?>>()
        val transport = object : Transport {
            override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                requests += "$method $path" to body?.decodeToString()
                return TransportResponse(200, mapOf("content-type" to "application/json"), "{}".toByteArray())
            }
            override suspend fun close() {}
        }
        val client = AgentClient(transport, "fixture")
        val id = "a/b +?#&%"
        val path = "/v0/computers/a%2Fb%20%2B%3F%23%26%25/inference-discovery"
        InferenceDiscovery.read(client, id)
        InferenceDiscovery.search(client, id)
        InferenceDiscovery.search(client, id, onboarding = true)
        InferenceDiscovery.search(client, id, onboarding = true, automatic = true)
        InferenceDiscovery.import(client, id, "one", searched.scope)
        assertEquals(
            listOf(
                "GET $path" to null,
                "POST $path" to "{}",
                "POST $path?onboarding=true" to "{}",
                "POST $path?onboarding=true&automatic=true" to "{}",
                "POST $path" to """{"import":[{"itemId":"one","scope":"personal"}]}""",
            ),
            requests,
        )
    }

    private fun parse(json: String) = InferenceDiscovery.parse(AgentClient.json.parseToJsonElement(json) as JsonObject, "c1")

    private fun item(id: String, provider: String, name: String, kind: String, plan: String?, result: String) =
        """{"id":"$id","provider":"$provider","providerName":"$name","kind":"$kind","label":"x","account":null,"name":null,"email":"ann@example.com",
            "plan":${plan?.let { "\"$it\"" } ?: "null"},"last4":null,"source":{"kind":"codex","detail":"~/.codex/auth.json"},"signsOut":true,"result":$result}"""

    private val searched = parse(
        """{"computerId":"c1","mode":"search","status":"done","scopes":{"team":false,"personal":true},"items":[
            ${item("key", "openai", "OpenAI", "api_key", null, """{"kind":"available"}""")},
            ${item("claude", "claude-code", "Claude", "oauth", "max", """{"kind":"available"}""")},
            ${item("grok", "grok", "xAI", "oauth", null, """{"kind":"unsupported","reason":"no"}""")},
            ${item("kept", "codex", "ChatGPT", "oauth", "plus", """{"kind":"duplicate","credentialId":"x"}""")}
        ],"missing":[]}""",
    )

    @Test
    fun aSearchListsWhatCanBeImportedSubscriptionsFirstNeverASecret() {
        assertEquals(InferenceDiscovery.Status.Done, searched.status)
        assertEquals("personal", searched.scope)
        val rows = foundOn("c1", "MacBook", searched, emptySet(), emptyMap())
        assertEquals(listOf("c1/claude", "c1/key"), rows.map { it.id })
        assertEquals(FoundSignIn("c1/claude", "MacBook", FoundSignIn.State.Ready, "claude-code", "Claude", "max"), rows[0])
        assertTrue(rows[1].key)
        assertFalse(rows.toString().contains("ann@example.com"))
    }

    @Test
    fun anImportTurnsItsRowInPlaceAndLeavesTheOthers() {
        val going = foundOn("c1", "MacBook", searched, setOf("c1/claude"), emptyMap())
        assertEquals(FoundSignIn.State.Importing, going[0].state)
        // The import's answer names only what it took; the search's other findings stay listed.
        val asked = searched.merge(parse("""{"mode":"import","status":"waiting","items":[]}"""))
        assertEquals(listOf("key", "claude", "grok", "kept"), asked.items.map { it.id })
        assertTrue(asked.moving)
        val done = asked.merge(parse("""{"mode":"import","status":"done","items":[${item("claude", "claude-code", "Claude", "oauth", "max", """{"kind":"imported","credentialId":"k"}""")}]}"""))
        val rows = foundOn("c1", "MacBook", done, emptySet(), emptyMap())
        assertEquals(listOf(FoundSignIn.State.Imported, FoundSignIn.State.Ready), rows.map { it.state })
        val failed = asked.merge(parse("""{"mode":"import","status":"done","items":[${item("claude", "claude-code", "Claude", "oauth", "max", """{"kind":"failed","message":"Its vendor refused it."}""")}]}"""))
        assertEquals(FoundSignIn.State.Failed("Its vendor refused it."), foundOn("c1", null, failed, emptySet(), emptyMap())[0].state)
        assertEquals(FoundSignIn.State.Failed(null), foundOn("c1", null, searched, emptySet(), mapOf("c1/claude" to null))[0].state)
    }

    @Test
    fun aComputerIsLookedOnThenSaysItHasNothing() {
        val none = parse("""{"computerId":"c1","mode":null,"status":"none","items":[]}""")
        assertEquals(listOf(FoundSignIn("c1", "MacBook", FoundSignIn.State.Looking)), foundOn("c1", "MacBook", none, emptySet(), emptyMap()))
        val running = parse("""{"mode":"search","status":"running","items":[]}""")
        assertEquals(FoundSignIn.State.Looking, foundOn("c1", "MacBook", running, emptySet(), emptyMap()).single().state)
        val empty = parse("""{"mode":"search","status":"done","items":[]}""")
        assertEquals(FoundSignIn.State.NoneFound, foundOn("c1", "MacBook", empty, emptySet(), emptyMap()).single().state)
    }
}
