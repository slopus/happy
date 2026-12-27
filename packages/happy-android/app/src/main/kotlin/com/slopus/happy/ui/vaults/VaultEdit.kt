package com.slopus.happy.ui.vaults

import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.Vault
import com.slopus.happy.agent.VaultAccess
import com.slopus.happy.ui.connection.AgentHomeSpec
import com.slopus.happy.ui.connection.EntityAvatarEdits
import com.slopus.happy.ui.connection.EntityIconTarget
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.connection.ScaledMark
import com.slopus.happy.ui.connection.TileMark

/** Whether [vault]'s name is the person's to change, as far as the phone can tell: they write in it, and it isn't the Policy vault. Its `manage` policy may still refuse, which says why. */
internal fun vaultEditable(vault: Vault, writes: Boolean): Boolean = writes && vault.access == VaultAccess.Write && !vault.policyVault

/** A vault's Edit: its name, all of it a person can change. */
internal fun editVault(session: AgentSession, edits: EntityAvatarEdits, vault: Vault) {
    edits.edit(
        EntityIconTarget(vault.id, vault.name, null, nameMax = 256) { size, _ ->
            val (glyph, tile) = RowTile.Vault
            ScaledMark(size, AgentHomeSpec.mark) { TileMark(glyph, tile) }
        },
        change = null,
        rename = { session.renameVault(vault.id, it) },
    )
}
