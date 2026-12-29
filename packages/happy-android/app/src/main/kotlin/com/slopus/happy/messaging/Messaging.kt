package com.slopus.happy.messaging

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import com.slopus.happy.conversation.Reactions
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/*
 * Happy Messaging's wire (happy-cluster `/v0/messaging`): public channels,
 * private channels and direct messages between people, never agents. Every
 * reader is tolerant: an entry missing what it can't do without is left out,
 * anything else takes its default.
 */

enum class ChannelKind { Channel, Dm }

enum class ChannelVisibility(val wire: String) {
    Public("public"), Private("private");

    companion object {
        fun of(value: String?): ChannelVisibility = if (value == "public") Public else Private
    }
}

enum class ChannelRole(val wire: String) {
    Admin("admin"), Member("member");

    companion object {
        fun of(value: String?): ChannelRole = if (value == "admin") Admin else Member
    }
}

/** What a member is told about: every message, those mentioning them, or nothing. */
enum class NotifyLevel(val wire: String) {
    All("all"), Mentions("mentions"), None("none");

    companion object {
        fun of(value: String?): NotifyLevel? = entries.firstOrNull { it.wire == value }
    }
}

/**
 * A channel or a DM. [name] is a channel's (1–80 of `[a-z0-9_-]`), null on a
 * DM, whose people are [dmUserIds] (2–9, the reader among them). [version]
 * goes in `If-Match` as it came.
 */
@Immutable
data class Channel(
    val id: String,
    val kind: ChannelKind,
    val name: String?,
    val topic: String = "",
    val visibility: ChannelVisibility = ChannelVisibility.Private,
    val dmUserIds: List<String>? = null,
    val createdBy: String? = null,
    val createdAt: Long = 0,
    val updatedAt: Long = 0,
    val archivedAt: Long? = null,
    val lastSeq: Long = 0,
    val lastMessageAt: Long? = null,
    val memberCount: Int = 0,
    val version: String? = null,
    val isDefault: Boolean = false,
    /** Absent on servers without channel notification defaults. */
    val defaultNotify: NotifyLevel? = null,
    /** The members' @happy agents working here now (docs/channel-agents.md §3); null where the snapshot didn't say. */
    val agentsWorking: List<AgentWorking>? = null,
    /** Its own icon (`capabilities.entityAvatars`); null for none, a DM's always. */
    val icon: com.slopus.happy.agent.EntityIcon? = null,
    /** The reader may change its name and avatar (`canEdit`, `capabilities.entityCanEdit`); null from an older server. */
    val canEdit: Boolean? = null,
) {
    val isDm: Boolean get() = kind == ChannelKind.Dm
    val isPrivate: Boolean get() = visibility == ChannelVisibility.Private

    /** The people of a DM other than [me]; empty for a channel. */
    fun others(me: String?): List<String> = dmUserIds.orEmpty().filter { it != me }

    companion object {
        fun parse(value: JsonElement?): Channel? {
            val o = value.obj ?: return null
            val id = o["id"].str ?: return null
            val kind = if (o["kind"].str == "dm") ChannelKind.Dm else ChannelKind.Channel
            val name = o["name"].str
            if (kind == ChannelKind.Channel && name == null) return null
            return Channel(
                id = id,
                kind = kind,
                name = name,
                topic = o["topic"].str.orEmpty(),
                visibility = if (kind == ChannelKind.Dm) ChannelVisibility.Private else ChannelVisibility.of(o["visibility"].str),
                dmUserIds = o["dmUserIds"].strings?.sorted(),
                createdBy = o["createdBy"].str,
                createdAt = o["createdAt"].long ?: 0,
                updatedAt = o["updatedAt"].long ?: 0,
                archivedAt = o["archivedAt"].long,
                lastSeq = o["lastSeq"].long ?: 0,
                lastMessageAt = o["lastMessageAt"].long,
                memberCount = (o["memberCount"].long ?: 0).toInt(),
                version = versionOf(o["version"]),
                isDefault = o["isDefault"].bool ?: false,
                defaultNotify = NotifyLevel.of(o["defaultNotify"].str),
                agentsWorking = o["agentsWorking"].arr?.mapNotNull(AgentWorking::parse),
                icon = com.slopus.happy.agent.EntityIcon.of(com.slopus.happy.agent.EntityIcon.channelPath(id), o["avatar"]),
                canEdit = o["canEdit"].bool,
            )
        }
    }
}

