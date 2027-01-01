package com.slopus.happy.shares

import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Which Share a thing gets: the people sheet for a folder and a private document, Send to… for the rest, and none where the server can't. */
class ShareWayTest {
    private fun task(extra: String, about: String = "document") = Json.parseToJsonElement(
        """{"id":"t1","name":"Plan","ownerUserId":"me","agent":{"id":"a1"},"about":{"kind":"$about","format":1}$extra}""",
    ).jsonObject

    private fun catalog(task: JsonObject, me: String = "me") = AgentCatalog(userId = me, tasks = mapOf("t1" to task))
    private val agent = HappyLink.Reference(HappyReferenceKind.Agent, "a1")

    private fun way(task: JsonObject, me: String = "me", documents: Boolean = true) = catalog(task, me).let { ShareWay.of(agent, it.privateDocument("a1"), it.userId, folders = true, documents = documents) }

    @Test fun aFolderIsSharedWithPeopleWhereTheServerDoes() {
        val folder = HappyLink.Folder("launch")
        assertEquals(ShareWay.People(ShareItem.Folder("launch")), ShareWay.of(folder, null, "me", folders = true, documents = false))
        assertEquals(ShareWay.Nowhere, ShareWay.of(folder, null, "me", folders = false, documents = true))
    }

    @Test fun aPrivateDocumentIsSharedWithPeopleByItsOwnerWhereTheServerDoes() {
        val document = task(""","private":true""")
        assertEquals(ShareWay.People(PeopleItem.Document("t1")), way(document))
        assertEquals(ShareWay.Nowhere, way(document, documents = false))
        assertEquals(ShareWay.Nowhere, way(document, me = "someone"))
        assertEquals(ShareWay.Nowhere, way(task(""","private":true,"draft":true""")))
        assertEquals(ShareWay.Nowhere, way(task(""","private":true,"archivedAt":1""")))
    }

    @Test fun everythingElseIsSentToAChat() {
        assertEquals(ShareWay.SendTo, way(task("")))
        assertEquals(ShareWay.SendTo, way(task(""","private":false""")))
        assertEquals(ShareWay.SendTo, way(task(""","private":true""", about = "todo_list")))
        assertEquals(ShareWay.SendTo, way(task(""","private":true""", about = "artifact")))
        for (link in listOf(
            HappyLink.Reference(HappyReferenceKind.Artifact, "r1"), HappyLink.Reference(HappyReferenceKind.Surface, "c1"),
            HappyLink.Space("abcdefghijklmnopqrstuvwx"), HappyLink.VaultFile("v1", "a.md"), HappyLink.Settings("members"),
            HappyLink.Message(HappyLink.MessagePlace.Agent("a1"), "m1"), null,
        )) assertEquals(ShareWay.SendTo, ShareWay.of(link, null, "me", folders = false, documents = false))
    }

    @Test fun aDocumentReadsAsSharedWhileOthersHaveIt() {
        val catalog = catalog(task(""","private":true,"sharedWith":["u1","u2"]"""))
        assertEquals(listOf("u1", "u2"), catalog.sharedWith(catalog.taskOf("a1")))
        assertTrue(catalog.sharedWith(task(""","private":true""")).isEmpty())
        assertTrue(catalog.sharedWith(null).isEmpty())
    }

    @Test fun thePeopleRoutesAreTheContracts() = runBlocking {
        val calls = ArrayList<Triple<String, String, JsonElement?>>()
        val client = SharesClient { method, path, body ->
            calls += Triple(method, path, body)
            Json.parseToJsonElement(
                if (method == "GET") """{"item":"task:t1","ownerUserId":"me","people":[{"userId":"u1","sharedAt":5,"byUserId":"me"},{"userId":"u2","sharedAt":null,"byUserId":null}],"canShare":true,"canRemove":true}"""
                else """{"item":"task:t1","removed":true}""",
            ).jsonObject
        }
        val item = PeopleItem.Document("t1")
        val held = client.people(item)
        assertEquals(SharePeople("me", listOf("u1", "u2"), canShare = true, canRemove = true), held)
        assertEquals(listOf("me", "u1", "u2"), held.everyone)
        client.remove(item, "u1", "m1")
        assertEquals("GET" to "/v0/shares/people?item=task%3At1", calls[0].first to calls[0].second)
        assertEquals(Triple("DELETE", "/v0/shares/people", Json.parseToJsonElement("""{"item":"task:t1","userId":"u1","mutationId":"m1"}""")), calls[1])
        assertEquals("""{"item":"task:t1","userIds":["u1"],"mutationId":"m2"}""", SharesClient.body(item, listOf("u1"), null, "m2").toString())
        assertNull(ShareItem.parse("task:t1"))
    }

    @Test fun tooManyIsToldFromADocumentThatIsNoLongerPrivate() {
        assertEquals(ShareRefusal.TooMany, SharesClient.refusal(409, "too_many"))
        assertEquals(ShareRefusal.TooMany, SharesClient.refusal(409))
        assertEquals(ShareRefusal.Failed, SharesClient.refusal(409, "not_private_document"))
    }
}
