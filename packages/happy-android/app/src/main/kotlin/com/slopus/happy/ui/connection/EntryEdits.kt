package com.slopus.happy.ui.connection

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.shares.ShareItem
import com.slopus.happy.ui.artifacts.editArtifact
import com.slopus.happy.ui.automations.automatonEditable
import com.slopus.happy.ui.automations.editAutomaton
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.spaces.SpaceEdits
import com.slopus.happy.ui.spaces.rememberSpaceEdits
import com.slopus.happy.ui.vaults.vaultEdit
import com.slopus.happy.ui.vaults.vaultEditable

/**
 * Edit on home's entries that are neither a conversation nor a channel (those have their own rows' menus), by
 * item key: a Space (`space:`), an automaton (`automaton:`), an artifact (`artifact:`) or a local
 * daemon's vault (`vault:`; Happy Cloud's has none).
 * The same Edit each has on its own page, greyed, never hidden, for whoever may not change it. A place, a
 * widget, a split or a subtask has none: nothing names or pictures those.
 */
@Stable
class EntryEdits internal constructor(
    private val session: AgentSession,
    private val edits: EntityAvatarEdits,
    private val spaces: SpaceEdits,
    private val word: String,
) {
    /** `capabilities.entityAvatars`: a Space wears a picture. */
    internal var pictures by mutableStateOf(false)
    /** `capabilities.entityPictures`: a Space is renamed. */
    internal var renames by mutableStateOf(false)
    /** `capabilities.entityAvatarsEverywhere`: automata and artifacts are edited. */
    internal var everywhere by mutableStateOf(false)
    /** The artifacts home names, those read by ID included. */
    internal var artifacts by mutableStateOf<Map<String, ArtifactSummary>>(emptyMap())

    /** What [key]'s menu needs that its row doesn't say, read as it is held. */
    fun held(key: String) {
        if (pictures) idOf(key, "space")?.let(spaces::want)
    }

    fun actions(key: String): List<HoldAction> {
        val writes = session.permissions.value.canWrite
        fun edit(enabled: Boolean, run: () -> Unit) = listOf(HoldAction(word, Ionicon.CreateOutline, enabled = enabled, run = run))
        idOf(key, "space")?.let { id -> if (pictures) return edit(spaces.editable(id)) { spaces.edit(id, renames) } }
        idOf(key, "automaton")?.let { id ->
            val automaton = session.shares.state.value.listed?.firstOrNull { it.id == id }
            if (everywhere && automaton != null) return edit(automatonEditable(automaton, writes)) { editAutomaton(session, edits, automaton) }
        }
        idOf(key, "artifact")?.let { id ->
            val artifact = artifacts[id]
            if (everywhere && artifact != null) return edit(artifact.canEdit ?: writes) { editArtifact(session, edits, ArtifactClient(session.client), id, artifact.title, artifact) }
        }
        idOf(key, "vault")?.let { id ->
            val vault = session.vaultList.value[id]
            val change = vaultEdit(session, edits)
            if (vault != null && change != null) return edit(vaultEditable(vault, writes)) { change(vault) }
        }
        return emptyList()
    }

    /** The icon a shared Space or automaton wears, as far as the phone knows it: `GET /v0/shares` says none. */
    fun icon(item: ShareItem): EntityIcon? = when (item) {
        is ShareItem.Space -> spaces.icon(item.id)
        is ShareItem.Automaton -> session.shares.state.value.listed?.firstOrNull { it.id == item.id }?.icon
        is ShareItem.Folder -> session.sidebarLayout.state.value.folders.firstOrNull { it.id == item.id }?.icon
    }

    private fun idOf(key: String, kind: String): String? = key.takeIf { it.startsWith("$kind:") }?.substringAfter(':')
}

/** A shared thing's entry key ([EntryEdits]). */
internal fun sharedKey(item: ShareItem): String = when (item) {
    is ShareItem.Space -> "space:${item.id}"
    is ShareItem.Automaton -> "automaton:${item.id}"
    is ShareItem.Folder -> "folder:${item.id}"
}

/** The most shared Spaces read with home, the newest first; any other as it is held. */
private const val SHARED_READ = 30

/** [EntryEdits] for [session]'s home, over the artifacts it names and the Spaces [shared] with the person, which wear their icons; [changed] after a Space was changed here. */
@Composable
internal fun rememberEntryEdits(session: AgentSession, edits: EntityAvatarEdits, artifacts: Map<String, ArtifactSummary>, shared: List<String>, changed: () -> Unit): EntryEdits {
    val word = stringResource(R.string.entity_icon_edit)
    val spaces = rememberSpaceEdits(session, edits, changed)
    val entries = remember(session, edits, spaces, word) { EntryEdits(session, edits, spaces, word) }
    val pictures by session.entityAvatarsAvailable.collectAsStateWithLifecycle()
    val renames by session.entityPicturesAvailable.collectAsStateWithLifecycle()
    val everywhere by session.entityAvatarsEverywhereAvailable.collectAsStateWithLifecycle()
    SideEffect {
        entries.pictures = pictures
        entries.renames = renames
        entries.everywhere = everywhere
        entries.artifacts = artifacts
    }
    LaunchedEffect(spaces, shared, pictures) { if (pictures) shared.take(SHARED_READ).forEach(spaces::want) }
    return entries
}
