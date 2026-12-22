package com.slopus.happy.ui.picker

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentFeedSection
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.JoinedChannel
import com.slopus.happy.messaging.MessageAgent
import com.slopus.happy.messaging.MessagingList
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarSplit
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.messaging.MessagingFixtures

/** A team's chats and sidebar, for the chat picker's tests and shots. */
internal object ChatPickerFixtures {
    const val ME = MessagingFixtures.ME
    const val NOW = MessagingFixtures.NOW
    val people = MessagingFixtures.people + listOf("u-graham" to "Graham Bell", "u-barbara" to "Barbara Liskov").associate { (id, name) -> id to com.slopus.happy.agent.TeamUser(id, name) }

    private fun last(channel: String, author: String, text: String, minutes: Long, edit: (ChannelMessage) -> ChannelMessage = { it }) =
        edit(MessagingFixtures.line(channel, 10, author, text, minutes))

    private fun JoinedChannel.with(last: ChannelMessage?) = copy(lastMessage = last)

    /** `d-group` came from an older server's list: its last message is unknown. */
    val list = MessagingList(
        available = true, loaded = true,
        channels = MessagingFixtures.list.channels.map { chat ->
            when (chat.id) {
                "c-general" -> chat.with(last(chat.id, "u-margaret", "Shipping at five.", 2))
                "c-design" -> chat.with(last(chat.id, ME, "", 60 * 26) { it.copy(attachments = listOf(MessagingFixtures.photo)) })
                "c-random" -> chat.with(last(chat.id, "u-grace", "", 60 * 24 * 40) { it.copy(deleted = true) })
                "c-releases" -> chat.with(last(chat.id, "u-grace", "Three things are left before Thursday.", 60 * 24 * 3) { it.copy(agent = MessageAgent("a", "u-grace")) })
                "d-grace" -> chat.with(last(chat.id, "u-grace", "Can you look at the draft when you have a moment? It is nearly there.", 12))
                else -> chat
            }
        } + MessagingFixtures.joined(MessagingFixtures.channel("c-hidden", "archive-talk")).let { it.copy(membership = it.membership.copy(hidden = true)) },
    )

    private val bot = AgentFeedRow.Conversation("a-happy", "Happy", ConversationKind.Bot, 0, happy = true, botId = "b1", activityAt = NOW - 60_000)
    private val task = AgentFeedRow.Conversation("a-task", "Plan the launch", ConversationKind.Task, 0, taskId = "t1", seed = "t1", activityAt = NOW - 120_000)
    private val automaton = AgentFeedRow.Shared(com.slopus.happy.shares.ShareItem.Automaton("au1"), "Weekly digest", "u-grace", "Grace Hopper", NOW - 300_000, new = false, agentId = "a-digest")
    val feed = AgentFeed(
        loaded = true,
        rows = listOf(AgentFeedRow.Section(AgentFeedSection.Channels)) + list.channels.filter { !it.membership.hidden }.map { AgentFeed.channelRow(it, ME, people) } +
            AgentFeedRow.Section(AgentFeedSection.Bots) + bot + AgentFeedRow.Section(AgentFeedSection.Tasks) + task +
            automaton + AgentFeedRow.Shared(com.slopus.happy.shares.ShareItem.Space("sp1"), "Launch board", "u-grace", "Grace Hopper", NOW - 400_000, new = false) +
            AgentFeedRow.Conversation("a-sub", "Draft the notes", ConversationKind.Subtask, 1),
    )

    /** General pinned beside a bot, and a split of two among the recents. */
    val space = SidebarSpace(
        "s1", "Home",
        widgets = listOf(SidebarWidget("w1", SidebarWidgetKind.List, listOf("nav:activity", "channel:c-general", "bot:b1"))),
        recents = listOf("task:t1", "split:x", "automaton:au1", "space:sp1", "channel:d-group", "channel:c-releases", "channel:c-random"),
        splits = listOf(SidebarSplit("x", "channel:d-grace", "channel:c-design")),
    )

    fun words(context: Context = ApplicationProvider.getApplicationContext()) = ChatPickerWords(context.resources, ME, people)

    fun content(
        kinds: ChatPickerKinds = ChatPickerKinds.Messaging, messaging: MessagingList = list, space: SidebarSpace? = this.space, leftOut: ChatDestination? = null, feed: AgentFeed = this.feed,
        automata: List<com.slopus.happy.shares.AutomatonInfo> = emptyList(),
    ) = chatPickerContent(kinds, feed, messaging, space, people, ME, words(), leftOut, automata = automata)
}
