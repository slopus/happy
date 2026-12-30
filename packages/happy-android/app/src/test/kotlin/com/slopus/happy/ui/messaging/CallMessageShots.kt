package com.slopus.happy.ui.messaging

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.calls.Call
import com.slopus.happy.calls.CallChannel
import com.slopus.happy.calls.CallUser
import com.slopus.happy.calls.CallEndReason
import com.slopus.happy.calls.CallHistorySnapshot
import com.slopus.happy.calls.CallParticipant
import com.slopus.happy.calls.CallRecording
import com.slopus.happy.calls.CallStatus
import com.slopus.happy.calls.RecordingState
import com.slopus.happy.calls.RecordingStatus
import com.slopus.happy.calls.RecordingTrack
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.MessageCall
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Calls as messages, with `HAPPY_SHOTS_DIR` set: each call's card at its
 * message's place, one gone, and deleting the reader's own. Without the
 * directory, the hold and its confirmation are still checked.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CallMessageShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val now = MessagingFixtures.NOW
    private val me = MessagingFixtures.ME

    private fun participant(id: String, user: String, left: Long? = null) = CallParticipant(id, CallUser(user), "calls/$id", now, left, left == null)

    private val ended = Call(
        "call-ended", CallChannel("c-general"), CallStatus.Ended, CallEndReason.Hangup, me, now - 38 * 60_000, now - 38 * 60_000, now - 26 * 60_000, emptyList(), true,
        listOf(participant("p1", me, now), participant("p2", "u-grace", now), participant("p3", "u-linus", now)),
    )
    private val missed = Call("call-missed", CallChannel("c-general"), CallStatus.Ended, CallEndReason.Missed, "u-linus", now - 20 * 60_000, null, now - 19 * 60_000, emptyList(), true, listOf(participant("p4", "u-linus", now)))
    private val live = Call(
        "call-live", CallChannel("c-general"), CallStatus.Active, null, "u-grace", now - 3 * 60_000, now - 3 * 60_000, null, emptyList(), true,
        listOf(participant("p5", "u-grace"), participant("p6", "u-margaret")),
    )
    private val recording = CallRecording(
        "call-ended", RecordingStatus.Ready, 12 * 60_000,
        listOf(RecordingTrack("p1", me, "audio", "mp4a.40.2", "audio/mp4", 0, 12 * 60_000, 1000, true)),
    )

    private fun called(seq: Long, author: String, callId: String, minutes: Long) = ChannelMessage(
        "m$seq", "c-general", seq, author, "Voice call", createdAt = now - minutes * 60_000, version = "1", call = MessageCall(callId),
    )

    private val view = MessagingFixtures.general.copy(
        messages = listOf(
            MessagingFixtures.line("c-general", 1, "u-grace", "Can we talk the release through?", 40),
            called(2, me, "call-ended", 38),
            MessagingFixtures.line("c-general", 3, "u-grace", "Thanks, notes are in the doc.", 25),
            called(4, "u-linus", "call-missed", 20),
            called(5, "u-margaret", "call-old", 12),
            called(6, "u-grace", "call-live", 3),
        ),
        pending = emptyList(), dividerSeq = null,
    )
    private val calls = CallHistorySnapshot(
        calls = listOf(ended, missed, live).associateBy { it.id }, gone = setOf("call-old"),
        recordings = mapOf("call-ended" to RecordingState.Loaded(recording)),
    )

    @Composable
    private fun Channel(deleted: MutableList<ChannelMessage> = ArrayList()) = ChannelScreen(
        view, me, MessagingFixtures.people, ChannelScreenActions(onDelete = { deleted += it }),
        callHistory = calls, callCards = ChannelCallCards(MessagingFixtures.people, onJoin = {}, clock = { now }),
    )

    private fun shot(name: String, dark: Boolean = false, before: () -> Unit = {}, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) { CompositionLocalProvider(LocalNow provides { now }, content = content) }
        settle()
        before()
        settle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name-${if (dark) "dark" else "light"}.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun settle() = repeat(60) {
        rule.waitForIdle()
        Thread.sleep(40)
        org.robolectric.shadows.ShadowLooper.idleMainLooper()
    }

    private fun hold() = rule.node(ChannelCallCardTags.card("call-ended")).performTouchInput { longClick() }

    @Test
    fun holdingTheReadersOwnCallDeletesItAfterSayingTheCallGoesToo() {
        val deleted = mutableListOf<ChannelMessage>()
        rule.setHappyContent { CompositionLocalProvider(LocalNow provides { now }) { Channel(deleted) } }
        rule.waitForIdle()
        rule.node(ChannelCallCardTags.line("call-old")).assertExists()
        hold()
        rule.waitForIdle()
        rule.node(ChannelTags.MENU_DELETE).performClick()
        rule.waitForIdle()
        rule.onNode(androidx.compose.ui.test.hasText("Delete this call?")).assertExists()
        rule.onNode(androidx.compose.ui.test.hasText("The call and its recording", substring = true)).assertExists()
        rule.onNode(androidx.compose.ui.test.hasText("Delete") and androidx.compose.ui.test.hasClickAction()).performClick()
        rule.waitForIdle()
        assertEquals(listOf("m2"), deleted.map { it.id })
    }

    @Test fun cardsLight() = shot("call-messages") { Channel() }
    @Test fun cardsDark() = shot("call-messages", dark = true) { Channel() }
    @Test fun heldLight() = shot("call-message-held", before = { hold() }) { Channel() }
    @Test fun deletingLight() = shot("call-message-delete", before = { hold(); settle(); rule.node(ChannelTags.MENU_DELETE).performClick() }) { Channel() }
}
