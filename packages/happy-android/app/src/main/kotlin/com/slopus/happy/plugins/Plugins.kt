package com.slopus.happy.plugins

import androidx.compose.runtime.Immutable

/**
 * A plugin's picture as the server serves it: its path on the connection
 * (drawn through [com.slopus.happy.agent.AgentPictures]) with the ThumbHash
 * painted until it loads.
 */
@Immutable
data class PluginImage(val path: String, val thumbhash: String?)

@Immutable
data class PluginTool(val name: String, val summary: String)

/** One value a fields setup asks for, such as an API key. A [secret] is typed into a password field and never shown again. */
@Immutable
data class PluginField(
    val key: String,
    val label: String,
    val help: String,
    val required: Boolean,
    val secret: Boolean,
    val multiline: Boolean,
    val kind: PluginFieldKind = PluginFieldKind.Text,
)

/** How a field is filled in: typed, unless the server names a kind this app knows. */
enum class PluginFieldKind {
    Text,
    /** One of the server's endpoints ([EndpointOption]), picked from a list; its value is the endpoint's secret ID, which is never shown. */
    Endpoint,
}

/** What an installation's own method is set up with now, by field key; a secret is never among it. */
@Immutable
data class CurrentSetup(
    /** The secret ID each endpoint field is connected through. */
    val endpoints: Map<String, String> = emptyMap(),
    /** What its plain text fields hold. */
    val texts: Map<String, String> = emptyMap(),
)

/** The Happy tunnel an endpoint is reached through. */
@Immutable
data class EndpointTunnel(val name: String, val online: Boolean)

/** Why an endpoint can't be picked. */
enum class EndpointProblem {
    /** The person's own, and the installation is the team's. */
    Personal,
    SeveralHosts,
    TunnelRemoved,
    /** A reason this app doesn't know. */
    Other,
}

/** An endpoint secret or a tunnel's route, as a setup form offers it: where it goes, never what it holds. */
@Immutable
data class EndpointOption(
    val secretId: String,
    val name: String,
    /** A pattern such as `*.example.com` where it covers several. */
    val host: String,
    val port: Int,
    /** Null for one reached directly. */
    val tunnel: EndpointTunnel?,
    /** Null for one that can be picked; one whose tunnel is offline can. */
    val problem: EndpointProblem?,
) {
    val usable: Boolean get() = problem == null

    /** Whether a search for [query] finds it, by its name, its host or its tunnel. */
    fun matches(query: String): Boolean {
        val words = query.trim()
        return words.isEmpty() || listOfNotNull(name, host, tunnel?.name).any { it.contains(words, ignoreCase = true) }
    }
}

/** One way an installation signs in to the service its plugin wraps. */
@Immutable
sealed interface PluginAuthMethod {
    val id: String
    val label: String

    /**
     * A sign-in in the browser; the server finishes it. One with [after]
     * continues that fields method, once the server the form named answers
     * that it signs people in, and is never a way in to pick by itself.
     */
    data class OAuth(override val id: String, override val label: String, val scopes: List<String>, val after: String? = null) : PluginAuthMethod

    /** Values typed here and sent once, such as a token. */
    data class Fields(override val id: String, override val label: String, val fields: List<PluginField>) : PluginAuthMethod
}

/** The form this sign-in continues, if it does. */
val PluginAuthMethod.continues: String? get() = (this as? PluginAuthMethod.OAuth)?.after

/**
 * Whose a plugin's installations may be, and whose a new one is unless the
 * installer says (`plugin.sharing`).
 */
enum class PluginSharing(val wire: String) {
    /** Always the team's. */
    TeamOnly("team_only"),
    /** The team's unless the installer makes it their own. */
    Team("team"),
    /** The installer's own unless they make it the team's. */
    Private("private"),
    /** Always the installer's own. */
    PrivateOnly("private_only");

    /** Any member may install their own. */
    val allowsOwn: Boolean get() = this != TeamOnly

    /** The installer chooses. */
    val asks: Boolean get() = this == Team || this == Private

    companion object {
        fun of(wire: String?): PluginSharing? = entries.firstOrNull { it.wire == wire }
    }
}

/** Whether this connection can install a catalog entry; a Happy Agent host refuses some with its own reason. */
@Immutable
sealed interface Installability {
    data object Installable : Installability
    data class Refused(val reason: String?) : Installability
}

/**
 * One plugin the connection offers, installed or not. [key] is unique in
 * the catalog: a Happy Agent host lists the same plugin once per source.
 */
