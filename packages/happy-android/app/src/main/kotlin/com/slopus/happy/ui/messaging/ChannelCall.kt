package com.slopus.happy.ui.messaging

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.calls.ActiveCall
import com.slopus.happy.calls.Call
import com.slopus.happy.calls.CallAgent
import com.slopus.happy.calls.CallParticipant
import com.slopus.happy.calls.CallUser
import com.slopus.happy.calls.CallMicrophone
import com.slopus.happy.calls.CallPhase
import com.slopus.happy.calls.CallRefusal
import com.slopus.happy.calls.CallsSnapshot
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.delay

object ChannelCallTags {
    const val BUTTON = "channel.call"
    const val PANEL = "channel.call.panel"
    const val BADGE = "channel.call.recorded"
    const val JOIN = "channel.call.join"
    const val MUTE = "channel.call.mute"
    const val SPEAKER = "channel.call.speaker"
    const val LEAVE = "channel.call.leave"
    const val RETRY = "channel.call.retry"
}

/** The panel and the recorded badge (desktop's HappyCallBar, HappyCallJoinBanner, HappyCallRecordingBadge). */
object ChannelCallSpec {
    val marginHorizontal = 16.dp
    val marginTop = 8.dp
    val radius = 16.dp
    val padding = 12.dp
    /** A face in the panel's row, with 4 between them. */
    val face = 28.dp
    val faces = 3
    /** The round controls: mute, speaker, hang up. */
    val control = 48.dp
    val controlGlyph = 22.dp
    val controlGap = 16.dp
    val joinHeight = 36.dp
    val badgeDot = 8.dp
    val title = happyTextStyle(fontSize = 15, lineHeight = 20)
    val meta = happyTextStyle(fontSize = 13, lineHeight = 18)
    val badge = happyTextStyle(fontSize = 12, lineHeight = 16)
    val recordedRed = Color(0xFFFF3B30)
    val hangUpRed = Color(0xFFFF3B30)
    val answerGreen = Color(0xFF34C759)
}

/** A channel's call as its page shows it: what goes on there, and whether the phone is in it. */
@Immutable
data class ChannelCall(
    /** The phone's call, when it is this channel's. */
    val active: ActiveCall?,
    /** The call going on in this channel, the phone in it or not. */
    val live: Call?,
    /** The phone is in another channel's call. */
    val busyElsewhere: Boolean,
    val failure: CallRefusal?,
) {
    companion object {
        fun of(snapshot: CallsSnapshot, channelId: String): ChannelCall {
            val active = snapshot.active?.takeIf { it.channelId == channelId }
            return ChannelCall(
                active = active,
                live = active?.call ?: snapshot.live[channelId],
                busyElsewhere = snapshot.active != null && active == null,
                failure = snapshot.failure,
            )
        }
    }
}

/** What the call's panel does: the channel's [com.slopus.happy.calls.CallsStore]. */
@Immutable
class ChannelCallActions(
    val onStart: () -> Unit = {},
    val onJoin: (callId: String) -> Unit = {},
    val onLeave: () -> Unit = {},
    val onMuted: (Boolean) -> Unit = {},
    val onSpeaker: (Boolean) -> Unit = {},
    val onMicrophoneRetry: () -> Unit = {},
    val onFailureClosed: () -> Unit = {},
)

/** The bar's call action: one 48 action, a 24 call glyph. Hidden while the phone is in this channel's call. */
@Composable
internal fun ChannelCallButton(onClick: () -> Unit) {
    val label = stringResource(R.string.calls_start)
    IconButton(onClick = onClick, modifier = Modifier.testTag(ChannelCallTags.BUTTON).semantics { contentDescription = label }) {
        Icon(Ionicon.CallOutline, 24.dp, HappyTheme.colors.text)
    }
}

/**
 * Before the phone starts or joins a call: that it is recorded, and that
 * another call it is in ends (desktop's "Start a call?" and "Join the call?").
 */
@Composable
internal fun ChannelCallConfirm(join: Boolean, busy: Boolean, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    val notice = stringResource(R.string.calls_recorded_notice)
    val ends = stringResource(R.string.calls_join_ends_current)
    HappyAlert(
        Alert(
            title = stringResource(if (join) R.string.calls_join_title else R.string.calls_start_title),
            message = if (busy) "$notice\n\n$ends" else notice,
            buttons = listOf(
                AlertButton(stringResource(R.string.common_cancel)),
                AlertButton(stringResource(if (join) R.string.calls_join else R.string.calls_start), onClick = onConfirm),
            ),
        ),
        onDismiss,
    )
}

/** "● Recorded": always there while a call is, and before joining one (desktop's HappyCallRecordingBadge). */
@Composable
internal fun CallRecordedBadge(modifier: Modifier = Modifier) {
    Row(
        modifier.testTag(ChannelCallTags.BADGE),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Box(Modifier.size(ChannelCallSpec.badgeDot).clip(CircleShape).background(ChannelCallSpec.recordedRed))
        Text(stringResource(R.string.calls_recorded), style = ChannelCallSpec.badge, color = ChannelCallSpec.recordedRed, maxLines = 1)
    }
}

