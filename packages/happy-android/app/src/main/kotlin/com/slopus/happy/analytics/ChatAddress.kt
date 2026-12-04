package com.slopus.happy.analytics

import com.slopus.happy.agent.AgentCatalog
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Who a Happy Agent conversation is with, as `message_sent` and
 * `chat_failure_shown` say it (desktop's `activityAddress`): a bot's own
 * conversation is the bot, Joy or the Chief of Staff (by its `systemKey`);
 * anything else is a session, [taskDepth] below the top.
 */
data class ChatAddress(val target: ChatTarget, val botSystemKey: BotSystemKey?, val taskDepth: Int?) {
    /** The conversation as `screen_viewed` names it: a bot's by its key, anything else a task's. */
    val kind: ConversationKind
        get() = when (target) {
            ChatTarget.ChiefOfStaff -> ConversationKind.ChiefOfStaff
            ChatTarget.Joy -> ConversationKind.Joy
            ChatTarget.Bot -> ConversationKind.Bot
            ChatTarget.Session -> ConversationKind.Task
        }

    companion object {
        fun of(catalog: AgentCatalog, agentId: String): ChatAddress {
            val bot = catalog.bots.values.firstOrNull { (it["agent"] as? JsonObject)?.text("id") == agentId }
            if (bot != null) {
                val key = BotSystemKey.of(bot.text("systemKey"))
                val target = when (key) {
                    BotSystemKey.ChiefOfStaff -> ChatTarget.ChiefOfStaff
                    BotSystemKey.Joy -> ChatTarget.Joy
                    null -> ChatTarget.Bot
                }
                return ChatAddress(target, key, 0)
            }
            var depth = 0
            var parent = catalog.agents[agentId]?.text("parentAgentId")
            while (parent != null) {
                if (++depth > MAX_DEPTH) return ChatAddress(ChatTarget.Session, null, null)
                parent = catalog.agents[parent]?.text("parentAgentId")
            }
            return ChatAddress(ChatTarget.Session, null, depth.takeIf { agentId in catalog.agents })
        }

        private const val MAX_DEPTH = 32

        private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
    }
}
