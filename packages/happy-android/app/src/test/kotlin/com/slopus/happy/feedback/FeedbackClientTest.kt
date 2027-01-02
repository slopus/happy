package com.slopus.happy.feedback

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.IOException
import java.net.InetAddress

/** One request to the one intake, which says what the report says and not who sent it; and the draft's file. */
@RunWith(AndroidJUnit4::class)
class FeedbackClientTest {
    private val server = MockWebServer()
    private val report = FeedbackReport("00000000-0000-4000-8000-000000000001", "Ça marche 😀", "2027.1.1", "Android 16", null, null)

    @Before fun setUp() = server.start(InetAddress.getByName("127.0.0.1"), 0)

    @After fun tearDown() = server.close()

    private fun client() = FeedbackClient(OkHttpClient()) { "http://127.0.0.1:${server.port}" }

    @Test
    fun itPostsTheBodyAndNothingAboutThePerson() = runBlocking {
        server.enqueue(MockResponse(code = 204))
        assertEquals(FeedbackAnswer(204), client().post(report))
        val request = server.takeRequest()
        assertEquals("POST /v0/feedback HTTP/1.1", request.requestLine)
        assertEquals("application/json", request.headers["Content-Type"])
        assertArrayEquals(report.body(), request.body!!.toByteArray())
        assertTrue("plain UTF-8", "Ça marche 😀" in request.body!!.utf8())
        // Only what HTTP itself needs beside the content type.
        assertEquals(setOf("host", "connection", "accept-encoding", "user-agent", "content-type", "content-length"), request.headers.names().map { it.lowercase() }.toSet())
    }

    @Test
    fun aWaitIsReadAndARedirectIsNotFollowed() = runBlocking {
        server.enqueue(MockResponse.Builder().code(429).addHeader("Retry-After", "3600").body("""{"code":"full","error":"x"}""").build())
        assertEquals(FeedbackAnswer(429, 3_600), client().post(report))
        server.enqueue(MockResponse.Builder().code(307).addHeader("Location", "/elsewhere").build())
        assertEquals(307, client().post(report).status)
        assertEquals(2, server.requestCount)
    }

    @Test
    fun noAnswerIsAnIoException() = runBlocking {
        val client = client()
        server.close()
        try {
            client.post(report)
            fail("no answer")
        } catch (_: IOException) {
        }
    }

    /** `adb shell setprop debug.happy.feedback_host`, in a debug build: this computer alone. */
    @Test
    fun onlyLoopbackStandsInForTheIntake() {
        for (yes in listOf("http://127.0.0.1:8099", "http://localhost:8099/")) assertTrue(yes, FeedbackClient.isLoopback(yes))
        for (no in listOf("http://10.0.0.1:80", "https://example.com", "http://127.0.0.1.example.com", "http://127.0.0.1:80/v0", "")) assertFalse(no, FeedbackClient.isLoopback(no))
        assertEquals("https://api.example.com", FeedbackClient.originOf("https://api.example.com"))
    }

    @Test
    fun theDraftsFileComesBackWholeAndGoesWithTheDraft() {
        val folder = File(ApplicationProvider.getApplicationContext<android.content.Context>().noBackupFilesDir, "feedback-test").apply { mkdirs() }
        val drafts = FeedbackDraftFile.of(folder)
        assertNull(drafts.load())
        val draft = FeedbackDraft("Ça marche 😀", FeedbackAttempt(report, FeedbackContext("1", FeedbackPlace(FeedbackPlaceKind.Page, "happy://settings/general"))))
        drafts.save(draft)
        assertEquals(draft, FeedbackDraftFile.of(folder).load())
        drafts.save(null)
        assertEquals(0, folder.listFiles()!!.size)
        File(folder, "feedback-draft").writeText("{")
        assertNull("one that can't be read is none", drafts.load())
    }
}
