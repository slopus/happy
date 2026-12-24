package com.slopus.happy.conversation

import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** New work as the computer and Happy Cloud each make it. */
class CreateWorkTest {
    private fun made(cloud: Boolean, kind: WorkKind): Pair<String, JsonObject> = runBlocking {
        var asked: Pair<String, JsonElement?>? = null
        val owner = if (kind == WorkKind.Bot) "bot" else "task"
        val api = ConversationApi(null, { _, path, body, _ ->
            asked = path to body
            TransportResponse(200, body = """{"$owner":{"id":"t1"}}""".toByteArray())
        }, cloud = cloud)
        api.createWork(NewTask("t1", "w1", "a1", "m1"), WorkChoice(kind))
        asked!!.first to asked!!.second as JsonObject
    }

    /** Happy Cloud has no workspaces (hc-api 879dff0ad): a bot or task is keyed by its own id, and none is sent. */
    @Test fun `happy cloud sends no workspace with a new bot or task`() {
        for (kind in WorkKind.entries) {
            val (path, body) = made(cloud = true, kind)
            assertEquals(if (kind == WorkKind.Bot) "/v0/bots" else "/v0/tasks", path)
            assertEquals(setOf("id", "agentId", "mutationId"), body.keys)
        }
        assertEquals(setOf("id", "workspaceId", "agentId", "mutationId"), made(cloud = false, WorkKind.Task).second.keys)
    }
}
