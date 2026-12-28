package com.slopus.happy.conversation

import androidx.compose.runtime.Immutable
import com.slopus.happy.genui.GenUiActionResult
import com.slopus.happy.chat.markdown.MarkdownBlock
import com.slopus.happy.chat.markdown.inkMentions
import com.slopus.happy.chat.markdown.markOwnMentions
import com.slopus.happy.chat.markdown.markContextFiles
import com.slopus.happy.chat.markdown.parseMessageMarkdown
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.pipelines.PipelineRunNotice
import com.slopus.happy.references.HappyReferences
import com.slopus.happy.references.References
import kotlinx.serialization.json.JsonObject

/** Where a message this phone sent stands. */
@Immutable
sealed interface Delivery {
    data object Sent : Delivery
    /** Not yet taken by the agent's API. */
    data object Sending : Delivery
    /** Taken, waiting for a run to accept it. */
    data object Pending : Delivery
    data class Failed(val reason: Problem) : Delivery
}

/**
 * One item of a tool's `media` presentation, addressed for
 * `…/tool-calls/:id/media/:index`; or, with [attachment], the file block
 * [index] of the person's message [toolCallId], read from
 * `…/attachments/:attachment`. An [imageBlob] also uses the message ID,
 * but its bytes belong to `…/messages/:messageId/images/:blob`.
 */
@Immutable
data class MediaRef(
    val toolCallId: String,
    val index: Int,
    val item: MediaItem,
    val attachment: String? = null,
    val imageBlob: String? = null,
    /** A forwarded original's file, read from the channel it is in until the forward is posted. */
    val channelFile: ChannelFile? = null,
    /** The conversation it is read from, where it isn't the one that shows it: a forwarded original's, until the forward is posted. */
    val agentId: String? = null,
) {
    @Immutable data class ChannelFile(val channelId: String, val digest: String)

    /** What reading it is: a picture goes with the others ([com.slopus.happy.media.PictureQueue]); a recording or another file is a file. */
    val category: RequestCategory get() = if (imageBlob != null || item.kind == "image") RequestCategory.Picture else RequestCategory.File

    val key: String get() {
        val key = if (imageBlob != null) "image/$toolCallId/$index/$imageBlob" else "$toolCallId/$index"
        // Beside the original itself, in its own chat, the two are apart.
        return if (agentId != null) "forward/$agentId/$key" else key
    }
}

/**
 * A tool call as its line reads it (iOS `ChatItem.Tool`): its name, where it
 * stands (`running`, `completed` or `failed`), its short label and what it presented.
 */
@Immutable
data class ToolUse(
    val name: String,
    val status: String,
    val presentation: Presentation? = null,
    /** The skill a `read_skill` call reads, from its arguments: its line names it. */
    val skill: String? = null,
    /** The call's id, which opens it ([ToolCallRoute][com.slopus.happy.ui.conversation.ToolCallRoute]); null where the daemon sent none. */
    val id: String? = null,
    /** What its arguments say for its line where no presentation does (a plan's progress, a page's address). */
    val hint: ToolHint? = null,
    /** Short builtin label, projected before raw arguments leave the row state; never MCP input. */
    val summary: String? = null,
    val preview: DevPreview? = null,
    val space: com.slopus.happy.spaces.SpaceResult? = null,
    /** The GenUI form the call raised ([com.slopus.happy.forms.FormRows]); null for none. */
    val formRef: com.slopus.happy.forms.FormRef? = null,
    /** While it runs, when it began (ms since 1970): what its line's clock counts from ([Conversation]'s `callStarts`). */
    val startedAt: Long? = null,
) {
    val running: Boolean get() = status == "running"
    val failed: Boolean get() = status == "failed"

    /** A file edit, presented media or an artifact is a result to open: it stays when its turn folds. */
    val isResult: Boolean get() = preview != null || space != null || presentation is Presentation.FileDiff || presentation is Presentation.Media || presentation is Presentation.GenUi
}

/** Where a message's reactions stand: under the agent's words, the reader's own bubble, or another person's, with or without a face's lane. */
enum class ReactionSide { Agent, Own, Faced, Plain }

/** The message a row draws a piece of; null for rows of no message (a day, a turn's end). */
val ConversationRow.messageId: String?
    get() = when (this) {
        is ConversationRow.User -> messageId
        is ConversationRow.Service -> messageId
        is ConversationRow.Call -> messageId
        is ConversationRow.SelfNote -> messageId
        is ConversationRow.Failure -> messageId
        is ConversationRow.Undisplayable -> messageId
        is ConversationRow.ReactionBar -> messageId
        is ConversationRow.Text, is ConversationRow.Reasoning, is ConversationRow.Picture, is ConversationRow.Media,
        is ConversationRow.Tool, is ConversationRow.GenUi, is ConversationRow.Collaborator -> key.substringBefore(':')
        else -> null
    }

/** Where a message's reactions stand under [row]: a person's by their [ConversationRow.Person], anything else the agent's. */
fun reactionSideOf(row: ConversationRow): ReactionSide {
    val person = (row as? ConversationRow.User)?.person ?: return if (row is ConversationRow.User) ReactionSide.Own else ReactionSide.Agent
    return when {
        person.own -> ReactionSide.Own
        person.faced -> ReactionSide.Faced
        else -> ReactionSide.Plain
    }
}

/** Whether a person's message has a bubble, which its reactions are in: a sticker, or pictures with nothing said, has none. */
private val ConversationRow.User.bubbled: Boolean
    get() = text.isNotEmpty() || files.singleOrNull()?.item?.sticker == null &&
        (files.any { !it.item.isVisual } || reply != null || forwarded != null || forwardedFrom != null || original != null || embeds != null)

/**
 * [rows] (oldest first) with each message's reactions, from [reactionsOf]: in a person's bubble
 * ([ConversationRow.User.reactions]), else a [ConversationRow.ReactionBar] after the message's
 * last row, where [sideOf] says it stands. The screen moves an agent's into its words' bubble where it has
 * one ([com.slopus.happy.ui.conversation.AgentBubbles]). A message none of whose rows show has none.
 */
fun withReactions(rows: List<ConversationRow>, reactionsOf: (String) -> Reactions?, sideOf: (ConversationRow) -> ReactionSide = ::reactionSideOf): List<ConversationRow> {
    val last = HashMap<String, Int>()
    rows.forEachIndexed { index, row -> row.messageId?.let { id -> if (reactionsOf(id)?.isEmpty == false) last[id] = index } }
    if (last.isEmpty()) return rows
    val inBubble = HashSet<String>()
    val out = ArrayList<ConversationRow>(rows.size + last.size)
    rows.forEachIndexed { index, row ->
        val id = row.messageId
        val reactions = id?.takeIf { it in last }?.let(reactionsOf)
        if (id == null || reactions == null) {
            out += row
        } else if (row is ConversationRow.User && row.bubbled) {
            out += row.copy(reactions = reactions)
            inBubble += id
        } else {
            out += row
            if (last[id] == index && id !in inBubble) out += ConversationRow.ReactionBar("$id:reactions", id, reactions, sideOf(row))
        }
    }
    return out
}

