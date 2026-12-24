package com.slopus.happy.agent

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * "Share anything" (Steve, 2026-12-22): the payloads link.happy.page takes besides desktop's
 * entities and files, exactly as desktop and the page write them, so a Space, a message and a
 * vault's file shared on one client open on every other.
 */
class ShareAnythingLinksTest {
    private val instance = "k3x9q2m7p0a4b8c1d5e6f7g2"
    private val space = "t7bgxjt05aexj73frl6ul37e"
    private val page = "https://link.happy.page/#"

    @Test
    fun roundTrip() {
        val cases = listOf(
            "happy://$instance/spaces/$space" to "1/$instance/spaces/$space",
            "happy://$instance/agents/a_1/messages/m-2" to "1/$instance/agents/a_1/messages/m-2",
            "happy://$instance/channels/c1/messages/m2" to "1/$instance/channels/c1/messages/m2",
            "happy://$instance/surfaces/v1/files/Docs/My%20Notes.md" to "1/$instance/surfaces/v1/files/Docs/My%20Notes.md",
            "happy://$instance/surfaces/v1/files/R%C3%A9sum%C3%A9.pdf" to "1/$instance/surfaces/v1/files/R%C3%A9sum%C3%A9.pdf",
        )
        for ((url, payload) in cases) {
            assertEquals(payload, "$page$payload", HappyShareLinks.format(url))
            assertEquals(payload, HappyShareTarget(url, instance), HappyShareLinks.parse("$page$payload"))
        }
    }

    @Test
    fun formatsFromLinks() {
        assertEquals("${page}1/$instance/spaces/$space", HappyShareLinks.format(HappyLink.Space(space), instance))
        assertEquals("${page}1/$instance/channels/c1/messages/m2", HappyShareLinks.format(HappyLink.Message(HappyLink.MessagePlace.Channel("c1"), "m2"), instance))
        assertEquals("${page}1/$instance/surfaces/v1/files/a%20b/c.txt", HappyShareLinks.format(HappyLink.SurfaceFile("v1", "a b/c.txt"), instance))
        // A settings page has no share form.
        assertNull(HappyShareLinks.format(HappyLink.Settings("general"), instance))
    }

    @Test
    fun aVaultFileMayNameLines() {
        assertEquals(HappyShareTarget("happy://$instance/surfaces/v1/files/a.md", instance), HappyShareLinks.parse("${page}1/$instance/surfaces/v1/files/a.md?lines=3-9"))
    }

    @Test
    fun refusesWhatTheyDoNotTake() {
        for (payload in listOf(
            "1/$instance/spaces/$space?as=task",
            "1/$instance/spaces/$space?version=2",
            "1/$instance/agents/a1/messages/m1?as=task",
            "1/$instance/channels/c1/messages/m1?lines=2",
            "1/$instance/channels/c1",
            "1/$instance/surfaces/v1/files/../x",
            "1/$instance/surfaces/v1/files/a%2Fb",
            "1/$instance/surfaces/v1/files/a.md?lines=0",
        )) assertNull(payload, HappyShareLinks.parse("$page$payload"))
    }

    @Test
    fun happyUrlsReadVaultFiles() {
        val link = HappyLink.SurfaceFile("v1", "Docs/My Notes.md")
        assertEquals("happy://surfaces/v1/files/Docs/My%20Notes.md", HappyUrls.format(link))
        assertEquals(HappyUrl(link), HappyUrls.parse("happy://surfaces/v1/files/Docs/My%20Notes.md"))
        assertEquals(HappyUrl(link, instance), HappyUrls.parse("happy://$instance/surfaces/v1/files/Docs/My%20Notes.md"))
        assertNull(HappyUrls.parse("happy://surfaces/v1/files/a/../b"))
        // The Surface itself is still a reference.
        assertEquals(HappyUrl(HappyLink.Reference(HappyReferenceKind.Surface, "v1")), HappyUrls.parse("happy://surfaces/v1"))
    }

    @Test
    fun happyCloudWritesItsWebAppLinks() {
        val web = "happybases.com"
        val cases = listOf(
            HappyLink.Space("t7bgxjt05aexj73frl6ul37e") to "https://acme.happybases.com/spaces/t7bgxjt05aexj73frl6ul37e",
            HappyLink.Message(HappyLink.MessagePlace.Agent("a1"), "m1") to "https://acme.happybases.com/agents/a1/messages/m1",
            HappyLink.Message(HappyLink.MessagePlace.Channel("c1"), "m2") to "https://acme.happybases.com/channels/c1/messages/m2",
            HappyLink.SurfaceFile("v1", "Docs/My Notes.md") to "https://acme.happybases.com/surfaces/v1/files/Docs/My%20Notes.md",
            HappyLink.Reference(HappyReferenceKind.Surface, "c1") to "https://acme.happybases.com/surfaces/c1",
            HappyLink.Reference(HappyReferenceKind.User, "u1") to "https://acme.happybases.com/users/u1",
        )
        for ((link, url) in cases) {
            assertEquals(url, CloudWebLinks.format(link, "acme", web))
            assertEquals(url, HappyUrl(link, server = "acme"), CloudWebLinks.parse(url, web))
        }
    }
}
