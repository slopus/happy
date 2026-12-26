package com.slopus.happy.push

import android.content.Context

class FcmTokenSource(context: Context) : DevicePushTokenSource {
    val supported = false
    override suspend fun token(): String? = null
}