/**
 * One row of a conversation as the phone draws it. A message becomes one
 * row per block it shows, keyed by message and block, so a streaming block
 * recomposes alone. Tool data is never shown: a tool call is the one line
 * its bounded label, name, status and presentation give.
 */
@Immutable
sealed interface ConversationRow {
    val key: String

    data class User(
        override val key: String,
        val messageId: String,
        val text: String,
        val blocks: List<MarkdownBlock>,
        val pictures: List<Block.Image>,
        val delivery: Delivery,
        /** The time the bubble shows: the send's own, kept when its echo comes. */
        val createdAt: Long = 0,
        /** Shown whole: a long one is cut at its first lines until tapped open ([com.slopus.happy.ui.conversation.UserFold]). */
        val opened: Boolean = false,
        /** On a team's computer, the member who wrote it, by user ID; null for one still on its way and outside a team. */
        val author: String? = null,
        /** The files it carries as attachments, read as a tool's media is: pictures and recordings under the words, other files as cards. */
        val files: List<MediaRef> = emptyList(),
        /** Present in people-to-people chats; agent messages keep their existing presentation. */
        val person: Person? = null,
        /** The artifact the words name, closing the bubble as its card ([ConversationRowBuilder.artifactCard]); null while unread or for none. */
        val artifact: Artifact? = null,
        /** Where the reader's own message stands with its readers (§5, [withReceipts]); null where the server keeps no receipts. */
        val receipt: ReceiptState? = null,
        /** The message it answers, quoted in one line at the bubble's top; null for none. */
        val reply: ReplyQuote? = null,
        /** Whose words it was forwarded with, said at the bubble's top; null for its author's own. */
        val forwarded: Forwarded? = null,
        /** What an @happy agent posted beside its words; null for none. */
        val embeds: Embeds? = null,
        /** Whose words were forwarded to an agent, as the message says; the screen names them ([forwarded]). */
        val forwardedFrom: com.slopus.happy.messaging.ForwardedFrom? = null,
        /** Whose message [reply] quotes, in an agent's conversation; the screen names them ([named]). */
        val replyFrom: com.slopus.happy.messaging.ForwardedFrom? = null,
        /** What was forwarded, over the sender's own words; null where they added none and the row is the original's alone. */
        val original: Original? = null,
        /** The first Happy link the words share ([com.slopus.happy.references.HappyReferences.firstLink]), closing the bubble as its preview card; null for none. */
        val link: String? = null,
        /** The server's preview of [link] (`linkPreviews`); null where it gave none, as for a message that came by an event. */
        val preview: com.slopus.happy.shares.HappyPreview? = null,
        /** Its reactions, the last thing in its bubble ([withReactions]); null for none, or where it has no bubble. */
        val reactions: Reactions? = null,
    ) : ConversationRow

    /** A forwarded message as it was, in a bubble that also holds the sender's own words or files. */
    @Immutable
    data class Original(val text: String, val blocks: List<MarkdownBlock>, val files: List<MediaRef> = emptyList(), val embeds: Embeds? = null)

    /**
     * The message a channel's message answers ([messageId]), as its quote
     * reads: its author's name and its first words, both null while it isn't
     * among the messages read (the quote then says only that it replies).
     * [colorKey] picks the author's name colour ([com.slopus.happy.ui.chat.PersonColors]).
     * One with no words says what it is instead ([kind]), and one with a
     * picture or a recording shows its first, [media], small. A sticker is
     * said by its first emoji, [emoji], and the word. [deleted]: the
     * original is gone, and there is nothing to bring on screen.
     */
    @Immutable
    data class ReplyQuote(
        val messageId: String, val author: String? = null, val text: String? = null, val colorKey: String? = null,
        val kind: QuoteKind? = null, val media: MediaRef? = null, val deleted: Boolean = false, val emoji: String? = null,
        /** The quoted message was sent as its author by their agent. */
        val withAi: Boolean = false,
    )

    /** What a quoted message with no words is: its first attachment, or an agent's card. A file goes by its name. */
    enum class QuoteKind { Photo, Video, Card, Sticker }

    /**
     * Whose words a forwarded message holds: [author]'s, or the @happy
     * agent's that acts for [agentFor]. With [channelName], the public channel
     * it was written in, which the reader knows and [messageId] opens there.
     * From elsewhere it is said as the reader sees it: [conversation], what
     * the chat or DM [original] is in is called, after the author where these
     * are words of theirs there ([authored]); or, of a task they can't open,
     * only that it is one ([fromTask]).
     */
    @Immutable
    data class Forwarded(
        val author: String, val agentFor: String? = null,
        val channelId: String? = null, val messageId: String? = null, val channelName: String? = null,
        /** The original was sent as its author by their agent: said after their name. */
        val withAi: Boolean = false,
        val conversation: String? = null,
        val authored: Boolean = true,
        val fromTask: Boolean = false,
        val original: com.slopus.happy.agent.HappyLink.Message? = null,
    ) {
        /** The original's place, where the reader may go to it. */
        val place: com.slopus.happy.agent.HappyLink.Message? get() = when {
            original != null -> original
            channelId != null && messageId != null && channelName != null -> com.slopus.happy.agent.HappyLink.Message(com.slopus.happy.agent.HappyLink.MessagePlace.Channel(channelId), messageId)
            else -> null
        }
        val opens: Boolean get() = place != null
    }

    /**
     * What a member's @happy agent posted with its words (docs/channel-agents.md
     * §2): [artifacts] and [spaces] as cards closing its bubble, each opening
     * what it names, and [cards], Gen UI shown under it, display-only.
     */
    @Immutable
    data class Embeds(
        val artifacts: List<Artifact> = emptyList(),
        val spaces: List<com.slopus.happy.spaces.SpaceResult> = emptyList(),
        val cards: List<EmbeddedCard> = emptyList(),
    )

    /** One Gen UI card an agent posted: its document, and the messaging file each of its `media/<n>` is ([digests]); in an agent's conversation, the media it is ([refs]). */
    @Immutable
    data class EmbeddedCard(val key: String, val document: com.slopus.happy.genui.RenderDocument, val digests: Map<String, String> = emptyMap(), val refs: Map<String, MediaRef> = emptyMap())

    /** A member's @happy agent ([agentId]), signing a message as Happy for [ownerName]. */
    @Immutable
    data class PersonAgent(val agentId: String?, val ownerName: String)