/**
 * A member's @happy agent at work on a message here ([replyToId], the one
 * that summoned it), [since] when it started, in epoch ms: the channel says
 * "Happy (for <owner>) is thinking…" while it lasts.
 */
@Immutable
data class AgentWorking(val agentId: String, val ownerUserId: String, val since: Long = 0, val replyToId: String? = null) {
    companion object {
        fun parse(value: JsonElement?): AgentWorking? {
            val o = value.obj ?: return null
            return AgentWorking(o["agentId"].str ?: return null, o["ownerUserId"].str ?: return null, o["since"].long ?: 0, o["replyToId"].str)
        }
    }
}

/** The member's own @happy agent that posted a message ([ChannelMessage.agent]): [agentId] acting for [ownerUserId]. */
@Immutable
data class MessageAgent(
    val agentId: String?,
    val ownerUserId: String,
    /** A bot's or an automaton's name, on what was forwarded from its chat; null for a task, a subtask and @happy. */
    val name: String? = null,
)

/**
 * A person's message their agent wrote and sent as them, because they asked
 * ([ChannelMessage.viaAgent]): it is theirs, and always marked "with AI".
 */
@Immutable
data class ViaAgent(val agentId: String? = null) {
    companion object {
        /** Whatever is there marks the message, an agent this phone can't read included. */
        fun parse(value: JsonElement?): ViaAgent? = value.obj?.let { ViaAgent(it["agentId"].str?.takeIf(String::isNotEmpty)) }
    }
}

/**
 * The conversation and message a forwarded message's original is: IDs alone.
 * What it is called, and whether it opens, is each reader's to find
 * ([com.slopus.happy.references.References.place]): it may be one they can't open.
 */
@Immutable
data class ForwardedOrigin(val type: Type, /** The agent's, or the channel's. */ val id: String, val messageId: String) {
    enum class Type(val wire: String) {
        /** A task's conversation, or one of its subtasks' or helpers'. */
        Task("task"),
        /** Any other agent's: a bot's, an automation's, a member's own. */
        Agent("agent"),
        /** A channel, public or private, or a direct message. */
        Channel("channel");

        val idKey: String get() = if (this == Channel) "channelId" else "agentId"
    }

    /** The agent to read, where it is one's conversation. */
    val agentId: String? get() = id.takeIf { type != Type.Channel }

    companion object {
        /** Null for a kind this phone doesn't know. */
        fun parse(value: JsonElement?): ForwardedOrigin? {
            val o = value.obj ?: return null
            val type = Type.entries.firstOrNull { it.wire == o["type"].str } ?: return null
            return ForwardedOrigin(type, o[type.idKey].str?.takeIf(String::isNotEmpty) ?: return null, o["messageId"].str?.takeIf(String::isNotEmpty) ?: return null)
        }
    }
}

/**
 * Whose words a forwarded message holds, and when they were written: the
 * original's author, as [ChannelMessage.authorUserId] and
 * [ChannelMessage.agent] say it. [channelId] and [messageId] are there only
 * where the original was in a public channel; [origin] says where any is.
 */
