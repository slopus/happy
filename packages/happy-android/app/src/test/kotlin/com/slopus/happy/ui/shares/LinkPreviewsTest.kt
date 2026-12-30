package com.slopus.happy.ui.shares

import com.slopus.happy.agent.Surface
import com.slopus.happy.agent.SurfaceType
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.ChannelKind
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.references.References
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A Happy link's card, filled at once from what the phone holds, and the words Send to… puts at the end of a draft. */
class LinkPreviewsTest {
    private val instance = "k3x9q2m7p0a4b8c1d5e6f7g2"
    private val share = "https://link.happy.page/#1/$instance"
    private val here = { _: com.slopus.happy.agent.HappyUrl -> true }

    private val held = LinkPreviews.Held(
        references = References(
            agents = mapOf("a1" to References.Entity("Ship the release", "a1")),
            artifacts = mapOf("r1" to References.Artifact.Active("Q3 plan", "markdown", 2)),
            users = mapOf("u2" to "Ann Lee"),
            agentTitles = mapOf("a9" to References.AgentTitle.Private),
        ),
        surfaces = mapOf("v1" to Surface("v1", SurfaceType.VAULT, "Files")),
        channels = mapOf(
            "c1" to Channel("c1", ChannelKind.Channel, "general", memberCount = 12),
            "d1" to Channel("d1", ChannelKind.Dm, null, dmUserIds = listOf("me", "u2")),
        ),
        team = mapOf("u2" to TeamUser("u2", "Ann Lee", role = "admin")),
        busy = setOf("a1"),
        me = "me",
    )

    @Test
    fun fillsFromWhatIsHeld() {
        assertEquals(LinkPreview(LinkKind.Task, "Ship the release", LinkDetail.Working), LinkPreviews.of("$share/agents/a1?as=task", held, here))
        assertEquals(LinkPreview(LinkKind.Artifact, "Q3 plan", artifactType = "markdown"), LinkPreviews.of("$share/artifacts/r1", held, here))
        assertEquals(LinkPreview(LinkKind.Channel, "#general", LinkDetail.Members(12)), LinkPreviews.of("$share/surfaces/c1", held, here))
        assertEquals(LinkPreview(LinkKind.Dm, "Ann Lee"), LinkPreviews.of("$share/surfaces/d1", held, here))
        assertEquals(LinkPreview(LinkKind.Vault, "Files"), LinkPreviews.of("$share/surfaces/v1", held, here))
        assertEquals(LinkPreview(LinkKind.Person, "Ann Lee", LinkDetail.Words("admin"), personId = "u2"), LinkPreviews.of("$share/users/u2", held, here))
        assertEquals(LinkPreview(LinkKind.File, "Notes.md", LinkDetail.Words("Files")), LinkPreviews.of("$share/surfaces/v1/files/Docs/Notes.md", held, here))
        assertEquals(LinkPreview(LinkKind.Message, "#general"), LinkPreviews.of("$share/channels/c1/messages/m1", held, here))
        assertEquals(LinkPreview(LinkKind.Settings, null, LinkDetail.Words("voice")), LinkPreviews.of("happy://settings/voice", held, here))
    }

    @Test
    fun aFoldersLinkWearsItsNameAndPicture() {
        val link = "$share/folders/fresearch"
        assertEquals(LinkPreview(LinkKind.Folder), LinkPreviews.of(link, held, here))
        val icon = com.slopus.happy.agent.EntityIcon("/v0/sidebar/folders/fresearch/avatar", "t1", com.slopus.happy.agent.EntityIconLook.Emoji("🔬"))
        val folder = com.slopus.happy.sidebar.SidebarFolder("fresearch", "Research", emptyList(), icon = icon)
        val card = LinkPreviews.of(link, held.copy(folders = mapOf(folder.id to folder)), here)!!
        assertEquals("Research", card.title)
        assertEquals(icon, card.image?.icon)
        // With none of its own, the kind's glyph.
        assertNull(LinkPreviews.of(link, held.copy(folders = mapOf(folder.id to folder.copy(icon = null))), here)!!.image)
        assertEquals(LinkPreview(LinkKind.Folder, noAccess = true), LinkPreviews.of(link, held.copy(folders = mapOf(folder.id to folder))) { false })
    }

    @Test
    fun saysWhatItCannotShow() {
        // Not read yet: the kind stands in until it is.
        assertEquals(LinkPreview(LinkKind.Space), LinkPreviews.of("$share/spaces/t7bgxjt05aexj73frl6ul37e", held, here))
        assertEquals(LinkPreview(LinkKind.Conversation, noAccess = true), LinkPreviews.of("$share/agents/a9", held, here))
        // Another server's: no access, whatever it is.
        assertEquals(LinkPreview(LinkKind.Bot, noAccess = true), LinkPreviews.of("$share/agents/a1?as=bot", held) { false })
        assertNull(LinkPreviews.of("https://example.com/agents/a1", held, here))
    }

    @Test
    fun findsTheFirstSharedLink() {
        assertEquals("$share/surfaces/c1", HappyReferences.firstLink("look [#general]($share/surfaces/c1) and $share/agents/a1"))
        assertEquals("$share/agents/a1", HappyReferences.firstLink("bare $share/agents/a1."))
        // A mention isn't a share, and code isn't read.
        assertNull(HappyReferences.firstLink("hi [@Ann](happy://users/u2)"))
        assertNull(HappyReferences.firstLink("`$share/agents/a1`"))
        assertTrue(HappyReferences.firstLink("[Ann]($share/users/u2)") != null)
    }

    @Test
    fun writesTheMessage() {
        assertEquals("[Q3 plan]($share/artifacts/r1)", ShareSheet.message("Q3 plan", "$share/artifacts/r1"))
        assertEquals("[a \\[b\\]]($share/artifacts/r1)", ShareSheet.message("a [b]\nmore", "$share/artifacts/r1"))
        assertEquals("$share/artifacts/r1", ShareSheet.message("  ", "$share/artifacts/r1"))
    }

    @Test
    fun appendsToTheEndOfADraft() {
        val after = com.slopus.happy.messaging.MessagingTextDrafts.Companion::after
        assertEquals("[A](l)", after("", "[A](l)"))
        assertEquals("[A](l)", after("  \n", "[A](l)"))
        assertEquals("Look at this [A](l)", after("Look at this ", "[A](l)"))
        assertEquals("First line\nsecond\n[A](l)", after("First line\nsecond\n\n", "[A](l)"))
    }
}
