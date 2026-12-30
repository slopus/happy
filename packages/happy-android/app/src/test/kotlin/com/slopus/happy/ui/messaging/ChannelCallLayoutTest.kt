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
import com.slopus.happy.calls.CallChannel
import com.slopus.happy.calls.CallUser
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

    private fun participant(id: String, user: String, left: Long? = null) = CallParticipant(id, CallUser(user), "calls/c1/$id", now - 60_000, left, left == null)

    private fun call(
        status: CallStatus = CallStatus.Active,
        startedBy: String = "u-grace",
        endedAt: Long? = null,
        reason: CallEndReason? = null,
        answeredAt: Long? = now - 59_000,
        participants: List<CallParticipant> = listOf(participant("p-grace", "u-grace"), participant("p-linus", "u-linus")),
        id: String = "call-1",
        startedAt: Long = now - 60_000,
    ) = Call(id, CallChannel("c-general"), status, reason, startedBy, startedAt, answeredAt, endedAt, emptyList(), true, participants)

    private fun row(key: String, call: Call, recording: RecordingState? = null) = ConversationRow.Call(key, key.substringAfter(':'), call.id, call, own = false, recording = recording)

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
            CallChannel("c-general"), "call-1", CallPhase.Live, call(participants = listOf(participant("p-me", me), participant("p-grace", "u-grace"))),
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
            CallChannel("c-general"), "call-1", CallPhase.Live, call(), selfParticipantId = "p-me",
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
                ChannelCallCard(row("message:m-call", ended, recording = RecordingState.Loaded(recording)))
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
                ChannelCallCard(row("a", ended, recording = RecordingState.Loaded(CallRecording("call-1", RecordingStatus.Processing, null, emptyList()))))
                ChannelCallCard(row("b", missed))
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
                ChannelCallCard(row("c", ended, recording = RecordingState.Loaded(recording)))
            }
        }
        rule.onNodeWithText("0:30").assertExists()
        rule.onNode(androidx.compose.ui.test.hasContentDescription("Pause recording"), useUnmergedTree = true).assertExists()
    }

    @Test
    fun aCallGoingOnRunsItsClockFromWhenItWasAnswered() {
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(LocalChannelCallCards provides ChannelCallCards(clock = { now })) {
                ChannelCallCard(row("message:m-call", call(answeredAt = now - 65_000)))
            }
        }
        rule.onNodeWithText("Call in progress").assertExists()
        rule.onNodeWithText("· 1:05", substring = true).assertExists()
    }

    @Test
    fun aCallNotYetReadIsALineThatAsksForItAndAGoneOneSaysSo() {
        val wanted = mutableListOf<String>()
        rule.setHappyContent {
            androidx.compose.runtime.CompositionLocalProvider(LocalChannelCallCards provides ChannelCallCards(onWant = { wanted += it })) {
                androidx.compose.foundation.layout.Column {
                    ChannelCallCard(ConversationRow.Call("message:a", "a", "call-new", null, own = false))
                    ChannelCallCard(ConversationRow.Call("message:b", "b", "call-gone", null, own = false, gone = true))
                }
            }
        }
        rule.waitForIdle()
        assertEquals("only the one not read is asked for", listOf("call-new"), wanted)
        rule.onNodeWithText("Voice call").assertExists()
        rule.onNodeWithText("Call unavailable").assertExists()
        val line = rule.node(ChannelCallCardTags.line("call-gone")).bounds
        assertDp("the line 16 in", 16, line.left)
        rule.node(ChannelCallCardTags.card("call-gone")).assertDoesNotExist()
    }

    /** [MessagingFixtures.general] with a call's message as seq 4 (45 minutes ago), between Ada's at 60 and Linus's at 30. */
    private fun withCall(deleted: Boolean = false, author: String = "u-grace") = MessagingFixtures.general.let { view ->
        val placed = com.slopus.happy.messaging.ChannelMessage(
            "m-call", "c-general", 4, author, "Voice call", createdAt = now - 45 * 60_000, deleted = deleted, version = "1",
            call = com.slopus.happy.messaging.MessageCall("call-1"),
        )
        // The call message is seq 4's place; the rest move up one, so the order is the server's.
        view.copy(messages = view.messages.map { if (it.seq >= 4) it.copy(seq = it.seq + 1) else it }.let { it.take(3) + placed + it.drop(3) })
    }

    @Test
    fun aCallIsACardAtItsMessagesPlaceKeyedByTheMessage() {
        // Started long before its message's time would put it: the message, not the call's time, places it.
        val c = call(startedAt = now - 24 * 60 * 60_000L, status = CallStatus.Ended, endedAt = now - 40 * 60_000, reason = CallEndReason.Hangup)
        val rows = channelRows(withCall(), me, { it }, calls = mapOf("call-1" to c)).rows.asReversed()
        val index = rows.indexOfFirst { it is ConversationRow.Call }
        assertTrue("a card", index > 0)
        val card = rows[index] as ConversationRow.Call
        assertEquals("message:m-call", card.key)
        assertEquals("m-call", card.messageId)
        assertEquals(c, card.call)
        assertEquals("message:m3", rows[index - 1].key)
        assertEquals("message:m4", rows[index + 1].key)
        val next = rows[index + 1] as ConversationRow.User
        assertTrue("the message after a card starts a run", next.person?.startsGroup == true)
        // Updated, it stays where it is under the same key.
        val later = channelRows(withCall(), me, { it }, calls = mapOf("call-1" to c.copy(participants = emptyList()))).rows.asReversed()
        assertEquals(index, later.indexOfFirst { it.key == "message:m-call" })
        // Nothing places a call that has no message.
        val unplaced = channelRows(MessagingFixtures.general, me, { it }, calls = mapOf("call-1" to c)).rows
        assertTrue(unplaced.none { it is ConversationRow.Call })
    }

    @Test
    fun aCallMessageWhoseCallIsGoneOrDeletedSaysSoOrGoes() {
        val gone = channelRows(withCall(), me, { it }, goneCalls = setOf("call-1")).rows.filterIsInstance<ConversationRow.Call>().single()
        assertTrue(gone.gone)
        assertEquals(null, gone.call)
        assertTrue(channelRows(withCall(deleted = true), me, { it }).rows.none { it is ConversationRow.Call })
        // The reader's own is theirs.
        assertTrue(channelRows(withCall(author = me), me, { it }).rows.filterIsInstance<ConversationRow.Call>().single().own)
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
