package com.slopus.happy.connection

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** What a Happy Cloud server's `GET /v0/server/access`, and its other routes' refusals, say of its member. */
class ServerAccessTest {
    private val json = "application/json; charset=utf-8"

    private fun error(code: String) = """{"error":"$code","code":"$code"}""".toByteArray()

    @Test
    fun theAnswerIsTheServersState() {
        assertEquals(ServerAccess.Active, ServerAccess.answer(200, json, """{"access":"active"}""".toByteArray()))
        assertEquals(ServerAccess.Waitlisted, ServerAccess.answer(200, json, """{"access":"waitlisted"}""".toByteArray()))
        assertEquals(ServerAccess.Banned, ServerAccess.answer(200, json, """{"access":"banned"}""".toByteArray()))
    }

    @Test
    fun aStateThisAppDoesntKnowWaitsAsAWaitlistDoes() {
        assertEquals(ServerAccess.Waitlisted, ServerAccess.answer(200, json, """{"access":"paused"}""".toByteArray()))
        assertEquals(ServerAccess.Waitlisted, ServerAccess.answer(200, json, """{"access":1}""".toByteArray()))
        assertEquals(ServerAccess.Waitlisted, ServerAccess.answer(200, json, "{}".toByteArray()))
        assertEquals(ServerAccess.Waitlisted, ServerAccess.answer(200, json, "not json".toByteArray()))
    }

    @Test
    fun aServerWithoutTheRouteLetsEveryoneIn() {
        assertEquals(ServerAccess.Active, ServerAccess.answer(404, json, error("not_found")))
        assertEquals(ServerAccess.Active, ServerAccess.answer(404, "text/html", "<html>Not found</html>".toByteArray()))
    }

    @Test
    fun aRefusalForTheServersStateIsThatState() {
        assertEquals(ServerAccess.Waitlisted, ServerAccess.refusal(403, json, error("server_waitlisted")))
        assertEquals(ServerAccess.Banned, ServerAccess.refusal(403, json, error("server_banned")))
        // The code alone is enough.
        assertEquals(ServerAccess.Waitlisted, ServerAccess.refusal(403, json, """{"code":"server_waitlisted"}""".toByteArray()))
        // As the access route's own answer too.
        assertEquals(ServerAccess.Banned, ServerAccess.answer(403, json, error("server_banned")))
    }

    @Test
    fun anyOtherAnswerIsNoRefusalForTheServersState() {
        // Not a member: an error, not a waitlist.
        assertNull(ServerAccess.refusal(403, json, error("forbidden")))
        assertNull(ServerAccess.answer(403, json, error("forbidden")))
        assertNull(ServerAccess.answer(401, json, error("unauthorized")))
        assertNull(ServerAccess.answer(500, json, error("server_waitlisted")))
        // Only a 403, and only JSON (an edge's page isn't).
        assertNull(ServerAccess.refusal(401, json, error("server_waitlisted")))
        assertNull(ServerAccess.refusal(403, "text/html", error("server_waitlisted")))
        assertNull(ServerAccess.refusal(TransportResponse(200, mapOf("content-type" to json), error("server_banned"))))
    }
}