/** A call's length so far, `m:ss` or `h:mm:ss`. */
internal fun callClock(ms: Long): String {
    val seconds = (ms / 1000).coerceAtLeast(0)
    val h = seconds / 3600
    val m = (seconds % 3600) / 60
    val s = seconds % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}

@Composable
internal fun rememberNow(running: Boolean, clock: () -> Long): Long {
    var now by remember { mutableLongStateOf(clock()) }
    LaunchedEffect(running) {
        while (running) {
            now = clock()
            delay(1000 - now % 1000)
        }
    }
    return now
}

/**
 * The channel's call, under the bar, on its own card (16 in at the sides, 8
 * under the bar's foot, radius 16, 12 inside, surfaceHigh):
 *
 * - **Not in it**: the recorded badge, "Call in progress · N people" and up
 *   to three faces, and a 36-high green Join.
 * - **In it**: the recorded badge with its state ("Joining…", "Ringing…",
 *   "Connecting…", "Reconnecting…") or its clock, up to three faces of the
 *   others there, each ringed while it speaks, then a row of 48 round
 *   controls 16 apart: mute (a filled red glyph while the microphone is
 *   unavailable, which asks for it again), speaker, and the red hang-up.
 *
 * Nothing shows while the channel has no call.
 */
@Composable
internal fun ChannelCallPanel(
    call: ChannelCall,
    me: String?,
    people: Map<String, TeamUser>,
    isDm: Boolean,
    actions: ChannelCallActions,
    modifier: Modifier = Modifier,
    clock: () -> Long = System::currentTimeMillis,
) {
    HappyCallPanel(call.active, call.live, people, isDm, call.busyElsewhere, actions, modifier, clock)
}

/** The same faces, connection state and 48 dp controls for messaging and direct calls. */
@Composable
internal fun HappyCallPanel(
    active: ActiveCall?,
    live: Call?,
    people: Map<String, TeamUser>,
    isDm: Boolean,
    busyElsewhere: Boolean,
    actions: ChannelCallActions,
    modifier: Modifier = Modifier,
    clock: () -> Long = System::currentTimeMillis,
) {
    if (active == null && live == null) return
    val colors = HappyTheme.colors
    Column(
        modifier
            .padding(horizontal = ChannelCallSpec.marginHorizontal)
            .padding(top = ChannelCallSpec.marginTop)
            .fillMaxWidth()
            .clip(RoundedCornerShape(ChannelCallSpec.radius))
            .background(colors.surfaceHigh)
            .testTag(ChannelCallTags.PANEL)
            .padding(ChannelCallSpec.padding),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val present = live?.present.orEmpty()
        val others = present.filter { it.participantId != active?.selfParticipantId }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                val agent = active?.agent
                if (agent == null) CallRecordedBadge() else Text(
                    agent.title ?: stringResource(R.string.call_title), style = ChannelCallSpec.title,
                    color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                val words = when {
                    active == null -> pluralStringResource(R.plurals.calls_in_progress_people, present.size, present.size)
                    active.phase == CallPhase.Starting -> stringResource(R.string.calls_joining)
                    active.phase == CallPhase.Reconnecting -> stringResource(R.string.calls_reconnecting)
                    // A DM's call rings until someone else is there.
                    isDm && live?.status == com.slopus.happy.calls.CallStatus.Ringing -> stringResource(R.string.calls_ringing)
                    active.phase == CallPhase.Connecting || (agent != null && others.none { it.party is CallAgent && it.connected }) -> stringResource(R.string.calls_connecting)
                    else -> callClock(rememberNow(true, clock) - (active.since ?: clock()))
                }
                Text(words, style = ChannelCallSpec.title, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            CallFaces(others, people) { id -> active?.peers?.get(id)?.speaking == true }
        }
        if (active == null) {
            if (live != null) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        stringResource(if (busyElsewhere) R.string.calls_join_ends_current else R.string.calls_recorded_notice),
                        style = ChannelCallSpec.meta, color = colors.textSecondary, modifier = Modifier.weight(1f),
                    )
                    Spacer(Modifier.width(12.dp))
                    Box(
                        Modifier
                            .heightIn(min = ChannelCallSpec.joinHeight)
                            .clip(RoundedCornerShape(ChannelCallSpec.joinHeight / 2))
                            .background(ChannelCallSpec.answerGreen)
                            .clickable(role = Role.Button) { actions.onJoin(live.id) }
                            .padding(horizontal = 16.dp)
                            .testTag(ChannelCallTags.JOIN),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(stringResource(R.string.calls_join_action), style = ChannelCallSpec.title, color = Color.White)
                    }
                }
            }
        } else {
            val unavailable = active.microphone is CallMicrophone.Unavailable
            Row(horizontalArrangement = Arrangement.spacedBy(ChannelCallSpec.controlGap), verticalAlignment = Alignment.CenterVertically) {
                CallControl(
                    glyph = if (active.muted || unavailable) Ionicon.MicOff else Ionicon.Mic,
                    label = stringResource(
                        when {
                            unavailable -> R.string.calls_microphone_retry
                            active.muted -> R.string.calls_unmute
                            else -> R.string.calls_mute
                        },
                    ),
                    on = active.muted || unavailable,
                    tint = if (unavailable) ChannelCallSpec.hangUpRed else null,
                    tag = if (unavailable) ChannelCallTags.RETRY else ChannelCallTags.MUTE,
                    onClick = { if (unavailable) actions.onMicrophoneRetry() else actions.onMuted(!active.muted) },
                )
                CallControl(Ionicon.VolumeHigh, stringResource(R.string.calls_speaker), on = active.speaker, tag = ChannelCallTags.SPEAKER) {
                    actions.onSpeaker(!active.speaker)
                }
                Spacer(Modifier.weight(1f))
                if (unavailable) {
                    Text(
                        stringResource(R.string.calls_microphone_unavailable), style = ChannelCallSpec.meta, color = colors.textSecondary,
                        maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(2f),
                    )
                }
                val leave = stringResource(if (active.phase == CallPhase.Starting) R.string.calls_cancel else R.string.calls_leave)
                Box(
                    Modifier
                        .size(ChannelCallSpec.control)
                        .clip(CircleShape)
                        .background(ChannelCallSpec.hangUpRed)
                        .clickable(role = Role.Button, onClick = actions.onLeave)
                        .semantics { contentDescription = leave }
                        .testTag(ChannelCallTags.LEAVE),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Ionicon.Call, ChannelCallSpec.controlGlyph, Color.White, modifier = Modifier.rotate(135f))
                }
            }
        }
    }
}

