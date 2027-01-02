package com.slopus.happy.agent

import com.slopus.happy.feed.FeedSubject
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.references.References
import com.slopus.happy.search.SearchClient
import com.slopus.happy.search.SearchHit
import com.slopus.happy.sidebar.SidebarItem
import com.slopus.happy.sidebar.SidebarLayout
import com.slopus.happy.ui.shares.LinkKind
import com.slopus.happy.ui.shares.LinkPreviews
import com.slopus.happy.vaults.VaultItem
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A vault under its two names: `vaults/<id>`, and the `surfaces/<id>` it went by, which kept its ID. */
class VaultLinksTest {
    private val instance = "a" + "b".repeat(23)
    private val vault = HappyLink.Reference(HappyReferenceKind.Vault, "v1")
    private val file = HappyLink.VaultFile("v1", "Docs/My Notes.md")

    @Test
    fun bothFormsAreReadFromTheStart() {
        assertEquals(vault, HappyUrls.parse("happy://vaults/v1")!!.link)
        assertEquals(file, HappyUrls.parse("happy://vaults/v1/files/Docs/My%20Notes.md")!!.link)
        assertEquals(HappyUrl(file, instance), HappyUrls.parse("happy://$instance/vaults/v1/files/Docs/My%20Notes.md"))
        assertEquals(HappyLink.Reference(HappyReferenceKind.Surface, "v1"), HappyUrls.parse("happy://surfaces/v1")!!.link)
        assertEquals(HappyLink.SurfaceFile("v1", "a.md"), HappyUrls.parse("happy://surfaces/v1/files/a.md")!!.link)
        assertEquals("happy://vaults/v1", HappyUrls.format(vault))
        assertEquals("happy://vaults/v1/files/Docs/My%20Notes.md", HappyUrls.format(file))
        for (bad in listOf("happy://vaults/v1?version=1", "happy://vaults/", "happy://vaults/v1/files/a/../b", "happy://vaults/v1/files/")) assertNull(bad, HappyUrls.parse(bad))
        assertTrue(HappyUrls.owns("happy://vaults/"))
        val web = "happybases.com"
        assertEquals(HappyUrl(vault, server = "acme"), CloudWebLinks.parse("https://acme.happybases.com/vaults/v1", web))
        assertEquals(HappyUrl(file, server = "acme"), CloudWebLinks.parse("https://acme.happybases.com/vaults/v1/files/Docs/My%20Notes.md", web))
    }

    /** A web address goes to people whose apps know only `surfaces/`. */
    @Test
    fun aVaultLeavesTheAppAsEveryAppOpensIt() {
        assertEquals("https://acme.happybases.com/surfaces/v1", CloudWebLinks.format(vault, "acme", "happybases.com"))
        assertEquals("https://acme.happybases.com/surfaces/v1/files/Docs/My%20Notes.md", CloudWebLinks.format(file, "acme", "happybases.com"))
        assertEquals("${HappyShareLinks.PREFIX}1/$instance/surfaces/v1", HappyShareLinks.format(vault, instance))
        assertEquals("${HappyShareLinks.PREFIX}1/$instance/surfaces/v1/files/Docs/My%20Notes.md", HappyShareLinks.format(file, instance))
        assertNull(HappyShareLinks.parse("${HappyShareLinks.PREFIX}1/$instance/vaults/v1"))
    }

    @Test
    fun anOldLinkReadsAsTheVaultTheChannelOrTheArtifactThatHasItsId() {
        val cloud = References(
            cloud = true, vaults = mapOf("v1" to "Files"), surfaces = mapOf("c1" to "#general"),
            artifacts = mapOf("d1" to References.Artifact.Active("Plan", "markdown", 1), "d2" to References.Artifact.Missing),
        )
        fun read(id: String) = cloud.view(HappyReferences.Reference("surface", id))
        assertEquals(References.View.Link("Files"), read("v1"))
        assertEquals(References.View.Link("#general"), read("c1"))
        assertEquals(References.View.Link("Plan"), read("d1"))
        for (id in listOf("d2", "x")) {
            assertEquals(References.View.Text("an unavailable reference"), read(id))
        }
        assertEquals(References.View.Text("an unavailable vault"), cloud.view(HappyReferences.Reference("vault", "x")))
        // Only what may be an artifact is asked about, and only once the vaults are known.
        assertEquals(listOf("x"), cloud.unread("<happy-surface id=\"v1\"/> <happy-surface id=\"c1\"/> <happy-surface id=\"d2\"/> <happy-surface id=\"x\"/>"))
        assertEquals(emptyList<String>(), cloud.copy(vaultsUnread = true).unread("<happy-surface id=\"x\"/>"))
        assertEquals(emptyList<String>(), References().unread("<happy-surface id=\"x\"/>"))
        assertEquals(References.View.Text("an unavailable surface"), References().view(HappyReferences.Reference("surface", "x")))
    }

