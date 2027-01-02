package com.slopus.happy.agent

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction

/**
 * Happy URLs, as `@slopus/happy-agent-client`'s happyLinks.ts reads and
 * writes them, so the phone agrees with the daemon and every other client
 * on what a link names: `happy://artifacts/<id>?version=2`,
 * `happy://workspaces/<w>/services/<s>`, `happy://agents/<a>/files/<path>#L3-L9`,
 * `happy://settings/providers`, `happy://channels/<c>`, `happy://quests/<q>`, `happy://agents/<a>/messages/<m>`, a vault
 * `happy://computers/<c>` and `happy://repositories/<r>` of a Happy Cloud server, `happy://vaults/<v>` and its file `happy://vaults/<v>/files/<path>` (both also `surfaces/`, as before vaults had their own), a sidebar's tab folder `happy://folders/<f>` and the API's
 * `happy-file://agents/<a>/<path>`.
 *
 * External links (edge SSO contract §7) are locked to one installation:
 * `happy://<instanceId>/<remainder>`, the remainder exactly an internal
 * URL without its `happy://`. An instance id is health's `instanceId`, 24
 * lowercase characters, a length no internal host or mobile route has.
 *
 * The grammar is strict: anything else is malformed and never partly
 * interpreted.
 */
enum class HappyReferenceKind(val host: String) {
    Artifact("artifacts"),
    Agent("agents"),
    Workspace("workspaces"),
    /** Happy Agent's own, a folder or repository on the computer. */
    Project("projects"),
    /** A Happy Cloud server's. */
    Quest("quests"),
    Service("services"),
    /** A local daemon's Surface, or an old link to a Happy Cloud vault, channel or DM: they kept their IDs. */
    Surface("surfaces"),
    /** A Happy Cloud vault. */
    Vault("vaults"),
    User("users"),
    /** A Happy Messaging channel, never a DM (`happy://channels/<id>`); its messages have their own [HappyLink.Message]. */
    Channel("channels"),
    /** A computer of a Happy Cloud server, by its ID in `GET /v0/computers`. */
    Computer("computers"),
    /** One of a Happy Cloud server's git repositories, by its ID in `GET /v0/repositories`. */
    Repository("repositories"),
}

/** What a Happy URL names: an entity, or a file in a workspace. */
sealed interface HappyLink {
    /** One entity. [version] only on an artifact; [workspaceId] always, and only, on a service. */
    data class Reference(val kind: HappyReferenceKind, val id: String, val version: Int? = null, val workspaceId: String? = null) : HappyLink

    /** One file; [path] is decoded and relative to the workspace root, [lines] inclusive. An agent target is that agent's workspace. */
    data class File(val target: Target, val path: String, val lines: IntRange? = null) : HappyLink

    sealed interface Target {
        data class Agent(val agentId: String) : Target
        data class Workspace(val workspaceId: String) : Target
    }

    /**
     * A page of the client's own settings, one of [HappyUrls.SETTINGS_PAGES];
     * it names no entity. [query] holds only what [HappyUrls.SETTINGS_QUERY]
     * allows (an add flow's `vendor` and `to`), never a credential.
     * [setting] is the one setting on the page a link names
     * (`?setting=<id>`): the page opens on it, or just opens where it has none.
     */
    data class Settings(val page: String, val query: Map<String, String> = emptyMap(), val setting: String? = null) : HappyLink

    /** A Space opens its published version unless the link explicitly asks for the draft. */
    data class Space(val id: String, val preview: Boolean = false) : HappyLink

    /**
     * A tab folder of the new sidebar (happy-cluster docs/sidebar-layout.md,
     * "Folders"): its unguessable ID is all it takes to add it to one's own
     * sidebar. Opening one puts it in the space shown, open.
     */
    data class Folder(val id: String) : HappyLink

    /**
     * A Happy Messaging channel or DM a push or a share names. A URL never
     * parses to this: `happy://channels/<id>` is a [Reference] of kind
     * [HappyReferenceKind.Channel].
     */
    data class Channel(val channelId: String) : HappyLink

    /**
     * One message of a conversation (happy-cluster's sidebar-folders-mentions-presence.md §9):
     * `happy://agents/<agentId>/messages/<messageId>` or `happy://channels/<channelId>/messages/<messageId>`.
     */
    data class Message(val conversation: MessagePlace, val messageId: String) : HappyLink