@Immutable
data class ForwardedFrom(
    val authorUserId: String, val agent: MessageAgent? = null, val createdAt: Long = 0,
    val channelId: String? = null, val messageId: String? = null,
    /** The original was its author's by their agent ([ChannelMessage.viaAgent]). */
    val viaAgent: ViaAgent? = null,
    /** Where the original is; an older server never says. */
    val origin: ForwardedOrigin? = null,
) {
    companion object {
        fun parse(value: JsonElement?): ForwardedFrom? {
            val o = value.obj ?: return null
            val author = o["authorUserId"].str.orEmpty()
            return ForwardedFrom(
                author, o["agent"].obj?.let { MessageAgent(it["agentId"].str?.takeIf(String::isNotEmpty), it["ownerUserId"].str ?: author, it["name"].str?.takeIf(String::isNotBlank)) },
                o["createdAt"].long ?: 0, o["channelId"].str, o["messageId"].str, ViaAgent.parse(o["viaAgent"]), ForwardedOrigin.parse(o["origin"]),
            )
        }
    }
}

/** One `media/<n>` of a Gen UI embed's document: the messaging file it is, by [digest]. */
@Immutable
data class EmbedMedia(val index: Int, val digest: String, val width: Int? = null, val height: Int? = null)

/**
 * What an agent posted beside its words (docs/channel-agents.md §2): an
 * artifact or a Space to open, or a Gen UI card shown as it is. A kind this
 * phone doesn't know is left out.
 */
@Immutable
sealed interface MessageEmbed {
    /** [version] null: the latest. */
    data class Artifact(val artifactId: String, val version: Int?, val title: String, val artifactKind: String?) : MessageEmbed
    data class Space(val spaceId: String, val title: String) : MessageEmbed
    /** [document] is the compiled render document, as a `gen_ui` tool card's. */
    data class GenUi(val document: JsonObject, val media: List<EmbedMedia>) : MessageEmbed

    companion object {
        fun parse(value: JsonElement?): MessageEmbed? {
            val o = value.obj ?: return null
            return when (o["type"].str) {
                "artifact" -> Artifact(o["artifactId"].str ?: return null, o["version"].long?.toInt(), o["title"].str.orEmpty(), o["artifactKind"].str)
                "space" -> Space(o["spaceId"].str ?: return null, o["title"].str.orEmpty())
                "genui" -> GenUi(
                    o["document"].obj ?: return null,
                    o["media"].arr.orEmpty().mapNotNull { item ->
                        val m = item.obj ?: return@mapNotNull null
                        EmbedMedia(
                            m["index"].long?.toInt()?.takeIf { it >= 0 } ?: return@mapNotNull null, m["digest"].str ?: return@mapNotNull null,
                            m["width"].long?.toInt(), m["height"].long?.toInt(),
                        )
                    },
                )
                else -> null
            }
        }

        fun list(value: JsonElement?): List<MessageEmbed> = value.arr.orEmpty().mapNotNull(::parse)
    }
}

@Immutable
data class ChannelMember(val userId: String, val role: ChannelRole = ChannelRole.Member, val joinedAt: Long = 0) {
    companion object {
        fun parse(value: JsonElement?): ChannelMember? {
            val o = value.obj ?: return null
            return ChannelMember(o["userId"].str ?: return null, ChannelRole.of(o["role"].str), o["joinedAt"].long ?: 0)
        }

        fun list(value: JsonElement?): List<ChannelMember> = value.arr.orEmpty().mapNotNull(::parse)
    }
}

/** The reader's own place in a channel; a DM defaults to every message, a channel to mentions. */
@Immutable
data class Membership(
    val role: ChannelRole = ChannelRole.Member,
    val joinedAt: Long = 0,
    val notify: NotifyLevel = NotifyLevel.Mentions,
    val notifyInherited: Boolean = false,
    /** Taken out of the reader's list until its next message; they are still in it, and it still counts unread. */
    val hidden: Boolean = false,
) {
    internal fun following(channel: Channel): Membership =
        if (!channel.isDm && notifyInherited && channel.defaultNotify != null) copy(notify = channel.defaultNotify) else this

    val isAdmin: Boolean get() = role == ChannelRole.Admin

    companion object {
        fun default(kind: ChannelKind) = Membership(notify = if (kind == ChannelKind.Dm) NotifyLevel.All else NotifyLevel.Mentions)

        fun parse(value: JsonElement?, kind: ChannelKind): Membership? {
            val o = value.obj ?: return null
            return Membership(
                ChannelRole.of(o["role"].str), o["joinedAt"].long ?: 0,
                NotifyLevel.of(o["notify"].str) ?: default(kind).notify,
                kind != ChannelKind.Dm && o["notifyInherited"].bool == true,
                o["hidden"].bool == true,
            )
        }
    }
}

