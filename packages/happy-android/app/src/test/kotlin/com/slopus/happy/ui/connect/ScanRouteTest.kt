package com.slopus.happy.ui.connect

import com.slopus.happy.connection.CloudInviteLink
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.ServerInvite
import org.junit.Assert.assertEquals
import org.junit.Test

/** The one table every scanner routes by ([ScanRoute]), without a screen: each kind of code from each way in. */
class ScanRouteTest {
    private val token = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde"
    private val server = "happy://k3x9q2m7p0a4b8c1d5e6f7g2/server?url=https%3A%2F%2Fhappy.acme.example%2F"

    @Test
    fun aCodeGoesToItsOwnFlowFromEveryScanner() {
        for (kind in ConnectKind.entries) {
            assertEquals(kind.name, ScanRoute.Pair("happy://direct?eyJ2IjoxfQ"), ScanRoute.of("happy://direct?eyJ2IjoxfQ", kind))
            assertEquals(kind.name, ScanRoute.SignIn(ServerInvite.parse(server)!!), ScanRoute.of(server, kind))
            for (invite in listOf("https://${HappyCloud.webHost}/join#$token", "happy://cloud/join#$token", "  https://${HappyCloud.webHost}/join#$token\n")) {
                assertEquals("$kind $invite", ScanRoute.CloudInvite(CloudInviteLink.of(invite.trim())!!), ScanRoute.of(invite, kind))
                // An invite pasted opens as one scanned does.
                assertEquals("$kind $invite", ScanRoute.CloudInvite(CloudInviteLink.of(invite.trim())!!), ScanRoute.of(invite, kind, pasted = true))
            }
            // Malformed, at an invite's address: the invite's own "Invalid invitation", never "not a Happy code".
            assertEquals(ScanRoute.CloudInvite(CloudInviteLink.Malformed), ScanRoute.of("https://${HappyCloud.webHost}/join#nope", kind))
            assertEquals(ScanRoute.Problem(ScanProblem.NotHappy), ScanRoute.of("https://example.com/join#$token", kind))
            assertEquals(ScanRoute.Problem(ScanProblem.NotHappy), ScanRoute.of("happy://something?else", kind))
            assertEquals(ScanRoute.Problem(ScanProblem.InvalidUrl), ScanRoute.of("hello", kind, pasted = true))
            assertEquals(ScanRoute.Problem(ScanProblem.ServerScanOnly), ScanRoute.of(server, kind, pasted = true))
        }
    }

    @Test
    fun onlyAHappyCliAccountsCodesDependOnWhereTheScanStarted() {
        val terminal = "happy://terminal?abc"
        val account = "happy:///account?abc"
        assertEquals(ScanRoute.Approve(terminal), ScanRoute.of(terminal, ConnectKind.Add))
        assertEquals(ScanRoute.Approve(terminal), ScanRoute.of(terminal, ConnectKind.Terminal))
        assertEquals(ScanRoute.Problem(ScanProblem.TerminalElsewhere), ScanRoute.of(terminal, ConnectKind.Account))
        assertEquals(ScanRoute.Approve(account), ScanRoute.of(account, ConnectKind.Account))
        assertEquals(ScanRoute.Problem(ScanProblem.AccountNeedsPhone), ScanRoute.of(account, ConnectKind.Add))
        assertEquals(ScanRoute.Problem(ScanProblem.AccountElsewhere), ScanRoute.of(account, ConnectKind.Terminal))
    }
}
