package com.slopus.happy.ui.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import com.slopus.happy.conversation.ConversationRow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

object SeparatorTags {
    const val DAY = "chat.day"
    const val DAY_PILL = "chat.day.pill"
    const val UNREAD = "channel.divider"
    const val UNREAD_PILL = "channel.divider.pill"
    const val STICKY = "chat.day.sticky"
}

/**
 * What stands between messages between people (a channel, a DM): a day's
 * pill where its messages begin, and the unread pill before the first
 * unread. Spec, the desktop's and iOS's too:
 *
 * - **The pill.** 24 high, fully rounded, its words 12/16 semibold on one
 *   line, 10 either side. White at 80% in the light theme, black at 40%
 *   in the dark, over the wallpaper. Centred in its row.
 * - **Its row.** 48: 16 over the pill and 8 under, which with the 8 over
 *   the run that follows is 16 around it. A day's pill that the unread
 *   pill follows has nothing under: that one's 16 are between them.
 * - **A day** reads "Today", "Yesterday", the weekday within the last
 *   week, else the month and day, with the year when it isn't this one.
 * - **Unread** reads "Unread messages" in the accent blue (#006EE6;
 *   #6CB4FF in the dark). No line across the page.
 * - **Sticky.** The day at the top of the page stays 8 under the bar while
 *   its messages scroll; the next day's pill pushes it out ([StickyDay]).
 */
object SeparatorSpec {
    val height = 24.dp
    val paddingHorizontal = 10.dp
    val text = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold)
    val above = 16.dp
    val under = 8.dp
    /** Under the bar, and between the sticky day and the pill pushing it. */
    val stickyGap = 8.dp
    val fillLight = Color(0xCCFFFFFF)
    val fillDark = Color(0x66000000)
    val unreadLight = Color(0xFF006EE6)
    val unreadDark = Color(0xFF6CB4FF)

    fun fill(dark: Boolean): Color = if (dark) fillDark else fillLight
    fun unread(dark: Boolean): Color = if (dark) unreadDark else unreadLight
}

/** The moment "today" is told from; a test or a shot sets its own. */
val LocalNow = staticCompositionLocalOf<() -> Long> { { System.currentTimeMillis() } }

object DayLabels {
    fun epochDay(millis: Long, zone: ZoneId = ZoneId.systemDefault()): Long = Instant.ofEpochMilli(millis).atZone(zone).toLocalDate().toEpochDay()

    /** [day] as its pill says it ([SeparatorSpec]), told from [today]. */
    fun label(day: LocalDate, today: LocalDate, locale: Locale, todayWord: String, yesterdayWord: String): String {
        val ago = today.toEpochDay() - day.toEpochDay()
        return when {
            ago == 0L -> todayWord
            ago == 1L -> yesterdayWord
            ago in 2..6 -> day.dayOfWeek.getDisplayName(TextStyle.FULL, locale)
            else -> {
                val skeleton = if (day.year == today.year) "MMMMd" else "yMMMMd"
                DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton), locale).format(day)
            }
        }
    }
}

/** The day [epochDay] as its pill reads here and now. */
@Composable
internal fun dayLabel(epochDay: Long): String {
    val locale = LocalConfiguration.current.locales[0]
    val today = LocalDate.ofEpochDay(DayLabels.epochDay(LocalNow.current()))
    return DayLabels.label(LocalDate.ofEpochDay(epochDay), today, locale, stringResource(R.string.session_history_today), stringResource(R.string.session_history_yesterday))
}

/**
 * The day whose own pill is over the sticky one's place and so is drawn
 * by it instead ([StickyDay]); null where no day sticks.
 */
val LocalStuckDay = staticCompositionLocalOf<State<Long?>?> { null }

/** Where the sticky day is: [day] at [y] from the list's top; [stuck], its own pill in the list is hidden under it. */
internal data class Sticky(val day: Long, val y: Int, val stuck: Boolean)

/** What sticks for [rows] (newest first, as the list holds them) and where ([StickyDay]). */
@Stable
class StickyDays internal constructor() {
    internal var source by mutableStateOf<State<Sticky?>?>(null)
    val stuck: State<Long?> = derivedStateOf { source?.value?.takeIf { it.stuck }?.day }
}

