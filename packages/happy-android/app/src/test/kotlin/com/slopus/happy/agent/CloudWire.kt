package com.slopus.happy.agent

import kotlinx.serialization.json.JsonObject

/** Happy Cloud's wire since it dropped workspaces (hc-api 879dff0ad): no `workspaces`, no `workspaceId`. */
object CloudWire {
    fun agent(id: String, root: String, compute: String? = null, parent: String? = null, subtasks: String = "") =
        """{"id":"$id","rootAgentId":"$root","status":"idle","version":"v1","createdAt":1,"updatedAt":2,"userVisible":true""" +
            (if (parent != null) ""","parentAgentId":"$parent","subtask":true""" else "") +
            (if (compute != null) ""","compute":$compute""" else "") +
            ""","subtasks":[$subtasks]}"""

    fun agentObject(id: String, root: String): JsonObject = AgentClient.json.parseToJsonElement(agent(id, root, null)) as JsonObject

    /** A bot with a subtask on a computer, and a task in a sandbox. */
    val BOOTSTRAP = """{
        "profile":{"userId":"${Wire.USER}"},
        "projects":[],
        "bots":[{"id":"bot_cloud","name":"Scout","status":"active","version":"v1","agent":${agent("ab", "ab", """{"type":"computer","computerId":"cmp_1"}""", subtasks = agent("as1", "ab", parent = "ab"))}}],
        "tasks":[{"id":"task_cloud","name":"Ship","status":"active","version":"v1","agent":${agent("at", "at", """{"type":"sandbox"}""")}}],
        "taskMemberships":[{"taskId":"task_cloud","orderKey":"1"}],
        "cursor":"c0"
    }"""
}