    /**
     * Who wrote a message between people, and where it stands in their run:
     * consecutive messages of one person, minutes apart at most, are a run.
     * [startsGroup] is its first (another person's wears their name), and
     * [endsGroup] its last (another person's wears their face). [named] is
     * false where there is only one other person to be (a DM with one
     * person): nobody's name or face is shown there.
     */
    @Immutable
    data class Person(
        val id: String,
        val name: String,
        val own: Boolean,
        val startsGroup: Boolean,
        val edited: Boolean = false,
        val deleted: Boolean = false,
        val endsGroup: Boolean = true,
        val named: Boolean = true,
        /** Written by this person's @happy agent: it is signed Happy, with Happy's face, never the reader's own. */
        val agent: PersonAgent? = null,
        /** Sent as this person by their agent: every one of its bubbles says "with AI" by its time. */
        val withAi: Boolean = false,
    ) {
        /** Another person's message where names and faces show: it keeps the face's room at its start. */
        val faced: Boolean get() = named && !own
    }

    /** The reactions of a message with no bubble to hold them, under it on the side it stands ([ReactionSide]). */
    data class ReactionBar(override val key: String, val messageId: String, val reactions: Reactions, val side: ReactionSide) : ConversationRow

    data object UnreadDivider : ConversationRow { override val key = "chat:unread" }

    /**
     * Where a day's messages begin between people: [epochDay] in the
     * reader's own zone. [tight], another separator follows it at once.
     */
    data class Day(val epochDay: Long, val tight: Boolean = false) : ConversationRow { override val key = "chat:day:$epochDay" }

    data class Beginning(val channelName: String?) : ConversationRow { override val key = "chat:beginning" }

    /**
     * An answer's text. While it streams, [live] carries its words as they
     * grow and [text] and [blocks] are what it read when the row was built:
     * a delta changes [live] only, so the list and everything around it stay
     * as they are and only this row redraws. Read [current] for the words now.
     */
    data class Text(
        override val key: String,
        val text: String,
        val blocks: List<MarkdownBlock>,
        val live: LiveText? = null,
        /** The first Happy link the message shares, on its last words once it is written, closing them as its preview card; null for none. */
        val link: String? = null,
        /** The server's preview of [link]; null where it gave none. */
        val preview: com.slopus.happy.shares.HappyPreview? = null,
    ) : ConversationRow {
        val current: String get() = live?.content?.value?.text ?: text
        /** The block of its message it is written in, which pictures among the words part into rows. */
        val block: String get() = key.substringBefore('/')
    }

    /** The model's thinking summary: folded under one line until opened; [live] as [Text]'s. */
    data class Reasoning(override val key: String, val text: String, val streaming: Boolean, val live: LiveText? = null) : ConversationRow {
        val current: String get() = live?.content?.value?.text ?: text
    }

    /** A tool call's one line (desktop's `AgentToolActivity`): its verb and subject. */
    data class Tool(override val key: String, val callId: String?, val tool: ToolUse) : ConversationRow {
        val name: String get() = tool.name
        val status: String get() = tool.status
    }

    /**
     * A run of tool calls between two pieces of the agent's words, as one
     * line (desktop's `AgentToolSection`, under Group tool calls,
     * [ToolSections]): while [live] its latest call, once over what it was
     * made of and how long it took ([durationMs]; a run of one call stays
     * that call's line). Keyed by the run's first call, so it is one row
     * from its first call on.
     */
    data class Section(override val key: String, val calls: List<ToolUse>, val live: Boolean, val durationMs: Long?) : ConversationRow {
        /** The call the line shows while it is one call's line. */
        val latest: ToolUse get() = calls.last()
    }

    /** A picture inline in a message. */
    data class Picture(override val key: String, val image: Block.Image) : ConversationRow

    /**
     * Pictures, videos and files a tool presented, read on demand; [columns]
     * as the tool asked (0: justified rows), under the [tool]'s line.
     */
    data class Media(override val key: String, val items: List<MediaRef>, val columns: Int = 0, val tool: ToolUse? = null) : ConversationRow {
        /** Pictures the agent's words place ([MediaLayouts]): part of what it says. */
        val inWords: Boolean get() = '/' in key
    }

    /** Direct message content, measured by the native renderer without a catalog lookup. */
    /**
     * A `gen_ui` presentation drawn as the reply: [pictures] are what the call
     * showed, by the document's `media/<n>`. [recorded] is a card the server
     * recorded with the call (`request_secret`'s), whose `cluster_secret`
     * and `plugin` elements submit through the call; [ownerOnly] is such a
     * card's call asking only to move a stored secret (`changeOwner`).
     */
    data class GenUi(
        override val key: String,
        val document: com.slopus.happy.genui.RenderDocument,
        val tool: ToolUse,
        val pictures: Map<String, com.slopus.happy.genui.GenUiPicture> = emptyMap(),
        val recorded: Boolean = false,
        val ownerOnly: Boolean = false,
        /** The call's form state where its card is a form the server keeps (`form`), else null. */
        val form: com.slopus.happy.genui.GenUiForm? = null,
        /** A presented widget, drawn live where the server keeps widgets; [document] is the card as it was presented. */
        val widget: Presentation.PresentedWidget? = null,
    ) : ConversationRow {
        /**
         * The final card of an activity the agent finished: the server shows it with the `python` call that finished
         * it, and no other card comes with that call.
         */
        val activity: Boolean get() = tool.name == "python" && widget == null
    }

    /**
     * An artifact a call made or changed, only ever as its card and alone (the call is its own [Tool] row, a step of the
     * turn's work); `shows: "latest"` follows it, else it opens [version].
     * [preview]: the artifact as its lists know it, once read, for its card's picture; null until then, or for a version other than the latest.
     */
    data class Artifact(
        override val key: String,
        val artifactId: String,
        val title: String,
        val type: String?,
        val version: Int? = null,
        val shows: String? = null,
        val preview: com.slopus.happy.artifacts.ArtifactSummary? = null,
    ) : ConversationRow {
        val ref: com.slopus.happy.artifacts.ArtifactRef get() = com.slopus.happy.artifacts.ArtifactRef.presented(artifactId, version, type, title, shows)
    }

    /**
     * A message the agent sent itself (its `senderAgentId` its own): a goal's
     * continuation, a message it scheduled for itself, a pipeline run's result.
     * Nobody wrote it, so it is never the person's bubble (desktop's self
     * agent message): [label] is why it was written, [text] what it says, and
     * [pipeline] the run it tells of, where the cluster said.
     */
    data class SelfNote(
        override val key: String,
        val messageId: String,
        val label: String?,
        val text: String,
        val pipeline: PipelineRunNotice?,
        /** A Gen UI action's result this person's message tells the agent of: drawn as one outcome line in place of its words. */
        val action: GenUiActionResult? = null,
        /** The person's answer to a Gen UI form (`metadata.genUiForm`): "Form answered", its words under it when opened. */
        val formAnswer: Boolean = false,
    ) : ConversationRow

    /**
     * An automaton's name and face over the replies and cards under it
     * ([TranscriptDisplay.AutomatonReplies]), where its words begin after a
     * person's; the screen knows whose they are.
     */
    data class Signature(override val key: String) : ConversationRow

