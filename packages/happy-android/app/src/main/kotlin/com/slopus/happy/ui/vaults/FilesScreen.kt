package com.slopus.happy.ui.vaults

import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.Surface
import com.slopus.happy.agent.SurfaceType
import com.slopus.happy.agent.VaultAccess
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.ItemSpec
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.connection.ActionMenu
import com.slopus.happy.ui.connection.HoldAction
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.connection.TileMark
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.serialization.Serializable

/** The Files page: every vault of the team the reader sees. */
@Serializable data class FilesRoute(val connectionId: String)

object FilesTags {
    const val LIST = "files.list"
    const val EMPTY = "files.empty"
    fun vault(id: String) = "files.vault.$id"
}

/**
 * Every vault of the team the reader sees ([vaults], by name; null while
 * the Surfaces are read), one card of rows, each its vault's mark, its
 * name and what the reader may do in it (View only, No access, the Policy
 * vault). A row opens the vault's own page, its folders and files with
 * their previews ([onOpen]); held, it offers Edit, its name ([onEdit]), greyed where it isn't the
 * reader's to change ([editable]).
 */
@Composable
fun FilesScreen(vaults: List<Surface>?, onBack: () -> Unit, onOpen: (Surface) -> Unit, onEdit: ((Surface) -> Unit)? = null, editable: (Surface) -> Boolean = { true }) {
    Screen(header = { StackHeader(stringResource(R.string.vaults_files_title), onBack) }) {
        when {
            vaults == null -> ItemList(Modifier.testTag(FilesTags.LIST)) {
                ItemGroup { com.slopus.happy.ui.components.Item(title = stringResource(R.string.vaults_files_loading), loading = true, showChevron = false) }
            }
            vaults.isEmpty() -> StatePage(
                title = stringResource(R.string.vaults_files_empty_title),
                body = stringResource(R.string.vaults_files_empty_body),
                icon = Ionicon.FolderOpenOutline,
                tag = FilesTags.EMPTY,
            )
            else -> ItemList(Modifier.testTag(FilesTags.LIST)) {
                ItemGroup {
                    vaults.forEachIndexed { index, vault ->
                        if (index > 0) HorizontalDivider(Modifier.padding(start = ItemSpec.paddingHorizontal + 30.dp + ItemSpec.iconGap), thickness = hairline(), color = HappyTheme.colors.divider)
                        VaultRow(vault, onEdit?.let { { it(vault) } }, editable(vault)) { onOpen(vault) }
                    }
                }
            }
        }
    }
}

@Composable
private fun VaultRow(vault: Surface, onEdit: (() -> Unit)?, editable: Boolean, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val haptics = LocalHapticFeedback.current
    var menu by remember { mutableStateOf(false) }
    if (onEdit != null) {
        val edit = HoldAction(stringResource(R.string.entity_icon_edit), Ionicon.CreateOutline, enabled = editable, run = onEdit)
        Box { ActionMenu(menu, listOf(edit)) { menu = false } }
    }
    Row(
        Modifier
            .fillMaxWidth()
            .combinedClickable(
                indication = ripple(color = colors.text), interactionSource = null, role = Role.Button, onClick = onClick,
                onLongClick = if (onEdit != null) ({ haptics.performHapticFeedback(HapticFeedbackType.LongPress); menu = true }) else null,
            )
            .heightIn(min = ItemSpec.minHeight)
            .padding(horizontal = ItemSpec.paddingHorizontal, vertical = 12.dp)
            .testTag(FilesTags.vault(vault.id)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RowTile.surface(SurfaceType.VAULT).let { (glyph, tile) -> TileMark(if (vault.showsLock) Ionicon.LockClosedOutline else glyph, tile) }
        Spacer(Modifier.width(ItemSpec.iconGap))
        Column(Modifier.weight(1f)) {
            Text(vault.name.ifBlank { stringResource(R.string.vaults_files_untitled) }, style = ItemSpec.title, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val detail = when {
                vault.policyVault -> stringResource(R.string.vaults_files_policy)
                vault.access == VaultAccess.None -> stringResource(R.string.vaults_files_no_access)
                vault.access == VaultAccess.Read -> stringResource(R.string.vaults_files_read_only)
                else -> null
            }
            if (detail != null) Text(detail, style = ItemSpec.subtitle, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Icon(Ionicon.ChevronForward, ItemSpec.chevronSize, colors.grouped.chevron, Modifier.padding(start = ItemSpec.chevronGap))
    }
}

/** [FilesScreen] over the open connection's Surfaces, live; a vault opens as a link to it does. */
@Composable
fun FilesPage(graph: AppGraph, connectionId: String, onBack: () -> Unit, onOpen: (Surface) -> Unit) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) }
    if (session == null) {
        FilesScreen(emptyList(), onBack, onOpen)
        return
    }
    val catalog by session.surfaces.collectAsStateWithLifecycle()
    // Every vault the reader may see, not only those in their list: read once as the page opens.
    androidx.compose.runtime.LaunchedEffect(session) {
        try {
            session.refreshSurfaces()
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: Exception) {
            // Offline: what the phone holds.
        }
    }
    val writes = session.permissions.collectAsStateWithLifecycle().value.canWrite
    val edits = com.slopus.happy.ui.connection.rememberEntityAvatarEdits(session)
    FilesScreen(
        if (catalog.loaded) catalog.of(SurfaceType.VAULT) else null, onBack, onOpen,
        onEdit = { com.slopus.happy.ui.surfaces.editVault(session, edits, it) },
        editable = { com.slopus.happy.ui.surfaces.vaultEditable(it, writes) },
    )
}
