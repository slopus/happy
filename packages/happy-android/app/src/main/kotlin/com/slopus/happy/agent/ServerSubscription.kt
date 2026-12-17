package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.util.Currency
import java.util.Locale

/** One generation of a number or inbox on this server. The label can be reused, the id cannot. */
@Immutable
data class ServerSubscription(
    val id: String,
    val version: Long,
    val kind: Kind,
    val label: String,
    val status: Status,
    val autoRenew: Boolean,
    val price: Money?,
    val authorizedPrice: Money?,
    val monthly: Boolean,
    val termsVersion: Long?,
    val paidThrough: Long?,
    val graceEndsAt: Long?,
    val nextAttemptAt: Long?,
    val endedAt: Long?,
    val reason: String?,
    val notice: String?,
    private val canEnable: Boolean,
    private val canCancel: Boolean,
    private val canRetry: Boolean,
) {
    enum class Kind { Phone, Mail, Unknown }
    enum class Status { Active, NonRenewing, NeedsConsent, Grace, Ended, Unknown }
    enum class Action { Enable, Cancel, Retry }

    /** A price change during grace can also say `needs_consent`. Cancellation then ends service immediately. */
    val inGrace: Boolean get() = graceEndsAt != null && status != Status.Ended

    /** Keep future terms read-only. Never invent a price or assume a charge was authorized. */
    fun allows(action: Action): Boolean {
        if (kind == Kind.Unknown || status == Status.Unknown || status == Status.Ended || endedAt != null || !monthly) return false
        if (paidThrough == null || (status == Status.Grace && !inGrace)) return false
        return when (action) {
            Action.Enable -> canEnable && price != null && termsVersion != null
            Action.Cancel -> canCancel
            Action.Retry -> canRetry && price != null
        }
    }

    companion object {
        /** Missing or duplicate resource identity makes the response unsafe to act on. */
        internal fun list(body: JsonObject): List<ServerSubscription> {
            val ids = HashSet<String>()
            return requireNotNull(body["subscriptions"] as? JsonArray).map { entry ->
                parse(entry).also { require(ids.add(it.id)) }
            }
        }

        internal fun parse(element: JsonElement?): ServerSubscription {
            val row = requireNotNull(element as? JsonObject)
            val id = requireNotNull(row.string("id"))
            require(id.isNotBlank() && id != "." && id != ".." && id.none(Char::isISOControl))
            return ServerSubscription(
                id = id,
                version = requireNotNull(row.number("version")?.takeIf { it >= 0 }),
                kind = when (row.string("kind")) {
                    "phone" -> Kind.Phone
                    "mail" -> Kind.Mail
                    else -> Kind.Unknown
                },
                label = requireNotNull(row.string("label")?.takeIf(String::isNotBlank)),
                status = when (row.string("status")) {
                    "active" -> Status.Active
                    "non_renewing" -> Status.NonRenewing
                    "needs_consent" -> Status.NeedsConsent
                    "grace" -> Status.Grace
                    "ended" -> Status.Ended
                    else -> Status.Unknown
                },
                autoRenew = requireNotNull(row.flag("autoRenew")),
                price = price(row["price"]),
                authorizedPrice = price(row["authorizedPrice"]),
                monthly = row.string("period") == "month",
                termsVersion = row.number("termsVersion")?.takeIf { it > 0 },
                paidThrough = row.time("paidThrough"),
                graceEndsAt = row.time("graceEndsAt"),
                nextAttemptAt = row.time("nextAttemptAt"),
                endedAt = row.time("endedAt"),
                reason = row.string("reason")?.takeIf(String::isNotBlank),
                notice = row.string("notice")?.takeIf(String::isNotBlank),
                canEnable = row.flag("canEnable") == true,
                canCancel = row.flag("canCancel") == true,
                canRetry = row.flag("canRetry") == true,
            )
        }

        // Unlike a ledger display value, a quote must never fall back to zero or a different currency.
        private fun price(element: JsonElement?): Money? {
            val price = element as? JsonObject ?: return null
            val minor = price.number("minor")?.takeIf { it >= 0 } ?: return null
            val currency = price.string("currency") ?: return null
            val iso = runCatching { Currency.getInstance(currency.uppercase(Locale.ROOT)) }.getOrNull() ?: return null
            return Money(minor, currency).takeIf { iso.defaultFractionDigits >= 0 }
        }

        private fun JsonObject.number(key: String) = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull
        private fun JsonObject.time(key: String) = if (this[key].isNullish()) null else requireNotNull(number(key)?.takeIf { it > 0 })
    }
}

/** The exact row the person confirmed. No ambient selection or newer quote can change the request. */
@Immutable
data class SubscriptionChange(val subscription: ServerSubscription, val action: ServerSubscription.Action) {
    internal fun body(): JsonObject = buildJsonObject {
        require(subscription.allows(action))
        put("version", subscription.version)
        when (action) {
            ServerSubscription.Action.Enable -> {
                val price = requireNotNull(subscription.price)
                put("autoRenew", true)
                put("price", buildJsonObject {
                    put("minor", price.minor)
                    put("currency", price.currency)
                })
                put("termsVersion", requireNotNull(subscription.termsVersion))
            }
            ServerSubscription.Action.Cancel -> put("autoRenew", false)
            ServerSubscription.Action.Retry -> put("retry", true)
        }
    }
}