/**
 * Where the reader is in a channel. [unread] and [mentions] count others'
 * active messages after [readSeq], each capped at [CAP] by the server.
 * [markedUnread] is "Mark as unread" on the whole channel, with no seq.
 */
@Immutable
data class ReadState(
    val readSeq: Long = 0,
    val lastSeq: Long = 0,
    val unread: Int = 0,
    val mentions: Int = 0,
    val markedUnread: Boolean = false,
    val updatedAt: Long = 0,
    /** The reader's oldest unread mention here, where the channel opens while it has one; null when none. */
    val firstMentionId: String? = null,
) {
    /** Unread either way: a count, or marked. A count beats the dot. */
    val isUnread: Boolean get() = unread > 0 || markedUnread

    companion object {
        const val CAP = 100

        fun parse(value: JsonElement?): ReadState? {
            val o = value.obj ?: return null
            return ReadState(
                readSeq = o["readSeq"].long ?: 0,
                lastSeq = o["lastSeq"].long ?: 0,
                unread = (o["unread"].long ?: 0).toInt().coerceIn(0, CAP),
                mentions = (o["mentions"].long ?: 0).toInt().coerceIn(0, CAP),
                markedUnread = o["markedUnread"].bool == true,
                updatedAt = o["updatedAt"].long ?: 0,
                firstMentionId = o["firstMentionId"].str,
            )
        }
    }
}

/**
 * A channel the reader is in: it, their membership and where they are in it.
 * [lastMessage] is its newest message where one is known (the joined list's
 * `lastMessage`, then the events'); [preview] while nothing newer than it is.
 */
@Immutable
data class JoinedChannel(val channel: Channel, val membership: Membership, val read: ReadState, val lastMessage: ChannelMessage? = null) {
    val id: String get() = channel.id

    /** What the channel's last line reads: null in an empty channel, and where its newest message isn't known. */
    val preview: ChannelMessage? get() = lastMessage?.takeIf { it.seq >= channel.lastSeq }

    companion object {
        fun parse(value: JsonElement?): JoinedChannel? {
            val o = value.obj ?: return null
            val channel = Channel.parse(o["channel"]) ?: return null
            return JoinedChannel(channel, Membership.parse(o["membership"], channel.kind) ?: Membership.default(channel.kind), ReadState.parse(o["read"]) ?: ReadState(), ChannelMessage.parse(o["lastMessage"])?.forLastLine())
        }
    }
}

/**
 * One message. [mentions] are the user IDs its author picked, never read
 * out of [text]; a deleted one keeps its place with no words. A [service]
 * message is the server's (someone joined, someone left): [authorUserId] is
 * the person it is about, or [ServiceMessage.SYSTEM] for a generic one, and
 * [text] its words for whoever can't say it better.
 */
