package com.slopus.happy.policies

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.TeamUser
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject

/** A Happy Cloud server's policy routes in memory, as the server's contract shapes them; [older] answers as one deployed before documents. */
class PolicyServer(private val older: Boolean = false) {
    val asked = mutableListOf<String>()
    /** Answers instead of the routes, by the start of a path. */
    val refusals = mutableMapOf<String, Int>()
    var merge = "denied"
    var offline = false
    /** The plugin can't list its tools, so none can be checked. */
    var toolsDown = false

    fun get(path: String): JsonObject {
        asked += path
        if (offline) throw java.io.IOException("offline")
        refusals.entries.firstOrNull { path.startsWith(it.key) }?.let { throw AgentApiException(it.value, "refused", "No.") }
        if (toolsDown && "&tool=" in path) throw AgentApiException(502, "provider_unavailable", "MCP server did not answer.")
        val text = when (path) {
            "/v0/policies" -> LIST
            "/v0/policies/schema" -> SCHEMA
            "/v0/policies?kind=plugin&id=i-github" -> """{"policies":[$DEFAULT_PLUGIN,$NO_MERGE],"ignored":[],"canChange":false}"""
            "/v0/policies/applicable?kind=plugin&id=i-github" -> INSTALLATION.takeUnless { older }
            "/v0/policies/applicable?kind=plugin&id=i-github&tool=merge_pull_request" -> MERGE.replace("\"MERGE_STATUS\"", "\"$merge\"").takeUnless { older }
            "/v0/policies/applicable?kind=plugin&id=i-custom" -> CUSTOM.takeUnless { older }
            "/v0/policies/applicable?kind=plugin&id=i-custom&tool=wipe" -> CUSTOM_WIPE.takeUnless { older }
            else -> null
        } ?: throw AgentApiException(404, "not_found", "No such policy.")
        val json = Json.parseToJsonElement(text).jsonObject
        return if (older) json.without(setOf("document", "category", "example")) else json
    }

