package com.slopus.happy.ui.connection

import android.os.Looper
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.DesktopCode
import com.slopus.happy.connection.DesktopIssue
import com.slopus.happy.connection.DesktopServer
import com.slopus.happy.connection.DesktopSession
import com.slopus.happy.connection.DesktopSignInApi
import com.slopus.happy.connection.DesktopTenant
import com.slopus.happy.connection.desktopLink
import com.slopus.happy.connection.desktopPreview
import com.slopus.happy.connection.jwt
import com.slopus.happy.connection.tenantId
import com.slopus.happy.connection.tenantOrigin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf

/** The request itself, between the offer and Approve's answer: what it keeps on the phone, and when. */
@RunWith(AndroidJUnit4::class)
class DesktopRequestTest {
    private val server = DesktopServer()
    /** How far ahead of the wall clock the code's clock runs. */
    private var ahead = 0L
    private val api = DesktopSignInApi(server.client) { System.currentTimeMillis() + ahead }
    private var kept = 0
    private var discarded = 0

    private fun session(connection: String? = null): DesktopSession = DesktopSession(
        tenantOrigin, AccessToken(jwt(tenantOrigin.value), null), tenantId, current = { true }, connection = connection, added = connection != null,
        keep = {
            kept++
            session("first")
        },
        // The phone's own connection's grant is nobody's to let go, as the real one's.
        discard = { if (connection == null) discarded++ },
    )

    private fun offered(): DesktopRequest {
        server.result = desktopPreview(System.currentTimeMillis() + 60_000)
        val request = DesktopRequest().apply { code = DesktopCode.parse(desktopLink) }
        request.load(api) { listOf(DesktopTenant(CloudServer(id = tenantId, name = "acme", url = tenantOrigin.value)) { session() }) }
        settle { request.step is DesktopStep.Confirm }
        return request
    }

    private fun settle(done: () -> Boolean) {
        val end = System.currentTimeMillis() + 10_000
        while (!done()) {
            shadowOf(Looper.getMainLooper()).idle()
            assertTrue("still waiting", System.currentTimeMillis() < end)
            Thread.sleep(10)
        }
    }

    /** A code over by the time Approve is pressed: no connection is kept for it, and nothing is sent. */
    @Test fun aCodeOverBeforeApproveKeepsNothingAndSendsNothing() {
        val request = offered()
        ahead = 120_000
        request.approve(api)
        settle { request.step is DesktopStep.Failed }
        assertEquals(DesktopIssue.Expired, (request.step as DesktopStep.Failed).issue)
        assertEquals(0, kept)
        assertEquals(1, discarded)
        assertNull(request.joined)
        assertEquals(listOf("preview"), server.requests.map { it.url.pathSegments.last() })
    }

    /** On a phone that had nothing on it, the connection Approve added is opened on the way out, whatever way that is; elsewhere nothing opens. */
    @Test fun aFirstConnectionOpensAsTheRequestGoesAndOnlyOnAFirstRun() {
        for (first in listOf(true, false)) {
            kept = 0
            val opened = mutableListOf<String>()
            val request = offered().also {
                it.first = first
                it.opens = { id -> opened += id }
            }
            assertNull(request.arrived)
            server.result = """{"approved":true}"""
            request.approve(api)
            settle { request.step == DesktopStep.Approved }
            assertEquals(1, kept)
            assertEquals("first", request.joined)
            assertEquals("first".takeIf { first }, request.arrived)
            request.onCleared()
            assertEquals(listOfNotNull("first".takeIf { first }), opened)
        }
        // Nothing approved under the grant the offer was asked with was let go either time: it became the phone's.
        assertEquals(0, discarded)
    }

    /** A newer code in its place: the first connection is the newer screen's to open, and the old one opens nothing as it goes. */
    @Test fun aNewerCodeTakesOverTheConnectionToOpen() {
        val opened = mutableListOf<String>()
        val request = offered().also {
            it.first = true
            it.opens = { id -> opened += id }
        }
        server.result = """{"approved":true}"""
        request.approve(api)
        settle { request.step == DesktopStep.Approved }
        val next = DesktopRequest().also { it.takeOver(request.handOver()) }
        request.onCleared()
        assertTrue(opened.isEmpty())
        assertEquals("first", next.arrived)
        next.opens = { id -> opened += id }
        next.onCleared()
        assertEquals(listOf("first"), opened)
    }
}
