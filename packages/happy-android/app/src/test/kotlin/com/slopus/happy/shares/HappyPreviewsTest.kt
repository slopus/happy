package com.slopus.happy.shares

import com.slopus.happy.conversation.Message
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.ui.shares.LinkKind
import com.slopus.happy.ui.shares.LinkPreviews
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The server's previews of its own links (`linkPreviews`, `kind: "happy"`, `GET /v0/link-previews`): read, kept per connection, and said on a card. */
class HappyPreviewsTest {
    private val task = """{"url":"https://acme.happybases.com/agents/a1","kind":"happy","happy":{"type":"agent","access":true,"title":"Ship the release",
        "subtitle":"Task · Working","agentRole":"task","status":"working","image":{"url":"/v0/agents/a1/avatar","digest":null,"width":64,"height":64,"thumbhash":"3OcRJYB4d3h/iIeHeEh3eIhw+j3A"},"snippet":null}}"""
    private val hidden = """{"url":"happy://surfaces/v9/files/Notes.md","kind":"happy","happy":{"type":"vaultFile","access":false,"title":null,"subtitle":null,"agentRole":null,"status":null,"image":null,"snippet":null}}"""
    private val web = """{"url":"https://example.com","kind":"page","title":"Example"}"""

    @Test fun readsTheHappyEntriesAloneByTheirUrl() {
        val all = HappyPreview.parseAll(Json.parseToJsonElement("[$web,$task,$hidden]"))
        assertEquals(setOf("https://acme.happybases.com/agents/a1", "happy://surfaces/v9/files/Notes.md"), all.keys)
        val one = all.getValue("https://acme.happybases.com/agents/a1")
        assertEquals("task", one.agentRole)
        assertEquals("/v0/agents/a1/avatar", one.image?.url)
        assertEquals("3OcRJYB4d3h/iIeHeEh3eIhw+j3A", one.image?.thumbhash)
        assertFalse(all.getValue("happy://surfaces/v9/files/Notes.md").access)
    }

    @Test fun agentAndChannelMessagesCarryThem() {
        val agent = Message.parse(Json.parseToJsonElement("""{"id":"m1","role":"agent","createdAt":1,"content":[{"type":"text","text":"See https://acme.happybases.com/agents/a1"}],"linkPreviews":[$task]}"""))!!
        assertEquals("Ship the release", agent.linkPreviews["https://acme.happybases.com/agents/a1"]?.title)
        val channel = ChannelMessage.parse(Json.parseToJsonElement("""{"id":"m2","channelId":"c1","seq":3,"authorUserId":"u1","text":"x","createdAt":1,"linkPreviews":[$web,$hidden]}"""))!!
        assertEquals(setOf("happy://surfaces/v9/files/Notes.md"), channel.linkPreviews.keys)
    }

    @Test fun aCardSaysWhatTheServerSays() {
        val card = LinkPreviews.of(HappyPreview.parse(Json.parseToJsonElement(task))!!)
        assertEquals(LinkKind.Task, card.kind)
        assertEquals("Ship the release", card.title)
        assertEquals("Task · Working", card.subtitle)
        assertNull("the subtitle says it already", card.detail)
        val refused = LinkPreviews.of(HappyPreview.parse(Json.parseToJsonElement(hidden))!!)
        assertTrue(refused.noAccess)
        assertEquals(LinkKind.File, refused.kind)
        assertNull(refused.title)
    }

    @Test fun eachLinkIsAskedOnceAtATimeAndKept() = runBlocking {
        val answer = CompletableDeferred<HappyPreview?>()
        var asked = 0
        val previews = HappyPreviews { asked++; answer.await() }
        withTimeout(5_000) {
            val first = async { previews.read("happy://agents/a1") }
            val second = async { previews.read("happy://agents/a1") }
            kotlinx.coroutines.yield()
            answer.complete(HappyPreview("ignored", "agent", true, "Ship"))
            assertEquals("Ship", first.await()?.title)
            assertEquals("Ship", second.await()?.title)
        }
        assertEquals(1, asked)
        assertEquals("kept under the link as written", "happy://agents/a1", previews.known.value.getValue("happy://agents/a1").url)
        assertEquals("Ship", previews.read("happy://agents/a1")?.title)
        assertEquals(1, asked)
    }
}
