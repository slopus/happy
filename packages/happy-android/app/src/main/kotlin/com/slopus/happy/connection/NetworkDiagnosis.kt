package com.slopus.happy.connection

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.provider.Settings
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.merge
import java.io.IOException
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.PortUnreachableException
import java.net.UnknownHostException
import java.security.cert.CertificateException
import javax.net.ssl.SSLException

/**
 * The phone's default network as the system judges it: whether it reaches
 * the internet ([validated]) or stops at a sign-in page ([captivePortal]).
 * [internet] is the network saying it is meant to reach the internet at
 * all; one that isn't (a local-only Wi-Fi) is never called gated.
 */
data class NetworkSnapshot(
    val handle: Long,
    val internet: Boolean,
    val validated: Boolean,
    val captivePortal: Boolean,
    val vpn: Boolean,
) {
    companion object {
        fun of(network: Network, capabilities: NetworkCapabilities?): NetworkSnapshot = NetworkSnapshot(
            handle = network.networkHandle,
            internet = capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true,
            validated = capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true,
            captivePortal = capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL) == true,
            vpn = capabilities?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true,
        )
    }
}

/**
 * How a request that never got an answer failed, read once from its
 * exception where it is caught ([of]); an answer, even a 5xx, is none.
 */
enum class NetworkFailure {
    /** The name didn't resolve: on a network that reaches the internet, a DNS filter. */
    Dns,

    /** TLS didn't complete or the certificate wasn't Happy's: a portal or proxy in the way. */
    Tls,

    /** Refused or no route: a firewall, or a VPN that drops it. */
    Refused,

    /** Nothing came back in time. */
    TimedOut,

    /** Any other way the connection broke. */
    Other,
    ;

    companion object {
        /** What [error] or a cause of it says of the network; null when no connection failed. */
        fun of(error: Throwable?): NetworkFailure? {
            var at = error
            var io = false
            var depth = 0
            while (at != null && depth++ < 8) {
                when (at) {
                    is UnknownHostException -> return Dns
                    is SSLException, is CertificateException -> return Tls
                    is ConnectException, is NoRouteToHostException, is PortUnreachableException -> return Refused
                    is InterruptedIOException -> return TimedOut
                    is IOException -> io = true
                }
                val cause = at.cause
                at = if (cause === at) null else cause
            }
            return if (io) Other else null
        }
    }
}

/**
 * Why Happy can't get through, said about the network and never about a
 * server: Happy Cloud, a team server or a relay is never called down.
 * Worked out where a connection failed ([diagnose]), from the default
 * network as the system judges it and, where it is known, how the
 * connection failed.
 */
sealed interface NetworkDiagnosis {
    /** No network at all: airplane mode, or out of range. */
    data object Offline : NetworkDiagnosis

    /**
     * A network that doesn't reach the internet yet: a hotel's or a café's
     * Wi-Fi waiting at its sign-in page ([signIn], which the system can
     * open: [openNetworkSignIn]), or one the system couldn't get through.
     */
    data class CaptivePortal(val signIn: Boolean) : NetworkDiagnosis

    /**
     * The network reaches the internet but not Happy: a firewall, a DNS
     * filter, a school's or an office's network, or a VPN.
     */
    data object Blocked : NetworkDiagnosis

    /** Nothing tells why; the words still point at the connection. */
    data object Unknown : NetworkDiagnosis
}

/** [network] is the default network now (null: none), [failure] how the connection failed, where known. */
fun diagnose(network: NetworkSnapshot?, failure: NetworkFailure? = null): NetworkDiagnosis = when {
    network == null -> NetworkDiagnosis.Offline
    network.captivePortal -> NetworkDiagnosis.CaptivePortal(signIn = true)
    network.internet && !network.validated -> NetworkDiagnosis.CaptivePortal(signIn = false)
    failure == NetworkFailure.Dns || failure == NetworkFailure.Tls || failure == NetworkFailure.Refused -> NetworkDiagnosis.Blocked
    else -> NetworkDiagnosis.Unknown
}

/** The default network now, as [networkSnapshots] says it; null when there is none. */
fun Context.networkSnapshot(): NetworkSnapshot? {
    val manager = getSystemService(ConnectivityManager::class.java) ?: return null
    val network = manager.activeNetwork ?: return null
    return NetworkSnapshot.of(network, manager.getNetworkCapabilities(network))
}

/** [diagnose] with the default network now. */
fun Context.networkDiagnosis(failure: NetworkFailure? = null): NetworkDiagnosis = diagnose(networkSnapshot(), failure)

/**
 * The default network and what the system thinks of it, now and on every
 * change: a portal signed in to is the same network, now validated.
 */
fun Context.networkSnapshots(): Flow<NetworkSnapshot?> {
    val manager = getSystemService(ConnectivityManager::class.java) ?: return flow { emit(null) }
    return networkSnapshots(
        current = { manager.activeNetwork?.let { NetworkSnapshot.of(it, manager.getNetworkCapabilities(it)) } },
        register = manager::registerDefaultNetworkCallback,
        unregister = manager::unregisterNetworkCallback,
    )
}

/** [networkSnapshots] over its system calls; registered before it is read, as [defaultNetwork] is. */
internal fun networkSnapshots(
    current: () -> NetworkSnapshot?,
    register: (ConnectivityManager.NetworkCallback) -> Unit,
    unregister: (ConnectivityManager.NetworkCallback) -> Unit,
): Flow<NetworkSnapshot?> = callbackFlow {
    val callback = object : ConnectivityManager.NetworkCallback() {
        // The capabilities follow at once (onCapabilitiesChanged), and again as validation ends.
        override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
            trySend(NetworkSnapshot.of(network, capabilities))
        }

        override fun onLost(network: Network) {
            trySend(null)
        }
    }
    register(callback)
    trySend(current())
    awaitClose { unregister(callback) }
}.distinctUntilChanged()

/**
 * Each time the default network comes to reach the internet after it
 * didn't (a Wi-Fi's sign-in page done): what waited for the backoff tries
 * now. A network that never validates (a country that blocks the system's
 * check) gives none and keeps working as before.
 */
fun Flow<NetworkSnapshot?>.validations(): Flow<Unit> = flow {
    var gated = false
    collect { now ->
        if (now != null && now.validated && gated) emit(Unit)
        gated = now != null && !now.validated
    }
}

/** A network back after none ([returns]) or one that now reaches the internet ([validations]). */
fun Context.networkReturns(): Flow<Unit> = merge(networkPath().returns(), networkSnapshots().validations())

/**
 * Opens where this network's sign-in page is: the system's internet panel,
 * whose Wi-Fi row opens it, or Wi-Fi settings before Android 10. False
 * when neither opens.
 */
fun Context.openNetworkSignIn(): Boolean {
    val panel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) Settings.Panel.ACTION_INTERNET_CONNECTIVITY else null
    for (action in listOfNotNull(panel, Settings.ACTION_WIFI_SETTINGS)) {
        try {
            startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return true
        } catch (_: ActivityNotFoundException) {
            // The next way, if any.
        }
    }
    return false
}
