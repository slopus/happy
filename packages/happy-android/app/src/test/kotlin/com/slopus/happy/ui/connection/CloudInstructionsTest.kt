package com.slopus.happy.ui.connection

import com.slopus.happy.agent.ServerPermissions
import com.slopus.happy.agent.Vault
import com.slopus.happy.agent.VaultAccess
import com.slopus.happy.agent.VaultList
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CloudInstructionsTest {
    @Test
    fun instructionsResolveOnlyTheMarkedVaultNotItsNameOrAccess() {
        val ordinary = Vault("ordinary", "Policy")
        val marked = Vault("actual", "Renamed", access = VaultAccess.Read, policyVault = true)
        assertEquals(marked, VaultList(listOf(ordinary, marked)).policy)
        assertNull(VaultList(listOf(ordinary)).policy)
        assertNull(VaultList().policy)
        // A malformed catalog must not choose an arbitrary Policy vault.
        assertNull(VaultList(listOf(marked, marked.copy(id = "duplicate"))).policy)
    }

    @Test
    fun aServerWithPolicyEditInItsCatalogOpensItsSettingsDocumentEvenWithAPolicyVault() {
        val marked = Vault("actual", "Policy", policyVault = true)
        val catalog = VaultList(listOf(marked), loaded = true)
        // A member: not granted, but the server serves the documents.
        val served = ServerPermissions(gated = true, granted = setOf("content.write"), known = setOf("content.write", "policy.edit"))
        assertEquals(InstructionsPlace.Document, instructionsPlace(served, catalog))
        // A new team has no Policy vault at all, only its default Files vault.
        assertEquals(InstructionsPlace.Document, instructionsPlace(served, VaultList(listOf(Vault("files", "Files")), loaded = true)))
    }

    @Test
    fun fallbackAServerWithoutPolicyEditKeepsThePolicyVault() {
        val marked = Vault("actual", "Policy", policyVault = true)
        val before = ServerPermissions(gated = true, granted = setOf("content.write"))
        assertEquals(InstructionsPlace.Vault(marked), instructionsPlace(before, VaultList(listOf(marked), loaded = true)))
        assertEquals(InstructionsPlace.Missing(loading = true), instructionsPlace(before, VaultList()))
        assertEquals(InstructionsPlace.Missing(loading = false), instructionsPlace(before, VaultList(listOf(Vault("files", "Files")), loaded = true)))
    }
}
