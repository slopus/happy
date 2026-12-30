package com.slopus.happy.ui.messaging

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.calls.CallOutcome
import com.slopus.happy.calls.CallPlayback
import com.slopus.happy.calls.CallStatus
import com.slopus.happy.calls.RecordingState
import com.slopus.happy.calls.RecordingStatus
import com.slopus.happy.calls.outcome
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object ChannelCallCardTags {
    fun card(callId: String) = "channel.callCard.$callId"
    /** A call not read yet, or gone: its compact line. */
    fun line(callId: String) = "channel.callLine.$callId"
    const val PLAY = "channel.callCard.play"
    const val JOIN = "channel.callCard.join"
    const val PROGRESS = "channel.callCard.progress"
}

/** The card (desktop's HappyCallCard): one column with the transcript's runs. */
object ChannelCallCardSpec {
    val marginHorizontal = 16.dp
    val marginVertical = 8.dp
    val maxWidth = 320.dp
    val radius = 16.dp
    val padding = 12.dp
    val glyph = 36.dp
    val glyphIcon = 18.dp
    val linePaddingVertical = 8.dp
    val lineIcon = 16.dp
    val face = 24.dp
    val play = 32.dp
    val track = 4.dp
    val title = happyTextStyle(fontSize = 15, lineHeight = 20)
    val meta = happyTextStyle(fontSize = 13, lineHeight = 18)
    val live = Color(0xFF34C759)
    val failed = Color(0xFFFF3B30)
}

/** What a channel's call cards do and know, given by the page that holds them. */
@Immutable
class ChannelCallCards(
    val people: Map<String, TeamUser> = emptyMap(),
    val playback: CallPlayback? = null,
    val playbackFailed: String? = null,
    val onPlay: (callId: String) -> Unit = {},
    val onPause: () -> Unit = {},
    /** Null where the phone can't join (calls aren't offered). */
    val onJoin: ((callId: String) -> Unit)? = null,
    /** Asks for a call its card shows and the page doesn't hold yet ([com.slopus.happy.calls.CallHistory.want]). */
    val onWant: (callId: String) -> Unit = {},
    val clock: () -> Long = System::currentTimeMillis,
)

val LocalChannelCallCards = staticCompositionLocalOf { ChannelCallCards() }

/** A call's length as its card says it: `45 s`, `12 min`, `1 h 5 min` (desktop's `happyCallLengthText`). */
@Composable
internal fun callLengthText(ms: Long): String {
    val seconds = ((ms + 500) / 1000).coerceAtLeast(0)
    if (seconds < 60) return stringResource(R.string.calls_length_seconds, seconds.toInt())
    val minutes = ((seconds + 30) / 60).toInt()
    if (minutes < 60) return stringResource(R.string.calls_length_minutes, minutes)
    val hours = minutes / 60
    val rest = minutes % 60
    return if (rest == 0) stringResource(R.string.calls_length_hours, hours) else stringResource(R.string.calls_length_hours_minutes, hours, rest)
}

/**
 * A call in the transcript, 16 in at the sides and 8 apart, at most 320
 * wide, on surfaceHigh with radius 16 and 12 inside: a 36 round glyph (green
 * while it goes on, red for missed, declined or not connected), its title
 * ("Calling…", "Incoming call", "Call in progress", "Missed call", "Call
 * declined", "Call didn't connect", "Voice call") 15/20 over its time and
 * length 13/18 (while it goes on, the time it started and its running
 * clock), the faces of who was in it, and under them its band: Join
 * with the recorded notice while it goes on, else the recording: saving,
 * preparing, unavailable, or a 32 play button over a 4 high track.
 *
 * A call not read yet asks for it as its card shows, and is a compact line
 * meanwhile, as one gone is for good: the same margins and width, 12 in
 * and 8 above and below, a 16 phone glyph and "Voice call" or "Call
 * unavailable" in 13/18 textSecondary.
 */
