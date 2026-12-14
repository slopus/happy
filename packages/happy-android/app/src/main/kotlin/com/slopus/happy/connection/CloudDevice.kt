package com.slopus.happy.connection

import android.content.Context
import android.os.Build
import com.slopus.happy.BuildConfig
import com.slopus.happy.crypto.CanonicalBase64Url
import com.slopus.happy.push.InstallationId
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response

/** Metadata for the cluster's token endpoints only. The relay, tenant and arbitrary OAuth issuers share this HTTP stack. */
internal class CloudDevice(private val api: AgentOrigin, private val header: () -> String) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val url = request.url
        val cluster = url.isHttps && url.host == api.host && url.port == api.port
        if (!cluster || request.method != "POST" || !tokenRoute(url.encodedPath)) return chain.proceed(request)
        return chain.proceed(request.newBuilder().header("Happy-Device", header()).build())
    }

    private fun tokenRoute(path: String) = when (path) {
        "/v1/session", "/token", "/v1/phone-pairing/redeem", "/v1/device-grants" -> true
        else -> SERVER_TOKEN.matches(path)
    }

    companion object {
        private val SERVER_TOKEN = Regex("/v1/servers/[^/]+/token")
        private val SAFE_ID = Regex("[a-zA-Z0-9_-]{1,64}")

        /** Only public build fields and the same random installation UUID as the environment report. */
        fun encode(tablet: Boolean, model: String, osVersion: String, appVersion: String, deviceId: String?): String {
            fun field(value: String, limit: Int) = value.filterNot(Char::isISOControl).trim().take(limit)
                .dropLastWhile(Char::isHighSurrogate).trimEnd().ifEmpty { "unknown" }
            val json = buildJsonObject {
                put("deviceKind", if (tablet) "tablet" else "phone")
                put("platform", "android")
                put("model", field(model, 100))
                put("osVersion", field(osVersion, 64))
                put("appVersion", field(appVersion, 40))
                deviceId?.trim()?.takeIf(SAFE_ID::matches)?.let { put("deviceId", it) }
            }
            return CanonicalBase64Url.encode(json.toString().encodeToByteArray())
        }
    }
}

/** All cluster credentials use this client. Read the installation file on the network thread, only if needed. */
internal fun OkHttpClient.withCloudDevice(context: Context, installation: InstallationId): OkHttpClient {
    val api = HappyCloud.api ?: return this
    val device = CloudDevice(api) {
        CloudDevice.encode(context.resources.configuration.smallestScreenWidthDp >= 600, Build.MODEL, Build.VERSION.RELEASE,
            BuildConfig.VERSION_NAME, runCatching { installation.getOrCreate() }.getOrNull())
    }
    return newBuilder().followRedirects(false).followSslRedirects(false).apply { interceptors().add(0, device) }.build()
}
