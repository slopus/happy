package com.slopus.happy.ui.spaces

import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import android.os.SystemClock
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Offset
import java.util.UUID
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.SavedStateHandle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.AgentLinkStatus
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpacePage
import com.slopus.happy.spaces.retrySpaceRead
import com.slopus.happy.spaces.SpacesClient
import com.slopus.happy.ui.components.StartedEffect
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.flow.map

/** A window's open items. Only a successfully opened version adds a row, independent of membership. */
@Stable
internal class OpenedSpaces(val connectionId: String, private val lifetime: String = UUID.randomUUID().toString()) {
    private var removedAt: Long? = null
    private var removedBounds: Rect? = null
    private val withdrawn = mutableSetOf<String>()
    fun guards(position: Offset, now: Long = SystemClock.uptimeMillis()) = !allowOpen(now) && removedBounds?.contains(position) == true
    fun allowOpen(now: Long = SystemClock.uptimeMillis()): Boolean = removedAt?.let { now - it >= 400 } ?: true
    private var rows by mutableStateOf(emptyList<AgentFeedRow.OpenSpace>(), referentialEqualityPolicy())

    /** At most one row in this account can be showing its removal action. */
    var revealed by mutableStateOf<String?>(null)
    /** Compare the down event seen in the row with the one seen by the shell, without consuming it. */
    var insideDown: Long? = null

    /** All entry points push a fresh route. Back and data refresh reuse its saved marker. */
    fun opened(entry: SavedStateHandle, page: SpacePage) {
        val authorizedAgain = withdrawn.remove(page.space.id)
        if (entry.get<String>(RECORDED) == lifetime && !authorizedAgain) return
        entry[RECORDED] = lifetime
        revealed = null
        // The Space's own title: a rename makes no version, so its versions keep the name they were made with.
        val next = AgentFeedRow.OpenSpace(page.space.id, page.space.title, page.preview, page.space.icon)
        // Even when already first, give a reopen a fresh identity so older reads cannot overwrite it.
        rows = listOf(next) + rows.filterNot { it.id == next.id }
    }

    /** Keep an eligibility marker only for rows removed because access was withdrawn. */
    fun lostAccess(id: String) {
        if (rows.any { it.id == id }) withdrawn.add(id)
        if (revealed == id) revealed = null
        rows = rows.filterNot { it.id == id }
    }

    fun remove(id: String, now: Long = SystemClock.uptimeMillis(), bounds: Rect? = null) {
        withdrawn.remove(id)
        removedAt = now
        removedBounds = bounds
        if (revealed == id) revealed = null
        rows = rows.filterNot { it.id == id }
    }

    fun attach(feed: AgentFeed, id: String): AgentFeed {
        if (id != connectionId || !feed.spaces || rows.isEmpty()) return feed
        val verified = rows.filter { it.title.isNotBlank() }
        if (verified.isEmpty()) return feed
        // Follow Places and the entire Bots block, before the first pinned group, task, or project.
        val index = feed.rows.indexOfFirst {
            it is AgentFeedRow.Section && it.section != AgentFeedSection.Places && it.section != AgentFeedSection.Bots
        }.let { if (it < 0) feed.rows.size else it }
        return feed.copy(rows = feed.rows.toMutableList().apply {
            add(index, AgentFeedRow.Section(AgentFeedSection.Spaces))
            addAll(index + 1, verified)
        })
    }

    /** A refresh may rename or remove an item, never resurrect a closed one or change a newer selection. */
    suspend fun refresh(only: String? = null, read: suspend (String) -> Space) {
        for (row in rows) {
            if (only != null && row.id != only) continue
            if (rows.none { it === row }) continue
            val space = try {
                retrySpaceRead { read(row.id) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e !is AgentApiException || e.status !in setOf(401, 403, 404, 410)) continue
                null
            }
            val next = space?.takeIf { it.id == row.id && (it.publishedVersion != null || it.draftVersion != null) }?.let {
                row.copy(title = it.title, preview = it.previewOnly || row.preview && it.draftVersion != null, icon = it.icon)
            }
            if (rows.any { it === row }) {
                if (next == null) lostAccess(row.id)
                else rows = rows.map { if (it === row) next else it }
            }
        }
    }

    /** Restore pointers only. No names or permissions are shown until the server authorizes a fresh read. */
    fun saved(scope: String) = arrayListOf(scope, lifetime).apply {
        rows.forEach { add((if (it.preview) "p" else "l") + it.id) }
        withdrawn.forEach { add("w$it") }
    }

    companion object {
        private const val RECORDED = "space.sidebar.lifetime"
        fun restore(id: String, scope: String, data: List<String>): OpenedSpaces? {
            if (data.size < 2 || data.first() != scope) return null
            return OpenedSpaces(id, data[1]).apply {
                val saved = data.drop(2).filter { Space.validId(it.drop(1)) }.distinctBy { it.drop(1) }
                withdrawn.addAll(saved.filter { it.startsWith('w') }.map { it.drop(1) })
                rows = saved.filter { it.first() == 'l' || it.first() == 'p' }
                    .map { AgentFeedRow.OpenSpace(it.drop(1), "", it.startsWith('p')) }
            }
        }
    }
}

internal val LocalOpenedSpaces = compositionLocalOf<OpenedSpaces?> { null }

@Composable
internal fun rememberOpenedSpaces(graph: AppGraph, nav: NavHostController, account: AgentConnection?): OpenedSpaces? {
    if (account == null || account.sessionEnded || account.signInRequired || account.access != ServerAccess.Active) return null
    val session = remember(account.id, account.userId) { graph.agentSessions.session(account.id) } ?: return null
    val status by session.status.collectAsStateWithLifecycle()
    val available by session.spacesAvailable.collectAsStateWithLifecycle()
    if (!available || status in setOf(AgentLinkStatus.Revoked, AgentLinkStatus.SignInRequired, AgentLinkStatus.UpdateRequired)) return null
    val scope = listOf(account.id, account.instanceId, account.userId, account.server).joinToString("|") { "${it?.length}:$it" }
    val opened = rememberSaveable(nav, session, scope, saver = Saver(
        save = { value: OpenedSpaces -> value.saved(scope) },
        restore = { OpenedSpaces.restore(account.id, scope, it) },
    )) { OpenedSpaces(account.id) }
    StartedEffect(opened) {
        val client = SpacesClient(session.client)
        session.events.filter(SpacesClient::changes).map { Unit }.onStart { emit(Unit) }
            .collectLatest { opened.refresh(read = client::read) }
    }
    return opened
}

@Composable
internal fun withOpenedSpaces(feed: AgentFeed, id: String): AgentFeed = LocalOpenedSpaces.current?.attach(feed, id) ?: feed
