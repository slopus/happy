package com.slopus.happy.ui.messaging

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.calls.ActiveCall
import com.slopus.happy.calls.Call
import com.slopus.happy.calls.CallEndReason
import com.slopus.happy.calls.CallMicrophone
import com.slopus.happy.calls.CallParticipant
import com.slopus.happy.calls.CallPhase
import com.slopus.happy.calls.CallPlayback
import com.slopus.happy.calls.CallRecording
import com.slopus.happy.calls.CallStatus
import com.slopus.happy.calls.CallsSnapshot
import com.slopus.happy.calls.RecordingState
import com.slopus.happy.calls.RecordingStatus
import com.slopus.happy.calls.RecordingTrack
import com.slopus.happy.calls.RingingCall
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertBox
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.calls.IncomingCallScreen
import com.slopus.happy.ui.calls.IncomingCallSpec
import com.slopus.happy.ui.calls.IncomingCallTags
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** Happy Calls' panel, cards and ringing screen against their KDoc specs, and the transcript's call rows. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class ChannelCallLayoutTest {
    @get:Rule val rule = createComposeRule()

    private val me = MessagingFixtures.ME
    private val now = MessagingFixtures.NOW

    private fun participant(id: String, user: String, left: Long? = null) = CallParticipant(id, user, "calls/c1/$id", now - 60_000, left, left == null)

    private fun call(
        status: CallStatus = CallStatus.Active,
        startedBy: String = "u-grace",
        endedAt: Long? = null,
        reason: CallEndReason? = null,
        answeredAt: Long? = now - 59_000,
        participants: List<CallParticipant> = listOf(participant("p-grace", "u-grace"), participant("p-linus", "u-linus")),
        id: String = "call-1",
        startedAt: Long = now - 60_000,
    ) = Call(id, "c-general", status, reason, startedBy, startedAt, answeredAt, endedAt, emptyList(), true, participants)

    @Test
    fun aCallGoingOnIsJoinedFromItsPanelUnderTheBar() {
        val joins = mutableListOf<String>()
        rule.setHappyContent {
            ChannelCallPanel(
                ChannelCall.of(CallsSnapshot(live = mapOf("c-general" to call())), "c-general"), me, MessagingFixtures.people, isDm = false,
                ChannelCallActions(onJoin = { joins += it }),
            )
        }
        assertBox("panel", rule.node(ChannelCallTags.PANEL).bounds, 16.dp, 8.dp, (PHONE_WIDTH - 32).dp, rule.node(ChannelCallTags.PANEL).bounds.height)
        rule.node(ChannelCallTags.BADGE).assertExists()
        rule.onNodeWithText("Call in progress · 2 people").assertExists()
        rule.onNodeWithText("Calls are recorded. Everyone in the call can play it back.").assertExists()
        val join = rule.node(ChannelCallTags.JOIN).bounds
        assertDp("join height", 36, join.height)
        assertDp("join ends 12 in from the card's edge", (PHONE_WIDTH - 16 - 12).dp, join.right)
        rule.node(ChannelCallTags.JOIN).performClick()
        assertEquals(listOf("call-1"), joins)
    }

    @Test
    fun inTheCallThePanelHasMuteSpeakerAndHangUp() {
        val muted = mutableListOf<Boolean>()
        var left = 0
        val active = ActiveCall(
            "c-general", "call-1", CallPhase.Live, call(participants = listOf(participant("p-me", me), participant("p-grace", "u-grace"))),
            selfParticipantId = "p-me", microphone = CallMicrophone.On, since = now - 65_000,
        )
        rule.setHappyContent {
            ChannelCallPanel(
                ChannelCall.of(CallsSnapshot(active = active), "c-general"), me, MessagingFixtures.people, isDm = false,
                ChannelCallActions(onMuted = { muted += it }, onLeave = { left++ }), clock = { now },
            )
        }
        rule.onNodeWithText("1:05").assertExists()
        val mute = rule.node(ChannelCallTags.MUTE).bounds
        val speaker = rule.node(ChannelCallTags.SPEAKER).bounds
        val leave = rule.node(ChannelCallTags.LEAVE).bounds
        for ((name, box) in listOf("mute" to mute, "speaker" to speaker, "leave" to leave)) {
            assertDp("$name width", 48, box.width)
            assertDp("$name height", 48, box.height)
        }
        assertDp("mute starts at the card's inside", 28, mute.left)
        assertDp("16 between mute and speaker", 16, speaker.left - mute.right)
        assertDp("hang up ends at the card's inside", (PHONE_WIDTH - 28).dp, leave.right)
        rule.node(ChannelCallTags.MUTE).performClick()
        rule.node(ChannelCallTags.LEAVE).performClick()
        assertEquals(listOf(true), muted)
        assertEquals(1, left)
    }

    @Test
    fun withoutTheMicrophoneTheCallListensAndAsksAgain() {
        var retried = 0
        val active = ActiveCall(
            "c-general", "call-1", CallPhase.Live, call(), selfParticipantId = "p-me",
            microphone = CallMicrophone.Unavailable(com.slopus.happy.calls.CallRefusal.Microphone), since = now,
        )
        rule.setHappyContent {
            ChannelCallPanel(ChannelCall.of(CallsSnapshot(active = active), "c-general"), me, MessagingFixtures.people, false, ChannelCallActions(onMicrophoneRetry = { retried++ }), clock = { now })
        }
        rule.onNodeWithText("Microphone unavailable").assertExists()
        rule.node(ChannelCallTags.LEAVE).assertExists()
        rule.node(ChannelCallTags.RETRY).performClick()
        assertEquals(1, retried)
    }

    @Test
    fun aChannelWithNoCallShowsNoPanel() {
        rule.setHappyContent {
            ChannelCallPanel(ChannelCall.of(CallsSnapshot(live = mapOf("c-other" to call())), "c-general"), me, MessagingFixtures.people, false, ChannelCallActions())
        }
        rule.node(ChannelCallTags.PANEL).assertDoesNotExist()
    }

    @Test
    fun anEndedCallsCardPlaysItsRecording() {
        val ended = call(status = CallStatus.Ended, endedAt = now - 60_000 + 125_000, reason = CallEndReason.Hangup)
        val recording = CallRecording(
            "call-1", RecordingStatus.Ready, 125_000,
            listOf(RecordingTrack("p-grace", "u-grace", "audio", "mp4a.40.2", "audio/mp4", 0, 125_000, 1000, true)),
        )
        val plays = mutableListOf<String>()
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(
                LocalChannelCallCards provides ChannelCallCards(MessagingFixtures.people, onPlay = { plays += it }),
            ) {
                ChannelCallCard(ConversationRow.Call("call:call-1", ended, own = false, recording = RecordingState.Loaded(recording)))
            }
        }
        val card = rule.node(ChannelCallCardTags.card("call-1")).bounds
        assertBox("card", card, 16.dp, 8.dp, 320.dp, card.height)
        rule.onNodeWithText("Voice call").assertExists()
        rule.onNodeWithText("2:05").assertExists()
        val play = rule.node(ChannelCallCardTags.PLAY).bounds
        assertDp("play", 32, play.width)
        assertDp("track", 4, rule.node(ChannelCallCardTags.PROGRESS).bounds.height)
        rule.node(ChannelCallCardTags.PLAY).performClick()
        assertEquals(listOf("call-1"), plays)
    }

    @Test
    fun aRecordingStillBeingSavedSaysSoAndAMissedCallHasNoBand() {
        val ended = call(status = CallStatus.Ended, endedAt = now, reason = CallEndReason.Hangup)
        val missed = call(id = "call-2", status = CallStatus.Ended, endedAt = now, reason = CallEndReason.Missed, answeredAt = null)
        rule.setHappyContent {
            androidx.compose.foundation.layout.Column {
                ChannelCallCard(ConversationRow.Call("a", ended, false, RecordingState.Loaded(CallRecording("call-1", RecordingStatus.Processing, null, emptyList()))))
                ChannelCallCard(ConversationRow.Call("b", missed, false, null))
            }
        }
        rule.onNodeWithText("Preparing recording…").assertExists()
        rule.onNodeWithText("Missed call").assertExists()
        rule.node(ChannelCallCardTags.PLAY).assertDoesNotExist()
    }

    @Test
    fun aPlayingRecordingShowsWhereItIs() {
        val ended = call(status = CallStatus.Ended, endedAt = now + 60_000, reason = CallEndReason.Hangup)
        val recording = CallRecording("call-1", RecordingStatus.Ready, 120_000, listOf(RecordingTrack("p", "u-grace", "audio", "", "audio/mp4", 0, 120_000, 10, true)))
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(
                LocalChannelCallCards provides ChannelCallCards(playback = CallPlayback("call-1", CallPlayback.Status.Playing, 30_000, 120_000)),
            ) {
                ChannelCallCard(ConversationRow.Call("c", ended, false, RecordingState.Loaded(recording)))
            }
        }
        rule.onNodeWithText("0:30").assertExists()
        rule.onNode(androidx.compose.ui.test.hasContentDescription("Pause recording"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun callsAreCardsAtTheirStartAmongTheMessages() {
        val view = MessagingFixtures.general
        // Between message 3 (60 min ago) and message 4 (30 min ago).
        val c = call(startedAt = now - 45 * 60_000, status = CallStatus.Ended, endedAt = now - 40 * 60_000, reason = CallEndReason.Hangup)
        val rows = channelRows(view, me, { it }, calls = listOf(c)).rows.asReversed()
        val index = rows.indexOfFirst { it is ConversationRow.Call }
        assertTrue("a card", index > 0)
        assertEquals("message:m3", rows[index - 1].key)
        assertEquals("message:m4", rows[index + 1].key)
        val next = rows[index + 1] as ConversationRow.User
        assertTrue("the message after a card starts a run", next.person?.startsGroup == true)
    }

    @Test
    fun theRingingScreenAnswersOrDeclines() {
        val answers = mutableListOf<Boolean>()
        rule.setHappyContent(dark = true) {
            Box(Modifier.fillMaxSize()) {
                IncomingCallScreen(
                    RingingCall("conn", "call-1", "d-grace", "Grace Hopper", null, now), busy = true,
                    onAnswer = { answers += true }, onDecline = { answers += false },
                )
            }
        }
        rule.onNodeWithText("Grace Hopper").assertExists()
        rule.onNodeWithText("Calling you").assertExists()
        val name = rule.node(IncomingCallTags.NAME).bounds
        assertDp("the name 96 under the top", IncomingCallSpec.top, name.top)
        val answer = rule.node(IncomingCallTags.ANSWER).bounds
        val decline = rule.node(IncomingCallTags.DECLINE).bounds
        assertDp("answer", 72, answer.width)
        assertDp("their centres 160 apart", 160, (answer.left + answer.right) / 2 - (decline.left + decline.right) / 2)
        assertDp("centred", (PHONE_WIDTH / 2f).dp, (decline.left + answer.right) / 2)
        rule.node(IncomingCallTags.NOTICE).assertExists()
        rule.onNodeWithText("Answering ends your current call.", substring = true).assertExists()
        rule.node(IncomingCallTags.ANSWER).performClick()
        rule.node(IncomingCallTags.DECLINE).performClick()
        assertEquals(listOf(true, false), answers)
    }
}
