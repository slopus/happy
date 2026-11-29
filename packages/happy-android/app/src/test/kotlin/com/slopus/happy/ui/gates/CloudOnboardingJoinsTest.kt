package com.slopus.happy.ui.gates

import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.ConversationApi
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Every joiner lands in Your Joy: the join is kept until then, and Your Joy is the server's active `joy` bot. */
class CloudOnboardingJoinsTest {
    @Test
    fun aJoinIsKeptUntilLanded() {
        val server = "https://joins-test.happy-clusters.com"
        CloudOnboardingJoins.add(server)
        assertTrue("read, not taken", server in CloudOnboardingJoins)
        assertTrue(server in CloudOnboardingJoins)
        CloudOnboardingJoins.landed(server)
        assertFalse(server in CloudOnboardingJoins)
        assertFalse(null in CloudOnboardingJoins)
    }

    @Test
    fun yourJoyIsTheActiveJoyBot() = runBlocking {
        fun api(bots: String) = object : ConversationApi({ _, path, _, _ ->
            assertEquals("/v0/bots", path)
            TransportResponse(200, body = """{"bots":$bots}""".toByteArray())
        }) {}
        val chief = """{"systemKey":"chiefOfStaff","status":"active","agent":{"id":"cos"}}"""
        assertEquals("joy-1", api("""[$chief,{"systemKey":"joy","status":"active","agent":{"id":"joy-1"}}]""").joyAgentId())
        assertNull("still being made", api("""[$chief,{"systemKey":"joy","status":"creating","agent":{"id":"joy-1"}}]""").joyAgentId())
        assertNull(api("[$chief]").joyAgentId())
    }
}
