package com.slopus.happy.plugins

import androidx.compose.runtime.Immutable
import com.slopus.happy.genui.RenderDocument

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
)

/** One way an installation signs in to the service its plugin wraps. */
@Immutable
sealed interface PluginAuthMethod {
    val id: String
    val label: String

    /** A sign-in in the browser; the server finishes it. */
    data class OAuth(override val id: String, override val label: String, val scopes: List<String>) : PluginAuthMethod

    /** Values typed here and sent once, such as a token. */
    data class Fields(override val id: String, override val label: String, val fields: List<PluginField>) : PluginAuthMethod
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
)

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
    /** Signed in, waiting for the person to answer its configuration screen ([PluginConfiguration.screen]), such as which account to connect. */
    data object ConfigurationNeeded : InstallationStatus
    /** The person's answer to its configuration screen is being carried out; a `plugins.changed` says how it ended. */
    data object Submitting : InstallationStatus
    /** The last answer failed; its screen stays, to be answered again. */
    data object ConfigurationFailed : InstallationStatus

    /** Waiting on its configuration screen: it offers no tools until that is answered. */
    val configuring: Boolean get() = this == ConfigurationNeeded || this == Submitting || this == ConfigurationFailed
}

/**
 * An installation's configuration (happy-cluster API.md, `GET
 * .../installations/{id}` `configuration`): the step after signing in that
 * asks the person something, such as GitHub's "Choose what to connect".
 * Never the values a person entered.
 */
@Immutable
data class PluginConfiguration(
    /** The Gen UI screen to draw while [InstallationStatus.configuring]; a `tool` action on it submits its element's key. */
    val screen: RenderDocument?,
    /** Why the last answer was refused or failed, shown above the screen. */
    val error: String?,
    /** The last answer, running while the installation is [InstallationStatus.Submitting]. */
    val submission: ConfigurationSubmission?,
)

/** One answer to a configuration screen: the ID the app gave it, the element pressed, who and when. */
@Immutable
data class ConfigurationSubmission(val id: String, val element: String, val userId: String?, val startedAt: Long?)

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
)

/** An account an installation signed in to, which disconnect may remove alone. */
@Immutable
data class PluginConnection(val id: String, val name: String, val description: String)

/** What the connection offers and has installed, and whether the person may change it. */
@Immutable
data class PluginsSnapshot(
    /** By name. */
    val plugins: List<Plugin>,
    val installations: List<PluginInstallation>,
    val canManage: Boolean,
    /** The configuration of each installation waiting on its configuration screen ([InstallationStatus.configuring]), by its ID. */
    val configurations: Map<String, PluginConfiguration> = emptyMap(),
) {
    fun plugin(key: String): Plugin? = plugins.firstOrNull { it.key == key }

    fun installationsOf(key: String): List<PluginInstallation> = installations.filter { it.pluginKey == key }

    /** Whether the person may install or uninstall [plugin]: their own feature plugins always, anything else with the role for it. */
    fun mayInstall(plugin: Plugin): Boolean = plugin.feature || canManage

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