    /**
     * One file of a vault, by its [path] from the vault's root, decoded, in the form
     * every client reads (`happy://surfaces/<vaultId>/files/<url-encoded path>`).
     */
    data class SurfaceFile(val surfaceId: String, val path: String) : HappyLink

    /** The same file as [SurfaceFile] in a vault's own form, `happy://vaults/<vaultId>/files/<url-encoded path>`. */
    data class VaultFile(val vaultId: String, val path: String) : HappyLink

    /**
     * This link as it leaves the app in a web address (a Happy Cloud server's, or
     * link.happy.page's): a vault as `surfaces/<id>`, the only form apps already out open.
     */
    val shared: HappyLink
        get() = when {
            this is Reference && kind == HappyReferenceKind.Vault -> copy(kind = HappyReferenceKind.Surface)
            this is VaultFile -> SurfaceFile(vaultId, path)
            else -> this
        }

    /** Where a [Message] is: an agent's conversation or a channel (or DM). */
    sealed interface MessagePlace {
        data class Agent(val agentId: String) : MessagePlace
        data class Channel(val channelId: String) : MessagePlace
    }
}

/**
 * A parsed Happy URL: [link], and the server it is locked to when it came
 * from outside a conversation: the installation [instanceId] of an external
 * form, or the Happy Cloud server named [server] of a web app link
 * ([CloudWebLinks]). At most one of the two.
 */
data class HappyUrl(val link: HappyLink, val instanceId: String? = null, val server: String? = null) {
    /** Whether it names its server, and so opens on that one alone. */
    val locked: Boolean get() = instanceId != null || server != null
}

object HappyUrls {
    /**
     * The settings pages a settings link may name, a closed list (API.md,
     * "Settings links"): the desktop's, by its IDs, whether or not the phone
     * has them. `computes`, `roles`, `policy` and `mcp` are older names of `compute`,
     * `teams`, `policies` and `plugins`, still written and read.
     */
    val SETTINGS_PAGES = listOf(
        "general", "account", "notifications", "sharing", "servers", "instructions", "secrets", "providers", "providers/import",
        "providers/add", "providers/add/openai", "providers/add/anthropic", "providers/add/api-key",
        "usage", "voice", "mobile-access", "members", "roles", "policy", "mcp", "computes", "permissions",
        "devices", "browser", "teams", "policies", "compute", "tunnels", "repositories", "plugins", "skills",
        "administration", "payments", "danger", "system-monitor", "file-tiers", "experimental", "debug",
    )

    /** What a settings link's query may carry, and each key's values: navigation only, never a secret. */
    val SETTINGS_QUERY = mapOf("vendor" to setOf("openai", "anthropic"), "to" to setOf("private", "team"))

    /** The longest URL, in characters. */
    const val MAX_LENGTH = 4096

    /** The longest setting ID, in characters. */
    private const val MAX_SETTING = 64
    private const val MAX_NUMBER = 999_999_999
    private const val ID = "[A-Za-z0-9_-]{1,128}"
    private const val VERSION = "[1-9][0-9]{0,8}"
    private const val LINES = "#L($VERSION)(?:-L($VERSION))?"
    private const val ENCODED_PATH = "[A-Za-z0-9\\-._~!$&'*+,;=:@%/]+"
    private val ID_PATTERN = Regex(ID)
    /** A tab folder's ID, as the server makes one: a lowercase letter, then lowercase letters and digits. */
    private const val FOLDER_ID = "[a-z][a-z0-9]{1,95}"
    private val INSTANCE_ID = Regex("[a-z][a-z0-9]{23}")

