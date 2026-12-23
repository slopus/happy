package com.slopus.happy.connection

import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.CoroutineContext

/** Open the replacement Cloud stream on a new connection while its predecessor still reads. */
internal object FreshCloudConnection : AbstractCoroutineContextElement(Key) {
    object Key : CoroutineContext.Key<FreshCloudConnection>
}
