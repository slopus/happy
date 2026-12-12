package com.slopus.happy.conversation

import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

internal object PreviewFixture {
    const val ID = "0ae41af2-8613-459c-b676-90f603a0dc4d"
    val origin = "https://${"a".repeat(63)}.happy.glass/"
    val token = "_Z-" + "0".repeat(40)
    val call = """{"type":"tool_call","id":"call","name":"open_preview","status":"completed","arguments":{"port":5173},
        "result":{"type":"preview","previewId":"$ID","agentId":"agent","port":5173,"url":"$origin",
        "launchUrl":"${origin}_happy/launch#expired","extra":true}}"""
    val status = """{"previewId":"$ID","status":"ready"}"""
    val launch = """{"id":"$ID","url":"$origin","launchToken":"$token"}"""
    fun response(text: String) = TransportResponse(200, body = text.toByteArray())

    fun row(grouped: Boolean = true): ConversationRow.Tool {
        val wire = """{"runs":[{"id":"run","status":"completed","messages":[{"id":"m","role":"agent","metadata":{},"createdAt":1,
            "content":[{"type":"tool_call","id":"read","name":"Read","status":"completed"},$call,{"type":"text","text":"Done"}]}]}]}"""
        val page = MessagesPage.parse(Json.parseToJsonElement(wire))!!
        val disk = KeptConversation(page.runs, emptyList(), false, null, null).json()
        assertFalse(disk.toString().contains("launchUrl"))
        assertFalse(disk.toString().contains("expired"))
        val message = KeptConversation.parse(disk)!!.runs.single().messages.single()
        val rows = ConversationRowBuilder.build(message, "agent", null, false) + ConversationRow.TurnEnd("end", "run", "completed", 1L, 2, "Done")
        val folded = TurnFold.fold("run", rows, open = false, grouped = grouped)
        val shown = if (grouped) ToolSections.group(folded, false, mutableSetOf()) else folded
        return shown.filterIsInstance<ConversationRow.Tool>().single()
    }
}

class DevPreviewTest {
    private fun read(json: String) = DevPreview.of(Block.parse(Json.parseToJsonElement(json)) as Block.ToolCall, "agent")

    @Test fun syncedResultsReopenWithoutTheHistoricalCredential() = with(PreviewFixture) {
        for (grouped in listOf(false, true)) assertEquals(ID, row(grouped).tool.preview!!.id)
        assertFalse(Block.parse(Json.parseToJsonElement(call)).toString().contains("expired"))
        assertNotNull(read(call))
        for ((part, wrong) in listOf("completed" to "running", "completed" to "failed", "open_preview" to "other", "\"preview\"" to "\"other\"",
            "\"agent\"" to "\"other\"", ID to "../other", "5173" to "0", "5173" to "65536", "5173" to "1.5")) {
            assertNull(read(call.replace(part, wrong)))
        }
        for (url in listOf("http://a.happy.glass/", "https://a.b.happy.glass/", "https://user@a.happy.glass/", "https://a.happy.glass:443/",
            "https://a.happy.glass.evil.com/", "${origin}path", "$origin?", "$origin#")) assertNull(read(call.replace(origin, url)))
    }

    @Test fun unreadyOrMismatchedResponsesNeverReachTheBrowser() = runTest {
        val fixture = PreviewFixture
        val preview = fixture.row().tool.preview!!
        suspend fun open(status: String, launch: String? = null) = preview.open({ method, _, _, _ ->
            fixture.response(if (method == "GET") status else checkNotNull(launch))
        }, { true }) { error("unexpected launch") }
        for ((status, expected) in mapOf("node_offline" to DevPreview.Problem.Offline, "node_upgrade_required" to DevPreview.Problem.Upgrade,
            "no_compute" to DevPreview.Problem.NoComputer, "unknown" to DevPreview.Problem.Unavailable)) {
            assertEquals(expected, open(fixture.status.replace("ready", status)))
        }
        assertEquals(DevPreview.Problem.Unavailable, open(fixture.status.replace(fixture.ID, "other")))
        for ((part, wrong) in listOf(fixture.ID to "other", fixture.origin to "https://other.happy.glass/", fixture.token to "a".repeat(42),
            fixture.token to "a".repeat(44), fixture.token to "+".repeat(43))) {
            assertEquals(DevPreview.Problem.Unavailable, open(fixture.status, fixture.launch.replace(part, wrong)))
        }
    }

    @Test fun leavingDuringEitherRequestStopsTheLaunch() = runTest {
        for (stop in listOf("GET", "POST")) {
            var here = true
            PreviewFixture.row().tool.preview!!.open({ method, _, _, _ ->
                check(here)
                if (method == stop) here = false
                PreviewFixture.response(if (method == "GET") PreviewFixture.status else PreviewFixture.launch)
            }, { here }) { error("stale launch") }
        }
    }
}
