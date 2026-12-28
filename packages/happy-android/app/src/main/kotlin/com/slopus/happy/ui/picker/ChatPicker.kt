package com.slopus.happy.ui.picker

import android.content.res.Resources
import androidx.compose.runtime.Immutable
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeed
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.HappyAgent
import com.slopus.happy.messaging.MessagingList
import com.slopus.happy.messaging.ServiceMessage
import com.slopus.happy.model.FlatSessionRowData
import com.slopus.happy.model.SessionListInputs
import com.slopus.happy.model.buildFlatSessionRows
import com.slopus.happy.model.buildSessionListViewData
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.ui.connection.AgentSearch
import com.slopus.happy.ui.connection.HomeLayoutBlocks
import com.slopus.happy.ui.connection.homeLayoutSections
import com.slopus.happy.ui.conversation.quoteWords
import com.slopus.happy.ui.messaging.ChannelReferences
import com.slopus.happy.ui.messaging.replyQuote
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/** Where something goes, as the chat picker answers it. */
@Immutable
sealed interface ChatDestination {
    /** A channel or direct message the person is in. */
    data class Channel(val channelId: String) : ChatDestination
    /** Someone on the team they have no direct message with yet: choosing them makes it. */
    data class Person(val userId: String) : ChatDestination
    /** A bot's, a task's or an automaton's conversation. */
    data class Agent(val agentId: String) : ChatDestination
    /** A Happy CLI account's session. */
    data class Session(val sessionId: String) : ChatDestination
}

/** What a chat picker offers. */
enum class ChatPickerKinds(val messaging: Boolean, val agents: Boolean) {
    /** Channels, direct messages and people. */
    Messaging(messaging = true, agents = false),
    /** The bots, tasks and automata of the person's sidebar too. */
    MessagingAndAgents(messaging = true, agents = true),
    /** Those alone, where channels can't take what goes. */
    Agents(messaging = false, agents = true),
}

/** One chat the picker offers: home's own [row] for it (a Happy CLI session's is [session]; neither: a person with no chat yet, [person]), and its last line. */
@Immutable
data class ChatPickerChat(
    val destination: ChatDestination,
    val title: String,
    val row: AgentFeedRow? = null,
    val person: TeamUser? = null,
    val session: FlatSessionRowData? = null,
    /** Its last message in a line; null while it isn't known. */
    val detail: String? = null,
    val at: Long? = null,
)

/** The picker's list before anything is typed: the space's pinned chats, then its recent ones, in the sidebar's order. */
@Immutable
data class ChatPickerOrder(val pinned: List<ChatDestination> = emptyList(), val recent: List<ChatDestination> = emptyList())

/**
 * Everything one picker shows, from the state home already holds: every
 * [chats] it may answer by its destination, the [order] they stand in, and
 * the [people] without a chat. [settled]: what the order is read from is in,
 * so it can be held still.
 */
@Immutable
data class ChatPickerContent(
    val chats: Map<ChatDestination, ChatPickerChat> = emptyMap(),
    val order: ChatPickerOrder = ChatPickerOrder(),
    val people: List<ChatPickerChat> = emptyList(),
    val settled: Boolean = false,
) {
    /** The chats that answer [query], best first (the listed ones before others among equals), then the people. */
    fun found(query: String, order: ChatPickerOrder = this.order): Pair<List<ChatPickerChat>, List<ChatPickerChat>> {
        val listed = (order.pinned + order.recent).toSet()
        val all = listed.mapNotNull(chats::get) + chats.values.filter { it.destination !in listed }.sortedByDescending { it.at ?: 0 }
        val words = query.trim().removePrefix("#").removePrefix("@")
        return AgentSearch.ranked(all, words, secondary = { chat -> chat.session?.let { listOfNotNull(it.projectName, it.workspaceName) }.orEmpty() }) { it.title } to AgentSearch.ranked(people, words) { it.title }
    }
}

/** The words a chat's rows need, in the person's language. */
internal class ChatPickerWords(private val resources: Resources, private val me: String?, private val people: Map<String, TeamUser>, private val references: ChannelReferences? = null, private val agentName: String = HappyAgent.NAME) {
    val someone: String = resources.getString(R.string.messaging_someone)
    val you: String = resources.getString(R.string.messaging_you)
    val untitled: String = resources.getString(R.string.session_new_chat)

    fun name(userId: String): String = people[userId]?.name?.ifBlank { null } ?: someone

    /** A direct message's title, home's own: everyone in it but the reader. */
    fun dm(others: List<TeamUser>): String = others.joinToString(", ") { it.name.ifBlank { someone } }.ifEmpty { you }

