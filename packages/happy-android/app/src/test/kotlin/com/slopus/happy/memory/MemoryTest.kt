package com.slopus.happy.memory

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.hypot

/** The memory's wire (`GET /v0/memory/graph`, `/entities/:id`), its table and its layout. */
class MemoryTest {
    private fun json(s: String): JsonObject = Json.parseToJsonElement(s).jsonObject

    private fun entity(id: String, name: String, classId: String?, base: String? = null) =
        """{"id":"$id","baseType":${base?.let { "\"$it\"" } ?: "null"},"name":"$name","classes":[${classId?.let { "\"$it\"" } ?: ""}],"types":[],"createdAt":0,"updatedAt":5,"disabled":false}"""

    private fun link(id: String, s: String, p: String, o: String, retracted: Boolean = false) =
        """{"id":"$id","subjectId":"$s","predicateId":"$p","objectId":"$o","source":{"kind":"agent","id":"a"},"assertedAt":1,"retractedAt":${if (retracted) 2 else null}}"""

    private fun value(id: String, s: String, p: String, v: String) =
        """{"id":"$id","subjectId":"$s","predicateId":"$p","value":$v,"source":{"kind":"system"},"assertedAt":1,"retractedAt":null}"""

    private val graph = MemoryGraph.parse(
        json(
            """
            {"entities":[
              ${entity("class:person", "Person", null, "class")},
              ${entity("class:company", "Company", null, "class")},
              ${entity("p2", "zed", "class:person")},
              ${entity("p1", "Ana", "class:person")},
              ${entity("c1", "Acme", "class:company")}
            ],
            "classes":[
              {"id":"class:company","name":"Company","description":"","fields":[],"builtIn":false,"disabled":false},
              {"id":"class:person","name":"Person","description":"Someone","fields":[
                {"predicateId":"crm:email","name":"crm/email","valueType":"text","cardinality":"one","required":true,"description":""},
                {"predicateId":"org:works_at","name":"org/works_at","valueType":"entity","cardinality":"many","required":false,"description":""}
              ],"builtIn":false,"disabled":false},
              {"id":"class:empty","name":"Empty","description":"","fields":[],"builtIn":false,"disabled":true}
            ],
            "predicates":[{"id":"crm:email","name":"crm/email","valueType":"text","cardinality":"one","description":""}],
            "assertions":[
              ${link("l1", "p1", "core:class", "class:person")},
              ${link("l2", "p2", "core:class", "class:person")},
              ${link("l3", "c1", "core:class", "class:company")},
              ${link("l4", "p1", "org:works_at", "c1")},
              ${link("l5", "p2", "org:works_at", "c1", retracted = true)},
              ${link("l6", "p1", "org:works_at", "missing")},
              ${value("v1", "p1", "crm:email", "\"ana@acme.dev\"")}
            ],
            "linkFields":[],"truncated":true}
            """,
        ),
    )!!

    @Test fun theGraphReadsEntitiesClassesAndLiveLinksBetweenShownEntities() {
        assertTrue(graph.truncated)
        assertEquals(5, graph.entities.size)
        assertTrue(graph.byId.getValue("class:person").isClass)
        assertEquals("class:person", graph.byId.getValue("p1").primaryClass)
        // Retracted and dangling links aren't drawn; a record's link to its class is.
        assertEquals(listOf("l1", "l2", "l3", "l4"), graph.links.map { it.id })
    }

    @Test fun theTableOffersClassesWithRecordsFirstAndListsRecordsByName() {
        assertEquals(listOf("Person" to 2, "Company" to 1), graph.tableClasses.map { it.first.name to it.second })
        assertEquals(listOf("Ana", "zed"), graph.records("class:person").map { it.label })
        assertEquals(listOf("ana@acme.dev"), graph.values("p1", "crm:email").map { it.literal() })
        assertEquals(listOf("c1"), graph.values("p1", "org:works_at").mapNotNull { it.objectId }.filter { it in graph.byId })
        val email = graph.memoryClass("class:person")!!.fields.first()
        assertTrue(email.required)
        assertEquals(MemoryValueType.Text, email.valueType)
        assertTrue(graph.memoryClass("class:person")!!.fields[1].many)
    }

