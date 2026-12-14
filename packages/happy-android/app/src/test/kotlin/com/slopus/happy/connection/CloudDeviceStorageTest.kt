package com.slopus.happy.connection

import android.content.Context
import android.content.ContextWrapper
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.crypto.CanonicalBase64Url
import com.slopus.happy.push.InstallationId
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class CloudDeviceStorageTest {
    @Test fun installationStorageFailureDoesNotStrandRefreshOrInferenceOffload() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val installation = InstallationId(object : ContextWrapper(context) {
            override fun getNoBackupFilesDir(): File = error("storage unavailable")
        })
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("test").body("".toResponseBody()).build()
        }.build().withCloudDevice(context, installation)
        for (path in listOf("/token", "/v1/device-grants")) {
            val request = Request.Builder().url(HappyCloud.api!!.value + path).post("".toRequestBody()).build()
            http.newCall(request).execute().use { response ->
                val encoded = requireNotNull(response.request.header("Happy-Device"))
                val device = Json.parseToJsonElement(CanonicalBase64Url.decode(encoded)!!.decodeToString()).jsonObject
                assertEquals("android", device["platform"]!!.jsonPrimitive.content)
                assertFalse("deviceId" in device)
            }
        }
    }
}
