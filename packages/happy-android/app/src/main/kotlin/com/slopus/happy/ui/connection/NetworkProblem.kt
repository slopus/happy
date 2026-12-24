package com.slopus.happy.ui.connection

import android.content.Context
import androidx.annotation.StringRes
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.connection.NetworkDiagnosis
import com.slopus.happy.connection.NetworkFailure
import com.slopus.happy.connection.diagnose
import com.slopus.happy.connection.networkSnapshot
import com.slopus.happy.connection.networkSnapshots

/**
 * Why Happy can't get through now ([diagnose]), following the network as it
 * changes: a page that said "sign in to this Wi-Fi" says something else once
 * that is done. [failure] is how the connection failed, where it is known.
 */
@Composable
fun rememberNetworkDiagnosis(failure: NetworkFailure? = null): NetworkDiagnosis {
    val context = LocalContext.current
    val initial = remember(context) { context.networkSnapshot() }
    val network by remember(context) { context.networkSnapshots() }.collectAsStateWithLifecycle(initialValue = initial)
    return diagnose(network, failure)
}

/**
 * What a connection that failed says: the network's part, never a server's.
 * [unknown] is the screen's own words for when nothing tells why; [cloud]
 * names Happy Cloud as what the network blocks.
 */
@StringRes
fun networkProblemText(diagnosis: NetworkDiagnosis, @StringRes unknown: Int, cloud: Boolean = false): Int = when (diagnosis) {
    NetworkDiagnosis.Offline -> R.string.network_offline
    is NetworkDiagnosis.CaptivePortal -> if (diagnosis.signIn) R.string.network_captive_portal else R.string.network_no_internet
    NetworkDiagnosis.Blocked -> if (cloud) R.string.network_blocked_cloud else R.string.network_blocked
    NetworkDiagnosis.Unknown -> unknown
}

/** [networkProblemText] for the network now. */
@Composable
fun networkProblem(@StringRes unknown: Int, failure: NetworkFailure? = null, cloud: Boolean = false): String =
    stringResource(networkProblemText(rememberNetworkDiagnosis(failure), unknown, cloud))

/** [networkProblemText] for the network now, outside composition. */
fun Context.currentNetworkProblem(@StringRes unknown: Int, failure: NetworkFailure? = null, cloud: Boolean = false): String =
    getString(networkProblemText(diagnose(networkSnapshot(), failure), unknown, cloud))
