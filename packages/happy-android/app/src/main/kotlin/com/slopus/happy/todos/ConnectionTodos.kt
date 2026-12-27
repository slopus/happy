package com.slopus.happy.todos

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.AgentSession
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapNotNull
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject

/**
 * The [TodoLibrary] of one agent connection: its routes over the
 * connection's client, its outbox and lists kept beside the catalog
 * ([AgentSession.keepResource], read and written off the main thread), the
 * journal's `todo.*` events and reconnects, and delivery while the link is up.
 */
internal fun connectionTodos(session: AgentSession, client: AgentClient, scope: CoroutineScope): TodoLibrary =
    todoLibrary(session, client, scope, TodoHome.Artifact).also { library ->
        library.follow(
            session.events
                .filter { it.type == AgentEvent.HELLO || it.type.startsWith("todo.") }
                .map { if (it.type == AgentEvent.HELLO) TodoFeedEvent.Resync else TodoFeedEvent.Event(it.type, it.data) },
        )
    }

/**
 * The [TodoLibrary] of the connection's tasks that are todo lists
 * ([com.slopus.happy.content.ContentKind.TodoList]), by their agents' IDs, as [connectionTodos]
 * but over `/v0/todo-lists` and the `todoList.todo.*` events.
 */
internal fun connectionTodoLists(
    session: AgentSession, client: AgentClient, scope: CoroutineScope, served: () -> Boolean, onUnsaved: (String, String) -> Unit,
): TodoLibrary = todoLibrary(session, client, scope, TodoHome.Own, served, onUnsaved).also { library ->
    library.follow(
        session.events.mapNotNull { if (it.type == AgentEvent.HELLO) TodoFeedEvent.Resync else todoListEvent(it.type, it.data) },
    )
}

/** A `todoList.todo.*` event as the reducer reads an artifact's `todo.*`; null for any other. */
internal fun todoListEvent(type: String, data: JsonObject): TodoFeedEvent.Event? {
    if (!type.startsWith("todoList.todo.")) return null
    val id = data["todoListId"] ?: return TodoFeedEvent.Event(type.removePrefix("todoList."), data)
    return TodoFeedEvent.Event(type.removePrefix("todoList."), JsonObject(data + ("surfaceId" to id)))
}

private fun todoLibrary(
    session: AgentSession, client: AgentClient, scope: CoroutineScope, home: TodoHome,
    served: () -> Boolean = { true }, onUnsaved: (String, String) -> Unit = { _, _ -> },
) = TodoLibrary(
    routes = AgentTodoRoutes(client, home) { session.team.names(it.toSet()) },
    outbox = session.intents,
    kept = { key -> withContext(Dispatchers.IO) { session.cachedResource(key) } },
    keep = { key, value -> withContext(Dispatchers.IO) { session.keepResource(key, value) } },
    scope = scope,
    home = home,
    served = served,
    onUnsaved = onUnsaved,
)
