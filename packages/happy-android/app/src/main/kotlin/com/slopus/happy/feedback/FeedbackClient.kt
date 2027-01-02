package com.slopus.happy.feedback

import com.slopus.happy.BuildConfig
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** What the intake answered: its status, and how long to wait where it said so. Its words are never shown. */
data class FeedbackAnswer(val status: Int, val retryAfterSeconds: Long? = null)

/** Sends one report, once. Throws [IOException] when no answer came. */
fun interface FeedbackPost {
    suspend fun post(report: FeedbackReport): FeedbackAnswer
}

/**
 * The Happy team's intake, `POST [origin]/v0/feedback`: Happy Cloud's API
 * in every mode, whatever the app is connected to and whether or not that
 * answers. Nobody signs in to it, so a request carries its content type
 * and nothing that says who sent it: no token, no cookie.
 */
class FeedbackClient(http: OkHttpClient, private val origin: () -> String?) : FeedbackPost {
    private val http = http.newBuilder()
        .callTimeout(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        .cookieJar(okhttp3.CookieJar.NO_COOKIES)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    override suspend fun post(report: FeedbackReport): FeedbackAnswer {
        val url = origin()?.toHttpUrlOrNull()?.newBuilder()?.encodedPath("/v0/feedback")?.build() ?: throw IOException("No feedback intake")
        val request = Request.Builder().url(url).post(report.body().toRequestBody(JSON)).build()
        return suspendCancellableCoroutine { waiting ->
            val call = http.newCall(request)
            waiting.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) = waiting.resumeWithException(e)
                override fun onResponse(call: Call, response: Response) =
                    waiting.resume(response.use { FeedbackAnswer(it.code, it.header("Retry-After")?.trim()?.toLongOrNull()) })
            })
        }
    }

    companion object {
        private const val TIMEOUT_SECONDS = 20L
        private val JSON = "application/json".toMediaType()

        /**
         * [origin], but in a debug build
         * `adb shell setprop debug.happy.feedback_host http://127.0.0.1:<port>`
         * names a local stand-in (`adb reverse` to it): loopback alone, and
         * gone from release builds.
         */
        fun originOf(origin: String?): String? {
            if (!BuildConfig.DEBUG) return origin
            val host = try {
                Class.forName("android.os.SystemProperties").getMethod("get", String::class.java).invoke(null, "debug.happy.feedback_host") as? String
            } catch (_: Exception) {
                null
            }
            return host?.takeIf(::isLoopback) ?: origin
        }

        internal fun isLoopback(value: String): Boolean = Regex("http://(127\\.0\\.0\\.1|localhost)(:[0-9]{1,5})?/?").matches(value)
    }
}
