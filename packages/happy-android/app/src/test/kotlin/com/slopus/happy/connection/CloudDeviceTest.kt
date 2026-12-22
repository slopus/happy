package com.slopus.happy.connection

import com.slopus.happy.crypto.CanonicalBase64Url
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
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CloudDeviceTest {
    private fun decode(value: String) = Json.parseToJsonElement(CanonicalBase64Url.decode(value)!!.decodeToString())
        .jsonObject.mapValues { it.value.jsonPrimitive.content }

    @Test fun theHeaderContainsOnlyBoundedBuildFieldsAndAnOptionalInstallationId() {
        val header = CloudDevice.encode(false, " Pixel テスト \n", " 17 ", " 2026.12.5 ", " 1234-abcd ")
        assertTrue(header.matches(Regex("[a-zA-Z0-9_-]+")))
        assertEquals(mapOf(
            "deviceKind" to "phone", "platform" to "android", "model" to "Pixel テスト", "osVersion" to "17",
            "appVersion" to "2026.12.5", "deviceId" to "1234-abcd",
        ), decode(header))
        val tablet = decode(CloudDevice.encode(true, "m".repeat(101), "o".repeat(66), "a".repeat(41), "private device"))
        assertFalse("deviceId" in tablet)
        assertEquals("tablet", tablet["deviceKind"])
        assertEquals(100, tablet["model"]!!.length)
        assertEquals(64, tablet["osVersion"]!!.length)
        assertEquals(40, tablet["appVersion"]!!.length)
        val empty = decode(CloudDevice.encode(false, "\n", " ", "", "x".repeat(65)))
        assertTrue(empty.values.all { it.isNotBlank() })
        assertFalse("deviceId" in empty)
    }

    @Test fun onlyTheConfiguredClusterTokenRoutesGetThisHeader() {
        val http = OkHttpClient.Builder().addInterceptor(CloudDevice(apiOrigin) { "device" }).addInterceptor { chain ->
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("test").body("".toResponseBody()).build()
        }.build()
        fun sent(url: String, post: Boolean = true): String? {
            val request = Request.Builder().url(url).apply { if (post) post("".toRequestBody()) }.build()
            return http.newCall(request).execute().use { it.request.header("Happy-Device") }
        }
        for (path in listOf("/token", "/v1/session", "/v1/servers/acme/token", "/v1/phone-pairing/redeem", "/v1/device-grants")) {
            assertEquals("device", sent(apiOrigin.value + path))
            assertNull(sent(apiOrigin.value + path, false))
            assertNull(sent(relayOrigin.value + path))
            assertNull(sent("https://other.example$path"))
            assertNull(sent("https://${apiOrigin.host}:444$path"))
            assertNull(sent("http://${apiOrigin.host}$path"))
        }
        for (path in listOf("/v2/auth/sign-in-request/result", "/v1/servers", "/v1/phone-pairing/claim", "/revoke")) {
            assertNull(sent(apiOrigin.value + path))
        }
    }
}
