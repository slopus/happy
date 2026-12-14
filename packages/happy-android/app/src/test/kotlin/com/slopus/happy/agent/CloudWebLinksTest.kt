package com.slopus.happy.agent

import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.ui.connect.DeepLink
import com.slopus.happy.ui.connect.ScanRoute
import com.slopus.happy.ui.connect.ConnectKind
import com.slopus.happy.ui.connect.parseDeepLink
import com.slopus.happy.ui.connection.HappyLinks
import com.slopus.happy.ui.connection.shareLink
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A Happy Cloud server's web app links: `https://<server>.<WEB>/` and the
 * Happy URL's rest, both ways, the host naming the server and the rest as
 * strict as [HappyUrls]. What the app copies for a Happy Cloud server is
 * one; a Happy Agent's own connection keeps link.happy.page.
 */
class CloudWebLinksTest {
    private val web = "happybases.com"
    private fun parse(url: String) = CloudWebLinks.parse(url, web)

    @Test
    fun theMappingIsMechanicalBothWays() {
        for ((happy, url) in listOf(
            "happy://artifacts/r1" to "https://acme.happybases.com/artifacts/r1",
            "happy://artifacts/r1?version=2" to "https://acme.happybases.com/artifacts/r1?version=2",
            "happy://agents/a1" to "https://acme.happybases.com/agents/a1",
            "happy://workspaces/w1" to "https://acme.happybases.com/workspaces/w1",
            "happy://projects/p1" to "https://acme.happybases.com/projects/p1",
            "happy://surfaces/s1" to "https://acme.happybases.com/surfaces/s1",
            "happy://users/u1" to "https://acme.happybases.com/users/u1",
            "happy://workspaces/w1/services/s1" to "https://acme.happybases.com/workspaces/w1/services/s1",
            "happy://agents/a1/files/src/main%20file.ts#L42-L50" to "https://acme.happybases.com/agents/a1/files/src/main%20file.ts#L42-L50",
            "happy://settings/members" to "https://acme.happybases.com/settings/members",
            "happy://spaces/abcdefghijklmnopqrstuvwx?preview=true" to "https://acme.happybases.com/spaces/abcdefghijklmnopqrstuvwx?preview=true",
        )) {
            val link = HappyUrls.parse(happy)!!.link
            assertEquals(happy, url, CloudWebLinks.format(link, "acme", web))
            assertEquals(url, HappyUrl(link, server = "acme"), parse(url))
        }
    }

    @Test
    fun theSchemeAndHostAreReadInAnyCase() {
        assertEquals(HappyUrl(HappyLink.Reference(HappyReferenceKind.Agent, "a1"), server = "acme"), parse("HTTPS://Acme.HappyBases.com/agents/a1"))
    }

    @Test
    fun anythingElseIsNoWebLink() {
        for (url in listOf(
            // The web app's own pages.
            "https://acme.happybases.com/",
            "https://acme.happybases.com",
            "https://acme.happybases.com/auth/callback",
            "https://acme.happybases.com/v0/artifacts/r1",
            "https://acme.happybases.com/assets/index.js",
            // Not one server's host.
            "https://happybases.com/artifacts/r1",
            "https://x.acme.happybases.com/artifacts/r1",
            "https://acme.happybases.com.evil.example/artifacts/r1",
            "https://evil.example/artifacts/r1",
            "https://a.happybases.com/artifacts/r1",
            "https://-acme.happybases.com/artifacts/r1",
            // User info, a port, another scheme.
            "https://user@acme.happybases.com/artifacts/r1",
            "https://acme.happybases.com:443/artifacts/r1",
            "http://acme.happybases.com/artifacts/r1",
            // The grammar's, as strictly as a Happy URL.
            "https://acme.happybases.com/artifacts/r1/",
            "https://acme.happybases.com/artifacts/r1?version=0",
            "https://acme.happybases.com/agents/a1?version=2",
            "https://acme.happybases.com/artifacts/r1?utm_source=mail",
            "https://acme.happybases.com/settings/nope",
            "https://acme.happybases.com/agents/a1/files/../etc",
            // An instance's external form is a Happy Agent's, never a server's web path.
            "https://acme.happybases.com/abcdefghijklmnopqrstuvwx/agents/a1",
        )) {
            assertNull(url, parse(url))
        }
        assertNull(CloudWebLinks.parse("https://acme.happybases.com/agents/a1", web = null))
    }

    @Test
    fun aChannelOrAMalformedNameHasNone() {
        assertNull(CloudWebLinks.format(HappyLink.Channel("c1"), "acme", web))
        assertNull(CloudWebLinks.format(HappyLink.Reference(HappyReferenceKind.Agent, "a1"), "Acme", web))
        assertNull(CloudWebLinks.format(HappyLink.Reference(HappyReferenceKind.Agent, "a1"), "acme", null))
    }

    /** From outside, from the scanner and from a paste, one opens on its own server, by name. */
    @Test
    fun itOpensOnItsServer() {
        val url = "https://acme.happybases.com/artifacts/r1?version=2"
        val link = HappyLink.Reference(HappyReferenceKind.Artifact, "r1", version = 2)
        assertEquals(DeepLink.OnCloudServer("acme", link), parseDeepLink(url))
        for (pasted in listOf(false, true)) {
            assertEquals(ScanRoute.Open(DeepLink.OnCloudServer("acme", link)), ScanRoute.of(url, ConnectKind.Add, pasted))
        }
        assertNull(parseDeepLink("https://acme.happybases.com/"))
    }

