package com.slopus.happy.location

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/** Where this phone was at [observedAt] (epoch ms), to within [accuracyMeters]. */
data class LocationFix(val latitude: Double, val longitude: Double, val accuracyMeters: Double, val observedAt: Long)

/** This phone's approximate location, one reading at a time. */
interface DeviceLocation {
    /** Whether the person lets the app read it now. Never asks. */
    fun allowed(): Boolean

    /** One reading taken after [notBefore]; null where there is none to have. */
    suspend fun current(notBefore: Long): LocationFix?
}

/**
 * [DeviceLocation] through the system's own LocationManager, so it works
 * without Google Play services. It holds ACCESS_COARSE_LOCATION alone and
 * reads once: nothing here subscribes, and nothing runs in the background.
 */
class AndroidDeviceLocation(private val context: Context) : DeviceLocation {
    override fun allowed(): Boolean = ContextCompat.checkSelfPermission(context, PERMISSION) == PackageManager.PERMISSION_GRANTED

    override suspend fun current(notBefore: Long): LocationFix? {
        val manager = context.getSystemService(LocationManager::class.java) ?: return null
        for (provider in PROVIDERS) {
            if (!allowed()) return null
            if (provider !in manager.allProviders || !manager.isProviderEnabled(provider)) continue
            var location = read(manager, provider)
            if (location != null && location.time <= notBefore) {
                // The system may answer with a reading it already had, up to 10 s old.
                delay(CACHED_MILLIS)
                location = read(manager, provider)?.takeIf { it.time > notBefore }
            }
            location?.let(::fix)?.let { return it }
        }
        return null
    }

    @SuppressLint("MissingPermission") // Checked by [current]; taken away since, it throws.
    private suspend fun read(manager: LocationManager, provider: String): Location? = suspendCancellableCoroutine { waiting ->
        val signal = CancellationSignal()
        waiting.invokeOnCancellation { signal.cancel() }
        try {
            LocationManagerCompat.getCurrentLocation(manager, provider, signal, ContextCompat.getMainExecutor(context)) { location ->
                if (waiting.isActive) waiting.resume(location)
            }
        } catch (_: SecurityException) {
            if (waiting.isActive) waiting.resume(null)
        } catch (_: IllegalArgumentException) {
            // The provider went away.
            if (waiting.isActive) waiting.resume(null)
        }
    }

    companion object {
        const val PERMISSION = Manifest.permission.ACCESS_COARSE_LOCATION
        private const val CACHED_MILLIS = 10_000L

        /** The lightest first. Fused and GPS answer to the coarse permission only from Android 12. */
        internal val PROVIDERS: List<String> = listOf(LocationManager.NETWORK_PROVIDER) +
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) listOf(LocationManager.FUSED_PROVIDER, LocationManager.GPS_PROVIDER) else emptyList()

        /** [location] in the API's terms; null without an accuracy, which the server requires and nobody may invent. */
        internal fun fix(location: Location): LocationFix? {
            if (!location.hasAccuracy()) return null
            val accuracy = location.accuracy.toDouble()
            if (!accuracy.isFinite() || accuracy !in 0.0..20_000_000.0) return null
            if (location.latitude !in -90.0..90.0 || location.longitude !in -180.0..180.0) return null
            return LocationFix(location.latitude, location.longitude, accuracy, location.time)
        }
    }
}