    /** "Ann: See you at five", "You: Photo", "Happy: Done", "Ann: Voice call"; a service line as it reads; null for one with nothing to say. */
    fun preview(message: ChannelMessage): String? {
        if (message.deleted) return resources.getString(R.string.messaging_reply_deleted)
        message.service?.let { service ->
            val name = service.userId?.let { people[it]?.name?.ifBlank { null } }
            return when {
                name != null && service.type == ServiceMessage.JOINED -> resources.getString(R.string.messaging_service_joined, name)
                name != null && service.type == ServiceMessage.LEFT -> resources.getString(R.string.messaging_service_left, name)
                else -> message.text.lineSequence().firstOrNull { it.isNotBlank() }?.trim()
            }
        }
        // A call's message is the call, in the reader's words.
        val said = if (message.isCall) resources.getString(R.string.calls_voice_call)
        else quoteWords(replyQuote(message.id, message, ::name, references), resources) ?: return null
        val author = when {
            message.isAgent -> agentName
            message.authorUserId == me -> you
            // The first name alone; one with no spaces is whole.
            else -> name(message.authorUserId).trim().substringBefore(' ')
        }
        val signed = if (message.viaAgent != null) resources.getString(R.string.messaging_name_with_ai, author) else author
        return resources.getString(R.string.chat_picker_preview, signed, said)
    }
}

/** The space's entries with each split standing as its two items, where it stands. */
internal fun SidebarSpace.unsplit(): SidebarSpace {
    if (splits.isEmpty()) return this
    val byKey = splits.associateBy { it.key }
    fun List<String>.apart() = flatMap { byKey[it]?.items ?: listOf(it) }
    return copy(widgets = widgets.map { it.copy(items = it.items.apart()) }, recents = recents.apart(), splits = emptyList())
}

/** The space's entries with each of [folders] standing here as its items, where it stands. */
internal fun SidebarSpace.unfolded(folders: List<com.slopus.happy.sidebar.SidebarFolder>): SidebarSpace {
    val byKey = folders.filter { stands(it.key) }.associateBy { it.key }
    if (byKey.isEmpty()) return this
    fun List<String>.apart() = flatMap { byKey[it]?.items ?: listOf(it) }.distinct()
    return copy(widgets = widgets.map { it.copy(items = it.items.apart()) }, recents = recents.apart())
}

/**
 * What a picker of [kinds] offers. [feed] is home's rows and [space] the
 * sidebar space shown, null where the server lays none out: then the latest
 * chat first.
 * Hidden chats and those only in other spaces are found alone too.
 */
