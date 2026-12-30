package com.slopus.happy.agent

/** Happy Desktop's per-person auto-join keys; Surface auto-join, a local daemon's alone, arrived in protocol 31. */
enum class AutoJoinKind(val key: String) {
    Tasks("tasks.autoJoin"), Surfaces("surfaces.autoJoin"),
}

sealed interface AgentSharingState {
    data object Loading : AgentSharingState
    data object Unsupported : AgentSharingState
    /** [surfaces] null where there is none to join: on Happy Cloud, or on a daemon too old for it ([outdated]). */
    data class Ready(val tasks: Boolean, val surfaces: Boolean?, val outdated: Boolean = surfaces == null) : AgentSharingState

    companion object {
        fun from(catalog: AgentCatalog, protocol: Int?, cloud: Boolean = false): AgentSharingState = when {
            !catalog.loaded -> Loading
            !catalog.userSettingsSupported -> Unsupported
            cloud -> Ready(DesktopSettings.autoJoin(catalog.settingValues, AutoJoinKind.Tasks), surfaces = null, outdated = false)
            else -> Ready(
                tasks = DesktopSettings.autoJoin(catalog.settingValues, AutoJoinKind.Tasks),
                surfaces = if ((protocol ?: 0) >= 31) DesktopSettings.autoJoin(catalog.settingValues, AutoJoinKind.Surfaces) else null,
            )
        }
    }
}