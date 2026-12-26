package com.slopus.happy.payments

import android.app.Activity
import kotlinx.coroutines.flow.SharedFlow

/**
 * A subscription the store holds for this device's store account, bought
 * on this phone or another. [account]: Play's obfuscated account id, as
 * [SubscriptionStore.buy] gave it (the customer itself, see
 * [Subscription.named]); null for one bought without one.
 */
data class StorePurchase(
    val token: String,
    val products: List<String>,
    val purchased: Boolean,
    val acknowledged: Boolean,
    val account: String? = null,
)

/** What the store's purchase sheet came to. */
sealed interface StoreUpdate {
    /** Bought or pending, or a pending purchase now paid for. */
    data class Purchases(val purchases: List<StorePurchase>) : StoreUpdate

    /** Closed without buying. */
    data object Cancelled : StoreUpdate

    /** The store couldn't sell it (already owned, unavailable, an error). */
    data class Failed(val code: Int) : StoreUpdate
}

/** A monthly subscription the store sells: its price as the store words it, for this person's country. */
data class StoreOffer(val product: String, val basePlan: String, val price: String)

/** The store voice buys through, apart so voice's purchases can be tested without Play. */
interface SubscriptionStore {
    /** What each purchase sheet came to, and pending purchases as they complete. */
    val updates: SharedFlow<StoreUpdate>

    /** The [product]'s [basePlan] if it renews every month; null if the store doesn't sell it so, or isn't reachable. */
    suspend fun monthly(product: String, basePlan: String): StoreOffer?

    /** Every subscription the store account holds, pending or bought; null when the store didn't answer. */
    suspend fun owned(): List<StorePurchase>?

    /**
     * Shows the store's purchase sheet, the purchase it makes named
     * [account] for good ([StorePurchase.account]); what comes of it arrives
     * in [updates]. False if it couldn't open.
     */
    suspend fun buy(activity: Activity, offer: StoreOffer, account: String): Boolean

    suspend fun acknowledge(token: String): Boolean
}