@Immutable
data class Plugin(
    val key: String,
    val id: String,
    val name: String,
    val description: String,
    val version: String,
    val image: PluginImage?,
    val tools: List<PluginTool>,
    /** An installation does nothing until it signs in. */
    val authRequired: Boolean,
    /** Only the methods that work on this server. */
    val authMethods: List<PluginAuthMethod>,
    val installability: Installability,
    /** It may be installed more than once (a cluster's integrations always may). */
    val multiInstance: Boolean,
    /**
     * A feature plugin (`kind: "feature"`): one of Happy's own features,
     * available to the person while their account has it installed. Each
     * member installs and uninstalls their own, whatever their role; there
     * is nothing to set up, and uninstalling deletes nothing.
     */
    val feature: Boolean = false,
    /** Its store page; null shows the plain listing. */
    val store: PluginStore? = null,
    /** Which button it wears, as the server says; null where it doesn't (a Happy Agent host). */
    val install: PluginInstall? = null,
    /** Whose its installations may be; null from a server that doesn't say, where they are the team's. */
    val sharing: PluginSharing? = null,
) {
    /** Whether setting it up picks an endpoint. */
    val picksEndpoint: Boolean get() = authMethods.any { method -> method is PluginAuthMethod.Fields && method.fields.any { it.kind == PluginFieldKind.Endpoint } }
}

/** Where one installation stands. */
@Immutable
sealed interface InstallationStatus {
    data object Active : InstallationStatus
    /** Installed, waiting for a sign-in. */
    data object NeedsSetup : InstallationStatus
    /** Signed in with a method this server no longer offers: set up again or removed. */
    data object MethodUnavailable : InstallationStatus
    /** A Happy Agent host downloading and unpacking it. */
    data object Installing : InstallationStatus
    /** A Happy Agent host stopped installing it, in its own words. */
    data class Failed(val error: String?) : InstallationStatus
}

/** One installation of a plugin. A plugin may be installed more than once. */
@Immutable
data class PluginInstallation(
    val id: String,
    /** The [Plugin.key] it was installed from. */
    val pluginKey: String,
    /** The plugin's name, or its ID once the server stops offering it. */
    val name: String,
    /** Counts installations of one plugin from 1; never reused. */
    val ordinal: Int,
    val label: String?,
    val status: InstallationStatus,
    /** The method it signed in with, if any. */
    val authMethod: String?,
    val image: PluginImage?,
    /** False for a plugin this server no longer offers: it can't be changed or removed then. */
    val available: Boolean,
    /** The person's own installation of a feature plugin ([Plugin.feature]), whose ID is the plugin's. */
    val feature: Boolean = false,
    /** What the service it is connected to calls itself, such as an MCP server's own name; the label is only what someone typed. */
    val presentedName: String? = null,
    /** Whose private installation it is; null for the team's. The server lists no one else's, so an owner is the reader. */
    val ownerUserId: String? = null,
    /** Switched off, no agent gets its tools. */
    val enabled: Boolean = true,
    /** The accounts and servers it is connected to, such as `mcp.example.com`. */
    val connectedTo: List<String> = emptyList(),
    /** Who connected it, or installed it while it has no connection. */
    val connectedBy: Connector? = null,
) {
    /** The reader's own, rather than the team's. */
    val own: Boolean get() = ownerUserId != null

    /** What it is connected to, as that service names itself, else its plugin's name. */
    val connectedName: String get() = presentedName ?: name

    /** What it leads with in a list: until it is connected, its label says the most. */
    val integrationName: String get() = presentedName ?: label.takeIf { status != InstallationStatus.Active } ?: name
}

/** A member who connected an installation. */
@Immutable
data class Connector(val userId: String, val name: String)

/**
 * A member's private installation of a plugin, which the server tells people
 * who manage plugins: whose it is and what it is connected to, never its
 * secret, nor its ID, as only its owner opens or changes it.
 */
@Immutable
data class MemberInstallation(
    val pluginKey: String,
    val userId: String,
    /** Null for someone whose profile is gone. */
    val name: String?,
    val status: InstallationStatus,
    val enabled: Boolean = true,
    val label: String? = null,
    /** What the service it is connected to calls itself. */
    val presentedName: String? = null,
    val connectedTo: List<String> = emptyList(),
)

/** One person's own installations of a plugin. */
@Immutable
data class MemberGroup(val userId: String, val name: String?, val installations: List<MemberInstallation>)

/** A plugin's installations as its page groups them: the team's, the reader's own, then each other person's, by name. */
@Immutable
data class InstallationGroups(val team: List<PluginInstallation>, val mine: List<PluginInstallation>, val others: List<MemberGroup>)

/** An account an installation signed in to, which disconnect may remove alone. */
@Immutable
data class PluginConnection(val id: String, val name: String, val description: String)

