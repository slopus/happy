package com.slopus.happy.autocomplete

import com.slopus.happy.agent.CloudWebLinks
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyShareLinks
import com.slopus.happy.agent.HappyShareRole
import com.slopus.happy.agent.HappyUrl
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.ui.shares.ShareSheet
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Which links a draft holds are chips in the composer, and that its Markdown is never touched. */
class ComposerChipsTest {
    private val web = HappyCloud.webHost!!
    private val instance = "abcdefghijklmnopqrstuvwx"
    private val here: (HappyUrl) -> Boolean = { !it.locked || it.server == "acme" || it.instanceId == instance }

    private fun shown(draft: String) = shownDraft(draft, composerMentions(draft, here))

    /** Every kind Share offers or another client writes. */
    private val kinds = listOf(
        "agents/a1", "artifacts/a1", "artifacts/a1?version=2", "quests/q1", "spaces/abcdefghijklmnopqrstuvwx", "surfaces/s1", "vaults/v1",
        "vaults/v1/files/notes/Q3%20plan.md", "agents/a1/files/src/main.kt#L4-L9", "users/u1", "agents/a1/messages/m1", "channels/c1/messages/m1",
        "settings/members", "settings/notifications", "folders/f1", "workspaces/w1", "projects/p1", "workspaces/w1/services/s1",
        "computers/01a24d4f-c3c4-73bb-8856-99259eac94fd", "repositories/r1",
    )

    @Test fun everyKindIsAChipOnThisServerHoweverItIsAddressed() {
        for (path in kinds) {
            val link = checkNotNull(HappyUrls.parse("happy://$path")) { path }.link
            assertEquals(path, "see @Name.", shown("see [Name](happy://$path)."))
            assertEquals(path, "see @Name.", shown("see [Name](happy://$instance/$path)."))
            assertEquals(path, "see @Name.", shown("see [Name](https://acme.$web/$path)."))
            val shared = HappyShareLinks.format(link, instance)
            if (shared != null) assertEquals(path, "see @Name.", shown("see [Name]($shared)."))
        }
        assertEquals("@How we ship", shown("[How we ship](happy://handbook/syjsofqefoz09e3jpyxrnv8l)"))
    }

    @Test fun aChannelIsItsNameAfterAHash() {
        assertEquals("in #general", shown("in [general](happy://channels/c1)"))
        assertEquals("in #general", shown("in [#general](https://acme.$web/channels/c1)"))
        // Shared by its page, its title already says it.
        assertEquals("in #general", shown("in [#general](https://acme.$web/surfaces/c1)"))
    }

    @Test fun whatShareWritesIsAChipUnderItsWholeTitle() {
        val link = HappyLink.Reference(HappyReferenceKind.Agent, "a1")
        val written = listOf(CloudWebLinks.format(link, "acme")!!, HappyShareLinks.format(link, instance, HappyShareRole.Task)!!)
        for (url in written) assertEquals("@Q3 [draft] a\\b", shown(ShareSheet.message("Q3 [draft] a\\b", url)))
    }

    @Test fun anotherServersLinkAnOrdinaryOneAndCodeStayAsWritten() {
        val other = "zyxwvutsrqponmlkjihgfedc"
        for (draft in listOf(
            "[Name](https://other.$web/agents/a1)",
            "[Name](happy://$other/agents/a1)",
            "[Name](${HappyShareLinks.format(HappyLink.Reference(HappyReferenceKind.Agent, "a1"), other)})",
            "[Name](https://example.com/agents/a1)",
            "[Name](https://acme.$web.example.com/agents/a1)",
            "[Name](https://acme.$web/)",
            "[Name](happy://nothing/a1)",
            "`[Name](https://acme.$web/agents/a1)`",
            "```\n[Name](happy://agents/a1)\n```",
            "\\[Name](happy://agents/a1)",
            "![Name](happy://artifacts/a1)",
            "[](happy://agents/a1)",
            "https://acme.$web/agents/a1",
        )) assertEquals(draft, shown(draft))
    }

    @Test fun withoutAServerOnlyUnlockedLinksAreChips() {
        assertTrue(composerMentions("[Name](https://acme.$web/agents/a1)").isEmpty())
        assertEquals(listOf("@Name"), composerMentions("[Name](happy://agents/a1)").map { it.shown })
    }

    @Test fun aChipCoversExactlyItsMarkdown() {
        val one = "[One](https://acme.$web/agents/a1)"
        val two = "[Two](happy://artifacts/a2)"
        val draft = "a $one b $two c"
        assertEquals(listOf(one, two), composerMentions(draft, here).map { draft.substring(it.start, it.end) })
    }
}
