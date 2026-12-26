package com.slopus.happy.ui.spaces

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.spaces.Space
import com.slopus.happy.spaces.SpacesClient
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.ui.connection.EntityAvatarEdits
import com.slopus.happy.ui.connection.EntityIconTarget
import com.slopus.happy.ui.connection.ScaledMark
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * A Space's Edit away from the Spaces page: its name (`PATCH /v0/spaces/:id` over the version shown, where the
 * server renames Spaces, [renames]) and its picture or icon (`PUT`/`DELETE /v0/spaces/:id/avatar`).
 * [done] with the Space as the server answered.
 */
internal fun editSpace(edits: EntityAvatarEdits, client: SpacesClient, space: Space, renames: Boolean, done: (Space) -> Unit) {
    // Without an icon of its own, the Spaces glyph its row wears.
    val target = EntityIconTarget(space.id, space.title, space.icon) { size, _ ->
        ScaledMark(size, CardListSpec.tile) { SpaceTile(space.copy(avatar = null)) }
    }
    // A name and an icon saved together: the second goes over what the first answered.
    var current = space
    fun answered(next: Space) {
        current = next
        done(next)
    }
    edits.edit(
        target,
        change = { answered(client.setAvatar(space.id, it)) },
        rename = if (renames) ({ name -> answered(renameSpace(client, current, name)) }) else null,
    )
}

/**
 * [space] renamed over the version shown. A version moved by the icon saved with the name, and by nothing the
 * person hasn't seen (its name is still the one shown), is read again and renamed once more.
 */
internal suspend fun renameSpace(client: SpacesClient, space: Space, name: String): Space = try {
    client.rename(space, name)
} catch (e: com.slopus.happy.agent.AgentApiException) {
    if (e.status != 409 && e.status != 412) throw e
    val now = client.read(space.id)
    if (now.title != space.title || now.version == space.version) throw e
    client.rename(now, name)
}

/**
 * The Spaces home's rows name, each read as its row comes or is held ([want]): a row says neither whether
 * the person may change its Space nor the version a rename goes over. Edit is greyed until that is known.
 */
@Stable
internal class SpaceEdits(private val client: SpacesClient, private val scope: CoroutineScope, private val edits: EntityAvatarEdits, private val changed: () -> Unit) {
    private val known = mutableStateMapOf<String, Space>()
    /** Being read now; true, asked for again meanwhile. */
    private val reading = HashMap<String, Boolean>()

    fun editable(id: String): Boolean = known[id]?.editable == true

    /** Its own icon as last read here; null for none, or before it was. */
    fun icon(id: String): EntityIcon? = known[id]?.icon

    /** Reads [id], again too: what the person may do can have changed since. */
    fun want(id: String) {
        if (!Space.validId(id)) return
        if (id in reading) {
            reading[id] = true
            return
        }
        reading[id] = false
        scope.launch {
            try {
                do {
                    reading[id] = false
                    try {
                        known[id] = client.read(id)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        // Refused or gone: nothing of it is the person's. Offline: what was read stays.
                        if (e is com.slopus.happy.agent.AgentApiException && e.status in 400..499) known.remove(id)
                    }
                } while (reading[id] == true)
            } finally {
                reading.remove(id)
            }
        }
    }

    /** Reads again every Space read here: one of them changed. */
    fun refresh() = known.keys.toList().forEach(::want)

    fun edit(id: String, renames: Boolean) {
        val space = known[id] ?: return
        editSpace(edits, client, space, renames) {
            known[id] = it
            changed()
        }
    }
}

/** [SpaceEdits] for [session]'s home, read again on every `spaces.changed`; [changed] after a change made here. */
@Composable
internal fun rememberSpaceEdits(session: AgentSession, edits: EntityAvatarEdits, changed: () -> Unit): SpaceEdits {
    val scope = rememberCoroutineScope()
    val spaces = remember(session, edits) { SpaceEdits(SpacesClient(session.client), scope, edits, changed) }
    LaunchedEffect(spaces, session) { session.events.collect { if (SpacesClient.changes(it)) spaces.refresh() } }
    return spaces
}
