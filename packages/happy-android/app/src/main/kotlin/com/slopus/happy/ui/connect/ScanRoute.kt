package com.slopus.happy.ui.connect

import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.connection.CloudInviteLink
import com.slopus.happy.connection.ComputerCode
import com.slopus.happy.connection.PhoneCode
import com.slopus.happy.connection.ServerInvite

/**
 * Where a scanned or pasted code goes (iOS's `ScanRoute`): one table for
 * every scanner in the app, the first screen's, Add's, Settings', Link New
 * Device's and Happy Cloud's alike. Every code has a route, a wrong one
 * included: a scan never ends in silence. Only what this flow approves
 * itself, a Happy CLI account's terminal or device code, depends on where
 * the scan started ([ConnectKind]).
 */
sealed interface ScanRoute {
    /** This flow's own code: approved here. */
    data class Approve(val url: String) : ScanRoute

    /** A computer's direct pairing code (`happy://direct?…`): pairing opens. */
    data class Pair(val code: String) : ScanRoute {
        override fun toString() = "Pair(…)"
    }

    /** A team or self-hosted server's code: that server opens, or its sign-in. */
    data class SignIn(val invite: ServerInvite) : ScanRoute

    /**
     * A Happy Cloud invite (`https://<web>/join#<token>`, `happy://cloud/join#…`):
     * its invite opens, signed in to Happy Cloud first if need be, as the
     * same link from anywhere does; joining then asks the server whether it
     * lets the member in.
     */
    data class CloudInvite(val link: CloudInviteLink) : ScanRoute

    /**
     * A link to what a server holds: a Happy Cloud server's web app link
     * (`https://<server>.<web>/artifacts/…`) or a link.happy.page share
     * link. It opens on its own server, as the same link from anywhere
     * does ([DeepLink.OnCloudServer], [DeepLink.Instance]), or says that
     * server isn't one of this phone's.
     */
    data class Open(val link: DeepLink) : ScanRoute

    /**
     * Happy on a computer, signed in to Happy Cloud, offering to sign this
     * phone in to the same account and server (`#1/phone?…`); null for one
     * that can't be read, which its screen says.
     */
    class PhoneSignIn(val code: PhoneCode?) : ScanRoute

    /**
     * Happy on a computer asking to be signed in from this phone
     * (`#1/sign-in?…`, or Desktop welcome's plain `HAPPY1:sign-in:…`), to the Happy Cloud server open here; null for one
     * that can't be read, which its screen says.
     */
    class ComputerSignIn(val code: ComputerCode?) : ScanRoute

    /** Nothing to open: said in words. */
    data class Problem(val problem: ScanProblem) : ScanRoute

    companion object {
        /** Where [text], read at [kind]'s way in, goes; [pasted]: typed or pasted rather than scanned. */
        fun of(text: String, kind: ConnectKind, pasted: Boolean = false): ScanRoute {
            // First: a phone sign-in and an invite are at web addresses any other code would call not Happy.
            if (text.trim().startsWith(PhoneCode.PREFIX)) return PhoneSignIn(PhoneCode.parse(text.trim()))
            if (text.trim().startsWith(ComputerCode.PREFIX)) return ComputerSignIn(ComputerCode.parse(text.trim()))
            // Desktop's plain welcome code is the camera's alone: typed or pasted, it is no link.
            if (text.trim().startsWith(ComputerCode.SCANNED_PREFIX)) {
                return if (pasted) Problem(ScanProblem.InvalidUrl) else ComputerSignIn(ComputerCode.parseScanned(text.trim()))
            }
            // The phone no longer approves a computer's sign-in: that code opens nothing, and says so.
            if (PhoneCode.isRetired(text.trim())) return Problem(ScanProblem.Retired)
            CloudInviteLink.of(text.trim())?.let { return CloudInvite(it) }
            parseDeepLink(text.trim())?.takeIf { it is DeepLink.OnCloudServer || it is DeepLink.Instance && !HappyUrls.owns(text.trim()) }?.let { return Open(it) }
            return when (val code = HappyCode.classify(text)) {
                is HappyCode.AgentPairing -> Pair(code.text)
                is HappyCode.Terminal -> if (kind == ConnectKind.Account) Problem(ScanProblem.TerminalElsewhere) else Approve(code.url)
                is HappyCode.Account -> when (kind) {
                    ConnectKind.Account -> Approve(code.url)
                    ConnectKind.Add -> Problem(ScanProblem.AccountNeedsPhone)
                    ConnectKind.Terminal -> Problem(ScanProblem.AccountElsewhere)
                }
                // A team server is added only from the camera (contract §8), never a pasted link.
                is HappyCode.Server -> when {
                    pasted -> Problem(ScanProblem.ServerScanOnly)
                    else -> ServerInvite.parse(code.text)?.let(::SignIn) ?: Problem(ScanProblem.ServerInvalid)
                }
                // Pasted, nothing was scanned: the link is what's wrong.
                is HappyCode.NotHappy, is HappyCode.UnknownHappy -> Problem(if (pasted) ScanProblem.InvalidUrl else ScanProblem.NotHappy)
            }
        }
    }
}

/** Why a code opens nothing. */
enum class ScanProblem {
    /** No Happy code at all. */
    NotHappy,

    /** A pasted link of no kind this app knows. */
    InvalidUrl,

    /** A terminal's code where a device is linked. */
    TerminalElsewhere,

    /** A new device's code where a terminal is connected. */
    AccountElsewhere,

    /** A new device's code with no Happy CLI account here to give it. */
    AccountNeedsPhone,

    /** A server code that isn't well-formed. */
    ServerInvalid,

    /** A server code pasted: one is taken only from the camera. */
    ServerScanOnly,

    /** A computer's sign-in code from before (`#1/signin?`), no longer used: a computer's sign-in is now `#1/sign-in?`. */
    Retired,
}
