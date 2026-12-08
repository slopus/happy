package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.math.BigDecimal
import java.text.NumberFormat
import java.util.Currency
import java.util.Locale

/** An amount in a currency's smallest unit, as the server counts it; [currency] is ISO 4217, lower case. */
@Immutable
data class Money(val minor: Long, val currency: String) {
    /** The currency's own digits after the point (2 for usd, 0 for jpy), 2 where Java doesn't know it. */
    val exponent: Int get() = exponentOf(currency)

    /** As the reader reads money, "$25.00"; [whole] drops the cents, "$25". */
    fun text(locale: Locale = Locale.getDefault(), whole: Boolean = false): String {
        val format = NumberFormat.getCurrencyInstance(locale)
        currencyOf(currency)?.let { format.currency = it }
        val digits = if (whole) 0 else exponent
        format.minimumFractionDigits = digits
        format.maximumFractionDigits = digits
        return format.format(BigDecimal.valueOf(minor, exponent))
    }

    /** A ledger amount, signed: "+$25.00", "−$1.20". */
    fun signed(locale: Locale = Locale.getDefault()): String =
        (if (minor < 0) "\u2212" else "+") + copy(minor = kotlin.math.abs(minor)).text(locale)

    fun toJson(): JsonObject = buildJsonObject {
        put("minor", minor)
        put("currency", currency)
    }

    companion object {
        private fun currencyOf(code: String): Currency? = runCatching { Currency.getInstance(code.uppercase(Locale.ROOT)) }.getOrNull()

        fun exponentOf(currency: String): Int = currencyOf(currency)?.defaultFractionDigits?.takeIf { it >= 0 } ?: 2

        /** The currency's symbol in [locale], "$"; its code where it has none. */
        fun symbol(currency: String, locale: Locale = Locale.getDefault()): String =
            currencyOf(currency)?.getSymbol(locale) ?: currency.uppercase(Locale.ROOT)

        /**
         * An amount typed in major units ("25", "12.5", "1,000"), in minor
         * units; null when it isn't one or has more decimals than the
         * currency (desktop's `happyAgentMoneyParse`).
         */
        fun parse(text: String, currency: String): Long? {
            val trimmed = text.trim().replace(",", "")
            if (!Regex("^\\d+(\\.\\d+)?$").matches(trimmed)) return null
            val exponent = exponentOf(currency)
            val whole = trimmed.substringBefore('.')
            val fraction = trimmed.substringAfter('.', "")
            if (fraction.length > exponent) return null
            return runCatching {
                BigDecimal(whole).movePointRight(exponent).add(BigDecimal(fraction.padEnd(exponent, '0').ifEmpty { "0" })).longValueExact()
            }.getOrNull()
        }

        internal fun of(element: JsonElement?, currency: String): Money {
            val money = element as? JsonObject
            return Money(money?.long("minor") ?: 0, money?.string("currency")?.takeIf(String::isNotEmpty) ?: currency)
        }
    }
}

/** What the team pays with, as Stripe last reported it: display fields only, never the card itself. */
@Immutable
data class PaymentMethod(val type: String, val brand: String?, val last4: String?, val expMonth: Int?, val expYear: Int?) {
    val link: Boolean get() = type == "link"
}

/**
 * `GET /v0/payments` (happy-cluster API.md, "Payments"): the team's prepaid
 * credit, the card it may keep on file, this month's spending and its cap.
 * [enabled] false is a server that takes no payments now: the balance reads,
 * nothing can be bought or changed. Times are Unix milliseconds, 0 where the
 * server sent none.
 */
