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
import org.junit.Assert.assertFalse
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
                it.opener = { id -> opened += id }
            }
            assertNull(request.arrived)
            server.result = """{"approved":true}"""
            request.approve(api)
            settle { request.done }
            assertEquals(1, kept)
            assertEquals("first", request.joined)
            assertEquals("first".takeIf { first }, request.arrived)
            request.onCleared()
            assertEquals(listOfNotNull("first".takeIf { first }), opened)
        }
        // Nothing approved under the grant the offer was asked with was let go either time: it became the phone's.
        assertEquals(0, discarded)
    }

    /**
     * The server took the approval: no step says so. The offer stays as it
     * was pressed while the phone's connection it went under is opened
     * ([DesktopRequest.approved], once), and one that doesn't open is tried
     * again without the code ever being sent a second time.
     */
    @Test fun anApprovalOpensItsServerAndTryAgainNeverApprovesAgain() {
        val request = offered()
        assertFalse(request.done)
        assertEquals(0, request.opens)
        server.result = """{"approved":true}"""
        request.approve(api)
        settle { request.done }
        assertEquals("first", request.approved)
        assertEquals(1, request.opens)
        assertTrue((request.step as DesktopStep.Confirm).busy)
        assertNull(request.code)

        // Try again means nothing before the server has failed to open.
        request.reopen()
        assertEquals(1, request.opens)

        request.unopened()
        assertFalse((request.step as DesktopStep.Unopened).reopening)
        request.reopen()
        assertTrue((request.step as DesktopStep.Unopened).reopening)
        assertEquals(2, request.opens)
        // A second tap while it is opening is not a second try.
        request.reopen()
        assertEquals(2, request.opens)
        request.unopened()
        request.reopen()
        assertEquals(3, request.opens)

        // Approve can't be pressed from there, and nothing was sent but the one preview and the one approval.
        request.approve(api)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(listOf("preview", "approve"), server.requests.map { it.url.pathSegments.last() })
        assertEquals(1, kept)
        assertEquals(0, discarded)
    }

    /** An approval that failed has no server to open: nothing is "unopened", and Try again there is the request's own. */
    @Test fun aFailedApprovalOpensNothing() {
        val request = offered()
        ahead = 120_000
        request.approve(api)
        settle { request.step is DesktopStep.Failed }
        assertFalse(request.done)
        assertNull(request.approved)
        request.unopened()
        request.reopen()
        assertTrue(request.step is DesktopStep.Failed)
        assertEquals(0, request.opens)
    }

    /** A newer code in its place: the first connection is the newer screen's to open, and the old one opens nothing as it goes. */
    @Test fun aNewerCodeTakesOverTheConnectionToOpen() {
        val opened = mutableListOf<String>()
        val request = offered().also {
            it.first = true
            it.opener = { id -> opened += id }
        }
        server.result = """{"approved":true}"""
        request.approve(api)
        settle { request.done }
        val next = DesktopRequest().also { it.takeOver(request.handOver()) }
        request.onCleared()
        assertTrue(opened.isEmpty())
        assertEquals("first", next.arrived)
        next.opener = { id -> opened += id }
        next.onCleared()
        assertEquals(listOf("first"), opened)
    }
}
