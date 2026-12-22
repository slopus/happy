package com.slopus.happy.ui.home

import android.app.Activity
import android.content.Context
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.android.play.core.review.ReviewInfo
import com.google.android.play.core.review.ReviewManager
import com.google.android.play.core.review.testing.FakeReviewManager
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.model.HomeModelFixtures.session
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class ReviewPromptTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val prefs = context.getSharedPreferences("test-ratings", Context.MODE_PRIVATE)
    private var now = TimeUnit.DAYS.toMillis(100)
    private val stamps = PrefsReviewStamps(prefs) { now }

    @Test fun theFifthSendIsEnoughOnDayOneAndSurvivesARestart() {
        repeat(4) {
            stamps.messageSent()
            assertFalse(stamps.eligible(now))
        }
        val restored = PrefsReviewStamps(prefs)
        restored.messageSent()
        assertTrue(restored.eligible(now))
        repeat(10) { restored.messageSent() }
        assertEquals(listOf(5), prefs.all.values.toList())
    }

    @Test fun anotherAskNeedsFiveNewMessagesAndNinetyDays() {
        repeat(5) { stamps.messageSent() }
        stamps.shown()
        val shown = prefs.getLong("review_boba_shown", 0)
        val next = shown + TimeUnit.DAYS.toMillis(90)
        now = next - 1
        repeat(5) { stamps.messageSent() }
        assertFalse(stamps.eligible(next))
        now = next
        repeat(4) { stamps.messageSent() }
        assertFalse(stamps.eligible(next))
        stamps.messageSent()
        assertFalse(PrefsReviewStamps(prefs).eligible(next - 1))
        assertTrue(stamps.eligible(next))
    }

    @Test fun existingChatHistoryCannotQualifyAndIsRemoved() {
        prefs.edit().putStringSet("sessions:agent:a", setOf("1", "2", "3")).putLong("day:agent:a", 123).apply()
        val upgraded = PrefsReviewStamps(prefs)
        assertFalse(upgraded.eligible(now))
        assertTrue(prefs.all.isEmpty())
    }

    @Test fun preservesExistingStamps() {
        repeat(5) { stamps.messageSent() }
        assertTrue(stamps.eligible(now))
        prefs.edit().putLong("review_declined_at", now).apply()
        assertFalse(stamps.eligible(now))
        prefs.edit().putLong("review_store_last_shown", now).apply()
        assertFalse(stamps.eligible(now * 3))
    }

    @Test fun completedTurnsOnly() {
        val end = ConversationRow.TurnEnd("key", "turn", "completed", 1000, 0, "done")
        val state = ConversationState(loaded = true, rows = listOf(end))
        assertTrue(state.finishedForReview())
        assertFalse(state.copy(working = true).finishedForReview())
        assertFalse(state.copy(rows = emptyList()).finishedForReview())
        assertFalse(state.copy(rows = listOf(end, end.copy(reason = "error"))).finishedForReview())
        assertFalse(state.copy(unsettledSends = true).finishedForReview())
        assertFalse(state.copy(draft = "next").finishedForReview())
        val cli = session("s", lastMessageSentAt = 100).copy(seq = 3)
        assertTrue(cli.finishedForReview())
        assertFalse(cli.copy(thinking = true).finishedForReview())
        assertFalse(cli.copy(lastMessageSentAt = null).finishedForReview())
    }

    @Test fun playLaunchesOnlyForSuccessfulRequestsOnTheSameHomeAndNeverRedirects() {
        Robolectric.buildActivity(Activity::class.java).setup().use { controller ->
            val activity = controller.get()
            val fake = FakeReviewManager(activity)
            var launches = 0
            val manager = object : ReviewManager by fake {
                override fun launchReviewFlow(activity: Activity, info: ReviewInfo): Task<Void> {
                    launches++
                    return fake.launchReviewFlow(activity, info)
                }
            }
            val unavailable = object : ReviewManager by manager {
                override fun requestReviewFlow(): Task<ReviewInfo> = Tasks.forException(IllegalStateException())
            }
            requestPlayReview(activity, unavailable) { true }
            requestPlayReview(activity, manager) { false }
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(0, launches)
            requestPlayReview(activity, manager) { true }
            shadowOf(Looper.getMainLooper()).idle()
            assertEquals(1, launches)
            assertEquals(null, shadowOf(activity).nextStartedActivity)
        }
    }
}
