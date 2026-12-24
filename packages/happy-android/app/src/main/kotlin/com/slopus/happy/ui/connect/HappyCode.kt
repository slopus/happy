package com.slopus.happy.ui.connect

import com.slopus.happy.auth.TERMINAL_URL_PREFIX
import com.slopus.happy.connection.PairingLink
import com.slopus.happy.connection.ServerInvite
import com.slopus.happy.crypto.AccountLink

/**
 * What a scanned or pasted code is. Every scanner classifies its code here
 * first and routes it by kind, so a code is never silently dropped
 * (AGENTS.md, design decisions: QR codes).
 */
sealed interface HappyCode {
    /** `happy://terminal?…`: a terminal asking to join this account. */
    data class Terminal(val url: String) : HappyCode

    /** `happy:///account?…`: a new phone asking for this account. */
    data class Account(val url: String) : HappyCode

    /**
     * `happy://direct?…`: an agent offering to connect over Happy Protocol V2.
     * Classified by scheme and host alone, so a malformed pairing code is
     * still this kind and is refused by the pairing, never read as another.
     * The code is a secret, so it never prints.
     */
    data class AgentPairing(val text: String) : HappyCode {
        override fun toString() = "AgentPairing(…)"
    }

    /**
     * `happy://<instanceId>/server?url=…`: a team server's code, shown by
     * desktop ([com.slopus.happy.connection.ServerInvite]). Classified by
     * shape alone, so a malformed one is still this kind and is refused as
     * one. It holds no secret.
     */
    data class Server(val text: String) : HappyCode

    /** A `happy:` link of no kind this app knows. */
    data class UnknownHappy(val text: String) : HappyCode

    /**
     * Where to download this app, scanned with it already here: Happy
     * Desktop's `https://link.happy.engineering/download`, or the App Store
     * and Google Play listings its releases before 2026.12.4 showed instead.
     */
    data class Download(val text: String) : HappyCode

    /** Not a Happy code at all. */
    data class NotHappy(val text: String) : HappyCode

    companion object {
        private val DOWNLOADS = listOf(
            Regex("""https://link\.happy\.engineering/download/?([?#].*)?""", RegexOption.IGNORE_CASE),
            Regex("""https://apps\.apple\.com/([^?#]*/)?id6748571505([/?#].*)?""", RegexOption.IGNORE_CASE),
            Regex("""https://play\.google\.com/store/apps/details\?([^#]*&)?id=com\.ex3ndr\.happy([&#].*)?""", RegexOption.IGNORE_CASE),
        )

        fun classify(raw: String): HappyCode {
            val text = raw.trim()
            val lower = text.lowercase()
            return when {
                // Before the others: a pairing code must never reach relay approval.
                isAgentPairing(text) -> AgentPairing(PairingLink.canonical(text))
                text.startsWith(TERMINAL_URL_PREFIX) -> Terminal(text)
                text.startsWith(AccountLink.URL_PREFIX) -> Account(text)
                ServerInvite.isServerCode(text) -> Server(text)
                lower.startsWith("happy:") -> UnknownHappy(text)
                DOWNLOADS.any { it.matches(text) } -> Download(text)
                else -> NotHappy(text)
            }
        }

        /** happy-agent API.md "The QR code": scheme `happy`, host `direct`. */
        fun isAgentPairing(text: String): Boolean {
            if (text.trim().startsWith(PairingLink.WEB_PREFIX)) return true
            val lower = text.trim().lowercase()
            if (!lower.startsWith("happy://direct")) return false
            val rest = lower.removePrefix("happy://direct")
            return rest.isEmpty() || rest[0] == '?' || rest[0] == '/' || rest[0] == '#'
        }
    }
}
