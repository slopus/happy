package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * The icon of its own a task, a Happy Space or a channel wears (happy-cluster
 * API.md "Pictures of tasks, Spaces and channels"): the wire's `avatar`,
 * `{ kind: "image", thumbhash, source }`, read from [path] as bots' pictures
 * are ([AgentPictures]) over its [thumbhash]. Null where it has none, or where
 * the server says nothing of one (before `capabilities.entityAvatars`).
 */
@Immutable
data class EntityIcon(val path: String, val thumbhash: String?) {
    companion object {
        fun taskPath(taskId: String) = "/v0/tasks/${AgentClient.escape(taskId)}/avatar"
        fun spacePath(spaceId: String) = "/v0/spaces/${AgentClient.escape(spaceId)}/avatar"
        fun channelPath(channelId: String) = "/v0/messaging/channels/${AgentClient.escape(channelId)}/avatar"

        /** [avatar] as the wire carries it, read from [path]; anything but `kind: "image"` is none. */
        fun of(path: String, avatar: JsonElement?): EntityIcon? {
            val image = (avatar as? JsonObject)?.takeIf { it.string("kind") == "image" } ?: return null
            return EntityIcon(path, image.string("thumbhash"))
        }

        /** A task's (its JSON as the catalog keeps it, `changes.avatar` merged in). */
        fun task(task: JsonObject): EntityIcon? = task.string("id")?.let { of(taskPath(it), task["avatar"]) }
    }
}
