package com.slopus.happy.calls

import android.os.Process
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * A real call on a device against a relay the host runs (the recorder's interop rig): the
 * phone's own microphone, encoder, frame-v1, the shared core and its decoders and speaker,
 * with the desktop's own broadcast (`p1`) and a host participant (`host`) in the call.
 * Skipped unless the rig's arguments are given:
 *
 * `am instrument -w -e class com.slopus.happy.calls.CallInteropCheck -e relayPort <port>
 *  -e namespace calls/<call> -e participant <id> -e key <base64> -e seconds 30 …`
 *
 * The relay is dialed at `http://10.0.2.2:<port>/` (the emulator's host), whose certificate
 * moq-tokio pins from the relay's own HTTP listener. Debug checks only, never in an APK we ship.
 */
@RunWith(AndroidJUnit4::class)
class CallInteropCheck {
    @Test
    fun aTwoWayCallThroughTheHostsRelay() = runBlocking {
        val args = InstrumentationRegistry.getArguments()
        val port = args.getString("relayPort")
        assumeTrue("no rig", port != null)
        val namespace = args.getString("namespace")!!
        val participant = args.getString("participant")!!
        val key = Base64.decode(args.getString("key")!!, Base64.DEFAULT)
        val seconds = args.getString("seconds")?.toLong() ?: 30
        val host = args.getString("host") ?: "10.0.2.2"
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val session = CallSession(
            CallRelay("http://$host:$port/", null, listOf("moq-transport-18"), System.currentTimeMillis() + 3_600_000),
            namespace, "$namespace/$participant", participant, "mp4a.40.2", "opus", key,
        )
        val links = mutableListOf<CallLinkStatus>()
        val microphones = mutableListOf<CallMicrophone>()
        val heard = ConcurrentHashMap<String, Boolean>()
        var spoke = false
        val handlers = object : CallMediaHandlers {
            override fun linkUpdated(status: CallLinkStatus) { synchronized(links) { links += status }; Log.i(TAG, "link $status") }
            override fun microphoneUpdated(microphone: CallMicrophone) { synchronized(microphones) { microphones += microphone }; Log.i(TAG, "microphone $microphone") }
            override fun peerUpdated(participantId: String, peer: CallPeerMedia?) { if (peer?.heard == true) heard[participantId] = true; Log.i(TAG, "peer $participantId $peer") }
            override fun selfSpeakingUpdated(speaking: Boolean) { if (speaking) spoke = true }
        }
        assumeTrue("the shared core is in this build", CoreCallTransport.available)
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val cpuBefore = cpuMs()
        val wallBefore = SystemClock.elapsedRealtime()
        val media = CallMedia(session, CoreCallTransport.factory, AndroidCallAudio(context), handlers, scope)
        media.participantsUpdate(mapOf("p1" to "$namespace/p1", "host" to "$namespace/host"))
        var peak = 0f
        repeat(seconds.toInt()) {
            delay(1_000)
            peak = maxOf(peak, media.level("host"), media.level("p1"))
            Log.i(TAG, "t=${it + 1}s ${media.stats()} host=${media.level("host")} p1=${media.level("p1")} self=${media.level(null)}")
        }
        val stats = media.stats()
        val cpu = cpuMs() - cpuBefore
        val wall = SystemClock.elapsedRealtime() - wallBefore
        media.close()
        delay(500)
        scope.cancel()
        val summary = "stats=$stats heard=${heard.keys} peak=$peak links=$links microphones=$microphones cpu=${cpu}ms over ${wall}ms (${"%.1f".format(100.0 * cpu / wall)}% of one core)"
        Log.i(TAG, summary)
        InstrumentationRegistry.getInstrumentation().sendStatus(0, android.os.Bundle().apply { putString("summary", summary) })
        assertTrue("connected: $links", links.any { it == CallLinkStatus.Connected })
        assertTrue("the microphone was on: $microphones", microphones.any { it == CallMicrophone.On })
        assertTrue("frames went out: $stats", stats.framesSent > seconds * 30)
        assertTrue("frames came in: $stats", stats.framesReceived > 100)
        assertEquals("nothing dropped: $stats", 0L, stats.framesDropped)
        assertTrue("both voices were heard: ${heard.keys}", heard.keys.containsAll(listOf("p1", "host")))
    }

    /** This process's CPU time, user and system, in ms. */
    private fun cpuMs(): Long {
        val fields = File("/proc/${Process.myPid()}/stat").readText().substringAfterLast(')').trim().split(' ')
        val ticks = fields[11].toLong() + fields[12].toLong()
        return ticks * 1000 / 100
    }

    private companion object {
        const val TAG = "CallInterop"
    }
}
