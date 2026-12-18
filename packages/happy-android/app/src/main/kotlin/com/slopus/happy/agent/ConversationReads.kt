package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.longOrNull

/**
 * The person's read of one agent conversation (§3.3): how many mentions of
 * them are unread there, and the oldest one's message, to open it at.
 */
@Immutable
data class ConversationRead(
    val agentId: String,
    val taskId: String?,
    val readMessageId: String?,
    val readAt: Long?,
    val seenAt: Long?,
    val mentions: Int,
    val firstMentionId: String?,
) {
    companion object {
        fun of(json: JsonObject): ConversationRead? = ConversationRead(
            agentId = json.string("agentId") ?: return null,
            taskId = json.string("taskId"),
            readMessageId = json.string("readMessageId"),
            readAt = (json["readAt"] as? JsonPrimitive)?.longOrNull,
            seenAt = (json["seenAt"] as? JsonPrimitive)?.longOrNull,
            mentions = (json["mentions"] as? JsonPrimitive)?.longOrNull?.toInt() ?: 0,
            firstMentionId = json.string("firstMentionId"),
        )
    }
}

/**
 * Where [agentId]'s row opens with a mention of the person waiting (§3.3), as the conversation and
 * the message: on a task's root agent the task's oldest in any of its conversations (its membership's
 * `unread`, which names both, a subtask's among them), else the conversation's own oldest, a
 * subtask's too. Null
 * when none waits.
 */
fun AgentCatalog.waitingMention(agentId: String): HappyLink.Message? {
    val reads = reads()
    // Only the task's own row speaks for the task; a subtask's opens on its own.
    val taskId = tasks.entries.firstOrNull { (_, task) -> (task["agent"] as? JsonObject)?.string("id") == agentId }?.key
    if (taskId != null && reads.values.any { it.taskId == taskId && it.mentions > 0 }) {
        val unread = memberships[taskId]?.get("unread") as? JsonObject
        val at = unread?.string("agentId")
        val message = unread?.string("messageId")
        if (at != null && message != null) return HappyLink.Message(HappyLink.MessagePlace.Agent(at), message)
    }
    val own = reads[agentId]?.takeIf { it.mentions > 0 }?.firstMentionId ?: return null
    return HappyLink.Message(HappyLink.MessagePlace.Agent(agentId), own)
}
