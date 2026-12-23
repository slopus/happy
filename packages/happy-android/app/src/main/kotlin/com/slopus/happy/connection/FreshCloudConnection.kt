package com.slopus.happy.connection

import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.CoroutineContext

/** A silent-stream replacement must not multiplex onto the connection it is checking. */
internal object FreshCloudConnection : AbstractCoroutineContextElement(Key) {
    object Key : CoroutineContext.Key<FreshCloudConnection>
}
