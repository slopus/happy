package com.slopus.happy.content

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** Changes made here to the content of [id], its task's agent, that the server refused for good, and the words among them ([text], blank for none: a tick, a move, a deletion). */
@Immutable
data class UnsavedEdits(val kind: ContentKind, val id: String, val title: String, val text: String)

/**
 * The refused changes the person hasn't been told of yet, one entry for each
 * document or todo list however many of its changes were refused. In memory
 * only: once access is lost, nothing of the content is left on the phone.
 */
class UnsavedEditsBoard(private val title: (agentId: String) -> String) {
    private val editsState = MutableStateFlow<List<UnsavedEdits>>(emptyList())
    val edits: StateFlow<List<UnsavedEdits>> = editsState.asStateFlow()

    fun add(kind: ContentKind, id: String, text: String) {
        val name = title(id)
        editsState.update { list ->
            val held = list.firstOrNull { it.kind == kind && it.id == id } ?: return@update list + UnsavedEdits(kind, id, name, text.trim())
            val words = listOf(held.text, text.trim()).filter { it.isNotEmpty() }.joinToString("\n")
            list.map { if (it === held) held.copy(text = words) else it }
        }
    }

    /** The person was told of [edits], as they were then. */
    fun dismiss(edits: UnsavedEdits) = editsState.update { list -> list.filter { it != edits } }
}
