package com.slopus.happy.ui.connection

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.MemberActivity
import com.slopus.happy.agent.MemberActivitySource
import com.slopus.happy.agent.TeamMembers
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.Segment
import com.slopus.happy.ui.components.SegmentedTabs
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import java.text.NumberFormat
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.time.format.TextStyle
import java.time.temporal.TemporalAdjusters

object TeamActivityTags {
    const val PAGE = "teamActivity.page"
    const val STATS = "teamActivity.stats"
    const val PEOPLE = "teamActivity.people"
    const val METRIC = "teamActivity.metric"
    const val EMPTY = "teamActivity.empty"
    fun person(id: String?) = "teamActivity.person.${id ?: "everyone"}"
    fun month(first: LocalDate) = "teamActivity.month.$first"
    fun day(date: LocalDate) = "teamActivity.day.$date"
}

/** The calendar's squares: 4 apart, 6 round; the link colour at desktop's grid's shades. */
object TeamActivitySpec {
    val gap = 4.dp
    val radius = 6.dp
    val padding = 16.dp
    val weekday = happyTextStyle(fontSize = 11, lineHeight = 16)
    val date = happyTextStyle(fontSize = 12, lineHeight = 16)
    val chip = happyTextStyle(fontSize = 14, lineHeight = 20, weight = FontWeight.Medium)
}

/** One person's activity, named as Members names them. */
@Immutable
data class TeamActivityMember(val activity: MemberActivity, val name: String)

@Immutable
sealed interface TeamActivityState {
    data object Loading : TeamActivityState
    data object Failed : TeamActivityState

    /** [team]: [members] is everyone with activity, and the people filter shows; else it is the reader alone. */
    @Immutable
    data class Ready(val members: List<TeamActivityMember>, val team: Boolean) : TeamActivityState
}

/** What the calendar counts. */
enum class TeamActivityMetric { Messages, Tokens }

/**
 * Usage on a Happy Cloud server that keeps member activity: read now and
 * every ten seconds while open (desktop's), each person named from the
 * server's members, read once.
 */
@Composable
internal fun TeamActivityPage(session: AgentSession, source: MemberActivitySource, nav: NavHostController) {
    var state by remember { mutableStateOf<TeamActivityState>(TeamActivityState.Loading) }
    val permissions by session.permissions.collectAsStateWithLifecycle()
    var today by remember { mutableStateOf(LocalDate.now()) }
    LaunchedEffect(session) {
        val names = try {
            TeamMembers.read(session.client).members.mapNotNull { member -> member.userId?.let { id -> member.name?.takeIf { it.isNotBlank() }?.let { id to it } } }.toMap()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            emptyMap()
        }
        while (true) {
            val zone = ZoneId.systemDefault()
            val read = source.read(zone)
            today = LocalDate.now(zone)
            // A failed read keeps what was read before.
            state = when {
                read != null -> TeamActivityState.Ready(
                    read.map { TeamActivityMember(it, names[it.userId] ?: it.userId) },
                    team = permissions.allows(USAGE_VIEW_SERVER) || read.size > 1,
                )
                state is TeamActivityState.Ready -> state
                else -> TeamActivityState.Failed
            }
            delay(REFRESH_MILLIS)
        }
    }
    TeamActivityScreen(state, onBack = { nav.popBackStack() }, today = today)
}

/** Seeing everyone's activity on Usage (happy-cluster `usage.view_server`). */
private const val USAGE_VIEW_SERVER = "usage.view_server"
private const val REFRESH_MILLIS = 10_000L

/**
 * Settings › Usage on Happy Cloud, desktop's HappyAgentTeamActivitySettings
 * made simple for a phone: the people (to whoever may see everyone's), what
 * is counted, four numbers for today and this week, then last month and this
 * one as calendars, a square a day shaded by the quartiles of the days shown,
 * today ringed and the days to come only outlined. A tapped day says what it
 * came to under its month.
 */
@Composable
fun TeamActivityScreen(state: TeamActivityState, onBack: () -> Unit, today: LocalDate = LocalDate.now()) {
    AgentPage(stringResource(R.string.usage_title), onBack, Modifier.testTag(TeamActivityTags.PAGE)) {
        when (state) {
            TeamActivityState.Loading -> ItemGroup { Item(stringResource(R.string.common_loading), loading = true) }
            TeamActivityState.Failed -> ItemGroup { Item(stringResource(R.string.team_activity_failed), showChevron = false) }
            is TeamActivityState.Ready -> TeamActivityContent(state, today)
        }
    }
}