@Composable
internal fun ChannelCallCard(row: ConversationRow.Call, modifier: Modifier = Modifier) {
    val cards = LocalChannelCallCards.current
    val colors = HappyTheme.colors
    val call = row.call
    if (call == null) {
        if (!row.gone) LaunchedEffect(row.callId) { cards.onWant(row.callId) }
        return CallLine(row, modifier)
    }
    val outcome = call.outcome
    val (title, tone) = when {
        call.status == CallStatus.Ringing -> stringResource(if (row.own) R.string.calls_card_calling else R.string.calls_card_incoming) to ChannelCallCardSpec.live
        call.status == CallStatus.Active -> stringResource(R.string.calls_in_progress) to ChannelCallCardSpec.live
        outcome == CallOutcome.Missed -> stringResource(R.string.calls_card_missed) to ChannelCallCardSpec.failed
        outcome == CallOutcome.Declined -> stringResource(R.string.calls_card_declined) to ChannelCallCardSpec.failed
        outcome == CallOutcome.NotConnected -> stringResource(R.string.calls_card_not_connected) to ChannelCallCardSpec.failed
        else -> stringResource(R.string.calls_voice_call) to colors.textSecondary
    }
    val time = android.text.format.DateFormat.getTimeFormat(LocalContext.current).format(java.util.Date(call.startedAt))
    val meta = when {
        call.status == CallStatus.Active -> "${stringResource(R.string.calls_started_at, time)} · ${callClock(rememberNow(true, cards.clock) - (call.answeredAt ?: call.startedAt))}"
        call.status != CallStatus.Ended -> stringResource(R.string.calls_started_at, time)
        outcome == CallOutcome.Connected && call.endedAt != null -> "$time · ${callLengthText(call.endedAt - call.startedAt)}"
        else -> time
    }
    Box(modifier.fillMaxWidth().padding(horizontal = ChannelCallCardSpec.marginHorizontal, vertical = ChannelCallCardSpec.marginVertical)) {
        Column(
            Modifier
                .widthIn(max = ChannelCallCardSpec.maxWidth)
                .fillMaxWidth()
                .clip(RoundedCornerShape(ChannelCallCardSpec.radius))
                .background(colors.surfaceHigh)
                .testTag(ChannelCallCardTags.card(call.id))
                .padding(ChannelCallCardSpec.padding),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.size(ChannelCallCardSpec.glyph).clip(CircleShape).background(tone.copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
                    val ended = tone == ChannelCallCardSpec.failed
                    Icon(Ionicon.Call, ChannelCallCardSpec.glyphIcon, tone, modifier = if (ended) Modifier.rotate(135f) else Modifier)
                }
                Column(Modifier.weight(1f)) {
                    Text(title, style = ChannelCallCardSpec.title, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(meta, style = ChannelCallCardSpec.meta, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Row(horizontalArrangement = Arrangement.spacedBy((-6).dp)) {
                    for (id in call.participants.mapNotNull { it.userId }.distinct().take(3)) PersonFace(cards.people[id], id, ChannelCallCardSpec.face)
                }
            }
            when {
                call.status != CallStatus.Ended -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CallRecordedBadge()
                    Text(
                        stringResource(if (row.joined) R.string.calls_in_this_call else R.string.calls_recorded_notice),
                        style = ChannelCallCardSpec.meta, color = colors.textSecondary, modifier = Modifier.weight(1f),
                    )
                    val join = cards.onJoin
                    if (!row.joined && join != null) {
                        Box(
                            Modifier
                                .heightIn(min = 32.dp)
                                .clip(RoundedCornerShape(16.dp))
                                .background(ChannelCallCardSpec.live)
                                .clickable(role = Role.Button) { join(call.id) }
                                .padding(horizontal = 14.dp)
                                .testTag(ChannelCallCardTags.JOIN),
                            contentAlignment = Alignment.Center,
                        ) { Text(stringResource(R.string.calls_join_action), style = ChannelCallCardSpec.meta, color = Color.White) }
                    }
                }
                outcome == CallOutcome.Connected && row.recording != null -> RecordingBand(row, cards)
            }
        }
    }
}

@Composable
private fun CallLine(row: ConversationRow.Call, modifier: Modifier) {
    val colors = HappyTheme.colors
    Box(modifier.fillMaxWidth().padding(horizontal = ChannelCallCardSpec.marginHorizontal, vertical = ChannelCallCardSpec.marginVertical)) {
        Row(
            Modifier
                .widthIn(max = ChannelCallCardSpec.maxWidth)
                .clip(RoundedCornerShape(ChannelCallCardSpec.radius))
                .background(colors.surfaceHigh)
                .testTag(ChannelCallCardTags.line(row.callId))
                .padding(horizontal = ChannelCallCardSpec.padding, vertical = ChannelCallCardSpec.linePaddingVertical),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(Ionicon.Call, ChannelCallCardSpec.lineIcon, colors.textSecondary)
            Text(
                stringResource(if (row.gone) R.string.calls_unavailable_card else R.string.calls_voice_call),
                style = ChannelCallCardSpec.meta, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun RecordingBand(row: ConversationRow.Call, cards: ChannelCallCards) {
    val colors = HappyTheme.colors
    val recording = (row.recording as? RecordingState.Loaded)?.recording
    val note = when {
        row.recording == RecordingState.Loading -> null
        recording == null -> R.string.calls_recording_unavailable
        recording.status == RecordingStatus.Recording -> R.string.calls_recording_saving
        recording.status == RecordingStatus.Processing -> R.string.calls_recording_preparing
        !recording.playable -> R.string.calls_recording_unavailable
        else -> null
    }
    if (recording == null || note != null) {
        if (note != null) Text(stringResource(note), style = ChannelCallCardSpec.meta, color = colors.textSecondary)
        return
    }
    val playback = cards.playback?.takeIf { it.callId == row.callId }
    val playing = playback?.status == CallPlayback.Status.Playing || playback?.status == CallPlayback.Status.Loading
    val label = stringResource(if (playing) R.string.calls_recording_pause else R.string.calls_recording_play)
    val total = recording.playMs
    val position = playback?.positionMs ?: 0
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(
            Modifier
                .size(ChannelCallCardSpec.play)
                .clip(CircleShape)
                .background(colors.text)
                .clickable(role = Role.Button) { if (playing) cards.onPause() else cards.onPlay(row.callId) }
                .semantics { contentDescription = label }
                .testTag(ChannelCallCardTags.PLAY),
            contentAlignment = Alignment.Center,
        ) {
            Icon(if (playing) Ionicon.Pause else Ionicon.Play, 16.dp, colors.surfaceHigh)
        }
        Box(
            Modifier
                .weight(1f)
                .height(ChannelCallCardSpec.track)
                .clip(RoundedCornerShape(ChannelCallCardSpec.track / 2))
                .background(colors.divider)
                .testTag(ChannelCallCardTags.PROGRESS),
        ) {
            val share = if (total <= 0) 0f else (position.toFloat() / total).coerceIn(0f, 1f)
            Box(Modifier.fillMaxWidth(share).height(ChannelCallCardSpec.track).background(colors.text))
        }
        Text(callClock(if (playback != null) position else total), style = ChannelCallCardSpec.meta, color = colors.textSecondary)
    }
    if (cards.playbackFailed == row.callId) Text(stringResource(R.string.calls_recording_failed), style = ChannelCallCardSpec.meta, color = ChannelCallCardSpec.failed)
}
