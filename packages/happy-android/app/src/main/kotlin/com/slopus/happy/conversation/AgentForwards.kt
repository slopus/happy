package com.slopus.happy.conversation

import com.slopus.happy.chat.str
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.EmbedMedia
import com.slopus.happy.messaging.ForwardSource
import com.slopus.happy.messaging.ForwardedFrom
import com.slopus.happy.messaging.MessageAgent
import com.slopus.happy.messaging.MessageEmbed
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.messaging.PendingForward
import kotlinx.serialization.json.JsonObject
import java.security.MessageDigest
import java.util.Base64

/**
 * A message of an agent's conversation as a forward of it will read
 * (`capabilities.agentMessageForwards`): what the server carries, until it
 * has. That is what the chat shows as the message: its words, its pictures
 * and files, its Gen UI cards, artifacts and Spaces; never the agent's
 * thinking, its tool calls or the addressing line another agent's message
 * comes under. An automaton's words are its replies
 * ([TranscriptDisplay.AutomatonReplies]).
 */
object AgentForwards {
    /** Whether [message] has anything to forward: something someone said or showed, whole, that the server holds. A turn still going is [Conversation]'s to tell. */
    fun carries(message: Message, agentId: String, display: TranscriptDisplay): Boolean {
        if (message.localId || message.undisplayable != null) return false
        if (message.role != "user" && message.role != "agent") return false
        // What stands as a line of its own, and no message: a form's answer, an action's result, a note to itself.
        if (message.role == "user" && (message.genUiAction != null || message.genUiForm != null || message.senderAgentId == agentId)) return false
        if (message.forwarded != null) return true
        val replies = repliesOnly(message, agentId, display)
        return message.content.any { block ->
            when (block) {
                is Block.Text -> !replies && block.text.isNotBlank()
                is Block.Image, is Block.ImageBlob, is Block.File -> !replies
                is Block.ToolCall -> shows(block, replies)
                else -> false
            }
        }
    }

    /**
     * [message] of [agentId]'s conversation, waiting to be forwarded. [writer] says whom an agent acts for,
     * and a bot's or an automaton's name; [nameOf] a person's; [self] is the reader, whose message one without an author is.
     */
    fun of(message: Message, agentId: String, display: TranscriptDisplay, self: String?, nameOf: (userId: String) -> String, writer: (agentId: String) -> MessageAgent): PendingForward {
        val by = message.senderAgentId ?: agentId.takeIf { message.role == "agent" }
        val agent = by?.let(writer)?.copy(agentId = null)
        val author = agent?.ownerUserId ?: message.userId ?: self.orEmpty()
        val replies = repliesOnly(message, agentId, display)
        val forwarded = message.forwarded
        val lead = forwarded?.blocks?.coerceAtMost(message.content.size) ?: 0
        val words = (if (replies) message.content.mapNotNull { (it as? Block.ToolCall)?.takeIf(::done)?.let(AutomatonTranscript::replyText) }
            else message.content.drop(lead).filterIsInstance<Block.Text>().map { it.text.trim() }).filter { it.isNotEmpty() }.joinToString("\n\n")
            .let { if (message.senderAgentId != null && message.senderAgentId != agentId) ConversationRowBuilder.inboundText(it, message.senderAgentId).trim() else it }
        val files = ArrayList<MessagingFile>()
        val embeds = ArrayList<MessageEmbed>()
        for (block in message.content.drop(lead)) when {
            block is Block.ToolCall -> if (shows(block, replies)) present(block, replies, files, embeds)
            !replies -> file(block)?.let { files += it }
        }
        val passesOn = forwarded != null && words.isEmpty() && files.isEmpty()
        val carried = message.content.take(lead).mapNotNull(::file)
        val text = when {
            forwarded == null -> words
            passesOn -> forwarded.text
            else -> listOf(words, quoted(forwarded, carried.size, nameOf)).filter { it.isNotEmpty() }.joinToString("\n\n")
        }
        return PendingForward(
            ChannelMessage(
                message.id, "agent:$agentId", 0, author, text, createdAt = message.createdAt, attachments = files + carried, agent = agent,
                embeds = (embeds + forwarded?.embeds.orEmpty()).lastOfEach(),
            ),
            // One that is itself a forward passes on the first original; with its sender's own words or files it is theirs, the original quoted.
            if (passesOn) forwarded!!.from else ForwardedFrom(author, agent, message.createdAt),
            ForwardSource.Agent(agentId, message.id),
        )
    }

    /** The original under its sender's own words, as the server writes it, in English everywhere: whose it is and how many of the last files are its, then every line quoted. */
    private fun quoted(original: ForwardedMessage, files: Int, nameOf: (String) -> String): String {
        val agent = original.from.agent
        val name = agent?.name ?: agent?.let { "Happy (for ${nameOf(it.ownerUserId)})" } ?: nameOf(original.from.authorUserId) // i18n-ignore: the server's words
        val heading = "Forwarded from $name" + when (files) { 0 -> ""; 1 -> ", with 1 file"; else -> ", with $files files" } // i18n-ignore: the server's words
        return if (original.text.isBlank()) heading else "$heading:\n" + original.text.split("\n").joinToString("\n") { "> $it" }
    }

