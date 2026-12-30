package com.slopus.happy.agent

import androidx.compose.runtime.Immutable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/**
 * A phone store's subscription as the person's Happy account holds it
 * (happy-cluster, `/v0/store-subscriptions`): [credits] go to the server
 * [serverId] with each payment, or wait while [needsServer].
 */
@Immutable
data class StoreSubscription(
    val id: String,
    val google: Boolean,
    val status: Status,
    val serverId: String?,
    val needsServer: Boolean,
    val paidThrough: Long,
    val credits: Money,
) {
    /** [Unknown]: a word this build doesn't know, of which nothing is said. */
    enum class Status { Active, Grace, NonRenewing, Ended, Unknown }

    companion object {
        internal fun parse(element: JsonElement?): StoreSubscription {
            val row = requireNotNull(element as? JsonObject)
            val credits = requireNotNull(row["credits"] as? JsonObject)
            return StoreSubscription(
                id = requireNotNull(row.string("id")?.takeIf(::usableId)),
                google = row.string("provider") == "google",
                status = when (row.string("status")) {
                    "active" -> Status.Active
                    "grace" -> Status.Grace
                    "non_renewing" -> Status.NonRenewing
                    "ended" -> Status.Ended
                    else -> Status.Unknown
                },
                serverId = row.string("serverId")?.takeIf(::usableId),
                needsServer = requireNotNull(row.flag("needsServer")),
                paidThrough = row.number("paidThrough") ?: 0,
                // An amount is said to the person: never a made-up one.
                credits = Money(requireNotNull(credits.number("minor")), requireNotNull(credits.string("currency"))),
            )
        }

        private fun JsonObject.number(key: String) = (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull
    }
}

private fun usableId(id: String) = id.isNotBlank() && id != "." && id != ".." && id.none(Char::isISOControl)

/** One of the account's servers, which may get the credits; [current] is the one that answered. */
@Immutable
data class CreditServer(val id: String, val name: String, val current: Boolean)

/** What every `/v0/store-subscriptions` answer says: the account's [subscriptions] (the one asked about, where one was) and its [servers]. */
@Immutable
data class StoreSubscriptions(val subscriptions: List<StoreSubscription>, val servers: List<CreditServer>) {
    companion object {
        internal fun parse(body: JsonObject): StoreSubscriptions = StoreSubscriptions(
            subscriptions = body["subscription"]?.let { listOf(StoreSubscription.parse(it)) }
                ?: requireNotNull(body["subscriptions"] as? JsonArray).map { StoreSubscription.parse(it) },
            servers = requireNotNull(body["servers"] as? JsonArray).map { entry ->
                val server = requireNotNull(entry as? JsonObject)
                val id = requireNotNull(server.string("id")?.takeIf(::usableId))
                CreditServer(id, server.string("name")?.takeIf(String::isNotBlank) ?: id, server.flag("current") == true)
            },
        )
    }
}

/** The store subscription routes of one Happy Cloud server, as the member signed in there. */
interface StoreSubscriptionsBackend {
    /** `GET /v0/health` now: `capabilities.storeSubscriptions.google` is true. Missing is false. */
    suspend fun takesGoogle(): Boolean

    /** Ties a Play purchase to the member's Happy account. [purchaseToken] is a secret: it goes in the body alone. */
    suspend fun linkGoogle(purchaseToken: String, productId: String): StoreSubscriptions

    suspend fun list(): StoreSubscriptions

    /** Later payments of [subscriptionId] go to [serverId], and so do paid months that waited for one. */
    suspend fun choose(subscriptionId: String, serverId: String): StoreSubscriptions
}

class ClusterStoreSubscriptions(private val client: AgentClient) : StoreSubscriptionsBackend {
    override suspend fun takesGoogle(): Boolean {
        // Asked of the server itself: what the connection's bootstrap said may be from before the server's keys were there.
        val capabilities = client.decode<JsonObject>("GET", "/v0/health")["capabilities"] as? JsonObject
        return (capabilities?.get("storeSubscriptions") as? JsonObject)?.flag("google") == true
    }

    override suspend fun linkGoogle(purchaseToken: String, productId: String): StoreSubscriptions = StoreSubscriptions.parse(
        client.decode("POST", "$PATH/link", buildJsonObject {
            put("provider", "google")
            put("purchaseToken", purchaseToken)
            put("productId", productId)
        }),
    )

    override suspend fun list(): StoreSubscriptions = StoreSubscriptions.parse(client.decode("GET", PATH))

    override suspend fun choose(subscriptionId: String, serverId: String): StoreSubscriptions = StoreSubscriptions.parse(
        client.decode("PUT", "$PATH/${AgentClient.escape(subscriptionId)}", buildJsonObject { put("serverId", serverId) }),
    )

    private companion object {
        const val PATH = "/v0/store-subscriptions"
    }
}
