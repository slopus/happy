package com.slopus.happy.ui.connection

import com.slopus.happy.agent.ServerPermissions
import org.junit.Assert.assertEquals
import org.junit.Test

class CloudInstructionsTest {
    @Test
    fun aServerWithPolicyEditInItsCatalogOpensItsSettingsDocument() {
        // A member: not granted, but the server serves the documents.
        val served = ServerPermissions(gated = true, granted = setOf("content.write"), known = setOf("content.write", "policy.edit"))
        assertEquals(InstructionsPlace.Document, instructionsPlace(served))
    }

    @Test
    fun aServerWithoutThemHasNone() {
        assertEquals(InstructionsPlace.Missing(loading = true), instructionsPlace(ServerPermissions.Unknown))
        assertEquals(InstructionsPlace.Missing(loading = false), instructionsPlace(ServerPermissions(gated = true, granted = setOf("content.write"))))
    }
}