    // matchEntire throughout: Java's `$` would also match before a final line break, JavaScript's doesn't.
    private val ENTITY = Regex("happy://(artifacts|agents|workspaces|projects|quests|surfaces|vaults|users|channels|computers|repositories)/($ID)(?:\\?version=($VERSION))?")
    private val SPACE = Regex("""happy://spaces/([a-z][a-z0-9]{23})(\?preview=true)?""")
    private val FOLDER = Regex("happy://folders/($FOLDER_ID)")
    private val SERVICE = Regex("happy://workspaces/($ID)/services/($ID)")
    private val FILE = Regex("happy://(agents|workspaces)/($ID)/files/($ENCODED_PATH)(?:$LINES)?")
    private val HAPPY_FILE = Regex("happy-file://(agents|workspaces)/($ID)/($ENCODED_PATH)(?:$LINES)?")
    private val MESSAGE = Regex("happy://(agents|channels)/($ID)/messages/($ID)")
    private val SURFACE_FILE = Regex("happy://(surfaces|vaults)/($ID)/files/($ENCODED_PATH)")
    private val SETTINGS = Regex("happy://settings/(.+)")
    private val SETTING = Regex("setting=([a-z0-9]+(?:-[a-z0-9]+)*)")
    private val EXTERNAL = Regex("happy://([a-z][a-z0-9]{23})/(.+)")

