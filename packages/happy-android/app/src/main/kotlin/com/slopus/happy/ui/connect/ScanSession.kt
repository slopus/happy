package com.slopus.happy.ui.connect

import android.os.SystemClock
import com.slopus.happy.connection.ComputerCode
import com.slopus.happy.connection.PrismPrefix
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import okhttp3.Call

/** Keep the four-second limit across pauses of the same scanner, even if the face changes. */
internal class PrismWake(
    private val send: (Int) -> Call?,
    private val clock: () -> Long = SystemClock::elapsedRealtime,
) {
    private var next = 0L
    private var call: Call? = null

    fun seen(face: Int) {
        if (face !in 0..0x7ffff) return
        val now = clock()
        if (now < next) return
        next = now + 4000
        call?.cancel()
        call = send(face)
    }

    fun cancel() { call?.cancel() }
}

/** All decisions run on the main thread. A QR can win while the H lookup is in flight. */
internal class ScanSession(
    private val scope: CoroutineScope,
    private val resolve: suspend (PrismPrefix) -> ComputerCode?,
    private val onProgress: (pages: Int, failed: Boolean) -> Unit,
    private val onDecoded: (String) -> Unit,
    private val wake: PrismWake? = null,
) {
    private var pending: Job? = null
    private var lastFailed: PrismPrefix? = null
    private var closed = false

    fun prism(reading: PrismReading) {
        if (closed || pending?.isActive == true) return
        if (reading.pages in 0..3) {
            onProgress(reading.pages, lastFailed != null && reading.pages == 0)
            if (reading.pages > 0) wake?.seen(reading.wakeFace)
            return
        }
        if (reading.pages != 4) return
        val prefix = reading.prefix?.let(PrismPrefix::parse) ?: return
        // A looping animation mustn't keep asking about the same expired code.
        if (lastFailed?.value == prefix.value) {
            onProgress(0, true)
            return
        }
        onProgress(4, false)
        pending = scope.launch {
            val code = resolve(prefix)
            if (closed) return@launch
            if (code != null) {
                // Exactly the existing, locally constructed computer QR. The
                // normal signed claim and emoji confirmation still follow.
                decoded(ComputerCode.PREFIX + code.key)
            } else {
                lastFailed = prefix
                onProgress(0, true)
            }
        }
    }

    fun decoded(text: String) {
        if (closed) return
        close()
        onDecoded(text)
    }

    fun close() {
        closed = true
        pending?.cancel()
        wake?.cancel()
        lastFailed = null
    }
}