/**
 * A plugin made on the server itself (happy-cluster API.md, "Custom
 * plugins"), the team's or the reader's [own]: nothing to install or set
 * up. Its [id] may be a catalog plugin's too, so pages know it by [key].
 */
@Immutable
data class CustomPlugin(
    val id: String,
    /** What the policies know it by. */
    val installationId: String,
    val name: String,
    val description: String,
    val image: PluginImage?,
    val own: Boolean,
) {
    val key: String get() = "custom:$installationId"
}

/** What the connection offers and has installed, and whether the person may change it. */
@Immutable
data class PluginsSnapshot(
    /** By name. */
    val plugins: List<Plugin>,
    val installations: List<PluginInstallation>,
    /** Whether the person may install, set up and remove the team's. */
    val canManage: Boolean,
    /** Who else installed one of their own; empty for a person who doesn't manage plugins. */
    val memberInstallations: List<MemberInstallation> = emptyList(),
    /** Those made on the server that the person sees, by name. */
    val custom: List<CustomPlugin> = emptyList(),
) {
    fun custom(key: String): CustomPlugin? = custom.firstOrNull { it.key == key }

    fun plugin(key: String): Plugin? = plugins.firstOrNull { it.key == key }

    fun installationsOf(key: String): List<PluginInstallation> = installations.filter { it.pluginKey == key }

    fun groupsOf(key: String): InstallationGroups {
        val (mine, team) = installationsOf(key).partition { it.own }
        val others = memberInstallations.filter { it.pluginKey == key }
            .groupBy { it.userId }
            .map { (userId, theirs) -> MemberGroup(userId, theirs.first().name, theirs) }
            .sortedWith(compareBy({ it.name == null }, { it.name.orEmpty().lowercase() }, { it.userId }))
        return InstallationGroups(team, mine, others)
    }

    /** Every installation of it the person knows of, other members' own included. */
    fun countOf(key: String): Int = installationsOf(key).size + memberInstallations.count { it.pluginKey == key }

    /** Whether the person may install [plugin]: a feature always, their own where it may be one, the team's with the role for it. */
    fun mayInstall(plugin: Plugin): Boolean = plugin.feature || canManage || plugin.sharing?.allowsOwn == true

    /** Whether installing asks whose it is: the plugin leaves it open and the person may do either. */
    fun asksWhose(plugin: Plugin): Boolean = !plugin.feature && canManage && plugin.sharing?.asks == true

    /** What an install not asked about sends: someone who doesn't manage plugins can only make their own; else as the plugin says. */
    fun installsOwn(plugin: Plugin): Boolean? = true.takeIf { !plugin.feature && !canManage && plugin.sharing?.allowsOwn == true }

    /** Whether the person may set up, sign out and remove it: their own always, the team's with the role for it. */
    fun mayChange(installation: PluginInstallation): Boolean = canManage || installation.own

    /** The same by ID; one not read yet is judged as the team's. */
    fun mayChange(installationId: String): Boolean = installations.firstOrNull { it.id == installationId }?.let(::mayChange) ?: canManage

    /**
     * Install, Configure or Open for [plugin]: the server's word, else read
     * from its installations (any ready one is Open; one waiting to be set up
     * is Configure).
     */
    fun installOf(plugin: Plugin): PluginInstall {
        plugin.install?.let { return it }
        val mine = installationsOf(plugin.key)
        val ready = mine.firstOrNull { it.status == InstallationStatus.Active }
        return when {
            ready != null -> PluginInstall(PluginInstall.State.Ready, ready.id)
            mine.isNotEmpty() -> PluginInstall(PluginInstall.State.NeedsSetup, mine.first().id)
            else -> PluginInstall(PluginInstall.State.NotInstalled, null)
        }
    }

    /** Plugins with no installation, by name: the catalog's rest. */
    val available: List<Plugin> get() = installations.map { it.pluginKey }.toSet().let { installed -> plugins.filter { it.key !in installed } }
}

/** Why a plugin action didn't happen. */
@Immutable
sealed interface PluginRefusal {
    /** The server refused some setup fields, each with what is wrong (its words, never the value). */
    data class Fields(val fields: Map<String, String>) : PluginRefusal
    /** The person's role may not manage plugins. */
    data object Forbidden : PluginRefusal
    /** The plugin or installation is gone. */
    data object NotFound : PluginRefusal
    /** This server can't run the sign-in (no connect host). */
    data object Unsupported : PluginRefusal
    /** The server's own reason. */
    data class Said(val message: String) : PluginRefusal
    /** The server couldn't be reached or answered nonsense. */
    data object Failed : PluginRefusal
}

class PluginsException(val refusal: PluginRefusal) : Exception(refusal.toString())
