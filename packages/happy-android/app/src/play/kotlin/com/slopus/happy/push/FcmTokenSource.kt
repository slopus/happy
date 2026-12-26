package com.slopus.happy.push

import android.content.Context
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailabilityLight
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Firebase Cloud Messaging. Firebase is configured at build time from a
 * google-services.json (AGENTS.md "Push"); a build without one has no
 * Firebase app, and push is unsupported. So is a device without Play
 * services, where FCM can't hand out a token. [supported] starts Firebase
 * ([FirebaseStart]), so it is asked off the main thread, before [token].
 */
class FcmTokenSource(private val context: Context) : DevicePushTokenSource {
    val supported: Boolean get() = hasPlayServices(context) && isFirebaseConfigured(context)

    override suspend fun token(): String? {
        if (!supported) return null
        return suspendCancellableCoroutine { continuation ->
            FirebaseMessaging.getInstance().token
                .addOnSuccessListener { continuation.resume(it) }
                .addOnFailureListener { continuation.resumeWithException(it) }
                .addOnCanceledListener { continuation.cancel() }
        }
    }

    companion object {
        /** Installed and enabled; an outdated version may still deliver. */
        fun hasPlayServices(context: Context): Boolean =
            GoogleApiAvailabilityLight.getInstance().isGooglePlayServicesAvailable(context) !in setOf(
                ConnectionResult.SERVICE_MISSING,
                ConnectionResult.SERVICE_DISABLED,
                ConnectionResult.SERVICE_INVALID,
            )

        /** Starts Firebase if it isn't running yet ([FirebaseStart]): call it off the main thread. */
        fun isFirebaseConfigured(context: Context): Boolean = FirebaseStart.ensure(context)
    }
}
