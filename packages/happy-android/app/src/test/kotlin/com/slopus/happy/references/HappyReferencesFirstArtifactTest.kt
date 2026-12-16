package com.slopus.happy.references

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The artifact a person's message closes with as a card: desktop's `messageArtifactReference`. */
class HappyReferencesFirstArtifactTest {
    private val here = { _: com.slopus.happy.agent.HappyUrl -> true }

    @Test
    fun theFirstArtifactNamedByATagALinkOrABareAddressInTheOrderWritten() {
        assertEquals("a", HappyReferences.firstArtifact("<happy-artifact id=\"a\"/> and [b](happy://artifacts/b)", here)?.id)
        assertEquals("b", HappyReferences.firstArtifact("[b](happy://artifacts/b) and <happy-artifact id=\"a\"/>", here)?.id)
        assertEquals(2, HappyReferences.firstArtifact("<happy-artifact id=\"a\" version=\"2\"/>", here)?.version)
        assertEquals("c", HappyReferences.firstArtifact("see https://acme.happybases.com/artifacts/c.", here)?.id)
        assertEquals("an agent first, the artifact after", "d", HappyReferences.firstArtifact("<happy-agent id=\"x\"/> <happy-artifact id=\"d\"/>", here)?.id)
    }

    @Test
    fun nothingInCodeAPictureOrAnotherServersCounts() {
        assertNull(HappyReferences.firstArtifact("`<happy-artifact id=\"a\"/>`", here))
        assertNull(HappyReferences.firstArtifact("```\n<happy-artifact id=\"a\"/>\n```", here))
        assertNull(HappyReferences.firstArtifact("![cover](happy://artifacts/a)", here))
        assertNull(HappyReferences.firstArtifact("https://other.happybases.com/artifacts/a", { false }))
        assertNull(HappyReferences.firstArtifact("no references at all", here))
    }
}
