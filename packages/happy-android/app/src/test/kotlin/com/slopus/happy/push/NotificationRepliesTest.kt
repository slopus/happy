package com.slopus.happy.push

import com.slopus.happy.model.settings.PushPermissionStatus
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Test

class NotificationRepliesTest {
    private val replies = NotificationReplies()
    private val card = "a1" to "notifications"

    @Test fun aLongTransientFailureRetriesUntilAcknowledged() = runTest {
        var attempts = 0
        var delivered = 0
        repeat(2) {
            replies.deliver("one", { true }, { PushPermissionStatus.Granted }, { card }) { _, _ ->
                if (++attempts <= 6) throw java.io.IOException("offline")
                delivered++
            }
            assertEquals(1, delivered)
        }
        assertEquals(7, attempts)
    }

    @Test fun retryNeverTransfersADecisionToAnotherNotificationCard() = runTest {
        var attempts = 0
        replies.deliver("one", { true }, { PushPermissionStatus.Granted }, { if (attempts == 0) card else "a2" to "notifications" }) { _, _ ->
            if (++attempts == 1) throw java.io.IOException("offline")
        }
        assertEquals(1, attempts)
    }

    @Test fun permissionChangesAndOverlappingDeliveryCannotSendAnotherAnswer() = runTest {
        var status = PushPermissionStatus.Granted
        var attempts = 0
        replies.deliver("one", { true }, { status }, { card }) { _, _ ->
            attempts++
            status = PushPermissionStatus.Denied
            throw java.io.IOException("offline")
        }
        assertEquals(1, attempts)
        replies.deliver("one", { true }, { status }, { card }) { _, installed ->
            attempts++
            assertEquals(false, installed)
            replies.deliver("one", { true }, { status }, { card }) { _, _ -> attempts++ }
        }
        assertEquals(2, attempts)
    }

    @Test fun identicalItemIdsOnSeparateConnectionsAndRetryAfterFailure() = runTest {
        val delivered = mutableListOf<Pair<String, Boolean>>()
        var attempts = 0
        for (id in listOf("one", "two", "one")) {
            val permission = if (id == "one") PushPermissionStatus.Granted else PushPermissionStatus.Denied
            replies.deliver(id, { true }, { permission }, { card }) { _, installed ->
                if (++attempts == 1) throw java.io.IOException("offline")
                delivered += id to installed
            }
        }
        assertEquals(3, attempts)
        assertEquals(listOf("one" to true, "two" to false), delivered)
    }

    @Test fun noReplyWithoutConsentOrDecisionOrAfterTheCardChanged() = runTest {
        var consent = false
        val granted = { PushPermissionStatus.Granted }
        val unexpected: suspend (String, Boolean) -> Unit = { _, _ -> throw AssertionError("unexpected reply") }
        replies.deliver("one", { consent }, granted, { throw AssertionError("unexpected read") }, unexpected)
        consent = true
        replies.deliver("one", { consent }, granted, { consent = false; card }, unexpected)
        replies.deliver("one", { true }, { PushPermissionStatus.Undetermined }, { card }, unexpected)
        var reads = 0
        var attempts = 0
        replies.deliver("one", { true }, granted, { if (++reads == 1) card else "a2" to "profile" }) { _, _ ->
            attempts++
            throw java.io.IOException("response lost")
        }
        assertEquals(1, attempts)
        assertEquals(2, reads)
    }
}
