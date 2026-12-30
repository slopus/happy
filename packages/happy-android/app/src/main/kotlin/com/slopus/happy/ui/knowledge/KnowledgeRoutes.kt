package com.slopus.happy.ui.knowledge

import androidx.compose.runtime.Composable
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.ui.handbook.HandbookHome
import com.slopus.happy.ui.handbook.HandbookItemPage
import com.slopus.happy.ui.memory.MemoryEntityRoutePage
import com.slopus.happy.ui.memory.MemoryPage
import com.slopus.happy.ui.page
import com.slopus.happy.ui.surfaces.SurfaceElsewhere
import com.slopus.happy.ui.vaults.openVault
import com.slopus.happy.ui.vaults.FilesPage
import com.slopus.happy.ui.vaults.FilesRoute
import kotlinx.serialization.Serializable

/** The team's handbook, a tab of its own (sidebar item `nav:handbook`). */
@Serializable data class HandbookRoute(val connectionId: String)

/** One handbook page; [title] titles it until it is read. */
@Serializable data class HandbookPageRoute(val connectionId: String, val itemId: String, val title: String = "")

/** The team's memory, a tab of its own (`nav:memory`). */
@Serializable data class MemoryRoute(val connectionId: String)

/** One entity of the memory; [name] titles it until it is read. */
@Serializable data class MemoryEntityRoute(val connectionId: String, val entityId: String, val name: String = "")

/** Handbook, Memory and Files over the open connection. AgentConnectionRoutes registers them with the other places. */
fun NavGraphBuilder.knowledgeRoutes(graph: AppGraph, nav: NavHostController) {
    knowledgeRoutes(nav) { connectionId -> KnowledgeSource.remember(graph, connectionId) }
    page<FilesRoute> { entry ->
        val route = entry.toRoute<FilesRoute>()
        com.slopus.happy.ui.feed.WithPictures(graph, route.connectionId) {
            FilesPage(graph, route.connectionId, onBack = { nav.popBackStack() }, onOpen = { vault -> nav.openVault(graph, route.connectionId, vault.id, vault.name) })
        }
    }
}

/** The Handbook's and Memory's pages, each reading through [source] (a debug fixture passes its own). */
fun NavGraphBuilder.knowledgeRoutes(nav: NavHostController, source: @Composable (connectionId: String) -> KnowledgeSource?) {
    val back = { nav.popBackStack(); Unit }
    page<HandbookRoute> { entry ->
        val route = entry.toRoute<HandbookRoute>()
        WithSource(source(route.connectionId), back) {
            HandbookHome(it, back) { item -> nav.navigate(HandbookPageRoute(route.connectionId, item.id, item.title)) }
        }
    }
    page<HandbookPageRoute> { entry ->
        val route = entry.toRoute<HandbookPageRoute>()
        WithSource(source(route.connectionId), back) { HandbookItemPage(it, route.itemId, route.title, back) }
    }
    page<MemoryRoute> { entry ->
        val route = entry.toRoute<MemoryRoute>()
        WithSource(source(route.connectionId), back) {
            MemoryPage(it, back, onOpen = { entity -> nav.navigate(MemoryEntityRoute(route.connectionId, entity.id, entity.label)) })
        }
    }
    page<MemoryEntityRoute> { entry ->
        val route = entry.toRoute<MemoryEntityRoute>()
        WithSource(source(route.connectionId), back) {
            MemoryEntityRoutePage(it, route.entityId, route.name, back) { entity -> nav.navigate(MemoryEntityRoute(route.connectionId, entity.id, entity.label)) }
        }
    }
}

/** The page over [source], or the "open it on the computer" page once the connection is gone. */
@Composable
private fun WithSource(source: KnowledgeSource?, onBack: () -> Unit, content: @Composable (KnowledgeSource) -> Unit) {
    if (source == null) SurfaceElsewhere("", onBack) else content(source)
}
