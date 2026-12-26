package com.slopus.happy.connection

import android.content.Context

/** CloudServers follows the existing browser OAuth flow on Unavailable. */
class GoogleSignIn {
    suspend fun credential(context: Context, nonce: String): GoogleCredential = GoogleCredential.Unavailable
}
