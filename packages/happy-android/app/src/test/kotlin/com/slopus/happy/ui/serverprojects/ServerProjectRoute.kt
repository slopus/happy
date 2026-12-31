package com.slopus.happy.ui.serverprojects

import kotlinx.serialization.Serializable

/** The quest page's route exactly as builds before the rename had it: what [com.slopus.happy.ui.quests.QuestRouteTest] saves a back stack with. */
@Serializable data class ServerProjectRoute(val connectionId: String, val id: String, val name: String = "")
