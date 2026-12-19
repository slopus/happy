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
            )
        }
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

/** A channel the reader is in: it, their membership and where they are in it. */
@Immutable
data class JoinedChannel(val channel: Channel, val membership: Membership, val read: ReadState) {
    val id: String get() = channel.id

    companion object {
        fun parse(value: JsonElement?): JoinedChannel? {
            val o = value.obj ?: return null
            val channel = Channel.parse(o["channel"]) ?: return null
            return JoinedChannel(channel, Membership.parse(o["membership"], channel.kind) ?: Membership.default(channel.kind), ReadState.parse(o["read"]) ?: ReadState())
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
) {
    val isService: Boolean get() = service != null

    companion object {
        fun parse(value: JsonElement?): ChannelMessage? {
            val o = value.obj ?: return null
            return ChannelMessage(
                id = o["id"].str ?: return null,
                channelId = o["channelId"].str ?: return null,
                seq = o["seq"].long ?: return null,
                authorUserId = o["authorUserId"].str ?: return null,
                text = o["text"].str.orEmpty(),
                mentions = o["mentions"].strings.orEmpty(),
                deleted = o["status"].str == "deleted",
                createdAt = o["createdAt"].long ?: 0,
                editedAt = o["editedAt"].long,
                deletedAt = o["deletedAt"].long,
                version = versionOf(o["version"]),
                attachments = o["attachments"].arr.orEmpty().mapNotNull(MessagingFile::parse).take(MAX_MESSAGING_FILES),
                service = if (o["kind"].str == "service") ServiceMessage.parse(o["service"]) else null,
                reactions = Reactions.of(o),
            )
        }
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

/** A page of messages, oldest first, with where the next pages start (null: none that way). */
data class MessagePage(val messages: List<ChannelMessage>, val nextBeforeSeq: Long?, val nextAfterSeq: Long?)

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