    /** Another agent writing to this one: a collaborator or subtask reporting. */
    data class Collaborator(override val key: String, val senderAgentId: String, val text: String, val blocks: List<MarkdownBlock>) : ConversationRow

    /**
     * A turn that failed, with Retry while it can help and nobody acted on it yet.
     * [kind] is the typed failure's (null from an older daemon), [providerType]
     * its account's family, [pool] whether a routing pool ran out, [createdAt]
     * when the message was written: what analytics may know of it.
     */
    data class Failure(
        override val key: String,
        val messageId: String,
        val reason: FailureReason,
        val retryable: Boolean,
        val resolved: Boolean,
        val kind: String? = null,
        val providerType: String? = null,
        val pool: Boolean = false,
        val createdAt: Long = 0,
        /** What a team's own endpoint was sent and refused (`provider_error`'s `request`): the card's Details. */
        val request: FailureRequest? = null,
        /** The code a provider refused the turn with (`provider_error`'s `code`), for analytics. */
        val providerErrorCode: String? = null,
    ) : ConversationRow

    /**
     * A question the agent asked (iOS 7f6355041 `ChatItem.Ask`): waiting, it
     * is pinned to the transcript's end; answered, it stays in its turn where
     * it was asked, the form as it was filled in.
     */
    data class Ask(
        override val key: String,
        val question: Question,
        val phase: AskPhase,
    ) : ConversationRow

    /**
     * A GenUI form that stopped waiting, in the transcript where the call
     * that raised it is (its `formRef`): one compact line, never the card,
     * which waits in the tray over the composer. [form] is the whole form
     * where the phone has it, for who answered, when and on what.
     */
    data class FormRecord(
        override val key: String,
        val ref: com.slopus.happy.forms.FormRef?,
        val form: com.slopus.happy.forms.FormRequest? = null,
    ) : ConversationRow

    /**
     * A message that couldn't be shown: the computer sent something the
     * protocol doesn't allow, or its rows couldn't be built. [problem] is
     * the short reason, for a bug report; nothing else of it is kept.
     */
    data class Undisplayable(override val key: String, val messageId: String, val problem: String) : ConversationRow

    /**
     * A service message between people (someone joined, someone left): one
     * line of its own, nobody's bubble. [said] is what the phone knows how
     * to say itself, with the person's name now; null, the message's [text].
     */
    data class Service(
        override val key: String,
        val messageId: String,
        val text: String,
        val said: ServiceSaid? = null,
        val createdAt: Long = 0,
    ) : ConversationRow

    /**
     * A call in a channel or DM, at its `call` message ([messageId]), as one
     * card (desktop's HappyCallEntryCard): how it went, who was in it,
     * joining it while it goes on and its [recording] once it ended. [own]:
     * the reader started it. [call] is null until it is read, and for good
     * once it is [gone] (deleted, or never found): then a compact line.
     */
    data class Call(
        override val key: String,
        val messageId: String,
        val callId: String,
        val call: com.slopus.happy.calls.Call?,
        val own: Boolean,
        val recording: com.slopus.happy.calls.RecordingState? = null,
        /** The phone is in it. */
        val joined: Boolean = false,
        val gone: Boolean = false,
    ) : ConversationRow

    /** One line of housekeeping worth showing (a compaction). */
    data class Notice(override val key: String, val kind: NoticeKind) : ConversationRow

    /** One thing a run's configuration changed (desktop's configuration notice), at its record's place. */
    data class Change(override val key: String, val change: ConfigurationChange) : ConversationRow

    /**
     * How a finished turn ended (desktop's `TurnSummary`): "Completed in
     * 12s". [copyText] is its final answer, which a call reads out.
     * [afterStep]: it follows a step of the turn, kept 4 more from it.
     */
    data class TurnEnd(
        override val key: String,
        val turn: String,
        /** `completed`, `steering`, `abort`, `error` or `compaction`. */
        val reason: String,
        val durationMs: Long?,
        /** Its tool calls, every kind. */
        val tools: Int,
        val copyText: String?,
        val afterStep: Boolean = false,
        /** When the run ended (ms); null where it isn't known. */
        val endedAt: Long? = null,
    ) : ConversationRow {
        /** A steered, stopped or failed turn says so. */
        val complete: Boolean get() = reason == "completed" || reason == "compaction"
    }

    /** A finished turn's "View traces" / "Hide traces" control ([TurnFold]), keyed [traceKey]. */
    data class Trace(override val key: String, val turn: String, val open: Boolean, val tools: Int) : ConversationRow

    companion object {
        /** A turn's fold control, open or folded alike. */
        fun traceKey(turn: String) = "$turn:trace"
    }
}

/** The block of its message an agent's words, or the pictures among them, are written in; null for any other row. */
internal val ConversationRow.saidIn: String? get() = when {
    this is ConversationRow.Text -> block
    this is ConversationRow.Media && inWords -> key.substringBefore('/')
    else -> null
}

enum class NoticeKind { Compacting, Compacted, CompactionFailed }

/** A service message the phone says its own way, about the person [userId], by their [name] now. */
@Immutable
sealed interface ServiceSaid {
    val userId: String
    val name: String

    data class Joined(override val userId: String, override val name: String) : ServiceSaid
    data class Left(override val userId: String, override val name: String) : ServiceSaid
}

/** Each message that couldn't be shown, logged once a process: the agent, the message and why, never what it held. */
object UndisplayableLog {
    private val told = java.util.Collections.synchronizedSet(HashSet<String>())

    /** Where the lines go; tests read them here. */
    var write: (String) -> Unit = { line ->
        try {
            android.util.Log.w("Conversation", line)
        } catch (_: RuntimeException) {
            // A JVM test's android.jar has no log.
        }
    }

    fun once(agentId: String, row: ConversationRow.Undisplayable) {
        if (told.add("$agentId/${row.messageId}/${row.problem}")) write("Message ${UndisplayableReport.shown(row.messageId)} of agent ${UndisplayableReport.shown(agentId)} failed to display: ${row.problem}")
    }
}

/** Where a question's answer stands. */
@Immutable
sealed interface AskPhase {
    data object Pending : AskPhase
    /** The answer is on its way. */
    data object Submitting : AskPhase
    /** Refused or lost: why, and the answer may go again. */
    data class Failed(val reason: Problem) : AskPhase
    data object Answered : AskPhase
}

/** What the working line says (desktop's `AgentWorkingStatus`), first match wins. */
enum class Activity { AwaitingAnswer, WaitingForModel, Thinking, PreparingTools, RunningTools, Working, Delegating }

/**
 * Builds rows from messages, keeping each built row while its message is
 * unchanged so Markdown is parsed once per change. Not thread-safe; the
 * conversation calls it from its one lane.
 */