    companion object {
        val people = mapOf("u-steve" to TeamUser("u-steve", "Steve"))

        private fun JsonObject.without(keys: Set<String>): JsonObject = JsonObject(
            filterKeys { it !in keys }.mapValues { (_, value) ->
                when (value) {
                    is JsonObject -> value.without(keys)
                    is kotlinx.serialization.json.JsonArray -> kotlinx.serialization.json.JsonArray(value.map { (it as? JsonObject)?.without(keys) ?: it })
                    else -> value
                }
            },
        )

        private fun policy(id: String, category: String, description: String, document: String, mode: String = "allow", enabled: Boolean = true, by: String = """{"userId":null,"agentId":null}""") =
            """{"id":"$id","category":"$category","targets":{"kind":"$category","all":true},"scope":"access","mode":"$mode","format":"rules","description":"$description","code":null,"rules":{},"document":$document,"enabled":$enabled,"version":"v1","createdBy":$by,"updatedBy":$by,"createdAt":1798000000000,"updatedAt":1798315594038}"""

        /** What a client must never touch: words, numbers and nesting this app knows nothing of. */
        const val DOCUMENT = """{"mode":"deny","targets":{"all":true},"rules":[{"actors":["automata"],"personal":true,"actions":["call"],"tools":{"names":["merge_pull_request"],"classes":["destructive"]},"limits":{"perDay":12345678901234567890,"ratio":1.0,"until":null,"nested":[[],{},[{"deep":["ü","a\nb"]}]]}}]}"""

        val DEFAULT_PLUGIN = policy("p-plugins", "plugin", "Every member's agents may use the server's plugins.", """{"mode":"allow","targets":{"all":true},"rules":[{"teams":["members"],"actions":["call"]}]}""")
        val NO_MERGE = policy("p-merge", "plugin", "Agents never merge pull requests.", DOCUMENT, mode = "deny", by = """{"userId":"u-steve","agentId":"a-chief"}""")
        val OFF_HOURS = policy("p-hours", "plugin", "Outside working hours, tools that change something wait for a person.", """{"mode":"deny","targets":{"ids":["i-github"]},"code":"assert 9 <= now.hour < 18, \"Outside working hours.\"\n"}""", mode = "deny")
        val JOIN = policy("p-join", "compute", "Members may join every shared computer.", """{"mode":"allow","targets":{"all":true},"rules":[]}""", by = """{"userId":"u-steve","agentId":null}""")
        val PUSH = policy("p-push", "repository", "Nobody force-pushes to main.", """{"mode":"deny","targets":{"all":true},"rules":[]}""", mode = "deny", enabled = false, by = """{"userId":"u-gone","agentId":null}""")
        /** A category the schema doesn't name. */
        val TELEPORT = policy("p-teleport", "teleport", "Only owners teleport.", """{"mode":"deny","gate":{"hops":[1,2,3]}}""", mode = "deny")

        val LIST = """{"policies":[$TELEPORT,$DEFAULT_PLUGIN,$JOIN,$NO_MERGE,$PUSH],"ignored":[
            {"id":"p-gpu","category":"compute","targets":{"kind":"compute"},"mode":"deny","description":"Only the ML team uses GPUs.","enabled":true,"version":"v1","ignored":true,"reason":"The rules are not valid: unknown field `gpus`","document":{"mode":"deny","rules":[{"gpus":["a100"]}]}},
            {"id":"p-broken","category":"vault","targets":{"kind":"vault"},"mode":"maybe","description":"","enabled":true,"version":"v1","ignored":true,"reason":"`maybe` is not a mode.","document":null}
        ],"canChange":false}"""

        const val SCHEMA = """{"kinds":[
            {"kind":"compute","label":"Computers","description":"d","actions":[],"conditions":[],"onlyId":null,"example":{"mode":"allow"}},
            {"kind":"repository","label":"Repositories","description":"d","actions":[],"conditions":[],"onlyId":null,"example":{"mode":"allow"}},
            {"kind":"vault","label":"Vaults","description":"d","actions":[],"conditions":[],"onlyId":null,"example":{"mode":"allow"}},
            {"kind":"plugin","label":"Plugins","description":"d","actions":[],"conditions":[],"onlyId":null,"example":{"mode":"allow"}}
        ],"teams":[]}"""

        private const val TOOLS = """[{"name":"get_file_contents","class":"read"},{"name":"list_pull_requests","class":"read"},{"name":"create_issue","class":"safe"},{"name":"merge_pull_request","class":"destructive"},{"name":"transcribe","class":"paid"},{"name":"beam_up","class":"teleport"}]"""

        val INSTALLATION = """{"subject":{"kind":"plugin","id":"i-github","plugin":"github","label":"GitHub · Acme","tool":null,"toolClass":null},"tools":$TOOLS,
            "policies":[{"policy":$DEFAULT_PLUGIN,"effect":"allow","appliesToYou":true},{"policy":$NO_MERGE,"effect":"deny","appliesToYou":false},{"policy":$OFF_HOURS,"effect":"on_use","appliesToYou":true}],"outcomes":[]}"""

        /** A custom plugin whose tools can't be listed now. */
        val CUSTOM = """{"subject":{"kind":"plugin","id":"i-custom","plugin":"custom","label":"Office lights","tool":null,"toolClass":null},"tools":[],"policies":[{"policy":$DEFAULT_PLUGIN,"effect":"allow","appliesToYou":true}],"outcomes":[]}"""

        /** Denied because no policy allows it. */
        const val CUSTOM_WIPE = """{"subject":{"kind":"plugin","id":"i-custom","plugin":"custom","label":"Office lights","tool":"wipe","toolClass":"destructive"},"tools":[],"policies":[],
            "outcomes":[{"id":"agents","label":"Your agents","status":"denied","message":"No policy allows `plugin.call`.","policyIds":[]}]}"""

        val MERGE = """{"subject":{"kind":"plugin","id":"i-github","plugin":"github","label":"GitHub · Acme","tool":"merge_pull_request","toolClass":"destructive"},"tools":$TOOLS,
            "policies":[{"policy":$DEFAULT_PLUGIN,"effect":"allow","appliesToYou":true},{"policy":$NO_MERGE,"effect":"deny","appliesToYou":true},{"policy":$OFF_HOURS,"effect":"on_use","appliesToYou":true}],
            "outcomes":[{"id":"agents","label":"Your agents","status":"MERGE_STATUS","message":"Agents never merge pull requests.","policyIds":["p-merge"]},
                        {"id":"chief_of_staff","label":"Your Chief of Staff","status":"on_use","message":null,"policyIds":["p-hours"]},
                        {"id":"visitors","label":"Your visitors","status":"postponed","message":null,"policyIds":[]}]}"""
    }
}

/** What a real server answered (`test/resources/policies`), for the installation `vkzz1d64niipi5escedidgxn`; [tool] names the answer about a tool. */
class SampleServer(private val tool: String = "denied") {
    fun get(path: String): JsonObject = read(
        when {
            path == PolicyList.PATH -> "list"
            path == PolicyCategories.PATH -> "schema"
            "&tool=" in path -> "applicable-tool-$tool"
            else -> "applicable-installation"
        },
    )

    companion object {
        const val INSTALLATION = "vkzz1d64niipi5escedidgxn"

        fun read(name: String): JsonObject = Json.parseToJsonElement(SampleServer::class.java.getResource("/policies/$name.json")!!.readText()).jsonObject
    }
}