    /** An artifact or a Space shown more than once is one, where it was shown last. */
    private fun List<MessageEmbed>.lastOfEach(): List<MessageEmbed> = asReversed().distinctBy { embed ->
        when (embed) {
            is MessageEmbed.Artifact -> "artifact/${embed.artifactId}"
            is MessageEmbed.Space -> "space/${embed.spaceId}"
            is MessageEmbed.GenUi -> embed
        }
    }.asReversed().toList()

    /**
     * What a waiting file's [digest] names in [source]'s conversation, as its media route reads it: an attachment by its
     * own ID, a picture by its blob, what a call showed by the call and where it stands in it ([toolFile]).
     */
    fun ref(source: ForwardSource.Agent, digest: String, index: Int = 0, item: MediaItem = MediaItem("file", "", "")): MediaRef = when {
        digest.startsWith(IMAGE) -> MediaRef(source.messageId, index, item, imageBlob = digest.removePrefix(IMAGE), agentId = source.agentId)
        digest.startsWith(TOOL) -> MediaRef(digest.removePrefix(TOOL).substringBeforeLast('/'), digest.substringAfterLast('/').toIntOrNull() ?: 0, item, agentId = source.agentId)
        else -> MediaRef(source.messageId, index, item, attachment = attachmentOf(digest), agentId = source.agentId)
    }

    private fun repliesOnly(message: Message, agentId: String, display: TranscriptDisplay) =
        display == TranscriptDisplay.AutomatonReplies && message.role == "agent" && (message.senderAgentId == null || message.senderAgentId == agentId)

    private fun done(call: Block.ToolCall) = call.status == "completed"

    /** Whether [call] showed people something, as the chat draws it: with [replies], only an automaton's words, cards and stickers. */
    private fun shows(call: Block.ToolCall, replies: Boolean): Boolean {
        if (!done(call)) return false
        val shown = call.presentation
        if (replies) return AutomatonTranscript.replyText(call) != null || shown is Presentation.GenUi ||
            call.name == AutomatonTranscript.STICKER_TOOL && call.id != null && shown is Presentation.Media && shown.items.any { it.sticker != null }
        return when (shown) {
            is Presentation.GenUi, is Presentation.Artifact -> true
            is Presentation.Media -> call.id != null && !shown.read && shown.items.isNotEmpty()
            else -> space(call) != null
        }
    }

    private fun present(call: Block.ToolCall, replies: Boolean, files: MutableList<MessagingFile>, embeds: MutableList<MessageEmbed>) {
        when (val shown = call.presentation) {
            is Presentation.GenUi -> (shown.document as? JsonObject)?.let { document ->
                embeds += MessageEmbed.GenUi(document, if (call.id == null) emptyList() else shown.pictures.mapNotNull { (file, picture) ->
                    EmbedMedia(file.removePrefix("media/").toIntOrNull() ?: return@mapNotNull null, toolFile(call.id, picture.index), picture.width, picture.height)
                })
            }
            is Presentation.Artifact -> embeds += MessageEmbed.Artifact(shown.artifactId, shown.version.takeIf { shown.shows != "latest" }, shown.title.orEmpty(), shown.artifactType)
            is Presentation.Media -> if (call.id != null) shown.items.forEachIndexed { index, item ->
                if (!replies || item.sticker != null) files += item.file(toolFile(call.id, index))
            }
            else -> if (!replies) space(call)?.let { embeds += it }
        }
    }

    /** The Space [call] made or changed, which its result names. */
    private fun space(call: Block.ToolCall): MessageEmbed.Space? {
        if (call.name !in SPACES) return null
        val space = (call.result as? JsonObject)?.get("space") as? JsonObject ?: return null
        return MessageEmbed.Space(space["id"].str ?: return null, space["title"].str.orEmpty())
    }

    private fun file(block: Block): MessagingFile? = when (block) {
        is Block.File -> block.ref("", 0).item.file(block.attachment)
        is Block.ImageBlob -> MediaItem("image", "", block.mimeType).file("$IMAGE${block.blob}")
        // A picture's blob is its bytes' own digest, whichever way the message carried it.
        is Block.Image -> runCatching { MessageDigest.getInstance("SHA-256").digest(Base64.getDecoder().decode(block.data)).joinToString("") { "%02x".format(it) } }
            .getOrNull()?.let { MediaItem("image", "", block.mimeType).file("$IMAGE$it") }
        else -> null
    }

    private fun MediaItem.file(digest: String) = MessagingFile(
        digest, name, mimeType, size?.toLong() ?: 0,
        when (kind) { "image" -> MessagingFileKind.Photo; "video" -> MessagingFileKind.Video; else -> MessagingFileKind.Document },
        width?.toInt()?.takeIf { it > 0 }, height?.toInt()?.takeIf { it > 0 }, thumbhash, seconds?.times(1000)?.toLong(), animated = animated, sticker = sticker,
    )

    private fun toolFile(callId: String, index: Int) = "$TOOL$callId/$index"

    private val SPACES = setOf("create_space", "save_space_draft", "publish_space", "share_space", "fork_space")
    private const val IMAGE = "image:"
    private const val TOOL = "tool:"
}