    @Test
    fun aCardSaysVaultForEitherForm() {
        val held = LinkPreviews.Held(References(cloud = true, vaults = mapOf("v1" to "Files")), cloud = true)
        for (url in listOf("happy://vaults/v1", "happy://surfaces/v1")) {
            val card = LinkPreviews.of(url, held) { true }!!
            assertEquals(url, LinkKind.Vault to "Files", card.kind to card.title)
        }
        assertEquals("My Notes.md", LinkPreviews.of("happy://vaults/v1/files/Docs/My%20Notes.md", held) { true }!!.title)
        val server = com.slopus.happy.shares.HappyPreview("happy://surfaces/v1", "surface", access = true, title = "Files")
        assertEquals(LinkKind.Vault, LinkPreviews.of(server, cloud = true).kind)
        assertEquals(LinkKind.Vault, LinkPreviews.of(server.copy(type = "vault"), cloud = true).kind)
        assertEquals(LinkKind.Surface, LinkPreviews.of(server).kind)
    }

    @Test
    fun aComputersAndARepositorysCardSayWhatTheyAre() {
        val held = LinkPreviews.Held(References(cloud = true, computers = mapOf("c1" to "core"), repositories = mapOf("r1" to "web")), cloud = true)
        fun card(url: String) = LinkPreviews.of(url, held) { true }!!.let { it.kind to it.title }
        assertEquals(LinkKind.Computer to "core", card("happy://computers/c1"))
        assertEquals(LinkKind.Repository to "web", card("happy://repositories/r1"))
        assertEquals(LinkKind.Computer to null, card("happy://computers/gone"))
        val server = com.slopus.happy.shares.HappyPreview("happy://computers/c1", "computer", access = true, title = "core", subtitle = "Linux · Online")
        assertEquals(LinkKind.Computer to "Linux · Online", LinkPreviews.of(server, cloud = true).let { it.kind to it.subtitle })
        val hidden = LinkPreviews.of(server.copy(type = "repository", access = false), cloud = true)
        assertEquals(com.slopus.happy.ui.shares.LinkPreview(LinkKind.Repository, noAccess = true), hidden)
    }

    @Test
    fun aSidebarsOldKeyIsTheVaultsItem() {
        assertEquals("vault:v1", SidebarItem.read("surface:v1"))
        assertEquals("vault:v1", SidebarItem.read("vault:v1"))
        // One item under two names stands once, in whichever the server sent.
        val layout = SidebarLayout.parse(
            json(
                """{"revision":3,"spaces":[{"id":"home","name":"Home","orderKey":"1","widgets":[{"id":"w","kind":"list","orderKey":"1"}]}],
                "splits":[{"id":"s","spaceId":"home","items":["surface:v4","bot:b"],"ratio":0.5}],
                "folders":[{"id":"f1","name":"Work","items":["surface:v5"],"revision":1}],
                "entries":[{"item":"surface:v1","spaceId":"home","widgetId":"w","orderKey":"1"},{"item":"split:s","spaceId":"home","widgetId":"w","orderKey":"2"},
                {"item":"surface:v2","spaceId":"home","widgetId":null,"orderKey":"1"},{"item":"vault:v2","spaceId":"home","widgetId":null,"orderKey":"2"}]}""",
            ),
        )!!
        val space = layout.spaces.single()
        assertEquals(listOf("vault:v1", "split:s"), space.widgets.single().items)
        assertEquals(listOf("vault:v2"), space.recents)
        assertEquals(listOf("vault:v4", "bot:b"), space.splits.single().items)
        assertEquals(listOf("vault:v5"), layout.folders.single().items)
    }

    @Test
    fun aClustersSearchHitIsAVaultByItsVaultId() {
        val named = json("""{"type":"surface","key":"surface:v1","vaultId":"v1","surfaceId":"v1","name":"Files"}""")
        assertEquals("vault:v1" to "Files", (SearchHit.parse(named, cloud = true) as SearchHit.Vault).let { it.key to it.name })
        assertEquals("v1", (SearchHit.parse(json("""{"type":"vault","key":"vault:v1","vaultId":"v1","name":"Files"}"""), cloud = true) as SearchHit.Vault).vaultId)
        assertNull(SearchHit.parse(json("""{"type":"surface","key":"surface:a1","surfaceId":"a1","name":"Shortcut"}"""), cloud = true))
        fun types(vaults: Boolean?) = SearchClient.request("q", v2 = true, vaults = vaults)["types"].toString()
        assertTrue("\"vault\"" in types(true) && "\"surface\"" !in types(true))
        assertTrue("\"vault" !in types(false) && "\"surface\"" !in types(false))
        // A local daemon's request is what it was.
        assertTrue("\"surface\"" in types(null) && "\"vault\"" !in types(null))
    }

    /** What an earlier build kept is under the old names: a seen entry's key, a kept folder's fields. */
    @Test
    fun whatWasKeptUnderTheOldNamesStillMatches() {
        assertEquals("surface:v1", FeedSubject.vault("v1").key)
        val entry = """{"id":"f1","%s":"v1","name":"a.md","kind":"file","version":"01"}"""
        assertEquals("v1", VaultItem.parse(json(entry.format("surfaceId")))?.vaultId)
        assertEquals("v1", VaultItem.parse(json(entry.format("vaultId")))?.vaultId)
    }

    private fun json(text: String) = AgentClient.json.parseToJsonElement(text) as JsonObject
}
