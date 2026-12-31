package com.slopus.happy.handbook

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The handbook's wire as `GET /v0/handbook` answers it, and its home's sections. */
class HandbookTest {
    private fun json(s: String): JsonObject = Json.parseToJsonElement(s).jsonObject

    private val tree = HandbookTree.parse(
        json(
            """
            {"folders":[
              {"id":"f-ship","parentId":null,"name":"Releasing","order":"a1","private":false},
              {"id":"f-eng","parentId":null,"name":"Engineering","order":"a0","private":false},
              {"id":"f-mobile","parentId":"f-ship","name":"Mobile","order":"a0","private":false},
              {"id":"f-me","parentId":null,"name":"Private","order":"a2","private":true}
            ],
            "items":[
              {"id":"core","folderId":null,"title":"Core rules","description":"No PRs","alwaysInContext":true,"security":false,"order":"a1","private":false,"pending":false,"pendingUserIds":[],"pendingAgentIds":[],"applied":{"revision":1,"seq":1}},
              {"id":"users","folderId":null,"title":"Talking to Users","description":"Discord","order":"a0","pending":false},
              {"id":"macs","folderId":"f-eng","title":"Macs","description":"","order":"a0"},
              {"id":"release","folderId":"f-ship","title":"Releasing","description":"Products","order":"a0","pending":true,"publishError":{"code":"handbook_budget","bytes":270000,"limit":262144},"applied":{"revision":3,"seq":9}},
              {"id":"mobile","folderId":"f-mobile","title":"Releasing mobile","description":"Stores","order":"a0","security":true},
              {"id":"mine","folderId":"f-me","title":"My checklist","description":"","order":"a0","private":true},
              {"id":"hidden","folderId":"f-elsewhere","title":"Somewhere unseen","order":"a9"},
              {"id":"gone","folderId":null,"title":"Removed","order":"a3","removedAt":5}
            ],
            "cursor":"c","access":{"edit":true}}
            """,
        ),
    )!!

    @Test fun itemsReadEveryFieldTheHomeShows() {
        val release = tree.item("release")!!
        assertTrue(release.pending)
        assertEquals(HandbookItem.CONTEXT_LIMIT, release.publishError)
        assertTrue(release.behind)
        assertFalse(tree.item("core")!!.behind)
        assertEquals(3, release.revision)
        assertTrue(tree.item("core")!!.alwaysInContext)
        assertTrue(tree.item("mobile")!!.security)
        assertNull("a removed item isn't listed", tree.item("gone"))
    }

    @Test fun sectionsReadDownTheScreenLooseThenCategoriesThenPrivate() {
        val sections = HandbookSection.of(tree)
        assertEquals(listOf(HandbookSection.Kind.Loose, HandbookSection.Kind.Category, HandbookSection.Kind.Category, HandbookSection.Kind.Private), sections.map { it.kind })
        assertEquals(listOf("", "Engineering", "Releasing", "Private"), sections.map { it.title })
        // Pages in no folder by their order, and one whose folder the reader can't see stands with them.
        assertEquals(listOf("users", "core", "hidden"), sections[0].items.map { it.id })
        // A category holds the pages of the folders under it, after its own.
        assertEquals(listOf("release", "mobile"), sections[2].items.map { it.id })
        assertEquals(listOf("mine"), sections[3].items.map { it.id })
    }

    @Test fun searchKeepsPagesByTitleOrDescriptionAndDropsEmptySections() {
        val sections = HandbookSection.of(tree, "  STORES ")
        assertEquals(listOf("f-ship"), sections.map { it.key })
        assertEquals(listOf("mobile"), sections.single().items.map { it.id })
        assertTrue(HandbookSection.of(tree, "nothing like this").isEmpty())
    }

    @Test fun aPageReadsItsMarkdownAndWhetherAgentsFollowIt() {
        fun page(rest: String) = HandbookText.parse(json("""{"item":{"id":"x","title":"X","draftSeq":12$rest},"markdown":"# X","revision":2,"seq":10}"""))!!
        assertEquals("# X", page("").markdown)
        assertEquals(12L, page("").item.draftSeq)
        assertFalse(page(""","pending":false,"publishError":null""").item.behind)
        // Pending from before edits took effect by themselves: behind, with no reason given.
        page(""","pending":true""").item.let { assertTrue(it.behind); assertNull(it.publishError) }
        assertEquals(HandbookItem.SECURITY_LIMIT, page(""","pending":true,"publishError":{"code":"security_budget"}""").item.publishError)
        assertNull("no Markdown", HandbookText.parse(json("""{"item":{"id":"x"},"markdown":null}""")))
    }

    @Test fun onlyHandbookEventsReadItAgain() {
        assertTrue(HandbookTree.changes("handbook.applied"))
        assertTrue(HandbookTree.changes("handbook.folder.created"))
        assertFalse(HandbookTree.changes("document.update"))
    }
}