internal fun chatPickerContent(
    kinds: ChatPickerKinds,
    feed: AgentFeed,
    messaging: MessagingList,
    space: SidebarSpace?,
    people: Map<String, TeamUser>,
    me: String?,
    words: ChatPickerWords,
    /** The sidebar's layout has been read, or there is none to wait for. */
    laidOut: Boolean = true,
    /** The automata the person sees; home has only those shared with them, and the others are found by their name. */
    automata: List<com.slopus.happy.shares.AutomatonInfo> = emptyList(),
    /** The subtasks under them too (the share sheet's Send to…), where what another app shares has only the sidebar's own. */
    subtasks: Boolean = false,
    /** The sidebar's tab folders: one standing in [space] is its items, where it stands. */
    folders: List<com.slopus.happy.sidebar.SidebarFolder> = emptyList(),
): ChatPickerContent {
    val chats = LinkedHashMap<ChatDestination, ChatPickerChat>()
    val joined = messaging.channels.filter { it.channel.archivedAt == null }
    for (channel in joined) {
        val row = AgentFeed.channelRow(channel, me, people)
        val title = when (row) {
            is AgentFeedRow.DirectMessage -> words.dm(row.people)
            else -> channel.channel.name.orEmpty()
        }
        val destination = ChatDestination.Channel(channel.id)
        val last = channel.preview
        chats[destination] = ChatPickerChat(destination, title, row, detail = last?.let(words::preview), at = last?.createdAt ?: channel.channel.lastMessageAt)
    }
    // Home's bots and tasks; their subtasks are nested under them and aren't chats of the sidebar's own, but for [subtasks].
    if (kinds.agents) for (row in feed.conversations) if ((row.depth == 0 && (row.botId != null || row.taskId != null)) || (subtasks && row.depth > 0)) {
        val destination = ChatDestination.Agent(row.agentId)
        chats[destination] = ChatPickerChat(destination, row.title ?: words.untitled, row, at = row.activityAt.takeIf { it > 0 })
    }
    // An automaton shared with the person, which opens its conversation; a shared Space is a page, not a chat.
    if (kinds.agents) for (row in feed.rows) if (row is AgentFeedRow.Shared && row.item is com.slopus.happy.shares.ShareItem.Automaton && row.agentId != null) {
        val destination = ChatDestination.Agent(row.agentId)
        if (destination !in chats) chats[destination] = ChatPickerChat(destination, row.title.ifBlank { words.untitled }, row, at = row.at.takeIf { it > 0 })
    }
    if (kinds.agents) for (automaton in automata) if (automaton.agentId != null && !automaton.archived) {
        val destination = ChatDestination.Agent(automaton.agentId)
        if (destination in chats) continue
        val at = automaton.status?.updatedAt
        val row = AgentFeedRow.Shared(com.slopus.happy.shares.ShareItem.Automaton(automaton.id), automaton.name, byUserId = "", byName = null, at = at ?: 0, new = false, agentId = automaton.agentId)
        chats[destination] = ChatPickerChat(destination, automaton.name.ifBlank { words.untitled }, row, at = at)
    }
    val order = if (space == null) {
        val hidden = joined.filter { it.membership.hidden }.mapTo(HashSet<ChatDestination>()) { ChatDestination.Channel(it.id) }
        ChatPickerOrder(recent = chats.values.filter { it.destination !in hidden }.sortedByDescending { it.at ?: 0 }.map { it.destination })
    } else {
        val blocks = HomeLayoutBlocks.of(feed)
        fun destinations(keys: List<String>): List<ChatDestination> = keys.mapNotNull { key ->
            when (val row = blocks.blocks[key]?.firstOrNull()) {
                is AgentFeedRow.Channel -> ChatDestination.Channel(row.channelId)
                is AgentFeedRow.DirectMessage -> ChatDestination.Channel(row.channelId)
                is AgentFeedRow.Conversation -> ChatDestination.Agent(row.agentId)
                is AgentFeedRow.Shared -> row.agentId?.let { ChatDestination.Agent(it) }
                else -> null
            }?.takeIf { it in chats }
        }
        val sections = homeLayoutSections(space.unsplit().unfolded(folders), blocks)
        val pinned = destinations(sections.filter { it.widget != null }.flatMap { it.keys }).distinct()
        ChatPickerOrder(pinned, destinations(sections.filter { it.widget == null }.flatMap { it.keys }).distinct() - pinned.toSet())
    }
    // One other person makes a direct message theirs; a group with them doesn't.
    val met = joined.mapNotNullTo(HashSet()) { channel -> channel.channel.takeIf { it.isDm }?.others(me)?.singleOrNull() }
    val others = people.values.filter { it.id != me && it.id !in met && it.name.isNotBlank() }.sortedBy { it.name.lowercase() }
    return ChatPickerContent(
        chats,
        order,
        if (messaging.available == true) others.map { ChatPickerChat(ChatDestination.Person(it.id), it.name, person = it) } else emptyList(),
        settled = laidOut && (messaging.loaded || messaging.available == false) && (feed.loaded || !kinds.agents),
    )
}

/**
 * What a picker offers on a Happy CLI account: the sessions its home lists
 * outside the archive, which are the ones it sends to (one whose computer is
 * offline gets its messages later), newest activity first, each in home's own
 * row. [untitled] names one nobody has named yet.
 */
internal fun sessionPickerContent(inputs: SessionListInputs, ready: Boolean, untitled: String): ChatPickerContent {
    val rows = buildFlatSessionRows(buildSessionListViewData(inputs), sortByActivity = true)
        .filter { !it.session.archived }
        .sortedByDescending { it.session.lastActivityAt }
    val chats = LinkedHashMap<ChatDestination, ChatPickerChat>()
    for (row in rows) {
        val destination = ChatDestination.Session(row.session.id)
        chats[destination] = ChatPickerChat(destination, row.session.name ?: untitled, session = row, at = row.session.lastActivityAt)
    }
    return ChatPickerContent(chats, ChatPickerOrder(recent = chats.keys.toList()), settled = ready)
}

/** When a chat's last message came, as short as a list has room for: the time today, the weekday this week, then the date. */
internal class ChatTimes(private val locale: Locale, is24Hour: Boolean, private val zone: ZoneId = ZoneId.systemDefault(), pattern: (Locale, String) -> String = android.text.format.DateFormat::getBestDateTimePattern) {
    private fun format(skeleton: String, pattern: (Locale, String) -> String) = DateTimeFormatter.ofPattern(pattern(locale, skeleton), locale)
    private val time = format(if (is24Hour) "Hm" else "hm", pattern)
    private val weekday = format("EEE", pattern)
    private val day = format("MMMd", pattern)
    private val date = format("yMd", pattern)

    fun words(at: Long, now: Long): String {
        val then = Instant.ofEpochMilli(at).atZone(zone)
        val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
        val days = ChronoUnit.DAYS.between(then.toLocalDate(), today)
        return when {
            days <= 0 -> time
            days < 7 -> weekday
            then.year == today.year -> day
            else -> date
        }.format(then)
    }
}
