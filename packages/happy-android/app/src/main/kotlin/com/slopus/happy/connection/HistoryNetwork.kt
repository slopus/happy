package com.slopus.happy.connection

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.PowerManager
import androidx.core.content.ContextCompat
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.distinctUntilChanged

/** Optional downloads stop on a metered path, loss of validation, or power saving. */
internal fun Context.historyDownloadsAllowed(): Flow<Boolean> = callbackFlow {
    val manager = getSystemService(ConnectivityManager::class.java)
    val power = getSystemService(PowerManager::class.java)
    if (manager == null || power == null) {
        trySend(false)
        close()
        return@callbackFlow
    }
    fun checkPath(caps: NetworkCapabilities?) {
        trySend(caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) &&
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) &&
            (Build.VERSION.SDK_INT < 28 || caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_ROAMING)) &&
            !power.isPowerSaveMode && !power.isDeviceIdleMode)
    }
    val network = object : ConnectivityManager.NetworkCallback() {
        override fun onLost(network: Network) { trySend(false) }
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = checkPath(capabilities)
    }
    val battery = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = checkPath(manager.getNetworkCapabilities(manager.activeNetwork))
    }
    manager.registerDefaultNetworkCallback(network)
    try {
        val filter = IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED).apply { addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED) }
        ContextCompat.registerReceiver(this@historyDownloadsAllowed, battery, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        try {
            checkPath(manager.getNetworkCapabilities(manager.activeNetwork))
            awaitClose()
        } finally {
            unregisterReceiver(battery)
        }
    } finally {
        manager.unregisterNetworkCallback(network)
    }
}.catch { error ->
    // Callback limits and restricted devices can prevent registration. No prefetch then.
    if (error !is RuntimeException) throw error
    emit(false)
}.distinctUntilChanged()
