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
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RuntimeEnvironment
import java.io.File
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class CloudDeviceStorageTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val http = OkHttpClient.Builder().addInterceptor { chain ->
        Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(200).message("test").body("".toResponseBody()).build()
    }.build()

    private fun device(installation: InstallationId, path: String): Map<String, String> {
        val request = Request.Builder().url(HappyCloud.api!!.value + path).post("".toRequestBody()).build()
        return http.withCloudDevice(installation).newCall(request).execute().use { response ->
            val encoded = requireNotNull(response.request.header("Happy-Device"))
            Json.parseToJsonElement(CanonicalBase64Url.decode(encoded)!!.decodeToString()).jsonObject.mapValues { it.value.jsonPrimitive.content }
        }
    }

    @Test fun foldingAndReopeningKeepsTheOriginalPhoneAndTabletClassifications() {
        for ((initial, changed, kind) in listOf(Triple(411, 800, "phone"), Triple(600, 359, "tablet"))) {
            val install = object : ContextWrapper(context) {
                override fun getNoBackupFilesDir() = File(context.noBackupFilesDir, kind).also { it.mkdirs() }
            }
            RuntimeEnvironment.setQualifiers("+sw${initial}dp")
            assertEquals(initial, install.resources.configuration.smallestScreenWidthDp)
            val original = InstallationId(install)
            val login = device(original, "/v1/session")
            assertEquals(kind, login["deviceKind"])
            assertEquals(original.getOrCreate(), login["deviceId"])
            RuntimeEnvironment.setQualifiers("+sw${changed}dp")
            assertEquals(changed, install.resources.configuration.smallestScreenWidthDp)
            assertEquals(login, device(original, "/token"))
            assertEquals(login, device(InstallationId(install), "/v1/device-grants"))
        }
    }

    @Test fun simultaneouslyStartingPushAndSignInSeeOneInstallation() {
        val count = 12
        val ready = CyclicBarrier(count)
        val pool = Executors.newFixedThreadPool(count)
        try {
            val results = List(count) {
                pool.submit<Pair<String, Boolean>> {
                    val instance = InstallationId(context)
                    ready.await(10, TimeUnit.SECONDS)
                    instance.getOrCreate() to instance.isTablet()
                }
            }.map { it.get(15, TimeUnit.SECONDS) }.toSet()
            assertEquals(1, results.size)
            val restarted = InstallationId(context)
            assertTrue(results.contains(restarted.getOrCreate() to restarted.isTablet()))
        } finally {
            pool.shutdownNow()
        }
    }

    @Test fun installationStorageFailureDoesNotStrandRefreshOrInferenceOffload() {
        var offline = true
        val storage = object : ContextWrapper(context) {
            override fun getNoBackupFilesDir(): File = if (offline) error("storage unavailable") else context.noBackupFilesDir
        }
        val installation = InstallationId(storage)
        RuntimeEnvironment.setQualifiers("+sw411dp")
        for (path in listOf("/token", "/v1/device-grants")) {
            val metadata = device(installation, path)
            assertEquals("android", metadata["platform"])
            assertEquals("phone", metadata["deviceKind"])
            assertFalse("deviceId" in metadata)
            RuntimeEnvironment.setQualifiers("+sw800dp")
        }
        offline = false
        val recovered = device(installation, "/token")
        assertEquals("phone", recovered["deviceKind"])
        assertTrue("deviceId" in recovered)
        assertEquals(recovered, device(InstallationId(storage), "/v1/device-grants"))
    }

    @Test fun unreadableIdNeverGetsReplacedByAnEphemeralOne() {
        val file = File(context.noBackupFilesDir, InstallationId.UUID_FILE_NAME)
        assertTrue(file.mkdir()) // Opening it as a UUID file fails until the directory goes away.
        val installation = InstallationId(context)
        assertFalse("deviceId" in device(installation, "/token"))
        assertTrue(file.delete())
        val existing = java.util.UUID.randomUUID().toString()
        file.writeText(existing)
        assertEquals(existing, device(installation, "/token")["deviceId"])
    }
}