class ConversationRowBuilder(
    /** Lays out a streaming block's words before its row reads them; null where nothing does. */
    private val typesetter: RowTypesetter? = null,
    private val contextFiles: Boolean = false,
    private val now: () -> Long = System::currentTimeMillis,
) {
    /**
     * What Happy references read as now ([com.slopus.happy.references]):
     * a message that names one is built again when it changes; null leaves
     * the tags as written.
     */
    var references: References? = null

    /** Which settings pages the conversation's connection has: a link to any other is its words. Null leaves every link. */
    var hasPage: ((String) -> Boolean)? = null

    /** The reader's user ID, whose mentions are tinted ([markOwnMentions]) once a message settles; null marks none. */
    var self: (() -> String?)? = null

    /** The computer's models, which name what a configuration record changed; null leaves their IDs. */
    var catalog: ModeCatalog? = null

    /** How much of the transcript its rows show; a change needs [forget] of every message. */
    var display: TranscriptDisplay = TranscriptDisplay.Full

    /** Whether the server a locked link names is the conversation's connection: its share and web app links read as its Happy links. Null leaves them web addresses. */
    var here: ((com.slopus.happy.agent.HappyUrl) -> Boolean)? = null

    /** Told the words of each message built that may name references, so their titles and names are read. */
    var named: ((String) -> Unit)? = null

    /** Told the artifacts calls show whose artifact isn't read yet, so each card's preview is read. */
    var shown: ((List<String>) -> Unit)? = null

    /**
     * [names]: the message's words may hold a reference, or it shows an artifact's card, so its rows follow [references];
     * a configuration record's follow [catalog].
     */
    private class Built(
        val message: Message, val streaming: Boolean, val rows: List<ConversationRow>, val references: References?, val names: Boolean, val catalog: ModeCatalog? = null,
        /** What earlier messages had shown by each name its layouts asked for. */
        val asked: Map<String, MediaRef?> = emptyMap(),
        /** What its own calls showed, by name. */
        val shows: Map<String, MediaRef> = emptyMap(),
        /** No more of it comes, though its run goes on. */
        val written: Boolean = false,
        /** What its last block was last seen to hold, as [grow] read it. */
        val pieces: List<MediaLayouts.Piece>? = null,
    )

    /** The media shown by the messages built since [fromStart], by the names a layout may use; the latest wins. */
    private val sources = HashMap<String, MediaRef>()

    /** The conversation's messages are built from its first again. */
    fun fromStart() = sources.clear()

    private val cache = HashMap<String, Built>()

    /** The streaming blocks' live words, by row key; a block keeps its holder for as long as it streams. */
    private val lives = HashMap<String, LiveText>()

    /** [written]: no more of the message comes, so nothing in it is held back as unfinished, [streaming] or not. */
    fun rows(message: Message, agentId: String, parentAgentId: String?, streaming: Boolean, written: Boolean = !streaming): List<ConversationRow> {
        val references = references
        val catalog = catalog.takeIf { message.role == "service" && message.content.any { it is Block.Configuration } }
        cache[message.id]?.let { if (!streaming && !it.streaming && it.message == message && (!it.names || it.references === references) && it.catalog === catalog && it.asked.all { (source, ref) -> sources[source] == ref }) { sources += it.shows; return it.rows } }
        val here = here
        val asked = HashMap<String, MediaRef?>()
        // Rows that can't be built are the message's placeholder, never a broken chat.
        val rows = try {
            build(message, agentId, parentAgentId, streaming, if (streaming) ::live else null, references, hasPage, here, catalog, display, written) { source -> sources[source].also { asked[source] = it } }
                .let { built -> markLinks(built, self?.invoke()) }
                .let { built -> inkOwnBubbles(built, self?.invoke()) }
        } catch (e: Exception) {
            listOf(undisplayable(message.id, "rows: ${e.javaClass.simpleName}"))
        }
        rows.firstOrNull { it is ConversationRow.Undisplayable }?.let { UndisplayableLog.once(agentId, it as ConversationRow.Undisplayable) }
        val cards = message.content.mapNotNull { block -> ((block as? Block.ToolCall)?.presentation as? Presentation.Artifact)?.artifactId }
        val names = cards.isNotEmpty() || message.content.any { it is Block.Text && References.mayHold(it.text) }
        if (names) named?.let { tell -> message.content.forEach { if (it is Block.Text) tell(HappyReferences.linkTags(it.text, here)) } }
        if (references != null) cards.filter { references.artifacts[it] == null }.distinct().takeIf { it.isNotEmpty() }?.let { shown?.invoke(it) }
        // The pictures are read here, on the lane, so the rows find them read on the main thread.
        for (row in rows) when (row) {
            is ConversationRow.User -> row.pictures.forEach(InlinePicture::of)
            is ConversationRow.Picture -> InlinePicture.of(row.image)
            else -> Unit
        }
        if (!streaming) lives.keys.removeAll { it.startsWith(message.id + ":") }
        val shows = HashMap<String, MediaRef>().apply { message.content.forEach { putAll(sourcesOf(it)) } }
        sources += shows
        cache[message.id] = Built(message, streaming, rows, references, names, catalog, asked, shows, written)
        return rows
    }

    /** The reader's own bubbles' mention chips in the bubble's ink ([inkMentions]): a message with no other author, or [me]'s. */
    private fun inkOwnBubbles(rows: List<ConversationRow>, me: String?): List<ConversationRow> = rows.map { row ->
        if (row !is ConversationRow.User || (me != null && row.author != null && row.author != me)) row
        else inkMentions(row.blocks).let { if (it === row.blocks) row else row.copy(blocks = it) }
    }

    private fun markLinks(rows: List<ConversationRow>, me: String?): List<ConversationRow> {
        if (me == null && !contextFiles) return rows
        fun mark(blocks: List<MarkdownBlock>): List<MarkdownBlock> {
            val marked = if (me == null) blocks else markOwnMentions(blocks) { HappyReferences.mentions(it, me) }
            return if (contextFiles) markContextFiles(marked) else marked
        }
        return rows.map { row ->
            when (row) {
                is ConversationRow.Text -> mark(row.blocks).let { if (it === row.blocks) row else row.copy(blocks = it) }
                is ConversationRow.User -> mark(row.blocks).let { if (it === row.blocks) row else row.copy(blocks = it) }
                else -> row
            }
        }
    }

    private fun live(key: String, text: String, markdown: Boolean): LiveText {
        val live = lives.getOrPut(key) {
            val prepare = typesetter?.let { t -> { content: LiveText.Content, md: Boolean -> t.live(key, content, md) } }
            LiveText(text, if (markdown) parseMessageMarkdown(text, hasPage) else emptyList(), now, prepare, hasPage).also { created ->
                // Its first words, too, are laid out before a row reads them.
                prepare?.invoke(created.content.value, markdown)
            }
        }
        live.update(text, markdown)
        return live
    }

    /**
     * [message] grew in its block [index], which streams in a row of its own:
     * the row's [LiveText] takes the words, and the rows as built stand. False
     * when that can't be, because the block has no live row yet (its first
     * words make one) or no longer streams, so the rows must be built again.
     */
    fun grow(message: Message, index: Int): Boolean {
        val built = cache[message.id] ?: return false
        if (!built.streaming) return false
        // Only the last block streams.
        if (index != message.content.lastIndex || message.content.size != built.message.content.size) return false
        val key = "${message.id}:$index"
        var pieces: List<MediaLayouts.Piece>? = null
        when (val block = message.content.getOrNull(index)) {
            is Block.Text -> {
                // Pictures among its words are rows of their own: only the words after the last of them grow.
                // They are what its rows were built with, not what later messages showed since; a name not asked for then needs a build.
                var unasked = false
                val shown = { source: String -> built.shows[source] ?: built.asked[source].also { if (source !in built.asked) unasked = true } }
                val was = built.pieces ?: MediaLayouts.pieces((built.message.content.getOrNull(index) as? Block.Text)?.text ?: return false, !built.written, shown)
                val now = MediaLayouts.pieces(block.text, !built.written, shown)
                if (unasked || now.isEmpty() || now.size != was.size) return false
                val last = now.lastIndex
                val words = now[last] as? MediaLayouts.Piece.Words
                if (words == null || was[last] !is MediaLayouts.Piece.Words) {
                    if (now != was) return false
                } else {
                    for (at in 0 until last) if (now[at] != was[at]) return false
                    val live = lives[if (last == 0) key else "$key/$last"] ?: return false
                    if (built.rows.none { (it as? ConversationRow.Text)?.live === live }) return false
                    live.update(resolved(words.markdown, references, streaming = true, here), true)
                }
                pieces = now
            }
            is Block.Reasoning -> {
                val live = lives[key] ?: return false
                if (built.rows.none { (it as? ConversationRow.Reasoning)?.live === live }) return false
                live.update(block.text.trim().ifEmpty { return false }, false)
            }
            else -> return false
        }
        cache[message.id] = Built(message, true, built.rows, built.references, built.names, built.catalog, built.asked, built.shows, built.written, pieces)
        return true
    }

    fun forget(keep: Set<String>) {
        cache.keys.retainAll(keep)
        lives.keys.retainAll { key -> key.substringBeforeLast(':') in keep }
    }

    companion object {
        /** [live] gives a streaming block's holder ([LiveText]); without one, rows carry their words only. */
        fun build(
            message: Message,
            agentId: String,
            parentAgentId: String?,
            streaming: Boolean,
            live: ((key: String, text: String, markdown: Boolean) -> LiveText)? = null,
            /** Tags read as their names: links in what agents say, words in what the person said; null leaves them as written. */
            references: References? = null,
            /** [ConversationRowBuilder.hasPage]. */
            hasPage: ((String) -> Boolean)? = null,
            /** [ConversationRowBuilder.here]. */
            here: ((com.slopus.happy.agent.HappyUrl) -> Boolean)? = null,
            /** [ConversationRowBuilder.catalog]. */
            catalog: ModeCatalog? = null,
            /** [ConversationRowBuilder.display]. */
            display: TranscriptDisplay = TranscriptDisplay.Full,
            /** No more of the message comes ([ConversationRowBuilder.rows]). */
            written: Boolean = !streaming,
            /** The media an earlier message showed, by its file, for a layout in the words ([MediaLayouts]); null knows none. */
            sourced: ((String) -> MediaRef?)? = null,
        ): List<ConversationRow> {
            val id = message.id
            // An automaton's chat: people's messages, and its agent's replies and cards; nothing else of it.
            if (display == TranscriptDisplay.AutomatonReplies) {
                val sender = message.senderAgentId
                if (message.role == "agent" && (sender == null || sender == agentId)) {
                    return AutomatonTranscript.rows(message, { key, call -> toolRows(key, call, references, agentId) }, hasPage)
                }
                if (message.role != "user" || sender != null) return emptyList()
            }
            message.undisplayable?.let { return listOf(undisplayable(id, it)) }
            if (message.role == "service") {
                failureOf(message)?.let { return listOf(it) }
                // A line for each thing it changed, standing where it was recorded; the first record says nothing.
                message.content.filterIsInstance<Block.Configuration>().firstOrNull()?.let { configuration ->
                    return ConfigurationChanges.of(configuration, catalog).map { ConversationRow.Change("$id:change:${it.field.key}", it) }
                }
                val compaction = message.content.filterIsInstance<Block.Compaction>().firstOrNull() ?: return emptyList()
                val kind = when (compaction.status) {
                    "completed" -> NoticeKind.Compacted
                    "failed" -> NoticeKind.CompactionFailed
                    else -> NoticeKind.Compacting
                }
                return listOf(ConversationRow.Notice("$id:notice", kind))
            }
            if (message.role != "user" && message.role != "agent") return emptyList()
            val sender = message.senderAgentId
            // A Gen UI action's result reads as one line, the same as the copy this phone showed before it came; an unknown outcome, as its words.
            if (message.role == "user") GenUiActionResult.parse(message.genUiAction)?.takeIf { it.mark != null }?.let { action ->
                return listOf(ConversationRow.SelfNote("$id:action", id, null, message.text.trim(), null, action))
            }
            // A form's answer reads as one quiet line; what it said opens under it.
            if (message.role == "user" && message.genUiForm != null) {
                return listOf(ConversationRow.SelfNote("$id:form", id, null, message.text.trim(), null, formAnswer = true))
            }
            if (message.role == "user" && sender != null && sender == agentId) {
                val pipeline = PipelineRunNotice.parse(message.pipelineRun)
                // A run's result is unseen until a turn takes it, and may be withdrawn before: never drawn waiting.
                if (pipeline != null && message.status == "pending") return emptyList()
                val label = message.senderAgentExplanation?.trim()?.takeIf { it.isNotEmpty() }
                return listOf(ConversationRow.SelfNote("$id:self", id, label, plain(message.text.trim(), references), pipeline))
            }
            if (sender != null && sender != agentId && sender != parentAgentId) {
                val text = inboundText(message.text, sender).trim()
                return listOf(ConversationRow.Collaborator("$id:from", sender, plain(text, references), parseMessageMarkdown(resolved(text, references, false, here), hasPage)))
            }
            // The agent that manages this one gives it its work: it reads as the person's lane.
            val fromManager = message.role == "agent" && sender != null && sender != agentId
            if (message.role == "user" || fromManager) {
                // What was forwarded comes first, framed for the agent to read: the row says it from the metadata instead.
                val forwarded = message.forwarded?.takeUnless { fromManager }
                val replyTo = message.replyTo?.takeUnless { fromManager }
                val lead = (if (fromManager) 0 else message.framing).coerceAtMost(message.content.size)
                val said = message.content.drop(lead).filterIsInstance<Block.Text>().joinToString("\n") { it.text }
                    .let { if (fromManager && sender != null) inboundText(it, sender) else it }.trim()
                val pictures = message.content.filterIsInstance<Block.Image>()
                val carried = message.content.mapIndexedNotNull { index, block ->
                    when (block) {
                        is Block.File -> block.ref(id, index)
                        is Block.ImageBlob -> block.ref(id, index)
                        else -> null
                    }
                }
                val own = carried.filter { it.index >= lead }
                val alone = forwarded != null && said.isEmpty() && pictures.isEmpty() && own.isEmpty()
                val written = if (alone) forwarded!!.text.trim() else said
                val files = if (alone) carried else own
                val embeds = forwarded?.let { shownEmbeds("$id:user", it.embeds, references) { picture -> MediaRef(id, picture.index, MediaItem("image", "", ""), attachment = attachmentOf(picture.digest)) } }
                val text = plain(written, references)
                if (text.isEmpty() && pictures.isEmpty() && files.isEmpty() && forwarded == null) return emptyList()
                val delivery = if (message.status == "pending") Delivery.Pending else Delivery.Sent
                // What it names reads as an agent's does (desktop's `messagePlainTextSegments`): a link under its live name.
                val blocks = parseMessageMarkdown(resolved(written, references, false, here), hasPage)
                return listOf(
                    ConversationRow.User(
                        "$id:user", id, text, blocks, pictures, delivery, message.createdAt, author = message.userId, files = files,
                        artifact = if (fromManager) null else artifactCard("$id:user", written, references, here),
                        link = if (fromManager) null else com.slopus.happy.references.HappyReferences.firstLink(written),
                        preview = if (fromManager) null else com.slopus.happy.references.HappyReferences.firstLink(written)?.let(message.linkPreviews::get),
                        embeds = embeds.takeIf { alone },
                        forwardedFrom = forwarded?.from,
                        reply = replyTo?.quote(agentId, references),
                        replyFrom = replyTo?.from,
                        original = if (forwarded == null || alone) null else forwarded.text.trim().let { original ->
                            ConversationRow.Original(plain(original, references), parseMessageMarkdown(resolved(original, references, false, here), hasPage), carried.filter { it.index < lead }, embeds)
                        },
                    ),
                )
            }
            val rows = ArrayList<ConversationRow>()
            val own = HashMap<String, MediaRef>()
            message.content.forEachIndexed { index, block ->
                val key = "$id:$index"
                // Only the block being written streams; one a later block followed is done.
                val growing = live?.takeIf { streaming && index == message.content.lastIndex }
                when (block) {
                    is Block.Text -> {
                        // As written, not trimmed: an indented first line is no layout.
                        val pieces = MediaLayouts.pieces(block.text, growing != null && !written) { source -> own[source] ?: sourced?.invoke(source) }
                        pieces.forEachIndexed { at, piece ->
                            val part = if (at == 0) key else "$key/$at"
                            when (piece) {
                                is MediaLayouts.Piece.Words -> {
                                    val writing = growing?.takeIf { at == pieces.lastIndex }
                                    val shown = resolved(piece.markdown, references, writing != null, here)
                                    val holder = writing?.invoke(part, shown, true)
                                    rows += ConversationRow.Text(part, plain(piece.markdown, references), holder?.content?.value?.blocks ?: parseMessageMarkdown(shown, hasPage), holder)
                                }
                                is MediaLayouts.Piece.Pictures -> rows += ConversationRow.Media("$key/$at", piece.items)
                                is MediaLayouts.Piece.Caption -> rows += ConversationRow.Text(part, piece.text, listOf(MarkdownBlock.Text(piece.spans)))
                            }
                        }
                    }
                    is Block.Reasoning -> block.text.trim().takeIf { it.isNotEmpty() }?.let {
                        rows += ConversationRow.Reasoning(key, it, streaming && index == message.content.lastIndex, growing?.invoke(key, it, false))
                    }
                    is Block.Image -> rows += ConversationRow.Picture(key, block)
                    is Block.ImageBlob -> rows += ConversationRow.Media(key, listOf(block.ref(id, index)))
                    is Block.ToolCall -> {
                        rows += toolRows(key, block, references, agentId)
                        own += sourcesOf(block)
                    }
                    is Block.Compaction, is Block.Configuration, is Block.File, is Block.Unknown -> Unit
                }
            }
            // The first Happy link its words share closes its last words once they are written, as a person's message's does.
            if (!streaming) {
                val last = rows.indexOfLast { it is ConversationRow.Text }
                val link = com.slopus.happy.references.HappyReferences.firstLink(message.text)?.takeUnless { url ->
                    // An artifact the agent posted is its card already.
                    val named = com.slopus.happy.references.HappyReferences.target(url)?.link as? com.slopus.happy.agent.HappyLink.Reference
                    named?.kind == com.slopus.happy.agent.HappyReferenceKind.Artifact && rows.any { it is ConversationRow.Artifact && it.artifactId == named.id }
                }
                if (last >= 0 && link != null) rows[last] = (rows[last] as ConversationRow.Text).copy(link = link, preview = message.linkPreviews[link])
            }
            return rows
        }

        /** The media a call showed, by each name a later layout may use for it. */
        private fun sourcesOf(block: Block): Map<String, MediaRef> {
            val call = block as? Block.ToolCall ?: return emptyMap()
            val items = (call.presentation as? Presentation.Media)?.items ?: return emptyMap()
            val id = call.id ?: return emptyMap()
            return buildMap {
                items.forEachIndexed { index, item ->
                    val source = item.source ?: return@forEachIndexed
                    val ref = MediaRef(id, index, item)
                    put(source.path, ref)
                    put(source.absolutePath, ref)
                }
            }
        }

        private fun toolRows(key: String, call: Block.ToolCall, references: References?, agentId: String): List<ConversationRow> {
            if (call.name == Question.TOOL_NAME && call.id != null) {
                // Answered, as the card the call keeps says, or else its result: it settles here.
                // Otherwise the conversation decides (Conversation.derive).
                val shown = call.presentation as? Presentation.UserInput
                val answered = if (shown != null) {
                    Question(call.id, "answered", Question.asked(call.id, call.arguments, null)?.context, shown.prompts, null, false, shown.answers)
                } else {
                    Question.asked(call.id, call.arguments, call.output)?.takeIf { it.status == "answered" }
                }
                if (answered != null) return listOf(ConversationRow.Ask(askKey(call.id), answered, AskPhase.Answered))
            }
            val skill = if (call.name == Conversation.READ_SKILL) (call.arguments as? JsonObject)?.get("name").str else null
            val tool = ToolUse(
                call.name, call.status, call.presentation, skill, call.id, ToolHint.of(call), ToolSummary.of(call.name, call.arguments),
                DevPreview.of(call, agentId), com.slopus.happy.spaces.SpaceResult.of(call),
                com.slopus.happy.forms.FormWire.ref(call.formRef),
            )
            return when (val p = call.presentation) {
                is Presentation.GenUi -> listOf(
                    ConversationRow.GenUi(
                        key, com.slopus.happy.genui.GenUiMessage.document(p.document, p.pictures.keys), tool, p.pictures,
                        recorded = call.name == com.slopus.happy.genui.GenUiMessage.REQUEST_SECRET && call.id != null,
                        ownerOnly = ((call.arguments as? JsonObject)?.get("changeOwner") as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { !it.isString }?.content == "true",
                        form = com.slopus.happy.genui.GenUiForm.parse(call.form),
                        widget = p.widget,
                    ),
                )
                is Presentation.Media -> if (call.id == null || p.items.isEmpty()) {
                    listOf(ConversationRow.Tool(key, call.id, tool))
                } else {
                    listOf(ConversationRow.Media(key, p.items.mapIndexed { index, item -> MediaRef(call.id, index, item) }, p.columns, tool))
                }
                is Presentation.Artifact -> {
                    // The picture the lists show, where the card shows the latest version.
                    val preview = references?.summaries?.get(p.artifactId)?.takeIf { p.shows == "latest" || p.version == it.latestVersion }
                    listOf(
                        ConversationRow.Tool(key, call.id, tool),
                        ConversationRow.Artifact("$key:artifact", p.artifactId, p.title.orEmpty(), p.artifactType, p.version, p.shows, preview),
                    )
                }
                else -> listOf(ConversationRow.Tool(key, call.id, tool))
            }
        }

        /**
         * [text]'s Markdown with its tags and Happy links (share links among them) by the live names [references]
         * reads, the links still to the addresses written; still [streaming], a tag only partly come is held back.
         */
        internal fun resolved(text: String, references: References?, streaming: Boolean, here: ((com.slopus.happy.agent.HappyUrl) -> Boolean)? = null): String = when {
            references == null -> text
            streaming || References.mayHold(text) -> HappyReferences.markdown(text, references, streaming, here)
            else -> text
        }

        /**
         * The card a person's message closes with for the first artifact on
         * this connection it names ([HappyReferences.firstArtifact], desktop's
         * `messageArtifactLinkPreview`): its live title, its kind and its
         * list's picture. None until the artifact has been read, and none for
         * one deleted, missing or another server's.
         */
        internal fun artifactCard(key: String, text: String, references: References?, here: ((com.slopus.happy.agent.HappyUrl) -> Boolean)?): ConversationRow.Artifact? {
            if (references == null) return null
            val reference = HappyReferences.firstArtifact(text, here) ?: return null
            val read = references.artifacts[reference.id] as? References.Artifact.Active ?: return null
            val version = reference.version ?: read.latestVersion
            val summary = references.summaries[reference.id]?.takeIf { reference.version == null || reference.version == it.latestVersion }
            return ConversationRow.Artifact(
                "$key:artifact", reference.id, read.title.trim(), read.type.ifEmpty { null }, version,
                shows = if (reference.version == null) "latest" else null, preview = summary,
            )
        }

        /** [text] with its tags as words and everything else, links among it, as written: what is copied and read aloud. */
        internal fun plain(text: String, references: References?): String =
            if (references == null || !References.mayHold(text)) text else HappyReferences.plain(text, references)

        /** Message [id]'s placeholder, and why it is one. */
        fun undisplayable(id: String, problem: String) = ConversationRow.Undisplayable("$id:undisplayable", id, problem)

        /** A question's row, one key waiting at the end or settled in its turn, so it moves rather than swaps. */
        fun askKey(questionId: String): String = "ask:$questionId"

        /** What another agent said, without the addressing line the daemon puts ahead of it. */
        fun inboundText(text: String, agentId: String): String {
            val lead = "Message from agent $agentId:"
            return if (text.startsWith(lead)) text.removePrefix(lead).trimStart() else text
        }

        /** An error service message as desktop's failure card has it; null for anything else. */
        fun failureOf(message: Message): ConversationRow.Failure? {
            if (message.role != "service" || (message.failure == null && message.error == null)) return null
            val failure = message.failure
            val written = failure?.let(::reason)
            val text = message.text.trim()
            val reason = written
                ?: text.ifEmpty { null }?.let(FailureReason::Said)
                ?: failure?.get("message").str?.let(FailureReason::Said)
                ?: FailureReason.Unknown
            return ConversationRow.Failure(
                key = "${message.id}:failure",
                messageId = message.id,
                reason = reason,
                retryable = failure?.get("kind").str != "context_too_long",
                resolved = failure?.get("resolution").obj != null,
                kind = failure?.get("kind").str,
                providerType = failure?.get("provider").obj?.get("type").str,
                pool = failure?.get("poolName").str != null,
                createdAt = message.createdAt,
                providerErrorCode = failure?.takeIf { it["kind"].str == "provider_error" }?.get("code").str,
                request = failure?.takeIf { it["kind"].str == "provider_error" }?.let { f ->
                    f["request"].obj?.let { request ->
                        FailureRequest(
                            url = request["url"].str,
                            model = request["model"].str,
                            status = f["status"].num?.toInt() ?: f["status"].str?.toIntOrNull(),
                            code = f["code"].str,
                        )
                    }
                },
            )
        }

        /** Desktop's `conversationFailureMessage` as a case; null where the daemon's words stand. */
        private fun reason(failure: JsonObject): FailureReason? {
            val provider = failure["provider"].obj
            val vendor = provider?.get("vendorName").str
            val label = provider?.get("label").str
            return when (failure["kind"].str) {
                "signin_missing" -> label?.let {
                    val command = failure["command"].str
                    val product = failure["product"].str
                    if (command != null && product != null) FailureReason.SignInMissing(product, command)
                    else FailureReason.CannotAuthenticate(it)
                }
                "usage_limit" -> vendor?.let(FailureReason::UsageLimit)
                "no_account_available" -> failure["poolName"].str?.let(FailureReason::NoAccountAvailable)
                "rate_limited" -> vendor?.let(FailureReason::RateLimited)
                "provider_unavailable" -> vendor?.let(FailureReason::ProviderUnavailable)
                "network" -> vendor?.let(FailureReason::Network)
                "context_too_long" -> failure["modelId"].str?.let(FailureReason::ContextTooLong)
                "provider_disabled" -> label?.let(FailureReason::ProviderDisabled)
                "internal" -> failure["detail"].str?.let(FailureReason::Internal)
                else -> failure["message"].str?.let(FailureReason::Said)
            }
        }
    }
}

/**
 * What was sent to a team's own endpoint that refused a turn (desktop's
 * failure Details): the address, the exact model name, and the endpoint's
 * HTTP status and error code.
 */
data class FailureRequest(val url: String?, val model: String?, val status: Int?, val code: String?)
