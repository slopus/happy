package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.markdown.markdownFirstLine
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.messaging.ForwardSource
import com.slopus.happy.messaging.ForwardedFrom
import com.slopus.happy.messaging.HappyAgent
import com.slopus.happy.messaging.toJson
import com.slopus.happy.references.References
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put

/**
 * The message of an agent's conversation that one there answers
 * (`capabilities.agentReplies`): what `metadata.replyTo` says of it, and all
 * this phone knows of that shape. A snapshot, so the quote reads the same
 * whether the original is held, was never read or is gone. The same waits
 * over the composer and with a send on its way, made here
 * ([AgentForwards.answered]) until the server's comes.
 *
 * [text] is cut to what a quote could show ([KEPT]). [attachments] are the
 * conversation's own files; one made here names a picture or a tool's file as
 * [AgentForwards.ref] reads it. The first [blocks] of the message holding it
 * are the agent's to read, never shown.
 */
@Immutable
data class RepliedMessage(
    val messageId: String,
    val from: ForwardedFrom,
    val text: String,
    val attachments: List<Block.File> = emptyList(),
    val embeds: List<Embed> = emptyList(),
    val blocks: Int = 0,
) {
    /** An artifact or a Space by its title, or a card by what it says; [words] empty where it says nothing. */
    @Immutable
    data class Embed(val type: String, val words: String)

    /** Its first line, or what it carries where it has no words. Its author is the screen's to name ([named]). */
    internal fun quote(agentId: String, references: References?): ConversationRow.ReplyQuote {
        val file = attachments.firstOrNull()
        val item = file?.ref("", 0)?.item
        val sticker = item?.sticker
        val embed = embeds.firstOrNull()
        val named = markdownFirstLine(ConversationRowBuilder.plain(if (from.agent != null) MediaLayouts.words(text) else text, references), LINE) ?: when {
            file != null -> file.name.takeIf { sticker == null && item?.kind != "image" && item?.kind != "video" }
            else -> embed?.words?.let(::line)
        }?.ifBlank { null }
        val kind = if (named != null) null else when {
            sticker != null -> ConversationRow.QuoteKind.Sticker
            item?.kind == "image" -> ConversationRow.QuoteKind.Photo
            item?.kind == "video" -> ConversationRow.QuoteKind.Video
            embed != null -> ConversationRow.QuoteKind.Card
            else -> null
        }
        val picture = attachments.withIndex().firstOrNull { it.value.kind == "image" }
            ?.let { (index, image) -> AgentForwards.ref(ForwardSource.Agent(agentId, messageId), image.attachment, index, image.ref("", index).item).copy(agentId = null) }
        return ConversationRow.ReplyQuote(
            messageId, text = named, colorKey = if (from.agent != null) HappyAgent.COLOR_KEY else from.authorUserId,
            kind = kind, media = picture, emoji = sticker?.emoji?.firstOrNull(),
        )
    }

    internal fun toJson(): JsonObject = buildJsonObject {
        put("messageId", messageId)
        put("from", from.toJson())
        put("text", text)
        put("blocks", blocks)
        if (attachments.isNotEmpty()) put("attachments", JsonArray(attachments.map(KeptConversation::blockJson)))
        if (embeds.isNotEmpty()) put("embeds", JsonArray(embeds.map { buildJsonObject { put("type", it.type); put(if (it.type == CARD) "text" else "title", it.words) } }))
    }

    companion object {
        /** A quote is one line. */
        const val KEPT = 2_000
        const val CARD = "genui"

        fun parse(value: JsonElement?): RepliedMessage? {
            val o = value.obj ?: return null
            return RepliedMessage(
                o["messageId"].str ?: return null,
                ForwardedFrom.parse(o["from"]) ?: return null,
                kept(o["text"].str.orEmpty()),
                o["attachments"].arr.orEmpty().mapNotNull { Block.parse(it) as? Block.File },
                o["embeds"].arr.orEmpty().mapNotNull { value ->
                    val embed = value.obj ?: return@mapNotNull null
                    Embed(embed["type"].str ?: return@mapNotNull null, (embed["title"].str ?: embed["text"].str).orEmpty())
                },
                (o["blocks"] as? JsonPrimitive)?.intOrNull?.coerceAtLeast(0) ?: 0,
            )
        }

        internal fun kept(text: String) = text.trimStart().take(KEPT)

        private fun line(text: String): String? = text.lineSequence().map(String::trim).firstOrNull { it.isNotEmpty() }?.take(LINE)

        private const val LINE = 160
    }
}

/** [this] quote with its author as the chat names them: a bot or an automaton by its name, any other agent by what the server calls it ([agentName]), a person by theirs. */
internal fun ConversationRow.ReplyQuote.named(from: ForwardedFrom, agentName: String = HappyAgent.NAME, nameOf: (userId: String) -> String): ConversationRow.ReplyQuote =
    copy(author = from.agent?.let { it.name ?: agentName } ?: nameOf(from.authorUserId), withAi = from.viaAgent != null)