    /** A host that is this grammar's, well-formed or not: the entity hosts, or anything shaped like an instance id. */
    private val OWNED = Regex("happy://(artifacts|spaces|folders|agents|channels|workspaces|projects|quests|services|surfaces|vaults|users|computers|repositories|settings|[a-z][a-z0-9]{23})(?:[/?#].*)?", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL))

    /** Whether a link to settings page [page] may name one setting there. */
    private fun namesSettings(page: String): Boolean = '/' !in page

    /** Whether [instanceId] is an installation's id as health reports it. */
    fun isInstanceId(instanceId: String): Boolean = INSTANCE_ID.matches(instanceId)

    /**
     * Whether [url] is under one of this grammar's hosts (or `happy-file`),
     * whether or not it is well-formed: a link the mobile routes must
     * never take for one of theirs.
     */
    fun owns(url: String): Boolean = url.startsWith("happy-file:", ignoreCase = true) || OWNED.matches(url)

    /** [url] parsed, internal or external; null for anything that isn't exactly a well-formed link. */
    fun parse(url: String): HappyUrl? {
        if (url.length > MAX_LENGTH) return null
        EXTERNAL.matchEntire(url)?.let { external ->
            val (instanceId, remainder) = external.destructured
            return parseInternal("happy://$remainder")?.let { HappyUrl(it, instanceId) }
        }
        return parseInternal(url)?.let { HappyUrl(it) }
    }

    private fun parseInternal(url: String): HappyLink? {
        SPACE.matchEntire(url)?.let { return HappyLink.Space(it.groupValues[1], it.groups[2] != null) }
        FOLDER.matchEntire(url)?.let { return HappyLink.Folder(it.groupValues[1]) }
        SETTINGS.matchEntire(url)?.let { settings ->
            val (page, query) = settings.groupValues[1].split('?', limit = 2).let { it[0] to it.getOrNull(1) }
            if (page !in SETTINGS_PAGES) return null
            if (query == null) return HappyLink.Settings(page)
            // Any page but the providers' own flows may name one setting on it, and nothing else.
            if (namesSettings(page)) {
                val setting = SETTING.matchEntire(query)?.groupValues?.get(1)?.takeIf { it.length <= MAX_SETTING } ?: return null
                return HappyLink.Settings(page, setting = setting)
            }
            // Only an add flow takes any other query, and only keys and values it knows: anything else isn't a settings link.
            if (!page.startsWith("providers/add")) return null
            val values = query.split('&').map { pair ->
                val (key, value) = pair.split('=', limit = 2).takeIf { it.size == 2 } ?: return null
                if (value !in SETTINGS_QUERY[key].orEmpty()) return null
                key to value
            }.toMap()
            return HappyLink.Settings(page, values)
        }
        ENTITY.matchEntire(url)?.let { entity ->
            val (host, id, version) = entity.destructured
            val kind = HappyReferenceKind.entries.first { it.host == host }
            if (version.isNotEmpty() && kind != HappyReferenceKind.Artifact) return null
            return HappyLink.Reference(kind, id, version.takeIf { it.isNotEmpty() }?.toInt())
        }
        MESSAGE.matchEntire(url)?.let { message ->
            val (host, id, messageId) = message.destructured
            return HappyLink.Message(if (host == "agents") HappyLink.MessagePlace.Agent(id) else HappyLink.MessagePlace.Channel(id), messageId)
        }
        SERVICE.matchEntire(url)?.let { service ->
            val (workspaceId, id) = service.destructured
            return HappyLink.Reference(HappyReferenceKind.Service, id, workspaceId = workspaceId)
        }
        SURFACE_FILE.matchEntire(url)?.let { file ->
            val (host, id, encodedPath) = file.destructured
            val path = decodePath(encodedPath)?.takeIf(::validPath) ?: return null
            return if (host == "vaults") HappyLink.VaultFile(id, path) else HappyLink.SurfaceFile(id, path)
        }
        val file = FILE.matchEntire(url) ?: HAPPY_FILE.matchEntire(url) ?: return null
        val (host, id, encodedPath, start, end) = file.destructured
        val path = decodePath(encodedPath) ?: return null
        val target = if (host == "agents") HappyLink.Target.Agent(id) else HappyLink.Target.Workspace(id)
        val lines = start.takeIf { it.isNotEmpty() }?.toInt()?.let { first -> first..(end.takeIf { it.isNotEmpty() }?.toInt() ?: first) }
        return HappyLink.File(target, path, lines).takeIf(::isValid)
    }

    /**
     * The canonical URL for [link]; with [instanceId], its external form,
     * locked to that installation. Throws [IllegalArgumentException] for a
     * link the grammar can't express.
     */
    fun format(link: HappyLink, instanceId: String? = null): String {
        require(instanceId == null || isInstanceId(instanceId)) { "The instance id is invalid." }
        val internal = when (link) {
            is HappyLink.Reference -> reference(link)
            is HappyLink.Space -> {
                require(com.slopus.happy.spaces.Space.validId(link.id))
                "happy://spaces/${link.id}" + if (link.preview) "?preview=true" else ""
            }
            is HappyLink.Folder -> {
                require(FOLDER.matches("happy://folders/${link.id}")) { "The folder link is invalid." }
                "happy://folders/${link.id}"
            }
            is HappyLink.File -> file(link, fileScheme = false)
            is HappyLink.SurfaceFile -> vaultFile("surfaces", link.surfaceId, link.path)
            is HappyLink.VaultFile -> vaultFile("vaults", link.vaultId, link.path)
            is HappyLink.Settings -> {
                require(link.page in SETTINGS_PAGES) { "The settings page is unknown." }
                val setting = link.setting
                require(setting == null || (namesSettings(link.page) && setting.length <= MAX_SETTING && SETTING.matches("setting=$setting"))) { "The setting is invalid." }
                val query = listOfNotNull(setting?.let { "setting=$it" }) + SETTINGS_QUERY.keys.mapNotNull { key -> link.query[key]?.takeIf { it in SETTINGS_QUERY.getValue(key) }?.let { "$key=$it" } }
                "happy://settings/${link.page}" + if (query.isEmpty()) "" else query.joinToString("&", prefix = "?")
            }
            // A push's or share's destination; a channel's link is a [HappyLink.Reference].
            is HappyLink.Channel -> throw IllegalArgumentException("A channel destination has no Happy URL.")
            is HappyLink.Message -> {
                val place = when (val at = link.conversation) {
                    is HappyLink.MessagePlace.Agent -> "agents/${at.agentId}"
                    is HappyLink.MessagePlace.Channel -> "channels/${at.channelId}"
                }
                require(MESSAGE.matches("happy://$place/messages/${link.messageId}")) { "The message link is invalid." }
                "happy://$place/messages/${link.messageId}"
            }
        }
        return if (instanceId == null) internal else "happy://$instanceId/${internal.removePrefix("happy://")}"
    }

    /** The API's canonical `happy-file://` form for [file]. It has no external form. */
    fun formatHappyFile(file: HappyLink.File): String = file(file, fileScheme = true)

    private fun reference(reference: HappyLink.Reference): String {
        require(ID_PATTERN.matches(reference.id) && (reference.workspaceId?.let(ID_PATTERN::matches) ?: true)) { "The Happy reference is invalid." }
        require(reference.version == null || (reference.kind == HappyReferenceKind.Artifact && reference.version in 1..MAX_NUMBER)) { "The Happy reference is invalid." }
        require((reference.workspaceId != null) == (reference.kind == HappyReferenceKind.Service)) { "The Happy reference is invalid." }
        if (reference.kind == HappyReferenceKind.Service) return "happy://workspaces/${reference.workspaceId}/services/${reference.id}"
        return "happy://${reference.kind.host}/${reference.id}" + (reference.version?.let { "?version=$it" } ?: "")
    }

    private fun vaultFile(host: String, id: String, at: String): String {
        require(ID_PATTERN.matches(id) && validPath(at)) { "The Happy file link is invalid." }
        val path = at.split('/').joinToString("/") { encodeSegment(it) ?: throw IllegalArgumentException("The Happy file link is invalid.") }
        return "happy://$host/$id/files/$path".also { require(it.length <= MAX_LENGTH) { "The Happy file link is too long." } }
    }

    private fun file(file: HappyLink.File, fileScheme: Boolean): String {
        require(isValid(file)) { "The Happy file link is invalid." }
        val target = when (val target = file.target) {
            is HappyLink.Target.Agent -> "agents/${target.agentId}"
            is HappyLink.Target.Workspace -> "workspaces/${target.workspaceId}"
        }
        val path = file.path.split('/').joinToString("/") { encodeSegment(it) ?: throw IllegalArgumentException("The Happy file link is invalid.") }
        val lines = file.lines?.let { if (it.first == it.last) "#L${it.first}" else "#L${it.first}-L${it.last}" }.orEmpty()
        val url = if (fileScheme) "happy-file://$target/$path$lines" else "happy://$target/files/$path$lines"
        require(url.length <= MAX_LENGTH) { "The Happy file link is too long." }
        return url
    }

    private fun isValid(file: HappyLink.File): Boolean {
        val id = when (val target = file.target) {
            is HappyLink.Target.Agent -> target.agentId
            is HappyLink.Target.Workspace -> target.workspaceId
        }
        val lines = file.lines
        return ID_PATTERN.matches(id) &&
            validPath(file.path) &&
            (lines == null || (lines.first in 1..MAX_NUMBER && lines.last in 1..MAX_NUMBER && lines.last >= lines.first))
    }

    internal fun validPath(path: String): Boolean = path.length <= MAX_LENGTH && path.split('/').all(::isSegment)

    /** A decoded path segment: never `.` or `..`, and no `/`, `\`, or control character. */
    private fun isSegment(segment: String): Boolean =
        segment.isNotEmpty() && segment != "." && segment != ".." &&
            segment.none { it == '/' || it == '\\' || it.code <= 0x1f || it.code in 0x7f..0x9f }

    /** decodeURIComponent per segment: a stray `%` or bytes that aren't UTF-8 refuse it, and an encoded `/` is never a separator. */
    internal fun decodePath(encoded: String): String? {
        val segments = encoded.split('/').map { segment ->
            if (segment.isEmpty()) return null
            val bytes = ByteArrayOutputStream()
            var i = 0
            while (i < segment.length) {
                val c = segment[i]
                if (c == '%') {
                    if (i + 2 >= segment.length) return null
                    val high = Character.digit(segment[i + 1], 16)
                    val low = Character.digit(segment[i + 2], 16)
                    if (high < 0 || low < 0) return null
                    bytes.write(high * 16 + low)
                    i += 3
                } else {
                    // Markdown file destinations can also contain literal Unicode.
                    val end = segment.indexOf('%', i).let { if (it < 0) segment.length else it }
                    bytes.write(segment.substring(i, end).toByteArray())
                    i = end
                }
            }
            val decoded = try {
                Charsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(bytes.toByteArray())).toString()
            } catch (_: CharacterCodingException) {
                return null
            }
            if ('/' in decoded) return null
            decoded
        }
        return segments.joinToString("/")
    }

    /** Every byte but the unreserved characters percent-encoded; null for a lone surrogate, which has no UTF-8. */
    private fun encodeSegment(segment: String): String? {
        val bytes = try {
            Charsets.UTF_8.newEncoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .encode(CharBuffer.wrap(segment))
        } catch (_: CharacterCodingException) {
            return null
        }
        return buildString {
            while (bytes.hasRemaining()) {
                val b = bytes.get().toInt() and 0xff
                val c = b.toChar()
                if (c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9' || c == '-' || c == '_' || c == '.' || c == '~') append(c)
                else append('%').append("0123456789ABCDEF"[b shr 4]).append("0123456789ABCDEF"[b and 0xf])
            }
        }
    }
}