@Composable
fun rememberStickyDays(): StickyDays = remember { StickyDays() }

/**
 * The day at the top of the page, [gap] under [bar] while its messages
 * scroll ([SeparatorSpec]): the day of the row at that line, drawn there
 * once its own pill has scrolled up to it (which is then not drawn: one
 * pill, no jump), and pushed up and out by the next day's pill as that one
 * comes within [SeparatorSpec.stickyGap] of it. Read from the list as it
 * scrolls; fills the list's own box, and rides the keyboard with it.
 */
@Composable
fun StickyDay(days: StickyDays, rows: List<ConversationRow>, listState: LazyListState, bar: Dp, keyboard: KeyboardLift, modifier: Modifier = Modifier) {
    val density = LocalDensity.current
    // Each row's day: the nearest day's pill at or before it.
    val dayOf = remember(rows) {
        val out = arrayOfNulls<Long>(rows.size)
        var day: Long? = null
        for (index in rows.indices.reversed()) {
            (rows[index] as? ConversationRow.Day)?.let { day = it.epochDay }
            out[index] = day
        }
        out
    }
    val sticky = remember(dayOf, listState, bar, keyboard, density) {
        val rest = with(density) { (bar + SeparatorSpec.stickyGap).roundToPx() }
        val above = with(density) { SeparatorSpec.above.roundToPx() }
        val reach = with(density) { (SeparatorSpec.height + SeparatorSpec.stickyGap).roundToPx() }
        derivedStateOf {
            val info = listState.layoutInfo
            val pin = rest + keyboard.rest
            val foot = info.viewportSize.height - info.beforeContentPadding
            var day: Long? = null
            var next = Int.MAX_VALUE
            for (item in info.visibleItemsInfo) {
                if (item.index >= rows.size) continue
                // Newest first from the foot: an item's offset is how far its own foot is over the content's.
                val top = foot - item.offset - item.size
                val pill = if (rows[item.index] is ConversationRow.Day) top + above else null
                if (pill != null && pill > pin) next = minOf(next, pill)
                if (top <= pin && pin < top + item.size) {
                    // Over its pill the row is still the day before's.
                    day = if (pill != null && pill > pin) dayOf.getOrNull(item.index + 1) else dayOf[item.index]
                }
            }
            // Its own pill, still on the screen over the line, is the one drawn here.
            val shown = day
            val stuck = shown != null && info.visibleItemsInfo.any { it.index < rows.size && (rows[it.index] as? ConversationRow.Day)?.epochDay == shown && foot - it.offset - it.size + above <= pin }
            shown?.let { Sticky(it, minOf(pin, next - reach), stuck) }
        }
    }
    SideEffect { days.source = sticky }
    val shown = sticky.value ?: return
    Box(modifier.fillMaxSize().aboveKeyboard(keyboard)) {
        SeparatorPill(
            dayLabel(shown.day), HappyTheme.colors.textSecondary,
            Modifier.align(Alignment.TopCenter).offset { IntOffset(0, sticky.value?.y ?: 0) }.testTag(SeparatorTags.STICKY),
        )
    }
}

/** The pill alone ([SeparatorSpec]). */
@Composable
internal fun SeparatorPill(text: String, ink: Color, modifier: Modifier = Modifier) {
    Box(
        modifier
            .height(SeparatorSpec.height)
            .clip(CircleShape)
            .background(SeparatorSpec.fill(HappyTheme.colors.dark))
            .padding(horizontal = SeparatorSpec.paddingHorizontal),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, style = SeparatorSpec.text, color = ink, maxLines = 1)
    }
}

/** A separator's row: its pill centred, [SeparatorSpec.above] over it and [under] under. */
@Composable
internal fun SeparatorRow(text: String, ink: Color, rowTag: String, pillTag: String, modifier: Modifier = Modifier, under: Dp = SeparatorSpec.under, pill: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().padding(top = SeparatorSpec.above, bottom = under).testTag(rowTag), contentAlignment = Alignment.Center) {
        SeparatorPill(text, ink, Modifier.testTag(pillTag).then(pill))
    }
}