    @Test fun theLayoutIsTheSameEveryTimeAndKeepsDotsApart() {
        val a = MemoryLayout.of(graph)
        val b = MemoryLayout.of(graph)
        assertTrue(a.x.contentEquals(b.x) && a.y.contentEquals(b.y))
        for (i in 0 until a.size) {
            assertFalse(a.x[i].isNaN() || a.y[i].isNaN())
            for (j in i + 1 until a.size) {
                val d = hypot(a.x[i] - a.x[j], a.y[i] - a.y[j])
                assertTrue("dots $i and $j overlap: $d", d > a.radius[i] + a.radius[j])
            }
        }
        // A class is a larger dot than its records, and a hit finds the dot under it.
        val person = a.indexOf("class:person")
        assertTrue(a.radius[person] > a.radius[a.indexOf("p1")])
        assertEquals(person, a.hit(a.x[person], a.y[person], 1f))
        assertEquals(-1, a.hit(a.x[person] + 1000f, a.y[person], 1f))
        assertEquals(setOf(a.indexOf("p1"), a.indexOf("p2")), a.neighbours(person))
    }

    @Test fun aLargeGraphSettlesWithoutNaN() {
        val many = (0 until 600).joinToString(",") { entity("e$it", "E$it", "class:c${it % 6}") }
        val classes = (0 until 6).joinToString(",") { entity("class:c$it", "C$it", null, "class") }
        val links = (0 until 600).joinToString(",") { link("l$it", "e$it", "core:class", "class:c${it % 6}") } + "," +
            (0 until 300).joinToString(",") { link("k$it", "e$it", "x:knows", "e${(it * 7 + 3) % 600}") }
        val big = MemoryGraph.parse(json("""{"entities":[$classes,$many],"classes":[],"predicates":[],"assertions":[$links],"truncated":false}"""))!!
        val layout = MemoryLayout.of(big)
        assertEquals(606, layout.size)
        assertTrue((0 until layout.size).none { layout.x[it].isNaN() || layout.y[it].isNaN() })
    }

    @Test fun anEntityPageListsItsLinksBothWaysAndItsHistoryNewestFirst() {
        val page = MemoryEntityPage.parse(
            json(
                """
                {"entity":${entity("p1", "Ana", "class:person")},
                 "assertions":[${link("l1", "p1", "core:class", "class:person")},${link("l4", "p1", "org:works_at", "c1")},${value("v1", "p1", "crm:email", "\"a@b\"")},
                   {"id":"old","subjectId":"p1","predicateId":"core:role","value":"CTO","source":{"kind":"agent"},"evidence":"LinkedIn","assertedAt":0,"retractedAt":9}],
                 "incoming":[${link("in", "d1", "core:owner", "p1")}],
                 "related":[${entity("c1", "Acme", "class:company")},${entity("d1", "Ship it", "class:decision")}],
                 "predicates":[{"id":"org:works_at","name":"org/works_at","valueType":"entity","cardinality":"many","description":""}],
                 "linkFields":[],"ui":{"genuiRender":1,"root":"t","elements":{}}}
                """,
            ),
        )!!
        assertEquals(listOf("l4"), page.outgoingLinks.map { it.id })
        assertEquals(listOf("in"), page.incomingLinks.map { it.id })
        assertEquals("Works at", page.predicateLabel("org:works_at"))
        assertEquals("Owner", page.predicateLabel("core:owner"))
        assertEquals("Billing contact", Memory.labelOf("crm/billing_contact"))
        assertEquals("old", page.history.first().id)
        assertEquals("LinkedIn", page.history.first().evidence)
        assertEquals("Acme", page.related.getValue("c1").label)
    }
}
