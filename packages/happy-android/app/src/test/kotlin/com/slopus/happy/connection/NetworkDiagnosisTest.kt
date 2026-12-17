package com.slopus.happy.connection

import com.slopus.happy.R
import com.slopus.happy.ui.connection.networkProblemText
import kotlinx.coroutines.flow.count
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.security.cert.CertificateException
import javax.net.ssl.SSLHandshakeException

/**
 * Why Happy can't get through is said about the network, never a server:
 * no network is offline, a Wi-Fi at its sign-in page is a portal, a network
 * that reaches the internet but not Happy is blocked, and the rest points
 * at the connection all the same.
 */
class NetworkDiagnosisTest {
    private fun network(internet: Boolean = true, validated: Boolean = true, captivePortal: Boolean = false, vpn: Boolean = false, handle: Long = 1) =
        NetworkSnapshot(handle, internet, validated, captivePortal, vpn)

    @Test fun `no network is offline, whatever failed`() {
        assertEquals(NetworkDiagnosis.Offline, diagnose(null))
        assertEquals(NetworkDiagnosis.Offline, diagnose(null, NetworkFailure.Dns))
    }

    @Test fun `a Wi-Fi at its sign-in page is a portal to sign in to`() {
        assertEquals(NetworkDiagnosis.CaptivePortal(signIn = true), diagnose(network(validated = false, captivePortal = true), NetworkFailure.Tls))
    }

    @Test fun `a network that doesn't reach the internet is gated, one meant only for its own place is not`() {
        assertEquals(NetworkDiagnosis.CaptivePortal(signIn = false), diagnose(network(validated = false)))
        assertEquals(NetworkDiagnosis.Unknown, diagnose(network(internet = false, validated = false)))
    }

    @Test fun `the internet but not Happy is blocked`() {
        for (failure in listOf(NetworkFailure.Dns, NetworkFailure.Tls, NetworkFailure.Refused)) {
            assertEquals(failure.name, NetworkDiagnosis.Blocked, diagnose(network(), failure))
        }
    }

    @Test fun `a slow answer, a 5xx or nothing known is unknown, never the server's`() {
        assertEquals(NetworkDiagnosis.Unknown, diagnose(network(), NetworkFailure.TimedOut))
        assertEquals(NetworkDiagnosis.Unknown, diagnose(network(), NetworkFailure.Other))
        assertEquals(NetworkDiagnosis.Unknown, diagnose(network(), null))
    }

    @Test fun `failures are read through their causes`() {
        assertEquals(NetworkFailure.Dns, NetworkFailure.of(IllegalStateException(UnknownHostException("api.happy.engineering"))))
        assertEquals(NetworkFailure.Tls, NetworkFailure.of(SSLHandshakeException("portal certificate")))
        assertEquals(NetworkFailure.Tls, NetworkFailure.of(IOException(CertificateException("not Happy's"))))
        assertEquals(NetworkFailure.Refused, NetworkFailure.of(ConnectException("refused")))
        assertEquals(NetworkFailure.TimedOut, NetworkFailure.of(SocketTimeoutException()))
        assertEquals(NetworkFailure.Other, NetworkFailure.of(IOException("reset")))
        assertNull(NetworkFailure.of(IllegalStateException("not the network")))
        assertNull(NetworkFailure.of(null))
    }

    @Test fun `the words follow the diagnosis, and the screen's own when nothing is known`() {
        assertEquals(R.string.network_offline, networkProblemText(NetworkDiagnosis.Offline, R.string.cloud_unreachable))
        assertEquals(R.string.network_captive_portal, networkProblemText(NetworkDiagnosis.CaptivePortal(signIn = true), R.string.cloud_unreachable))
        assertEquals(R.string.network_no_internet, networkProblemText(NetworkDiagnosis.CaptivePortal(signIn = false), R.string.cloud_unreachable))
        assertEquals(R.string.network_blocked_cloud, networkProblemText(NetworkDiagnosis.Blocked, R.string.cloud_unreachable, cloud = true))
        assertEquals(R.string.network_blocked, networkProblemText(NetworkDiagnosis.Blocked, R.string.team_server_error_unreachable))
        assertEquals(R.string.cloud_unreachable, networkProblemText(NetworkDiagnosis.Unknown, R.string.cloud_unreachable))
    }

    @Test fun `a sign-in page done is a validation, a network that never validates gives none`() = runBlocking {
        val signedIn = flowOf(network(validated = false, captivePortal = true), network(validated = false), network(validated = true), network(validated = true))
        assertEquals(1, signedIn.validations().count())
        val first = flowOf(network(validated = true))
        assertEquals(0, first.validations().count())
        val never = flowOf(network(validated = false), null, network(validated = false, handle = 2))
        assertEquals(0, never.validations().count())
    }
}
