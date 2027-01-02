package com.slopus.happy.conversation

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * What health's `capabilities` say the server keeps of a conversation's people side
 * (happy-cluster's docs/sidebar-folders-mentions-presence.md): each is shown only where it is true.
 */
data class ConversationFeatures(
    /** `messageWindow`: the window around a message (§3.5), and so message links (§9). */
    val messageWindow: Boolean = false,
    val reactions: Boolean = false,
    /** `messagePins`. */
    val pins: Boolean = false,
    val typing: Boolean = false,
    /** `conversationReads`: a read says how far it reached (§5.6), which moves the reader's receipt (§5.1). */
    val reads: Boolean = false,
    /** `conversationMentions`: a send names whom it mentions (§3.1). */
    val mentions: Boolean = false,
    /** `searchV2`: search finds tasks, bots, automata, channels and folders, and a message opens on itself (§4). */
    val searchV2: Boolean = false,
    /** `inbox`: the reader's Activity inbox (§12). */
    val inbox: Boolean = false,
    /** `readReceipts`: one tick sent, two read, and who read a message when (§5.1-5.5). */
    val readReceipts: Boolean = false,
    /** `shares`: Spaces and automata are shared with people (`/v0/shares`), and their viewers are kept. */
    val shares: Boolean = false,
    /** `channelMentions`: a channel message may mention everyone (`mentionsChannel`, `@channel`). */
    val channelMentions: Boolean = false,
    /** `channelReplies`: a channel message may answer another (`replyToId`). */
    val channelReplies: Boolean = false,
    /** `channelForwards`: a channel message may be forwarded to another chat (`forward`). */
    val channelForwards: Boolean = false,
    /** `agentForwards`: a channel message may be forwarded into an agent's conversation too (`forward` on its send). */
    val agentForwards: Boolean = false,
    /** `agentMessageForwards`: a message of an agent's conversation may be forwarded too (`forward: {agentId, messageId}`). */
    val agentMessageForwards: Boolean = false,
    /** `agentReplies`: a message of an agent's conversation may answer another there (`replyToId` on its send). */
    val agentReplies: Boolean = false,
    /** `stickers`: the composer's emoji and sticker panel, and stickers drawn as such (docs/stickers.md). */
    val stickers: Boolean = false,
    /** `happyLinkPreviews`: message pages carry Happy links' previews (`linkPreviews`, `kind: "happy"`), and `GET /v0/link-previews` answers one. */
    val happyLinkPreviews: Boolean = false,
    /** `presence`: whether each person is online, and when they last were (`presence` on a user, `presence.updated`). */
    val presence: Boolean = false,
    /** `userStatus`: each person's emoji and line of text (`status` on a user, `PUT /v0/profile/status`). */
    val userStatus: Boolean = false,
    /** `vaultsApi`: Happy Cloud's vaults are read at `/v0/vaults` (its older `vaults` means they were Surfaces). */
    val vaults: Boolean = false,
    /** `vaultLinks`: every app here opens `happy://vaults/<id>`, so what others read may be written with it. */
    val vaultLinks: Boolean = false,
    /** `computeLinks`: every app here opens `happy://computers/<id>` and `happy://repositories/<id>`, so an `@` may write them; reading and opening one never asks. */
    val computeLinks: Boolean = false,
    /** `userLocation`: where a person is and their last active device are kept, and shown on their profile ([com.slopus.happy.location]). */
    val userLocation: Boolean = false,
) {
    companion object {
        fun of(health: JsonObject): ConversationFeatures {
            val capabilities = health["capabilities"] as? JsonObject
            fun flag(name: String) = capabilities?.get(name) == JsonPrimitive(true)
            return ConversationFeatures(
                flag("messageWindow"), flag("reactions"), flag("messagePins"), flag("typing"), flag("conversationReads"), flag("conversationMentions"),
                searchV2 = flag("searchV2"), inbox = flag("inbox"), readReceipts = flag("readReceipts"), shares = flag("shares"),
                channelMentions = flag("channelMentions"), channelReplies = flag("channelReplies"), channelForwards = flag("channelForwards"),
                agentForwards = flag("agentForwards"), agentMessageForwards = flag("agentMessageForwards"), agentReplies = flag("agentReplies"), stickers = flag("stickers"), happyLinkPreviews = flag("happyLinkPreviews"),
                presence = flag("presence"), userStatus = flag("userStatus"), vaults = flag("vaultsApi"), vaultLinks = flag("vaultLinks"), computeLinks = flag("computeLinks"),
                userLocation = flag("userLocation"),
            )
        }
    }
}