@Immutable
data class ChannelMessage(
    val id: String,
    val channelId: String,
    val seq: Long,
    val authorUserId: String,
    val text: String,
    val mentions: List<String> = emptyList(),
    val deleted: Boolean = false,
    val createdAt: Long = 0,
    val editedAt: Long? = null,
    val deletedAt: Long? = null,
    val version: String? = null,
    val attachments: List<MessagingFile> = emptyList(),
    val service: ServiceMessage? = null,
    /** Its emoji reactions (happy-cluster's §8); null where the server sent none, as an event's copy. */
    val reactions: Reactions? = null,
    /** Posted by a member's @happy agent (`kind: "agent"`); [authorUserId] is then the member it acts for. */
    val agent: MessageAgent? = null,
    /** The message this one answers; null for none. */
    val replyToId: String? = null,
    /** What it posted beside its words. */
    val embeds: List<MessageEmbed> = emptyList(),
    /** A person's message whose `@happy` woke their own agent. */
    val summonsHappy: Boolean = false,
    /** Its author picked `@channel` ([ChannelMention]): every member but them is mentioned. */
    val mentionsChannel: Boolean = false,
    /** Forwarded here: whose words it holds, a snapshot nobody edits; null for the author's own. */
    val forwardedFrom: ForwardedFrom? = null,
    /** The server's previews of the Happy links its words share, by URL as written (`linkPreviews`, `kind: "happy"`); none on an event's copy. */
    val linkPreviews: Map<String, com.slopus.happy.shares.HappyPreview> = emptyMap(),
    /** Its author's agent wrote it and sent it as them; null for their own. Always marked where it shows. */
    val viaAgent: ViaAgent? = null,
    /** A voice call's place among the messages (`kind: "call"`), posted as [authorUserId] started it; null on every other kind. */
    val call: MessageCall? = null,
) {
    val isService: Boolean get() = service != null
    val isAgent: Boolean get() = agent != null
    val isCall: Boolean get() = call != null

    /** Written by [userId] themselves: neither the server's line nor their agent's. */
    fun writtenBy(userId: String?): Boolean = userId != null && agent == null && service == null && authorUserId == userId

    /** Whether it can be answered and forwarded: a person's or an agent's message that is still there. */
    val isQuotable: Boolean get() = !deleted && !isService && !isCall

    /** Mentions [userId]: by name, or through `@channel`, which leaves out only its author. */
    fun mentioning(userId: String?): Boolean = userId != null && (userId in mentions || mentionsChannel && !writtenBy(userId))

    companion object {
        fun parse(value: JsonElement?): ChannelMessage? {
            val o = value.obj ?: return null
            val author = o["authorUserId"].str ?: return null
            val kind = o["kind"].str
            return ChannelMessage(
                id = o["id"].str ?: return null,
                channelId = o["channelId"].str ?: return null,
                seq = o["seq"].long ?: return null,
                authorUserId = author,
                text = o["text"].str.orEmpty(),
                mentions = o["mentions"].strings.orEmpty(),
                deleted = o["status"].str == "deleted",
                createdAt = o["createdAt"].long ?: 0,
                editedAt = o["editedAt"].long,
                deletedAt = o["deletedAt"].long,
                version = versionOf(o["version"]),
                // All of them: an agent's message forwarded here may hold more than a person may attach ([MAX_MESSAGING_FILES]).
                attachments = o["attachments"].arr.orEmpty().mapNotNull(MessagingFile::parse),
                service = if (kind == "service") ServiceMessage.parse(o["service"]) else null,
                reactions = Reactions.of(o),
                // The owner is the author where the agent object says no other.
                agent = if (kind == "agent") o["agent"].obj.let { MessageAgent(it?.get("agentId").str?.takeIf(String::isNotEmpty), it?.get("ownerUserId").str ?: author) } else null,
                replyToId = o["replyToId"].str,
                embeds = MessageEmbed.list(o["embeds"]),
                summonsHappy = kind != "agent" && kind != "service" && o["summonsHappy"].bool == true,
                mentionsChannel = o["mentionsChannel"].bool == true,
                forwardedFrom = ForwardedFrom.parse(o["forwardedFrom"]),
                linkPreviews = com.slopus.happy.shares.HappyPreview.parseAll(o["linkPreviews"]),
                viaAgent = ViaAgent.parse(o["viaAgent"]),
                call = if (kind == "call") MessageCall.parse(o["call"]) else null,
            )
        }
    }
}