    /** The web share page's "Open in Happy", `happy://cloud/servers/<name>/<rest>`, is the same link, read by the same rules. */
    @Test
    fun theSharePagesOpenInHappyIsTheSameLink() {
        val web = com.slopus.happy.connection.HappyCloud.webHost ?: return
        for (rest in listOf(
            "artifacts/abc?version=2",
            "agents/a1",
            "workspaces/w1/services/s1",
            "agents/a1/files/src/main%20file.ts#L42-L50",
            "settings/members",
        )) {
            val app = "happy://cloud/servers/core/$rest"
            val expected = CloudWebLinks.parse("https://core.$web/$rest")!!
            assertEquals(app, expected, CloudWebLinks.parseAppLink(app))
            assertEquals(app, DeepLink.OnCloudServer("core", expected.link), parseDeepLink(app))
            assertEquals(app, ScanRoute.Open(DeepLink.OnCloudServer("core", expected.link)), ScanRoute.of(app, ConnectKind.Add, pasted = true))
        }
        assertEquals(DeepLink.OnCloudServer("core", HappyLink.Reference(HappyReferenceKind.Agent, "a1")), parseDeepLink("HAPPY://CLOUD/servers/core/agents/a1"))
        // The server alone keeps opening the server.
        assertEquals(DeepLink.CloudServer("core"), parseDeepLink("happy://cloud/servers/core"))
        for (bad in listOf(
            "happy://cloud/servers/core/",
            "happy://cloud/servers/core/v0/artifacts/abc",
            "happy://cloud/servers/core/artifacts/abc?utm_source=x",
            "happy://cloud/servers/core/artifacts/abc/",
            "happy://cloud/servers/Core/artifacts/abc",
            "happy://cloud/servers/a/artifacts/abc",
            "happy://cloud/servers/core%2Fx/artifacts/abc",
            "happy://cloud/servers/core/abcdefghijklmnopqrstuvwx/agents/a1",
            "happy://cloud/servers/core/agents/a1/files/../etc",
            "happy://user@cloud/servers/core/agents/a1",
            "happy://cloud:1/servers/core/agents/a1",
            "happy://clouds/servers/core/agents/a1",
        )) {
            assertNull(bad, CloudWebLinks.parseAppLink(bad))
            // Never a link to what a server holds; another host is an app path of no screen (Home), as before.
            if (bad.startsWith("happy://clouds/")) assertEquals(bad, DeepLink.Home, parseDeepLink(bad)) else assertNull(bad, parseDeepLink(bad))
        }
        assertNull(CloudWebLinks.parseAppLink("happy://cloud/servers/core/agents/a1", web = null))
    }

    /** The person's own connection to the named server, the open one first, else the oldest; never another server's. */
    @Test
    fun theConnectionIsTheNamedServersAlone() {
        val base = "happy-clusters.com"
        val accounts = listOf(
            AgentConnection("other", "Other", addedAt = 1, server = "https://other.$base"),
            AgentConnection("old", "Acme", addedAt = 2, server = "https://acme.$base"),
            AgentConnection("new", "Acme", addedAt = 3, server = "https://acme.$base"),
            AgentConnection("agent", "Studio", addedAt = 0, instanceId = "abcdefghijklmnopqrstuvwx"),
        )
        assertEquals("old", HappyLinks.cloudConnectionFor(accounts, "acme", open = "other", base = base))
        assertEquals("new", HappyLinks.cloudConnectionFor(accounts, "acme", open = "new", base = base))
        assertNull(HappyLinks.cloudConnectionFor(accounts, "nobody", open = null, base = base))
        assertNull(HappyLinks.cloudConnectionFor(accounts, "acme", open = null, base = null))
    }

    /** A Happy Cloud server copies its web app link; a Happy Agent keeps link.happy.page. */
    @Test
    fun whatIsCopiedFollowsTheConnection() {
        val base = com.slopus.happy.connection.HappyCloud.base ?: return
        val agent = HappyLink.Reference(HappyReferenceKind.Agent, "a1")
        val cloud = AgentConnection("c", "Acme", addedAt = 1, server = "https://acme.$base", instanceId = "abcdefghijklmnopqrstuvwx")
        val copied = shareLink(cloud, agent, HappyShareRole.Task)!!
        assertEquals("https://acme.${com.slopus.happy.connection.HappyCloud.webHost}/agents/a1", copied)
        assertEquals(DeepLink.OnCloudServer("acme", agent), parseDeepLink(copied))
        assertNull(shareLink(cloud, HappyLink.Settings("members")))

        val local = AgentConnection("l", "Studio", addedAt = 1, instanceId = "abcdefghijklmnopqrstuvwx")
        assertEquals("https://link.happy.page/#1/abcdefghijklmnopqrstuvwx/agents/a1?as=task", shareLink(local, agent, HappyShareRole.Task))
        assertNull(shareLink(AgentConnection("n", "Studio", addedAt = 1), agent))
        assertTrue(shareLink(null, agent) == null)
    }
}
