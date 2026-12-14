package com.slopus.happy.agent

import com.slopus.happy.connection.HappyCloud

/**
 * Links to what a Happy Cloud server holds, in that server's web app: what
 * the app copies and shares for a Happy Cloud server, and what opens it
 * again from outside, a chat, the browser, the scanner or a paste.
 *
 *     https://<server>.<WEB>/<the Happy URL without happy://>
 *
 * `happy://artifacts/<id>?version=2` on the server named `acme` is
 * `https://acme.happybases.com/artifacts/<id>?version=2`, a file
 * `https://acme.happybases.com/agents/<id>/files/<path>#L42-L50`. The mapping
 * is mechanical and both ways, with no instance id: the host names the
 * server, and the rest is [HappyUrls]' grammar, as strict as it is. A
 * Happy Agent's own links (link.happy.page, [HappyShareLinks]) are another
 * thing and stay as they are.
 */
object CloudWebLinks {
    /** A Happy Cloud server's name, as the cluster allows one. */
    private val NAME = Regex("[a-z0-9][a-z0-9-]{1,30}[a-z0-9]")

    /** [link] on the Happy Cloud server named [server]; null where the grammar has no URL for it (a channel), or the build no Happy Cloud. */
    fun format(link: HappyLink, server: String, web: String? = HappyCloud.webHost): String? {
        if (web == null || !NAME.matches(server)) return null
        val url = try {
            HappyUrls.format(link)
        } catch (_: IllegalArgumentException) {
            return null
        }
        return "https://$server.${web.lowercase()}/${url.removePrefix("happy://")}"
    }

    /**
     * What [url] opens, locked to its server ([HappyUrl.server]), or null for
     * anything that is not exactly one: another scheme or host, a host deeper
     * than one name under the web app's, user info or a port, and a path the
     * Happy URL grammar refuses (`/`, the web app's own pages, an instance's
     * external form). The scheme and host are read in any case; the rest, as
     * a Happy URL's, exactly.
     */
    fun parse(url: String, web: String? = HappyCloud.webHost): HappyUrl? {
        if (web == null || url.length > HappyUrls.MAX_LENGTH) return null
        val match = Regex("https://([A-Za-z0-9-]+)\\.${Regex.escape(web)}(/.*)", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)).matchEntire(url) ?: return null
        val server = match.groupValues[1].lowercase().takeIf(NAME::matches) ?: return null
        val parsed = HappyUrls.parse("happy://" + match.groupValues[2].removePrefix("/")) ?: return null
        if (parsed.instanceId != null) return null
        return HappyUrl(parsed.link, server = server)
    }

    /**
     * The web share page's "Open in Happy" on a phone,
     * `happy://cloud/servers/<server>/<rest>`: the same link as
     * `https://<server>.<WEB>/<rest>`, read by the same rules (the scheme and
     * host in any case, the name and the rest exactly), locked to its server.
     * `happy://cloud/servers/<server>` alone is no link to anything and is
     * not this.
     */
    fun parseAppLink(url: String, web: String? = HappyCloud.webHost): HappyUrl? {
        if (web == null || url.length > HappyUrls.MAX_LENGTH) return null
        val match = APP_LINK.matchEntire(url) ?: return null
        val server = match.groupValues[1].takeIf(NAME::matches) ?: return null
        return parse("https://$server.$web${match.groupValues[2]}", web)
    }

    private val APP_LINK = Regex("happy://cloud/servers/([A-Za-z0-9-]+)(/.+)", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))

    /** Whether [text] may hold one at all: most text doesn't, and is never parsed for one. */
    fun mayHold(text: String, web: String? = HappyCloud.webHost): Boolean = web != null && text.contains(".$web/", ignoreCase = true)
}
