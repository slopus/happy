package com.slopus.happy.agent

import android.content.Context
import android.net.http.HttpEngine
import android.net.http.HttpException
import android.net.http.UrlRequest
import android.net.http.UrlResponseInfo
import android.os.SystemClock
import androidx.annotation.RequiresApi
import java.nio.ByteBuffer
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/** Public GETs only. Each series gets its own connection pool and in-memory Alt-Svc state. */
@RequiresApi(34)
internal object QuicTrial {
    private const val TRACE = "/cdn-cgi/trace"
    private const val READY = "/readyz"
    private const val MAX_BYTES = 8192
    private enum class Mode { Default, Hint, Off }

    suspend fun run(context: Context, log: (String) -> Unit) {
        val callbacks = Executors.newSingleThreadExecutor()
        try {
            for (mode in Mode.entries) for (label in listOf("admin", "api")) {
                val host = "$label.happy-clusters.com"
                val series = "quic mode=${mode.name.lowercase()} host=$label"
                currentCoroutineContext().ensureActive()
                try {
                    val start = SystemClock.elapsedRealtime()
                    val engine = HttpEngine.Builder(context)
                        .setUserAgent("HappyNetTrial")
                        .setEnableHttp2(true)
                        .setEnableHttpCache(HttpEngine.Builder.HTTP_CACHE_DISABLED, 0L)
                        .apply {
                            when (mode) {
                                Mode.Default -> Unit
                                Mode.Hint -> setEnableQuic(true).addQuicHint(host, 443, 443)
                                Mode.Off -> setEnableQuic(false)
                            }
                        }.build()
                    try {
                        log("$series buildMs=${SystemClock.elapsedRealtime() - start}")
                        val paths = if (label == "admin") listOf(TRACE, TRACE, READY, READY) else List(4) { TRACE }
                        for ((index, path) in paths.withIndex()) {
                            if (index > 0) delay(350)
                            val timing = get(engine, callbacks, "https://$host$path")
                            log("$series route=$path trial=${index + 1} $timing")
                        }
                    } finally {
                        engine.shutdown()
                    }
                } catch (_: Exception) {
                    currentCoroutineContext().ensureActive()
                    log("$series unavailable")
                }
            }
        } finally {
            callbacks.shutdown()
        }
    }

    private suspend fun get(engine: HttpEngine, executor: Executor, url: String): String {
        val done = CompletableDeferred<String>()
        val buffer = ByteBuffer.allocateDirect(128)
        val start = SystemClock.elapsedRealtime()
        fun elapsed() = SystemClock.elapsedRealtime() - start
        fun failed() = "proto=- totalMs=${elapsed()}"
        val callback = object : UrlRequest.Callback {
            private var head = -1L
            private var first = -1L
            private var second = -1L
            private var remaining = MAX_BYTES

            override fun onRedirectReceived(request: UrlRequest, info: UrlResponseInfo, newLocationUrl: String) {
                request.cancel()
            }

            override fun onResponseStarted(request: UrlRequest, info: UrlResponseInfo) {
                head = elapsed()
                request.read(buffer)
            }

            override fun onReadCompleted(request: UrlRequest, info: UrlResponseInfo, byteBuffer: ByteBuffer) {
                // Force incremental delivery even for a short trace. Never decode or retain its contents.
                if (first < 0) first = elapsed() else if (second < 0) second = elapsed()
                remaining -= byteBuffer.position()
                if (remaining <= 0) return request.cancel()
                byteBuffer.clear()
                byteBuffer.limit(minOf(remaining, byteBuffer.capacity()))
                request.read(byteBuffer)
            }

            override fun onSucceeded(request: UrlRequest, info: UrlResponseInfo) {
                val total = elapsed()
                val protocol = when (val name = info.negotiatedProtocol) {
                    "h3", "h2", "http/1.1", "http/1.0" -> name
                    else -> when {
                        name.startsWith("h3-") -> "h3-draft"
                        name.startsWith("quic/") -> "quic"
                        else -> "unknown"
                    }
                }
                done.complete("proto=$protocol headMs=$head firstMs=$first secondMs=$second totalMs=$total")
            }

            override fun onCanceled(request: UrlRequest, info: UrlResponseInfo?) { done.complete(failed()) }
            override fun onFailed(request: UrlRequest, info: UrlResponseInfo?, error: HttpException) { done.complete(failed()) }
        }
        val request = engine.newUrlRequestBuilder(url, executor, callback)
            .setHttpMethod("GET").setCacheDisabled(true).build()
        currentCoroutineContext().ensureActive()
        request.start()
        try {
            return withTimeoutOrNull(8_000) { done.await() } ?: failed()
        } finally {
            if (!done.isCompleted) {
                request.cancel()
                // Keep the executor and engine alive until the terminal callback on timeout or teardown.
                withContext(NonCancellable) { withTimeoutOrNull(1_000) { done.await() } }
            }
        }
    }
}
