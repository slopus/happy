package com.slopus.happy.policies

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.chat.prettyJson
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The server's policies as this app reads them: what it shows, and what it leaves exactly as it came. */
class PoliciesTest {
    private val list = PolicyList.of(PolicyServer().get(PolicyList.PATH))!!
    private val categories = PolicyCategories.of(PolicyServer().get(PolicyCategories.PATH))!!

    @Test
    fun aDocumentIsKeptWholeWhateverItHolds() {
        val document = list.find("p-merge")!!.document!!
        assertEquals(Json.parseToJsonElement(PolicyServer.DOCUMENT), document)
        // Compact, it is the very text the server sent: `personal`, `automata`, key order, 1.0 and a number past a Long included.
        assertEquals(PolicyServer.DOCUMENT, document.toString())
        val shown = prettyJson(document)
        assertEquals(PolicyServer.DOCUMENT, Json.parseToJsonElement(shown).toString())
        assertTrue(shown.contains("\n  \"rules\": ["))
    }

    @Test
    fun categoriesAreTheServersInItsOrderAndUnknownOnesFollowByID() {
        val groups = list.groups(categories)
        assertEquals(listOf("Computers", "Repositories", "Plugins", "teleport"), groups.map { it.label })
        assertEquals(listOf("p-plugins", "p-merge"), groups[2].policies.map { it.id })
        // Without the names every policy still shows.
        assertEquals(listOf("teleport", "plugin", "compute", "repository"), list.groups(null).map { it.label })
        assertEquals(5, list.groups(null).sumOf { it.policies.size })
    }

    @Test
    fun ignoredPoliciesComeApartWithTheirReason() {
        assertEquals(listOf("p-gpu", "p-broken"), list.ignored.map { it.id })
        val gpu = list.find("p-gpu")!!
        assertEquals("The rules are not valid: unknown field `gpus`", gpu.ignored)
        assertNotNull(gpu.document)
        assertNull("one it can't read has none", list.find("p-broken")!!.document)
        assertNull(list.find("p-merge")!!.ignored)
    }

    @Test
    fun marksAndAuthorComeFromTheFieldsBesideTheDocument() {
        val push = list.find("p-push")!!
        assertTrue(push.denies)
        assertFalse(push.enabled)
        assertEquals(PolicyAuthor("u-steve", "a-chief"), list.find("p-merge")!!.updatedBy)
        assertEquals(1798315594038, push.updatedAt)
    }

    @Test
    fun anOlderServerHasDescriptionsAndCategoriesButNoDocuments() {
        val older = PolicyServer(older = true)
        val policies = PolicyList.of(older.get(PolicyList.PATH))!!
        assertTrue((policies.policies + policies.ignored).all { it.document == null })
        assertEquals(list.policies.map { it.description to it.category }, policies.policies.map { it.description to it.category })
        assertFalse(PolicyCategories.of(older.get(PolicyCategories.PATH))!!.documents)
        assertTrue(categories.documents)
    }

    @Test
    fun aToolsAnswersAreReadAsTheServerGivesThem() {
        val merge = ApplicablePolicies.of(PolicyServer().get(ApplicablePolicies.path("i-github", "merge_pull_request")))!!
        assertEquals("GitHub · Acme" to "destructive", merge.label to merge.toolClass)
        assertEquals(listOf("allow", "deny", "on_use"), merge.policies.map { it.effect })
        assertEquals(listOf("denied", "on_use", "postponed"), merge.outcomes.map { it.status })
        assertEquals("teleport", merge.tools.last().toolClass)
        assertEquals("/v0/policies/applicable?kind=plugin&id=a%2Fb&tool=x%26y", ApplicablePolicies.path("a/b", "x&y"))
    }

    @Test
    fun anAnswerWithoutPoliciesIsNoAnswer() {
        val empty = JsonObject(emptyMap())
        assertNull(PolicyList.of(empty))
        assertNull(PolicyCategories.of(empty))
        assertNull(ApplicablePolicies.of(empty))
        val odd = PolicyList.of(Json.parseToJsonElement("""{"policies":[{"id":"x","document":"text"},{"description":"no id"},7]}""").jsonObject)!!
        assertEquals(listOf("x"), odd.policies.map { it.id })
        assertNull(odd.policies.single().document)
        assertNull(odd.groups(categories).single().label)
    }

    @Test
    fun aRealServersAnswersReadWhole() {
        val raw = SampleServer.read("list")
        val real = PolicyList.of(raw)!!
        val sent = raw.getValue("policies").jsonArray.map { it.jsonObject }
        assertEquals(sent.map { it["id"]!!.jsonPrimitive.content }, real.policies.map { it.id })
        assertEquals(sent.map { it["document"].toString() }, real.policies.map { it.document.toString() })
        assertTrue(real.ignored.single().ignored!!.length > 300)
        assertNotNull(real.ignored.single().document)
        val names = PolicyCategories.of(SampleServer.read("schema"))!!
        assertTrue(names.documents)
        assertEquals(17, names.labels.size)
        val groups = real.groups(names)
        assertEquals(real.policies.size, groups.sumOf { it.policies.size })
        assertEquals(names.labels.keys.filter { id -> real.policies.any { it.category == id } }, groups.map { it.category })
        val plugin = ApplicablePolicies.of(SampleServer.read("applicable-installation"))!!
        assertEquals(listOf(PolicyTool("list_issues", "read"), PolicyTool("merge_pull_request", "destructive")), plugin.tools)
        assertEquals(4, plugin.policies.size)
        assertTrue(plugin.outcomes.isEmpty())
        fun statuses(name: String) = ApplicablePolicies.of(SampleServer.read("applicable-tool-$name"))!!.outcomes.map { it.status }
        assertEquals(listOf("allowed", "allowed"), statuses("allowed"))
        assertEquals(listOf("denied", "denied"), statuses("denied"))
        assertEquals(listOf("on_use", "on_use"), statuses("on-use"))
        assertEquals(listOf("denied", "allowed"), statuses("owner"))
    }

    @Test
    fun onlyAProviderThatIsDownPassesByItself() {
        assertTrue(ApplicablePolicies.toolsUnavailable(AgentApiException(502, "provider_unavailable", "Down.")))
        assertFalse(ApplicablePolicies.toolsUnavailable(AgentApiException(502, null, null)))
        assertFalse(ApplicablePolicies.toolsUnavailable(AgentApiException(404, "not_found", "No.")))
    }

    @Test
    fun policyChangesAreHeard() {
        fun event(type: String) = AgentEvent(null, type, JsonObject(emptyMap()))
        assertTrue(PolicyChanges.policies(event("policies.changed")))
        assertFalse(PolicyChanges.policies(event("plugins.changed")))
        for (type in listOf("policies.changed", "plugins.changed", "team.updated", "member.updated")) assertTrue(type, PolicyChanges.applicable(event(type)))
        assertFalse(PolicyChanges.applicable(event("agent.updated")))
    }
}
