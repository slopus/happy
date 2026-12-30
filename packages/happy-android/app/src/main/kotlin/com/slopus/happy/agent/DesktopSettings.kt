package com.slopus.happy.agent

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Happy Desktop's user settings that the phone follows (iOS's
 * `DesktopSettingKeys`). They live on the agent, one per person, so a
 * change on the desktop shows here and one made here shows there.
 */
object DesktopSettings {
    /** Auto-join defaults on; enabling clears the override, as Happy Desktop does. */
    fun autoJoin(values: Map<String, JsonElement>, kind: AutoJoinKind): Boolean = values[kind.key] != JsonPrimitive(false)

    fun autoJoinValue(enabled: Boolean): JsonElement = if (enabled) JsonNull else JsonPrimitive(false)

    /** Whether the sidebar, and so home, lists the projects: `{"projectsHidden": true}` hides them. */
    const val PROJECTS_VISIBILITY = "happy-desktop.projectsVisibility"

    /** Projects are hidden only by an explicit `true`; unset, cleared or anything else shows them. */
    fun projectsHidden(values: Map<String, JsonElement>): Boolean =
        (values[PROJECTS_VISIBILITY] as? JsonObject)?.get("projectsHidden") == JsonPrimitive(true)

    /** The value that hides ([hidden]) or shows the projects, as the desktop writes it. */
    fun projectsVisibility(hidden: Boolean): JsonObject = buildJsonObject { put("projectsHidden", hidden) }

    /** Hide subtasks (docs/sidebar-folders-mentions-presence.md §11): a boolean; only an explicit `true` hides them, so unset, cleared or anything else shows them. */
    const val HIDE_SUBTASKS = "sidebar.hideSubtasks"

    fun subtasksHidden(values: Map<String, JsonElement>): Boolean = values[HIDE_SUBTASKS] == JsonPrimitive(true)

    /** Send read receipts (docs/sidebar-folders-mentions-presence.md §5.4): a boolean, on unless explicitly `false`. */
    const val SEND_RECEIPTS = "receipts.send"

    fun receiptsSent(values: Map<String, JsonElement>): Boolean = values[SEND_RECEIPTS] != JsonPrimitive(false)

    /** A bot's attention, `{"muted": …, "hidden": …}`, under this prefix and the bot's id. */
    const val BOT_PREFIX = "happy-desktop.bot."

    /** Whether the person hid bot [botId] on the desktop: home leaves it out (iOS SidebarRows, desktop 1dc8b566). */
    fun botHidden(values: Map<String, JsonElement>, botId: String): Boolean =
        (values[BOT_PREFIX + botId] as? JsonObject)?.get("hidden") == JsonPrimitive(true)

    /** Whether the person muted bot [botId]: home lists it, its subtasks too, with no activity or unread (desktop 731c8bbc). */
    fun botMuted(values: Map<String, JsonElement>, botId: String): Boolean =
        (values[BOT_PREFIX + botId] as? JsonObject)?.get("muted") == JsonPrimitive(true)
}
