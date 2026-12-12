package com.slopus.happy.ui.home

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.model.HomeModelFixtures.session
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class ReviewPromptTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val prefs = context.getSharedPreferences("test-ratings", Context.MODE_PRIVATE)
    private val stamps = PrefsReviewStamps(prefs)
    private val now = TimeUnit.DAYS.toMillis(100)

    @Test fun separateDaysAndThreeDistinctChatsInOneAccount() {
        assertFalse(stamps.eligible("a", "1", 1, now))
        assertFalse(stamps.eligible("a", "2", 1, now))
        assertFalse(stamps.eligible("a", "2", 2, now))
        assertFalse(stamps.eligible("b", "3", 2, now))
        assertTrue(PrefsReviewStamps(prefs).eligible("a", "3", 2, now))
    }

    @Test fun aDismissalIsQuietAcrossRestartsAndAccountsForNinetyDays() {
        for (id in 1..5) assertFalse(stamps.eligible("a", "$id", 1, now))
        assertTrue(stamps.eligible("a", "4", 2, now))
        stamps.shown()
        val shown = prefs.getLong("review_boba_shown", 0)
        assertFalse(PrefsReviewStamps(prefs).eligible("a", "5", 91, shown + TimeUnit.DAYS.toMillis(90) - 1))
        assertTrue(stamps.eligible("a", "5", 92, shown + TimeUnit.DAYS.toMillis(90)))
        stamps.opened()
        assertFalse(stamps.eligible("a", "5", 200, shown + TimeUnit.DAYS.toMillis(200)))
    }

    @Test fun preservesExistingStamps() {
        stamps.eligible("a", "1", 1, now)
        stamps.eligible("a", "2", 1, now)
        assertTrue(stamps.eligible("a", "3", 2, now))
        prefs.edit().putLong("review_declined_at", now).apply()
        assertFalse(stamps.eligible("a", "3", 2, now))
        prefs.edit().putLong("review_store_last_shown", now).apply()
        assertFalse(stamps.eligible("a", "3", 300, now * 3))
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

    @Test fun listingAlwaysTargetsHappyAndFallsBackIfPlayDisappears() {
        val attempts = mutableListOf<Intent>()
        val fake = object : ContextWrapper(context) {
            override fun startActivity(intent: Intent) {
                attempts += intent
                if (intent.`package` != null) throw ActivityNotFoundException()
            }
        }
        assertTrue(openPlayListing(fake))
        assertEquals(listOf("com.android.vending", null), attempts.map { it.`package` })
        for (intent in attempts) assertEquals("https://play.google.com/store/apps/details?id=com.ex3ndr.happy", intent.dataString)
        assertFalse(openPlayListing(object : ContextWrapper(context) {
            override fun startActivity(intent: Intent) = throw SecurityException()
        }))
    }
}