@Composable
private fun TeamActivityContent(state: TeamActivityState.Ready, today: LocalDate) {
    val locale = LocalConfiguration.current.locales[0]
    var selectedId by rememberSaveable { mutableStateOf<String?>(null) }
    var metric by rememberSaveable { mutableStateOf(TeamActivityMetric.Messages) }
    var picked by rememberSaveable { mutableStateOf<String?>(null) }
    val members = state.members
    if (members.none { m -> m.activity.daily.any { it.counts.messages > 0 || it.counts.tokens > 0 } }) {
        ItemGroup(Modifier.testTag(TeamActivityTags.EMPTY)) {
            Item(stringResource(R.string.team_activity_empty_title), subtitle = stringResource(R.string.team_activity_empty_detail), subtitleLines = 3, showChevron = false)
        }
        return
    }
    val selected = if (!state.team) members.first() else members.firstOrNull { it.activity.userId == selectedId }
    val shown = selected?.let(::listOf) ?: members
    val values = remember(shown, metric) {
        val sums = HashMap<LocalDate, Long>()
        for (member in shown) for (day in member.activity.daily) {
            sums[day.date] = (sums[day.date] ?: 0L) + if (metric == TeamActivityMetric.Messages) day.counts.messages else day.counts.tokens
        }
        sums
    }
    fun value(date: LocalDate) = values[date] ?: 0L
    val numbers = NumberFormat.getIntegerInstance(locale)
    fun format(amount: Long) = if (metric == TeamActivityMetric.Tokens) usageTokens(amount, locale) else numbers.format(amount)
    val thisMonth = today.withDayOfMonth(1)
    val lastMonth = thisMonth.minusMonths(1)
    val monday = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
    val monthSoFar = generateSequence(thisMonth) { it.plusDays(1) }.takeWhile { !it.isAfter(today) }.toList()
    val level = remember(values, today) { levels(generateSequence(lastMonth) { it.plusDays(1) }.takeWhile { !it.isAfter(today) }.map { values[it] ?: 0L }.toList()) }

    if (state.team) {
        Row(
            Modifier
                .fillMaxWidth()
                .contentMaxWidth(LocalWindowLayout.current)
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = TeamActivitySpec.padding, vertical = 8.dp)
                .testTag(TeamActivityTags.PEOPLE),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Chip(stringResource(R.string.team_activity_everyone), selected == null, TeamActivityTags.person(null)) { selectedId = null }
            for (member in members) {
                Chip(member.name, member.activity.userId == selected?.activity?.userId, TeamActivityTags.person(member.activity.userId)) { selectedId = member.activity.userId }
            }
        }
    }
    Box(Modifier.fillMaxWidth().contentMaxWidth(LocalWindowLayout.current).padding(horizontal = TeamActivitySpec.padding, vertical = 4.dp)) {
        SegmentedTabs(
            listOf(
                Segment(stringResource(R.string.team_activity_messages), "${TeamActivityTags.METRIC}.messages"),
                Segment(stringResource(R.string.usage_tokens), "${TeamActivityTags.METRIC}.tokens"),
            ),
            selected = metric.ordinal,
            onPick = { metric = TeamActivityMetric.entries[it] },
            modifier = Modifier.testTag(TeamActivityTags.METRIC),
        )
    }
    ItemGroup(Modifier.testTag(TeamActivityTags.STATS)) {
        Item(stringResource(R.string.usage_today), detail = format(value(today)), showChevron = false)
        Item(stringResource(R.string.team_activity_this_week), detail = format(generateSequence(monday) { it.plusDays(1) }.takeWhile { !it.isAfter(today) }.sumOf { value(it) }), showChevron = false)
        Item(
            stringResource(R.string.team_activity_active_days),
            detail = stringResource(R.string.team_activity_of, numbers.format(monthSoFar.count { value(it) > 0 }), numbers.format(monthSoFar.size)),
            showChevron = false,
        )
        if (selected != null) {
            val last = selected.activity.lastActiveAt?.let { java.time.Instant.ofEpochMilli(it).atZone(ZoneId.systemDefault()).toLocalDate() }
            Item(
                stringResource(R.string.member_profile_last_active),
                detail = when (last) {
                    null -> "—"
                    today -> stringResource(R.string.session_history_today)
                    today.minusDays(1) -> stringResource(R.string.session_history_yesterday)
                    else -> last.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale))
                },
                showChevron = false,
            )
        } else {
            val active = members.count { m -> m.activity.daily.any { !it.date.isBefore(monday) && (if (metric == TeamActivityMetric.Messages) it.counts.messages else it.counts.tokens) > 0 } }
            Item(
                stringResource(R.string.team_activity_active_this_week),
                detail = stringResource(R.string.team_activity_of, numbers.format(active), numbers.format(members.size)),
                showChevron = false,
            )
        }
    }
    val pickedDate = picked?.let(LocalDate::parse)
    val metricName = stringResource(if (metric == TeamActivityMetric.Messages) R.string.team_activity_messages else R.string.usage_tokens)
    for (first in listOf(lastMonth, thisMonth)) {
        val dayText = pickedDate?.takeIf { it.year == first.year && it.month == first.month }?.let { date ->
            stringResource(R.string.team_activity_day, date.format(DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, "EEEMMMd"), locale)), metricName, format(value(date)))
        }
        ItemGroup(
            Modifier.testTag(TeamActivityTags.month(first)),
            title = first.month.getDisplayName(TextStyle.FULL_STANDALONE, locale),
            footer = dayText,
        ) {
            Month(first, today, pickedDate, level, ::value) { date -> picked = if (picked == date.toString()) null else date.toString() }
        }
    }
    Spacer(Modifier.height(8.dp))
}

