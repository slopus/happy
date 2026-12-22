package com.slopus.happy.share

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.MainActivity
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.LooperMode

/** MainActivity takes each share once: started by it, already running, turned, or back after its process died. */
@RunWith(AndroidJUnit4::class)
@LooperMode(LooperMode.Mode.PAUSED)
class ShareStartTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()

    @After
    fun clear() {
        SharedInbox.pending.value?.let(SharedInbox::giveUp)
    }

    private fun send(text: String) = Intent(Intent.ACTION_SEND).setClass(context, MainActivity::class.java).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
    private fun waiting() = runBlocking { SharedInbox.pending.value?.content?.await()?.text }

    /** What a dead process leaves: nothing in memory, its files as they were. */
    @Suppress("UNCHECKED_CAST")
    private fun die() {
        val inbox = SharedInbox::class.java.getDeclaredField("inbox").apply { isAccessible = true }.get(null) as MutableStateFlow<IncomingShare?>
        inbox.value = null
    }

    @Test
    fun aColdStartAndAWarmOne() {
        val controller = Robolectric.buildActivity(MainActivity::class.java, send("cold")).create()
        assertEquals("cold", waiting())
        val cold = SharedInbox.pending.value
        controller.newIntent(send("warm"))
        assertEquals("the newer takes its place", "warm", waiting())
        assertNotEquals(cold!!.id, SharedInbox.pending.value!!.id)
        controller.newIntent(Intent(Intent.ACTION_MAIN))
        assertEquals("anything else leaves it", "warm", waiting())
    }

    private fun left(name: String, days: Int) = java.io.File(context.cacheDir, "shares/$name").apply {
        java.io.File(this, "0").mkdirs()
        java.io.File(this, "0/a.txt").writeText("x")
        setLastModified(System.currentTimeMillis() - days * 24 * 60 * 60 * 1000L)
    }

    @Test
    fun startingSweepsWhatAnEarlierShareLeftAfterTwoDays() {
        val old = left("old", 3)
        val recent = left("recent", 1)
        val controller = Robolectric.buildActivity(MainActivity::class.java, Intent(Intent.ACTION_MAIN)).setup()
        assertTrue("not before the first screen is up", old.exists())
        val until = System.currentTimeMillis() + 20_000
        while (old.exists() && System.currentTimeMillis() < until) {
            shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(200))
            Thread.sleep(20)
        }
        assertFalse(old.exists())
        assertTrue(recent.exists())
        controller.pause().stop().destroy()
    }

    @Test
    fun aShareStillWaitingIsNeverSweptAndSigningOutTakesTheRest() {
        Robolectric.buildActivity(MainActivity::class.java, send("waits")).create()
        waiting()
        val share = SharedInbox.pending.value!!
        share.directory.setLastModified(1)
        SharedInbox.sweep(context)
        assertTrue(share.directory.exists())
        val recent = left("recent", 0)
        SharedInbox.wipe(context)
        assertTrue(share.directory.exists())
        assertFalse(recent.exists())
    }

    @Test
    fun anActivityMadeAgainReadsNoIntentAgain() {
        val controller = Robolectric.buildActivity(MainActivity::class.java, send("once")).create()
        waiting()
        val share = SharedInbox.pending.value!!
        val state = Bundle().also { controller.saveInstanceState(it) }
        Robolectric.buildActivity(MainActivity::class.java, send("once")).create(state)
        assertSame("the one that waits still does", share, SharedInbox.pending.value)

        // Its process died with the picker up: the same share, from Happy's own copy.
        die()
        Robolectric.buildActivity(MainActivity::class.java, send("not read")).create(state)
        assertEquals(share.id to "once", SharedInbox.pending.value!!.id to waiting())

        // Its chat was chosen before: nothing is shared again.
        SharedInbox.taken(SharedInbox.pending.value!!)
        val done = Bundle().also { controller.saveInstanceState(it) }
        Robolectric.buildActivity(MainActivity::class.java, send("once")).create(done)
        assertNull(SharedInbox.pending.value)

        // Nor from Recents, where the task still holds the intent it was started with.
        Robolectric.buildActivity(MainActivity::class.java, send("once").addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)).create()
        assertNull(SharedInbox.pending.value)
        shadowOf(Looper.getMainLooper()).idle()
    }
}
