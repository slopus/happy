package com.slopus.happy.connection

import com.slopus.happy.agent.HappyShareLinks
import com.slopus.happy.crypto.CanonicalBase64Url

/** A desktop sign-in is a capability. Keep it out of routes, saved state and diagnostics. */
class DesktopCode private constructor(internal val requestId: String, internal val qrSecret: String) {
    override fun toString() = "DesktopCode(…)"

    companion object {
        const val PREFIX = "${HappyShareLinks.PREFIX}1/signin?"

        /** Match the raw fragment exactly. No percent decoding, URL parameters, hosts or redirects. */
        fun parse(link: String): DesktopCode? {
            if (!link.startsWith(PREFIX) || link.length != PREFIX.length + 87) return null
            val body = link.substring(PREFIX.length)
            if (body[43] != '.') return null
            val id = body.take(43)
            val secret = body.takeLast(43)
            if (CanonicalBase64Url.decode(id)?.size != 32 || CanonicalBase64Url.decode(secret)?.size != 32) return null
            return DesktopCode(id, secret)
        }
    }
}