/** One month as a calendar: a row a week from Monday, a square a day, blank before its first. */
@Composable
private fun Month(first: LocalDate, today: LocalDate, picked: LocalDate?, level: (Long) -> Int, value: (LocalDate) -> Long, onPick: (LocalDate) -> Unit) {
    val colors = HappyTheme.colors
    val locale = LocalConfiguration.current.locales[0]
    val shades = floatArrayOf(0.25f, 0.45f, 0.70f, 1f).map { colors.textLink.copy(alpha = it) }
    val lead = first.dayOfWeek.value - 1
    val days = first.lengthOfMonth()
    val weeks = (lead + days + 6) / 7
    Column(Modifier.fillMaxWidth().padding(TeamActivitySpec.padding), verticalArrangement = Arrangement.spacedBy(TeamActivitySpec.gap)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(TeamActivitySpec.gap)) {
            for (weekday in DayOfWeek.entries) {
                Text(weekday.getDisplayName(TextStyle.NARROW, locale), style = TeamActivitySpec.weekday, color = colors.textSecondary, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
            }
        }
        for (week in 0 until weeks) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(TeamActivitySpec.gap)) {
                for (column in 0 until 7) {
                    val index = week * 7 + column - lead
                    if (index < 0 || index >= days) {
                        Spacer(Modifier.weight(1f).aspectRatio(1f))
                        continue
                    }
                    val date = first.plusDays(index.toLong())
                    val future = date.isAfter(today)
                    val amount = if (future) 0L else value(date)
                    val shade = level(amount)
                    val shape = RoundedCornerShape(TeamActivitySpec.radius)
                    Box(
                        Modifier
                            .weight(1f)
                            .aspectRatio(1f)
                            .clip(shape)
                            .background(if (future) colors.surface else if (shade == 0) colors.surfaceSelected else shades[shade - 1])
                            .then(
                                when {
                                    date == picked -> Modifier.border(2.dp, colors.text, shape)
                                    date == today -> Modifier.border(2.dp, colors.textLink, shape)
                                    future -> Modifier.border(hairline(), colors.divider, shape)
                                    else -> Modifier
                                },
                            )
                            .clickable(enabled = !future, role = Role.Button) { onPick(date) }
                            .semantics {
                                contentDescription = date.toString()
                                selected = date == picked
                            }
                            .testTag(TeamActivityTags.day(date)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            date.dayOfMonth.toString(),
                            style = TeamActivitySpec.date,
                            color = if (shade >= 3) androidx.compose.ui.graphics.Color.White else if (future) colors.textSecondary else colors.text,
                        )
                    }
                }
            }
        }
    }
}

/** A toggle in the people row. */
@Composable
private fun Chip(label: String, selected: Boolean, tag: String, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(50)
    Box(
        Modifier
            .clip(shape)
            .background(if (selected) colors.textLink else colors.surface)
            .border(hairline(), if (selected) colors.textLink else colors.divider, shape)
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { this.selected = selected }
            .padding(horizontal = 14.dp, vertical = 6.dp)
            .testTag(tag),
    ) {
        Text(label, style = TeamActivitySpec.chip, color = if (selected) androidx.compose.ui.graphics.Color.White else colors.text, maxLines = 1)
    }
}

/** Five shades: none, then the quartiles of the days with anything, so one big day doesn't wash out the rest. */
internal fun levels(values: List<Long>): (Long) -> Int {
    val used = values.filter { it > 0 }.sorted()
    if (used.isEmpty()) return { 0 }
    fun at(share: Double) = used[minOf(used.size - 1, (share * used.size).toInt())]
    val cuts = longArrayOf(at(0.25), at(0.5), at(0.75))
    return { amount ->
        when {
            amount <= 0 -> 0
            amount <= cuts[0] -> 1
            amount <= cuts[1] -> 2
            amount <= cuts[2] -> 3
            else -> 4
        }
    }
}
