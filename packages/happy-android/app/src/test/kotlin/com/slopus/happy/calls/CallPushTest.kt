package com.slopus.happy.calls

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The ringing pushes as happy-cluster's `calls/voip-push` sends them, every value a string. */
class CallPushTest {
    private val instance = "k3v9q2m8x7c4b1n6z5w0r2t8"
    private val ring = """{"kind":"happy.cloud.calls.v1","event":"ring","callId":"call_1","channelId":"dm_1","instanceId":"$instance","userId":"u-ada","callerId":"u-grace","callerName":"Grace Hopper","isVideo":"false","expiresAt":"1765900045000","notificationId":"$instance:call:call_1:u-ada"}"""

    @Test fun aRingNamesTheCallTheCallerAndWhenItStops() {
        val push = CallPush.parse(ring)
        assertEquals(CallPush(CallPush.Event.Ring, instance, "u-ada", "call_1", "dm_1", "Grace Hopper", 1_765_900_045_000), push)
        assertTrue(CallPush.owns(ring))
    }

    @Test fun anEndedPushStopsTheRinging() {
        val ended = """{"kind":"happy.cloud.calls.v1","event":"ended","reason":"answered","callId":"call_1","channelId":"dm_1","instanceId":"$instance","userId":"u-ada","notificationId":"$instance:call:call_1:u-ada:ended"}"""
        assertEquals(CallPush.Event.Ended, CallPush.parse(ended)?.event)
    }

    @Test fun aServerBeforeRingingPushesRingsWithoutCallerOrDeadline() {
        val older = """{"kind":"happy.cloud.calls.v1","instanceId":"$instance","userId":"u-ada","channelId":"dm_1","callId":"call_1"}"""
        val push = CallPush.parse(older)
        assertEquals(CallPush.Event.Ring, push?.event)
        assertNull(push?.callerName)
        assertNull(push?.expiresAt)
    }

    @Test fun anythingElseIsNotACall() {
        assertNull(CallPush.parse(ring.replace("\"isVideo\":\"false\"", "\"isVideo\":\"true\"")))
        assertNull(CallPush.parse(ring.replace("\"event\":\"ring\"", "\"event\":\"hold\"")))
        assertNull(CallPush.parse(ring.replace("call_1\",\"channelId", "../x\",\"channelId")))
        assertFalse(CallPush.owns("""{"kind":"happy.cloud.messaging.v1"}"""))
        assertNull(CallPush.parse(null))
    }
}
