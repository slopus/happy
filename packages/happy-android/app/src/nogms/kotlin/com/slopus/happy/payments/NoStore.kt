package com.slopus.happy.payments

import android.content.Context
import com.slopus.happy.analytics.PurchaseError

internal fun subscriptionStore(context: Context): SubscriptionStore? = null
internal fun storeError(code: Int): PurchaseError = PurchaseError.StoreUnavailable
