package com.slopus.happy.ui.todos

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.todos.TodoItem
import com.slopus.happy.todos.TodoListState
import com.slopus.happy.ui.artifacts.PlaceScaffold
import com.slopus.happy.ui.cards.CardNote
import com.slopus.happy.ui.page
import com.slopus.happy.ui.surfaces.surfaceTitle
import androidx.compose.ui.res.stringResource
import kotlinx.serialization.Serializable

@Serializable data class TodoDeletedRoute(val connectionId: String, val surfaceId: String)
@Serializable data class TodoHistoryRoute(val connectionId: String, val surfaceId: String, val todoId: String, val text: String = "")

/** Child pages share the application's page motion and predictive back. */
fun NavGraphBuilder.todoRoutes(graph: AppGraph, nav: NavHostController) {
    page<TodoDeletedRoute> { entry ->
        val route = entry.toRoute<TodoDeletedRoute>()
        val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
        if (session == null) MissingTodoConnection { nav.popBackStack() }
        else TodoDeletedScreen(session, route.surfaceId, onBack = { nav.popBackStack() }, open = { nav.navigate(it) })
    }
    page<TodoHistoryRoute> { entry ->
        val route = entry.toRoute<TodoHistoryRoute>()
        val session = remember(route.connectionId) { graph.agentSessions.session(route.connectionId) }
        if (session == null) MissingTodoConnection { nav.popBackStack() }
        else TodoHistoryScreen(session, route.surfaceId, route.todoId, route.text, onBack = { nav.popBackStack() })
    }
}

@Composable
internal fun rememberTodoActions(
    session: AgentSession,
    surfaceId: String,
    open: (Any) -> Unit,
    library: com.slopus.happy.todos.TodoLibrary = session.todos,
    history: (TodoItem) -> Any = { todo -> TodoHistoryRoute(session.connectionId, surfaceId, todo.id, todo.heading ?: todo.text) },
): TodoActions = remember(session, surfaceId, open, library) {
    TodoActions(
        add = { library.add(surfaceId, it) },
        edit = { id, text -> library.setText(surfaceId, id, text) },
        done = { id, done -> library.setDone(surfaceId, id, done) },
        delete = { library.delete(surfaceId, it) },
        restore = { id, place, status -> library.restore(surfaceId, id, place, status) },
        move = { id, index -> library.move(surfaceId, id, index) },
        history = { todo: TodoItem -> open(history(todo)) },
        refresh = { library.refresh(surfaceId) },
        dismissFailure = { library.dismissFailure(surfaceId) },
    )
}

@Composable
internal fun TodoDeletedScreen(
    session: AgentSession,
    surfaceId: String,
    onBack: () -> Unit,
    open: (Any) -> Unit,
    library: com.slopus.happy.todos.TodoLibrary = session.todos,
    actions: TodoActions = rememberTodoActions(session, surfaceId, open, library),
    editable: Boolean = true,
) {
    val states = remember(library, surfaceId) { library.states(surfaceId) }
    val state by states.collectAsStateWithLifecycle(TodoListState())
    LaunchedEffect(library, surfaceId) { library.showDeleted(surfaceId) }
    PlaceScaffold(surfaceTitle(session, stringResource(R.string.todo_deleted_todos)), onBack, tag = "todo.deleted.screen") {
        TodoListContent(state, actions, deleted = true, readOnly = !editable || !session.permissions.collectAsStateWithLifecycle().value.canWrite)
    }
}

@Composable
private fun MissingTodoConnection(onBack: () -> Unit) {
    PlaceScaffold(stringResource(R.string.agent_search_kind_todo), onBack, tag = "todo.missing.connection") {
        CardNote(stringResource(R.string.todo_missing))
    }
}