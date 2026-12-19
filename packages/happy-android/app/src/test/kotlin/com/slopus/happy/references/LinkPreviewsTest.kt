package com.slopus.happy.references

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Web link previews in people's messages, as iOS's `LinkPreviewsTests` and desktop's `linkPreviewsStore.ts` read them. */
class LinkPreviewsTest {
    private val digest = "sha256:" + "ab".repeat(32)

    private fun json(text: String): JsonObject = Json.parseToJsonElement(text).jsonObject

    @Test
    fun aPageIsReadWithItsWordsCollapsedAndItsPicture() {
        val value = json("""{"kind":"page","siteName":" GitHub ","title":"A  repo\n title","description":"","image":{"digest":"$digest","width":1200,"height":630,"thumbhash":"abc"}}""")
        val preview = LinkPreview.read("https://github.com/x", value)!!
        assertEquals(LinkPreview.Kind.Page, preview.kind)
        assertEquals("GitHub", preview.siteName)
        assertEquals("A repo title", preview.title)
        assertNull(preview.description)
        assertEquals(LinkPreview.Image(digest, 1200.0, 630.0, "abc"), preview.image)
        assertEquals("/v0/link-previews/images/sha256%3A" + "ab".repeat(32), preview.image?.path)
    }

    @Test
    fun whatACardCantShowIsNothing() {
        assertNull("a kind this build doesn't know", LinkPreview.read("https://a.com", json("""{"kind":"audio","title":"x"}""")))
        assertNull("a picture link without its picture", LinkPreview.read("https://a.com/p.png", json("""{"kind":"image","title":"x"}""")))
        assertNull("a page with nothing to say", LinkPreview.read("https://a.com", json("""{"kind":"page","siteName":"A"}""")))
        assertNull("a digest that isn't one", LinkPreview.read("https://a.com", json("""{"kind":"page","image":{"digest":"sha256:XYZ","width":1,"height":1,"thumbhash":""}}""")))
        val picture = json("""{"kind":"image","image":{"digest":"$digest","width":10,"height":20,"thumbhash":"t"}}""")
        assertEquals(LinkPreview.Kind.Image, LinkPreview.read("https://a.com/p.png", picture)?.kind)
    }

    @Test
    fun theSiteIsItsNameElseTheHostWithoutWww() {
        assertEquals("example.com", LinkPreview("https://www.example.com/a", LinkPreview.Kind.Page, title = "t").site)
        assertEquals("Example", LinkPreview("https://www.example.com/a", LinkPreview.Kind.Page, siteName = "Example", title = "t").site)
    }

    @Test
    fun theFirstWebLinkIsPreviewedWrittenBareOrAsALink() {
        assertEquals("https://example.com/a?b=1", LinkPreview.url("look at https://example.com/a?b=1. And https://two.com"))
        assertEquals("https://docs.example.com/x", LinkPreview.url("see [the docs](https://docs.example.com/x \"t\") and https://b.com"))
        assertEquals("https://en.wikipedia.org/wiki/Foo_(bar)", LinkPreview.url("(see https://en.wikipedia.org/wiki/Foo_(bar)), ok"))
        assertEquals("http://www.example.com", LinkPreview.url("go to www.example.com!"))
        assertNull(LinkPreview.url("no links here"))
        assertNull(LinkPreview.url("mail me at bob@www.example.com"))
    }

    @Test
    fun linksInCodeAndHappysOwnAreSkipped() {
        assertEquals("https://real.com", LinkPreview.url("`https://code.com` then https://real.com"))
        assertNull(LinkPreview.url("```\nhttps://fenced.com\n```"))
        assertEquals("https://real.com", LinkPreview.url("[x](happy://artifacts/abc) https://real.com"))
        assertNull(LinkPreview.url("https://link.happy.page/#1/m1n2b3v4c5x6z7l8k9j0h1g2/agents/x"))
    }

    @Test
    fun aLinkIsAskedOnceAndAFailedOneOnceMoreAfterFiveMinutes() {
        val cache = LinkPreviewCache()
        val start = 1_000_000L
        assertFalse(cache.ask("ftp://x.com", start))
        assertTrue(cache.ask("https://a.com", start))
        assertFalse(cache.ask("https://a.com", start))
        assertEquals(LinkPreviewCache.State.Loading, cache.states["https://a.com"])
        assertFalse(cache.settle("https://a.com", null, failed = true, now = start))
        assertEquals(LinkPreviewCache.State.None, cache.states["https://a.com"])
        assertFalse(cache.ask("https://a.com", start + 299_000))
        assertTrue(cache.ask("https://a.com", start + 300_000))
        cache.settle("https://a.com", null, failed = true, now = start + 301_000)
        assertFalse("its one retry is spent", cache.ask("https://a.com", start + 3_000_000))
        assertTrue(cache.ask("https://b.com", start))
        cache.settle("https://b.com", null, now = start)
        assertFalse("nothing to show is never asked again", cache.ask("https://b.com", start + 3_000_000))
        assertTrue(cache.ready.isEmpty())
    }

    @Test
    fun aReadyPreviewIsACardAndTheOldestSettledAreForgotten() {
        val cache = LinkPreviewCache()
        val preview = LinkPreview("https://a.com", LinkPreview.Kind.Page, title = "A")
        assertTrue(cache.ask("https://a.com"))
        assertTrue(cache.settle("https://a.com", preview))
        assertEquals(mapOf("https://a.com" to preview), cache.ready)
        assertFalse("a settle for a link not being read changes nothing", cache.settle("https://zzz.com", preview))
        assertTrue(cache.ask("https://loading.com"))
        for (index in 0 until LinkPreviewCache.LIMIT) {
            cache.ask("https://$index.com")
            cache.settle("https://$index.com", null)
        }
        assertEquals(LinkPreviewCache.LIMIT, cache.states.size)
        assertNull(cache.states["https://a.com"])
        assertTrue(cache.ready.isEmpty())
        assertEquals("one still being read is kept", LinkPreviewCache.State.Loading, cache.states["https://loading.com"])
    }

    @Test
    fun referencesShowTheCardOfAMessagesFirstLink() {
        val preview = LinkPreview("https://a.com", LinkPreview.Kind.Page, title = "A")
        val references = References(linkPreviews = mapOf("https://a.com" to preview))
        assertEquals(preview, references.linkPreview("hi https://a.com and https://b.com"))
        assertNull(references.linkPreview("hi https://b.com and https://a.com"))
    }
}