@Immutable
data class PaymentsAccount(
    val enabled: Boolean,
    /** Stripe's test or live mode; null without Stripe. */
    val mode: String?,
    val currency: String,
    val paymentMethod: PaymentMethod?,
    val balance: Money,
    /** Credit set aside for work under way. */
    val held: Money,
    /** What can be spent now: the balance less what is held. */
    val available: Money,
    val spentThisPeriod: Money,
    val periodStartsAt: Long = 0,
    val periodEndsAt: Long = 0,
    val cap: Cap?,
    val standing: Standing = Standing(),
    /** Top-ups opened in the last day that Stripe has not reported paid. */
    val pendingTopUps: List<PendingTopUp> = emptyList(),
    val updatedAt: Long = 0,
) {
    /** The most the team spends in a month; [remaining] is that less what is spent and held, never below zero. */
    @Immutable
    data class Cap(val limit: Money, val remaining: Money, val resetsAt: Long)

    @Immutable
    data class Standing(val hasPaymentMethod: Boolean = false, val paidUp: Boolean = false, val hasCredit: Boolean = false)

    @Immutable
    data class PendingTopUp(val id: String, val amount: Money, val createdAt: Long)

    val testMode: Boolean get() = mode == "test"

    /** What the pending top-ups come to; zero with none. */
    val pending: Money get() = Money(pendingTopUps.sumOf { it.amount.minor }, currency)

    companion object {
        fun parse(body: JsonObject): PaymentsAccount {
            val currency = body.string("currency")?.takeIf(String::isNotEmpty) ?: "usd"
            val period = body["period"] as? JsonObject
            val cap = body["cap"] as? JsonObject
            val standing = body["standing"] as? JsonObject
            return PaymentsAccount(
                enabled = (body["enabled"] as? JsonPrimitive)?.content == "true",
                mode = body.string("mode")?.takeIf { it == "test" || it == "live" },
                currency = currency,
                paymentMethod = (body["paymentMethod"] as? JsonObject)?.let { method ->
                    val type = method.string("type")?.takeIf { it == "card" || it == "link" } ?: return@let null
                    PaymentMethod(
                        type,
                        method.string("brand")?.takeIf(String::isNotEmpty),
                        method.string("last4")?.takeIf(String::isNotEmpty),
                        method.long("expMonth")?.toInt(),
                        method.long("expYear")?.toInt(),
                    )
                },
                balance = Money.of(body["balance"], currency),
                held = Money.of(body["held"], currency),
                available = Money.of(body["available"], currency),
                spentThisPeriod = Money.of(body["spentThisPeriod"], currency),
                periodStartsAt = period?.long("startsAt") ?: 0,
                periodEndsAt = period?.long("endsAt") ?: 0,
                cap = cap?.takeIf { it["limit"] is JsonObject }?.let {
                    Cap(Money.of(it["limit"], currency), Money.of(it["remaining"], currency), it.long("resetsAt") ?: 0)
                },
                standing = Standing(
                    hasPaymentMethod = standing?.flag("hasPaymentMethod") == true,
                    paidUp = standing?.flag("paidUp") == true,
                    hasCredit = standing?.flag("hasCredit") == true,
                ),
                pendingTopUps = (body["pendingTopUps"] as? JsonArray).orEmpty().mapNotNull { element ->
                    val topUp = element as? JsonObject ?: return@mapNotNull null
                    val id = topUp.string("id")?.takeIf(String::isNotEmpty) ?: return@mapNotNull null
                    PendingTopUp(id, Money.of(topUp["amount"], currency), topUp.long("createdAt") ?: 0)
                },
                updatedAt = body.long("updatedAt") ?: 0,
            )
        }
    }
}

/** One line of the credit ledger; [amount] is signed, credit added positive. [kind] is null for a kind this build doesn't know. */
@Immutable
data class LedgerEntry(
    val id: String,
    val kind: Kind?,
    val amount: Money,
    val balanceAfter: Money,
    val memo: String,
    val actor: Actor?,
    val createdAt: Long,
) {
    enum class Kind { TopUp, Charge, Refund, Adjustment }

    /** Who made it: a member or an agent by [id], Stripe or the operator with none. */
    @Immutable
    data class Actor(val kind: ActorKind, val id: String?)

    enum class ActorKind { User, Agent, Stripe, Operator }

    companion object {
        internal fun parse(element: JsonElement, currency: String): LedgerEntry? {
            val entry = element as? JsonObject ?: return null
            val id = entry.string("id")?.takeIf(String::isNotEmpty) ?: return null
            val actor = (entry["actor"] as? JsonObject)?.let { actor ->
                val kind = when (actor.string("kind")) {
                    "user" -> ActorKind.User
                    "agent" -> ActorKind.Agent
                    "stripe" -> ActorKind.Stripe
                    "operator" -> ActorKind.Operator
                    else -> return@let null
                }
                Actor(kind, actor.string("id")?.takeIf(String::isNotEmpty))
            }
            return LedgerEntry(
                id = id,
                kind = when (entry.string("kind")) {
                    "top_up" -> Kind.TopUp
                    "charge" -> Kind.Charge
                    "refund" -> Kind.Refund
                    "adjustment" -> Kind.Adjustment
                    else -> null
                },
                amount = Money.of(entry["amount"], currency),
                balanceAfter = Money.of(entry["balanceAfter"], currency),
                memo = entry.string("memo").orEmpty(),
                actor = actor,
                createdAt = entry.long("createdAt") ?: 0,
            )
        }
    }
}

