package com.slopus.happy.vaults

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.flow.merge
import kotlinx.serialization.json.JsonObject

/**
 * One agent connection's vaults: their routes, the journal's `vault.*`
 * events with what this phone's own requests answered ([known]), and the
 * uploads in flight. Screens make a [VaultFolderFeed] per folder they show.
 */
class Vaults(
    client: AgentClient,
    journal: Flow<AgentEvent>,
    private val scope: CoroutineScope,
    private val kept: suspend (String) -> JsonObject? = { null },
    private val keep: suspend (String, JsonObject) -> Unit = { _, _ -> },
) {
    val routes = VaultClient(client)
    private val local = MutableSharedFlow<VaultEvent>(extraBufferCapacity = 256)

    /** Every vault event, the journal's and the phone's own answers. */
    val events: Flow<VaultEvent> = merge(
        journal.mapNotNull { event -> VaultEvent.of(event)?.let { if (it is VaultEvent.Created) VaultEvent.Created(routes.here(it.item)) else it } },
        local,
    )

    val uploads = VaultUploads(routes, scope, placed = ::known)

    /** An entry a request answered with: shown at once, before (or without) its event. */
    fun known(entry: VaultItem) {
        local.tryEmit(VaultEvent.Known(entry))
    }

    /** The person lost [lost]; with some [back], whatever is open is read again. */
    internal suspend fun access(lost: Set<String>, back: Set<String>) {
        lost.forEach { local.emit(VaultEvent.AccessLost(it)) }
        if (back.isNotEmpty()) local.emit(VaultEvent.Resync)
    }

    /** Settings this phone just saved: the settings page shows them at once. */
    fun settingsChanged(vaultId: String) {
        local.tryEmit(VaultEvent.SettingsUpdated(vaultId))
    }

    private val sorts = java.util.concurrent.ConcurrentHashMap<String, VaultSort>()

    /** The order a vault's folders were last put in, for the next folder opened. */
    fun sort(vaultId: String): VaultSort = sorts[vaultId] ?: VaultSort()

    fun setSort(vaultId: String, sort: VaultSort) {
        sorts[vaultId] = sort
    }

    fun folder(feedScope: CoroutineScope, vaultId: String, parentId: String?, sort: VaultSort = VaultSort()): VaultFolderFeed =
        VaultFolderFeed(feedScope, routes, events, vaultId, parentId, sort, kept, keep)
}
