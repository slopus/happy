package com.slopus.happy.agent

import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.util.concurrent.CopyOnWriteArrayList

/** happy-cluster's payments routes in memory, with the card bonus available to whoever would ask (API.md, "Payments" and "Promotions"), for a team out of credit. Nothing is ever paid but by [pay]. */
class FakePayments(private val card: Boolean = true) : Transport {
    class Top(val id: String, val key: String, val minor: Long, @Volatile var state: String = "open")

    val calls = CopyOnWriteArrayList<String>()
    val tops = CopyOnWriteArrayList<Top>()
    @Volatile var available = 0L
    @Volatile var enabled = true
    /** What the monthly cap leaves; null for no cap. */
    @Volatile var capLeft: Long? = null
    /** Every payments route refuses with this status and code. */
    @Volatile var refusal: Pair<Int, String>? = null

    /** Stripe reports top-up [index] paid. */
    fun pay(index: Int = tops.lastIndex) {
        tops[index].state = "paid"
        available += tops[index].minor
    }

    fun answers(path: String) = path.startsWith("/v0/payments") || path.startsWith("/v0/promotions/")

    private fun money(minor: Long) = """{"minor":$minor,"currency":"usd"}"""
    private fun json(text: String, status: Int = 200) = TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())

    private fun account() = """{"enabled":$enabled,"mode":"test","currency":"usd",
        "paymentMethod":${if (card) """{"type":"card","brand":"visa","last4":"4242","expMonth":12,"expYear":2030}""" else "null"},
        "balance":${money(available)},"held":${money(0)},"available":${money(available)},"spentThisPeriod":${money(500)},"cap":${capLeft?.let { """{"limit":${money(20_000)},"period":"month","remaining":${money(it)},"resetsAt":1798761600000}""" }},
        "standing":{"hasPaymentMethod":$card,"paidUp":true,"hasCredit":${available > 0}},
        "pendingTopUps":[${tops.filter { it.state == "open" }.joinToString { """{"id":"${it.id}","amount":${money(it.minor)},"createdAt":$OPENED}""" }}],"updatedAt":1}"""

    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
        calls += "$method $path"
        if (path == "/v0/promotions/card-bonus") {
            return json(
                """{"id":"card-bonus","title":"Card bonus","headline":"$10 to try everything","description":"","howTo":"","perks":[{"emoji":"🎁","title":"Bonus perk","detail":""}],
                    "reward":{"credit":${money(1000)},"expiresInDays":30},"status":"available","claimedAt":null}""",
            )
        }
        refusal?.let { (status, code) -> return json("""{"error":"No.","code":"$code"}""", status) }
        return when (path) {
            "/v0/payments", "/v0/payments/sync" -> json(account())
            "/v0/payments/top-ups" -> {
                val sent = AgentClient.json.parseToJsonElement(body!!.decodeToString()) as JsonObject
                val key = sent["idempotencyKey"]!!.jsonPrimitive.content
                val minor = (sent["amount"] as JsonObject)["minor"]!!.jsonPrimitive.content.toLong()
                check(sent["returnTo"]!!.jsonPrimitive.content == "mobile")
                val top = tops.firstOrNull { it.key == key } ?: Top("t${tops.size + 1}", key, minor).also { tops += it }
                val url = if (top.state == "open") "\"https://checkout.stripe.com/${top.id}\"" else "null"
                json("""{"topUp":{"id":"${top.id}","amount":${money(top.minor)},"state":"${top.state}","mode":"test","createdAt":$OPENED},"url":$url}""", 201)
            }
            else -> json("""{"error":"Not found.","code":"not_found"}""", 404)
        }
    }

    override suspend fun close() {}

    fun count(call: String) = calls.count { it == call }

    companion object {
        /** The server's clock as every top-up here opens. */
        const val OPENED = 2_000L
    }
}
