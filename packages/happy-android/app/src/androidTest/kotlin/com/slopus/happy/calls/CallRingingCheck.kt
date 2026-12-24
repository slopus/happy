package com.slopus.happy.calls

import android.app.Notification
import android.app.NotificationManager
import android.telecom.TelecomManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * A ringing push on a device: the call's full-screen notification and the system's incoming
 * call (the self-managed ConnectionService) come up from the push alone, and its `ended`
 * push takes both away. Debug checks only.
 */
@RunWith(AndroidJUnit4::class)
class CallRingingCheck {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext

    private fun ringing(): Notification? = context.getSystemService(NotificationManager::class.java).activeNotifications
        .firstOrNull { it.tag?.startsWith("call:") == true }?.notification

    @Test
    fun aRingingPushRingsUntilItsEndedPush() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val system = CallSystem(context, scope, storeOf = { null }, open = { _, _ -> })
        CallTelecom.system = system
        val ring = CallPush(CallPush.Event.Ring, "k3v9q2m8x7c4b1n6z5w0r2t8", "u-ada", "call_check", "dm_check", "Grace Hopper", System.currentTimeMillis() + 30_000)
        system.pushed(ring, "connection")
        delay(1_500)
        assertEquals(listOf("call_check"), system.ringing.value.map { it.callId })
        val notification = ringing()
        assertNotNull("the ringing notification", notification)
        assertEquals(Notification.CATEGORY_CALL, notification!!.category)
        assertNotNull("full screen", notification.fullScreenIntent)
        // CallStyle titles it with the caller, as the system's calls are.
        assertEquals("Grace Hopper", notification.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString())
        val telecom = context.getSystemService(TelecomManager::class.java)
        val inCall = try { telecom.isInManagedCall } catch (_: SecurityException) { null }
        android.util.Log.i("CallInterop", "ringing: notification up, system call ringing=${inCall}")

        system.pushed(ring.copy(event = CallPush.Event.Ended), "connection")
        delay(1_000)
        assertTrue(system.ringing.value.isEmpty())
        assertNull("the ringing notification went", ringing())
        scope.cancel()
    }
}
