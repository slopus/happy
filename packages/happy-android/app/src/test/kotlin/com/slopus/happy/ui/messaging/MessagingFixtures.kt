package com.slopus.happy.ui.messaging

import com.slopus.happy.agent.TeamUser
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.ChannelKind
import com.slopus.happy.messaging.ChannelMember
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelRole
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ChannelVisibility
import com.slopus.happy.messaging.JoinedChannel
import com.slopus.happy.messaging.Membership
import com.slopus.happy.messaging.MessagingList
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.messaging.OutgoingMessage
import com.slopus.happy.messaging.ReadState

/** Happy Messaging as the contract sends it, for the layout tests and shots: Ada reads, Grace and Linus write. */
object MessagingFixtures {
    const val ME = "u-ada"
    const val NOW = 1_755_400_000_000L

    val people = mapOf(
        ME to TeamUser(ME, "Ada Lovelace"),
        "u-grace" to TeamUser("u-grace", "Grace Hopper", role = "Compilers"),
        "u-linus" to TeamUser("u-linus", "Linus Torvalds"),
        "u-margaret" to TeamUser("u-margaret", "Margaret Hamilton"),
    )

    fun channel(id: String, name: String, topic: String = "", private: Boolean = false, lastSeq: Long = 10, members: Int = 4) = Channel(
        id = id, kind = ChannelKind.Channel, name = name, topic = topic,
        visibility = if (private) ChannelVisibility.Private else ChannelVisibility.Public,
        createdBy = ME, createdAt = NOW - 86_400_000, updatedAt = NOW, lastSeq = lastSeq, lastMessageAt = NOW, memberCount = members, version = "3",
    )

    fun dm(id: String, vararg others: String, lastAt: Long = NOW) = Channel(
        id = id, kind = ChannelKind.Dm, name = null, dmUserIds = (others.toList() + ME).sorted(),
        createdAt = NOW - 3_600_000, updatedAt = NOW, lastSeq = 5, lastMessageAt = lastAt, memberCount = others.size + 1, version = "1",
    )

    fun joined(channel: Channel, unread: Int = 0, mentions: Int = 0, marked: Boolean = false, admin: Boolean = false, notify: NotifyLevel? = null) = JoinedChannel(
        channel,
        Membership(if (admin) ChannelRole.Admin else ChannelRole.Member, NOW, notify ?: if (channel.isDm) NotifyLevel.All else NotifyLevel.Mentions),
        ReadState(readSeq = channel.lastSeq - unread, lastSeq = channel.lastSeq, unread = unread, mentions = mentions, markedUnread = marked, updatedAt = NOW),
    )

    val list = MessagingList(
        available = true,
        loaded = true,
        channels = listOf(
            joined(channel("c-general", "general", "Company-wide announcements"), unread = 3),
            joined(channel("c-design", "design", private = true), unread = 150, mentions = 2),
            joined(channel("c-random", "random"), marked = true),
            joined(channel("c-releases", "releases")),
            joined(dm("d-grace", "u-grace"), unread = 1, mentions = 1),
            joined(dm("d-group", "u-grace", "u-linus", "u-margaret", lastAt = NOW - 60_000)),
        ),
    )

    private fun message(seq: Long, author: String, text: String, minutes: Long, mentions: List<String> = emptyList(), edited: Boolean = false, deleted: Boolean = false) = ChannelMessage(
        id = "m$seq", channelId = "c-general", seq = seq, authorUserId = author, text = if (deleted) "" else text, mentions = mentions,
        deleted = deleted, createdAt = NOW - minutes * 60_000, editedAt = if (edited) NOW else null, version = "1",
    )

    val messages = listOf(
        message(1, "u-grace", "Morning! The release branch is cut.", 90),
        message(2, "u-grace", "Tests are green on CI.", 89),
        message(3, ME, "Great, I'll write the notes.", 60),
        message(4, "u-linus", "Can someone look at the flaky upload test?", 30, edited = true),
        message(5, "u-linus", "", 29, deleted = true),
        message(6, "u-grace", "@Ada Lovelace can you take the notes? @Linus Torvalds has the test.", 10, mentions = listOf(ME, "u-linus")),
        message(7, "u-margaret", "Shipping at five.", 2),
    )

    val general = ChannelView(
        joined = joined(channel("c-general", "general", "Company-wide announcements", lastSeq = 7), unread = 2, mentions = 1),
        messages = messages,
        pending = listOf(OutgoingMessage("o1", "mu1", "On it!", emptyList(), NOW)),
        members = people.keys.map { ChannelMember(it, if (it == ME) ChannelRole.Admin else ChannelRole.Member, NOW) },
        loaded = true,
        hasOlder = false,
        dividerSeq = 6,
    )

    val groupDm = ChannelView(
        joined = joined(dm("d-group", "u-grace", "u-linus")),
        messages = listOf(message(1, "u-grace", "Lunch?", 5).copy(channelId = "d-group")),
        members = listOf(ME, "u-grace", "u-linus").map { ChannelMember(it, ChannelRole.Member, NOW) },
        loaded = true,
    )

    /** A DM with one other person. */
    val direct = ChannelView(
        joined = joined(dm("d-grace", "u-grace")),
        messages = listOf(
            message(1, "u-grace", "Lunch?", 5).copy(channelId = "d-grace"),
            message(2, "u-grace", "The usual place.", 4).copy(channelId = "d-grace"),
            message(3, ME, "Give me ten minutes.", 2).copy(channelId = "d-grace"),
        ),
        members = listOf(ME, "u-grace").map { ChannelMember(it, ChannelRole.Member, NOW) },
        loaded = true,
    )
}
