package com.slopus.happy.conversation

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The traces `lake exe vectors` computes from the Lean model (`packages/happy-android/proofs`),
 * replayed against [MessageStream.reduce] and [MessageStream.rereadDue]: after every event the
 * state and whether a history read is due must be the model's. The model is what the proofs are
 * about, so a difference here means the code no longer follows what was proved.
 */
class MessageStreamVectorsTest {
    private val vectors = Json.parseToJsonElement(javaClass.classLoader!!.getResource("sync/message_stream_vectors.json")!!.readText()).jsonObject

    @Test fun `the constants are the model's`() {
        assertEquals(vectors["bufferLimit"]!!.jsonPrimitive.int, MessageStream.BUFFER_LIMIT)
        assertEquals(vectors["graceMs"]!!.jsonPrimitive.long, MessageStream.PARTIAL_GRACE_MS)
    }

    @Test fun `every trace follows the model`() {
        val traces = vectors["traces"]!!.jsonArray
        assertTrue(traces.size > 300)
        var checked = 0
        for (trace in traces) {
            val name = trace.jsonObject["name"]!!.jsonPrimitive.content
            var stream: MessageStream? = null
            for ((index, step) in trace.jsonObject["steps"]!!.jsonArray.withIndex()) {
                val o = step.jsonObject
                val now = o["now"]!!.jsonPrimitive.long
                stream = MessageStream.reduce(stream, event(o["event"]!!.jsonObject), now)
                val expect = o["expect"] ?: continue
                assertEquals("$name, step $index", expect, json(stream))
                for (check in o["rereadDue"]!!.jsonArray) {
                    val at = check.jsonObject["now"]!!.jsonPrimitive.long
                    assertEquals("$name, step $index, rereadDue at $at", check.jsonObject["due"]!!.jsonPrimitive.boolean,
                        MessageStream.rereadDue(stream, at))
                }
                checked++
            }
        }
        assertTrue(checked > 3000)
    }

    private fun event(o: JsonObject): MessageStream.Event = when (o["type"]!!.jsonPrimitive.content) {
        "message.created" -> MessageStream.Event.Created(message(o["message"]!!))
        "message.updated" -> MessageStream.Event.Updated(message(o["message"]!!), o["seq"]!!.jsonPrimitive.intOrNull)
        "message.partial" -> MessageStream.Event.Partial(message(o["message"]!!), o["seq"]!!.jsonPrimitive.int)
        "message.delta" -> MessageStream.Event.Delta(delta(o["delta"]!!.jsonObject))
        "message.deleted" -> MessageStream.Event.Deleted
        "run.finished" -> MessageStream.Event.RunFinished
        else -> error("unknown event ${o["type"]}")
    }

    private fun message(value: JsonElement): Message {
        val o = value.jsonObject
        return Message(
            id = o["id"]!!.jsonPrimitive.content,
            role = "agent",
            createdAt = 0,
            content = o["blocks"]!!.jsonArray.map { block ->
                val text = block.jsonObject["text"]!!.jsonPrimitive.content
                when (block.jsonObject["type"]!!.jsonPrimitive.content) {
                    "text" -> Block.Text(text)
                    "reasoning" -> Block.Reasoning(text)
                    else -> Block.Unknown("tool_call")
                }
            },
        )
    }

    private fun delta(o: JsonObject) = MessageDelta(
        messageId = o["messageId"]!!.jsonPrimitive.content,
        blockIndex = o["blockIndex"]!!.jsonPrimitive.int,
        offset = o["offset"]!!.jsonPrimitive.int,
        append = o["append"]!!.jsonPrimitive.content,
        seq = o["seq"]!!.jsonPrimitive.intOrNull,
        firstSeq = o["firstSeq"]!!.jsonPrimitive.intOrNull,
    )

    private fun json(message: Message?): JsonElement = message?.let { m ->
        buildJsonObject {
            put("id", m.id)
            put("blocks", JsonArray(m.content.map { block ->
                buildJsonObject {
                    when (block) {
                        is Block.Text -> { put("type", "text"); put("text", block.text) }
                        is Block.Reasoning -> { put("type", "reasoning"); put("text", block.text) }
                        else -> { put("type", "other"); put("text", "") }
                    }
                }
            }))
        }
    } ?: JsonNull

    private fun json(d: MessageDelta): JsonElement = buildJsonObject {
        put("messageId", d.messageId)
        put("blockIndex", d.blockIndex)
        put("offset", d.offset)
        put("append", d.append)
        put("seq", d.seq?.let(::JsonPrimitive) ?: JsonNull)
        put("firstSeq", d.firstSeq?.let(::JsonPrimitive) ?: JsonNull)
    }

    private fun json(stream: MessageStream): JsonElement = when (stream) {
        is MessageStream.Live -> buildJsonObject {
            put("status", "live")
            put("message", json(stream.message))
            put("applied", stream.applied?.let(::JsonPrimitive) ?: JsonNull)
            put("dirtySince", stream.dirtySince?.let(::JsonPrimitive) ?: JsonNull)
            put("buffered", JsonArray(stream.buffered.map(::json)))
        }
        is MessageStream.Settled -> buildJsonObject {
            put("status", "settled")
            put("message", json(stream.message))
            put("dirty", stream.dirty)
        }
        MessageStream.Deleted -> buildJsonObject { put("status", "deleted") }
    }
}