@Composable
private fun CallFaces(participants: List<CallParticipant>, people: Map<String, TeamUser>, speaking: (String) -> Boolean) {
    if (participants.isEmpty()) return
    val colors = HappyTheme.colors
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        for (participant in participants.take(ChannelCallSpec.faces)) {
            Box(
                Modifier
                    .size(ChannelCallSpec.face + 4.dp)
                    .clip(CircleShape)
                    .border(2.dp, if (speaking(participant.participantId)) ChannelCallSpec.answerGreen else Color.Transparent, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                when (val party = participant.party) {
                    is CallUser -> PersonFace(people[party.id], party.id, ChannelCallSpec.face)
                    is CallAgent -> com.slopus.happy.ui.call.VoiceGlyph(22.dp, colors.text)
                }
            }
        }
        val extra = participants.size - ChannelCallSpec.faces
        if (extra > 0) Text("+$extra", style = ChannelCallSpec.meta, color = colors.textSecondary)
    }
}

@Composable
private fun CallControl(glyph: Ionicon, label: String, on: Boolean, tag: String, tint: Color? = null, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    Box(
        Modifier
            .size(ChannelCallSpec.control)
            .clip(CircleShape)
            .background(if (on) colors.text else colors.surfaceHighest)
            .clickable(role = Role.Switch, onClick = onClick)
            .semantics { contentDescription = label }
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) {
        Icon(glyph, ChannelCallSpec.controlGlyph, tint ?: if (on) colors.surfaceHigh else colors.text)
    }
}

/** Why a call could not start, go on or be answered, as the person reads it; what the server said, as it said it. */
@Composable
internal fun callRefusalWords(refusal: CallRefusal): String =
    when (refusal) {
        is CallRefusal.Said -> refusal.text
        is CallRefusal.VoiceRate -> stringResource(R.string.calls_voice_changed, refusal.offer.price(LocalConfiguration.current.locales[0]))
        else -> stringResource(callRefusalText(refusal))
    }

private fun callRefusalText(refusal: CallRefusal): Int = when (refusal) {
    CallRefusal.Ended -> R.string.calls_refusal_ended
    CallRefusal.NotInCall -> R.string.calls_refusal_not_in_call
    CallRefusal.NotRinging -> R.string.calls_refusal_not_ringing
    CallRefusal.Unavailable -> R.string.calls_refusal_unavailable
    CallRefusal.Archived -> R.string.calls_refusal_archived
    CallRefusal.Forbidden -> R.string.calls_refusal_forbidden
    CallRefusal.NotFound -> R.string.calls_refusal_not_found
    CallRefusal.Offline -> R.string.calls_refusal_offline
    CallRefusal.Microphone -> R.string.calls_microphone_unavailable
    CallRefusal.NoCodec -> R.string.calls_refusal_no_codec
    CallRefusal.VoiceDisabled -> R.string.calls_voice_off
    CallRefusal.VoicePayment -> R.string.calls_voice_payment
    else -> R.string.calls_refusal_failed
}
