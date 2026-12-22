package com.slopus.happy.chat

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The agent state's `usageLimits`, parsed as the schema has them. */
class UsageLimitsParseTest {
    @Test
    fun usageLimitsParseLikeTheSchema() {
        fun parse(json: String) = AgentState.parse(Json.parseToJsonElement("""{"usageLimits": $json}"""))!!.usageLimits
        assertEquals(
            UsageLimits(
                1700.0,
                listOf(
                    UsageLimits.Window("five_hour", "Session", "allowed", 32.0, 1800.0),
                    UsageLimits.Window("plan", utilization = null, resetsAt = null),
                ),
            ),
            parse(
                """{"capturedAt": 1700, "extra": 1, "windows": [
                    {"id": "five_hour", "label": "Session", "status": "allowed", "utilization": 32, "resetsAt": 1800, "x": true},
                    {"id": "plan", "utilization": null, "resetsAt": null}]}""",
            ),
        )
        assertNull("no capturedAt", parse("""{"windows": []}"""))
        assertNull("window without id", parse("""{"capturedAt": 1, "windows": [{"utilization": 1}]}"""))
        assertNull("label null", parse("""{"capturedAt": 1, "windows": [{"id": "a", "label": null}]}"""))
        assertNull("utilization as text", parse("""{"capturedAt": 1, "windows": [{"id": "a", "utilization": "5"}]}"""))
        // A bad snapshot leaves the rest of the state alone.
        val state = AgentState.parse(Json.parseToJsonElement("""{"controlledByUser": true, "usageLimits": 5}"""))!!
        assertEquals(true, state.controlledByUser)
        assertNull(state.usageLimits)
    }
}