/** One page of the ledger, newest first; [nextCursor] is where the next older page starts, null at the end. */
@Immutable
data class LedgerPage(val entries: List<LedgerEntry>, val nextCursor: String?)

/** Which page Stripe hosts the reader is sent to. */
enum class PaymentsRedirect { Setup, TopUp, Portal }

/**
 * Why a payments request didn't go through: the server's own [code]
 * (`payments_unavailable` and the like) where it sent one; [NoAddress] is a
 * Stripe page with no `https` address.
 */
class PaymentsRefusal(val code: String?, val status: Int?, message: String? = null) : Exception(message) {
    companion object {
        const val UNAVAILABLE = "payments_unavailable"
        const val NO_ADDRESS = "no_address"
        const val BAD_AMOUNT = "bad_amount"
    }
}

/**
 * The payments routes of a Happy Cluster server (happy-cluster API.md,
 * "Payments"), every one behind `payments.manage`. Stripe hosts every page
 * that takes a card or money; these only ask for its addresses.
 */
interface PaymentsBackend {
    suspend fun account(): PaymentsAccount
    /** A page of the ledger older than [before] (the newest without); [currency] stands in for an amount that names none. */
    suspend fun ledger(before: String?, limit: Int, currency: String): LedgerPage
    /** Stripe Checkout to save a card. */
    suspend fun setup(): String
    /** Stripe Checkout to buy [amount] of credit; the same [idempotencyKey] for every attempt at the same top-up. */
    suspend fun topUp(amount: Money, idempotencyKey: String): String
    /** Stripe's Customer Portal: the card on file, invoices and receipts. */
    suspend fun portal(): String
    /** Sets the monthly cap; null removes it. */
    suspend fun cap(limit: Money?): PaymentsAccount
    /** Asks the server to read Stripe again, as when the reader comes back from it. */
    suspend fun sync(): PaymentsAccount
}

class ClusterPayments(private val client: AgentClient) : PaymentsBackend {
    override suspend fun account(): PaymentsAccount = PaymentsAccount.parse(client.decode<JsonObject>("GET", "/v0/payments"))

    override suspend fun ledger(before: String?, limit: Int, currency: String): LedgerPage {
        val query = "limit=$limit" + (before?.let { "&before=${AgentClient.escape(it)}" } ?: "")
        val body = client.decode<JsonObject>("GET", "/v0/payments/ledger?$query")
        return LedgerPage(
            (body["entries"] as? JsonArray).orEmpty().mapNotNull { LedgerEntry.parse(it, currency) },
            body.string("nextCursor")?.takeIf(String::isNotEmpty),
        )
    }

    override suspend fun setup(): String = url(client.decode<JsonObject>("POST", "/v0/payments/setup", JsonObject(emptyMap())))

    override suspend fun topUp(amount: Money, idempotencyKey: String): String = url(
        client.decode<JsonObject>(
            "POST",
            "/v0/payments/top-ups",
            buildJsonObject {
                put("amount", amount.toJson())
                put("idempotencyKey", idempotencyKey)
            },
        ),
    )

    override suspend fun portal(): String = url(client.decode<JsonObject>("POST", "/v0/payments/portal", JsonObject(emptyMap())))

    override suspend fun cap(limit: Money?): PaymentsAccount = PaymentsAccount.parse(
        client.decode<JsonObject>("PUT", "/v0/payments/cap", buildJsonObject { put("limit", limit?.toJson() ?: JsonNull) }),
    )

    override suspend fun sync(): PaymentsAccount = PaymentsAccount.parse(client.decode<JsonObject>("POST", "/v0/payments/sync", JsonObject(emptyMap())))

    /** Only an `https` address is opened: anything else is no Stripe page. */
    private fun url(body: JsonObject): String =
        body.string("url")?.takeIf { it.startsWith("https://") } ?: throw PaymentsRefusal(PaymentsRefusal.NO_ADDRESS, null)

    companion object {
        /**
         * Whether Settings lists Billing: `GET /v0/payments` answers. Any
         * refusal (403 without `payments.manage`, 404 on a server without
         * payments) is false; an agent that can't be reached says nothing (null).
         */
        suspend fun readable(client: AgentClient): Boolean? = try {
            client.send("GET", "/v0/payments")
            true
        } catch (e: CancellationException) {
            throw e
        } catch (_: AgentApiException) {
            false
        } catch (_: Exception) {
            null
        }
    }
}

private fun JsonObject.long(key: String): Long? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.let { it.longOrNull ?: it.content.toDoubleOrNull()?.toLong() }

private fun JsonObject.flag(key: String): Boolean? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.content?.toBooleanStrictOrNull()
