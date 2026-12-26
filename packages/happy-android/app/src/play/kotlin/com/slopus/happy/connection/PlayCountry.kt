package com.slopus.happy.connection

import android.content.Context
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.GetBillingConfigParams
import com.android.billingclient.api.PendingPurchasesParams
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The Play account's country (`BillingConfig.countryCode`), asked of Play Billing once, on the first [get], with a
 * client of its own that is closed once it answers. [get] never waits for it: null until then, and for good on a
 * device without Play or a failure.
 */
internal class PlayCountry(private val context: Context) {
    private val asked = AtomicBoolean(false)
    @Volatile private var country: String? = null

    fun get(): String? {
        if (asked.compareAndSet(false, true)) runCatching { ask() }
        return country
    }

    private fun ask() {
        // Play Billing refuses to build a client without these; this one buys nothing.
        val client = BillingClient.newBuilder(context)
            .setListener { _, _ -> }
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .build()
        val done = AtomicBoolean(false)
        fun close() { if (done.compareAndSet(false, true)) runCatching { client.endConnection() } }
        client.startConnection(object : BillingClientStateListener {
            override fun onBillingSetupFinished(result: BillingResult) {
                if (result.responseCode != BillingClient.BillingResponseCode.OK) return close()
                client.getBillingConfigAsync(GetBillingConfigParams.newBuilder().build()) { answer, config ->
                    if (answer.responseCode == BillingClient.BillingResponseCode.OK) country = config?.countryCode
                    close()
                }
            }

            override fun onBillingServiceDisconnected() = close()
        })
    }
}
