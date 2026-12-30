package com.slopus.happy.automata

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.obj
import com.slopus.happy.connection.RequestCategory
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/*
 * An automaton's canvas on a Happy Cloud server (happy-cluster API.md,
 * "Automata", "Canvas"). Which automata there are, their names, pictures and
 * statuses come from [com.slopus.happy.shares.SharesStore] alone; an
 * automaton's chat is its root agent's own conversation, shown as
 * [com.slopus.happy.conversation.TranscriptDisplay.AutomatonReplies].
 */

object AutomataPaths {
    fun canvas(id: String) = "/v0/automata/${AgentClient.escape(id)}/canvas"
    fun widget(id: String, widgetId: String) = "${canvas(id)}/widgets/${AgentClient.escape(widgetId)}"
    fun media(id: String, widgetId: String, index: Int) = "${widget(id, widgetId)}/media/$index"
    fun html(id: String, widgetId: String) = "${widget(id, widgetId)}/html"
    fun file(id: String, widgetId: String) = "${widget(id, widgetId)}/file"
    fun form(id: String, widgetId: String) = "${widget(id, widgetId)}/form"
    fun activity(activityId: String) = "/v0/activities/${AgentClient.escape(activityId)}"
    fun activityMedia(activityId: String, index: Int) = "${activity(activityId)}/media/$index"
}

/** What a canvas reads on the server; a fixture stands in for it. */
interface AutomataBackend {
    /** Null on a server without canvases, or for an automaton the reader no longer sees. */
    suspend fun canvas(automatonId: String): CanvasSnapshot?
    /** One widget whole: a `genui` widget's render, a `markdown` one's text. */
    suspend fun widget(automatonId: String, widgetId: String): CanvasWidget?
    /** Answers a `genui` widget's form; the status and body as the server answered. */
    suspend fun submitForm(automatonId: String, widgetId: String, body: JsonObject): Pair<Int, JsonElement?>
    suspend fun html(automatonId: String, widgetId: String): String
    suspend fun file(automatonId: String, widgetId: String): ByteArray
    suspend fun media(automatonId: String, widgetId: String, index: Int): ByteArray
    /** An activity of the automaton's tree, which an `activity` widget shows; null once it is gone. */
    suspend fun activity(activityId: String): JsonObject?
    suspend fun activityMedia(activityId: String, index: Int): ByteArray
}

class ClusterAutomata(private val client: AgentClient) : AutomataBackend {
    override suspend fun canvas(automatonId: String): CanvasSnapshot? =
        found { CanvasSnapshot.parse(client.decode<JsonObject>("GET", AutomataPaths.canvas(automatonId))) }

    override suspend fun widget(automatonId: String, widgetId: String): CanvasWidget? =
        found { CanvasWidget.parse(client.decode<JsonObject>("GET", AutomataPaths.widget(automatonId, widgetId))["widget"]) }

    override suspend fun submitForm(automatonId: String, widgetId: String, body: JsonObject): Pair<Int, JsonElement?> = try {
        val answer = client.send("POST", AutomataPaths.form(automatonId, widgetId), body)
        answer.status to runCatching { AgentClient.json.parseToJsonElement(answer.text) }.getOrNull()
    } catch (e: AgentApiException) {
        e.status to e.body
    }

    override suspend fun html(automatonId: String, widgetId: String): String =
        client.send("GET", AutomataPaths.html(automatonId, widgetId), category = RequestCategory.File).text

    override suspend fun file(automatonId: String, widgetId: String): ByteArray =
        client.send("GET", AutomataPaths.file(automatonId, widgetId), category = RequestCategory.File).body

    override suspend fun media(automatonId: String, widgetId: String, index: Int): ByteArray =
        client.send("GET", AutomataPaths.media(automatonId, widgetId, index), category = RequestCategory.Picture).body

    override suspend fun activity(activityId: String): JsonObject? =
        found { client.decode<JsonObject>("GET", AutomataPaths.activity(activityId)).let { it["activity"].obj ?: it } }

    override suspend fun activityMedia(activityId: String, index: Int): ByteArray =
        client.send("GET", AutomataPaths.activityMedia(activityId, index), category = RequestCategory.Picture).body

    private suspend fun <T> found(read: suspend () -> T?): T? = try {
        read()
    } catch (e: AgentApiException) {
        if (e.status == 404) null else throw e
    }
}
