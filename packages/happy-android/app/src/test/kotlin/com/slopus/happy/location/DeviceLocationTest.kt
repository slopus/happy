package com.slopus.happy.location

import android.Manifest
import android.app.Application
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** One approximate reading through the system's LocationManager, no Google Play services in it. */
@RunWith(AndroidJUnit4::class)
class DeviceLocationTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val manager = context.getSystemService(LocationManager::class.java)
    private val device = AndroidDeviceLocation(context)

    private fun allow() = shadowOf(context as Application).grantPermissions(AndroidDeviceLocation.PERMISSION)

    private fun location(provider: String, accuracy: Float? = 2_000f) = Location(provider).apply {
        latitude = 52.52
        longitude = 13.4
        time = System.currentTimeMillis()
        elapsedRealtimeNanos = android.os.SystemClock.elapsedRealtimeNanos()
        accuracy?.let { this.accuracy = it }
    }

    /** The merged manifest, so what a library adds counts too. */
    @Test
    fun theAppAsksForTheApproximatePermissionAlone() {
        val asked = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS).requestedPermissions!!.toSet()
        assertTrue(Manifest.permission.ACCESS_COARSE_LOCATION in asked)
        for (other in listOf(Manifest.permission.ACCESS_FINE_LOCATION, "android.permission.ACCESS_BACKGROUND_LOCATION", "android.permission.FOREGROUND_SERVICE_LOCATION")) assertFalse(other, other in asked)
    }

    @Test
    fun withoutThePermissionNothingIsRead() {
        assertFalse(device.allowed())
        val reading = CoroutineScope(Dispatchers.Unconfined).async { device.current(0) }
        assertTrue(reading.isCompleted)
        assertNull(reading.getCompleted())
    }

    private fun readsOnceFrom(provider: String) {
        allow()
        for (each in manager.allProviders) shadowOf(manager).setProviderEnabled(each, each == provider)
        // Before Android 9 Robolectric 4.17 only changes the location mode the first time, and still
        // tells a new listener the provider is off; the second time it takes the provider itself.
        shadowOf(manager).setProviderEnabled(provider, true)
        val reading = CoroutineScope(Dispatchers.Unconfined).async { device.current(0) }
        assertFalse(reading.isCompleted)
        val at = location(provider)
        shadowOf(manager).simulateLocation(at)
        shadowOf(Looper.getMainLooper()).idle()
        assertEquals(LocationFix(52.52, 13.4, 2_000.0, at.time), reading.getCompleted())
        assertEquals("nothing is left listening", 0, shadowOf(manager).getLocationRequests(provider).size)
    }

    @Test fun readsOnceFromTheNetwork() = readsOnceFrom(LocationManager.NETWORK_PROVIDER)

    @Test @Config(sdk = [26]) fun readsOnceOnAndroid8() = readsOnceFrom(LocationManager.NETWORK_PROVIDER)

    /** No network provider, as on a phone without Google's services. */
    @Test fun readsOnceFromGpsWhereThereIsNoOther() = readsOnceFrom(LocationManager.GPS_PROVIDER)

    @Test
    fun locationOffHasNoReading() {
        allow()
        for (each in manager.allProviders) shadowOf(manager).setProviderEnabled(each, false)
        val reading = CoroutineScope(Dispatchers.Unconfined).async { device.current(0) }
        assertNull(reading.getCompleted())
    }

    @Test
    fun aReadingWithoutAnAccuracyIsntSent() {
        assertNull(AndroidDeviceLocation.fix(location("network", accuracy = null)))
        assertEquals(2_000.0, AndroidDeviceLocation.fix(location("network"))!!.accuracyMeters, 0.0)
    }
}