/**
 * What a `call` message holds: only the call it stands for. The call itself
 * (its state, who joined, its recording) is read by its ID and kept live by
 * the `calls.*` events, never from the message, which nobody edits.
 */
@Immutable
data class MessageCall(val callId: String) {
    companion object {
        fun parse(value: JsonElement?): MessageCall? = value.obj?.get("callId").str?.takeIf(String::isNotEmpty)?.let(::MessageCall)
    }
}

/**
 * What a service message is about: its [type] ([JOINED], [LEFT], or one this
 * phone doesn't know, null for a generic one) and the person it names, if
 * any. Only a known type with a known person is said the phone's own way;
 * everything else is the message's text.
 */
@Immutable
data class ServiceMessage(val type: String?, val userId: String?) {
    companion object {
        const val JOINED = "member.joined"
        const val LEFT = "member.left"
        /** The author of a service message about nobody. */
        const val SYSTEM = "system"

        fun parse(value: JsonElement?): ServiceMessage {
            val o = value.obj ?: return ServiceMessage(null, null)
            return ServiceMessage(o["type"].str, o["userId"].str)
        }
    }
}

/** The joined list and the shared event journal's watermark from before it was read. */
data class JoinedChannelsSnapshot(val channels: List<JoinedChannel>, val cursor: String?)

/**
 * A page of messages, oldest first, with where the next pages start (null:
 * none that way). [referenced] are the messages the page's answer that are
 * not in it (`referencedMessages`): what quotes read, never history.
 */
data class MessagePage(val messages: List<ChannelMessage>, val nextBeforeSeq: Long?, val nextAfterSeq: Long?, val referenced: List<ChannelMessage> = emptyList())

/** A message as a write answers it, with the one it answers beside it ([referenced], as [MessagePage.referenced]). */
data class PostedMessage(val message: ChannelMessage, val referenced: List<ChannelMessage> = emptyList())

/** The opaque version as it goes back in `If-Match`, exactly as sent. */
internal fun versionOf(value: JsonElement?): String? = value.str

/** What a channel's name may be: lower case, digits, `-` and `_`, 1–80; anything else is turned into them. */
object ChannelNames {
    const val MAX = 80
    const val TOPIC_MAX = 250

    /** Desktop's normalisation: lower case, spaces to `-`, everything else outside `[a-z0-9_-]` dropped, cut to [MAX]. */
    fun normalize(typed: String): String = typed.lowercase()
        .replace(Regex("\\s+"), "-")
        .filter { it in 'a'..'z' || it in '0'..'9' || it == '-' || it == '_' }
        .take(MAX)

    fun valid(name: String): Boolean = name.isNotEmpty() && name.length <= MAX && name.all { it in 'a'..'z' || it in '0'..'9' || it == '-' || it == '_' }
}

/** What a mention picker offers and a sent message carries: at most this many people. */
const val MAX_MENTIONS = 50

/**
 * A member's @happy agent (docs/channel-agents.md): what its messages are
 * signed where the server hasn't named its Chief of Staff (never translated)
 * and the token that summons it whatever it is called, matched as the server
 * matches it, case aside, on its own.
 */
object HappyAgent {
    /** Until the server's own name for it is known ([com.slopus.happy.ui.messaging.ChannelAgent]). */
    const val NAME = "Happy"
    const val TOKEN = "@happy"
    /** What picks Happy's name colour, the same for every member's agent. */
    const val COLOR_KEY = "happy"
    val SUMMONS = Regex("(?i)(?<![\\p{L}\\p{N}_@.])@happy(?![\\p{L}\\p{N}_])")
}

/**
 * `@channel`, which mentions every member of a channel but its author
 * (health's `capabilities.channelMentions`). The server never reads it out
 * of the text: the composer that wrote it sends `mentionsChannel`.
 */
object ChannelMention {
    const val TOKEN = "@channel"
    val WORD = Regex("(?<![\\p{L}\\p{N}_@.])@channel(?![\\p{L}\\p{N}_])")
}
