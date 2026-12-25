package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * `GET /v0/promotions/{id}` on a Happy Cloud server: an offer the server
 * runs, such as credit for adding a card ([CARD_BONUS]), and where the
 * reader stands with it. Times are Unix milliseconds, null where the server
 * sent none.
 */
@Immutable
data class Promotion(
    val id: String,
    val title: String,
    val description: String,
    val howTo: String,
    val reward: Reward,
    val status: Status,
    val claimedAt: Long? = null,
    /** Why the reader isn't eligible, as the server says it; never shown translated. */
    val reason: String? = null,
    val endsAt: Long? = null,
    /** What the offer is called on its page ("$10 to try everything"); empty where the server gives none. */
    val headline: String = "",
    /** What the credit can be spent on, in the server's order and words: at most [MAX_PERKS]. */
    val perks: List<Perk> = emptyList(),
) {
    /** One thing the credit buys: an [emoji], a [title] ("Image generation") and a [detail] ("Nano Banana Pro, Seedream and more"). */
    @Immutable
    data class Perk(val emoji: String, val title: String, val detail: String)

    /** What claiming it gives: [credit] that expires [expiresInDays] after it is granted. */
    @Immutable
    data class Reward(val credit: Money, val expiresInDays: Int)

    enum class Status { Available, Claimed, NotEligible }

    companion object {
        /** $10 of credit for the first card a server adds, once per account. */
        const val CARD_BONUS = "card-bonus"

        /** The most perks the server sends, and the page shows. */
        const val MAX_PERKS = 8

        /** Null for an answer missing what the offer needs, or a status this build doesn't know. */
        fun parse(body: JsonObject): Promotion? {
            val id = body.text("id") ?: return null
            val reward = body["reward"] as? JsonObject ?: return null
            val credit = reward["credit"] as? JsonObject ?: return null
            if (credit.text("currency") == null || credit.long("minor") == null) return null
            return Promotion(
                id = id,
                title = body.text("title").orEmpty(),
                description = body.text("description").orEmpty(),
                howTo = body.text("howTo").orEmpty(),
                reward = Reward(Money.of(credit, "usd"), reward.long("expiresInDays")?.toInt() ?: return null),
                status = when (body.text("status")) {
                    "available" -> Status.Available
                    "claimed" -> Status.Claimed
                    "notEligible" -> Status.NotEligible
                    else -> return null
                },
                claimedAt = body.long("claimedAt"),
                reason = body.text("reason"),
                endsAt = body.long("endsAt"),
                headline = body.text("headline").orEmpty(),
                // A perk without a title says nothing: left out.
                perks = (body["perks"] as? JsonArray).orEmpty().mapNotNull { element ->
                    val perk = element as? JsonObject ?: return@mapNotNull null
                    Perk(perk.text("emoji").orEmpty(), perk.text("title") ?: return@mapNotNull null, perk.text("detail").orEmpty())
                }.take(MAX_PERKS),
            )
        }

        /** The promotion [id]; null where it doesn't exist, is switched off (`404 promotion_not_found`) or can't be read. */
        suspend fun read(client: AgentClient, id: String): Promotion? = try {
            parse(client.decode<JsonObject>("GET", "/v0/promotions/${AgentClient.escape(id)}"))
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
    }
}

/** The server takes no card now (`503 payments_unavailable`): the step can only be skipped. */
class PaymentsUnavailable : Exception("payments_unavailable")

/**
 * Adding a card from Cloud onboarding (happy-cluster API.md, "Payments"),
 * behind `payments.manage`: Stripe's hosted setup page, and asking the
 * server to read Stripe again once the person is back. Billing has no card controls; a conversation out of credit has ([CreditTopUp]).
 */
object CardSetup {
    /** Stripe's setup page, to open outside the app; [PaymentsUnavailable] where the server takes no payments now. */
    suspend fun start(client: AgentClient): String {
        val answer = try {
            client.decode<JsonObject>("POST", "/v0/payments/setup", buildJsonObject { put("returnTo", "mobile") })
        } catch (e: AgentApiException) {
            if (e.status == 503 && e.code == "payments_unavailable") throw PaymentsUnavailable()
            throw e
        }
        return answer.text("url")?.takeIf { it.startsWith("https://") } ?: throw IllegalStateException("no Stripe address")
    }

    /** Has the server read the card and open top-ups from Stripe now, rather than waiting for its webhook; what Payments are then. */
    suspend fun sync(client: AgentClient): PaymentsAccount =
        PaymentsAccount.parse(client.decode<JsonObject>("POST", "/v0/payments/sync", JsonObject(emptyMap())))
}

/**
 * Add credit, onboarding's (the `payment` gate) and a conversation's ([CreditTopUp]): `POST /v0/payments/top-ups` opens Stripe's page paying an
 * amount, which sends the person back to the app (`returnTo: mobile`, `happy://payments/…`); then [CardSetup.sync] once
 * they are back. The same [key] answers the same top-up and page.
 */
object TopUp {
    enum class State { Open, Paid, Ended }

    /** A top-up as the server has it: [url] is Stripe's page paying it, null once it was paid or ended; [createdAt] the server's clock, 0 where it sent none. */
    data class Opened(val id: String, val state: State, val createdAt: Long, val url: String?)

    /** Stripe's page for [amount]; null once that top-up was paid or ended. [PaymentsUnavailable] where the server takes no payments now. */
    suspend fun start(client: AgentClient, amount: Money, key: String): String? = open(client, amount, key).url

    /** The top-up of [amount] under [key], opened by the first ask and answered as it is by the next. */
    suspend fun open(client: AgentClient, amount: Money, key: String): Opened {
        val answer = try {
            client.decode<JsonObject>("POST", "/v0/payments/top-ups", buildJsonObject {
                put("amount", buildJsonObject { put("minor", amount.minor); put("currency", amount.currency) })
                put("idempotencyKey", key)
                put("returnTo", "mobile")
            })
        } catch (e: AgentApiException) {
            if (e.status == 503 && e.code == "payments_unavailable") throw PaymentsUnavailable()
            throw e
        }
        val url = answer.text("url")
        if (url != null && !url.startsWith("https://")) throw IllegalStateException("no Stripe address")
        val top = answer["topUp"] as? JsonObject
        return Opened(
            id = top?.text("id").orEmpty(),
            state = when (top?.text("state")) {
                "paid" -> State.Paid
                "ended" -> State.Ended
                else -> State.Open
            },
            createdAt = top?.long("createdAt") ?: 0,
            url = url,
        )
    }
}

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf(String::isNotEmpty)

private fun JsonObject.long(key: String): Long? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.let { it.longOrNull ?: it.content.toDoubleOrNull()?.toLong() }
