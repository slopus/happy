package com.slopus.happy.plugins

import androidx.compose.runtime.Immutable

/**
 * A plugin's store page, as the server types it (happy-cluster's Plugin
 * Store contract, `plugin.store`): what people read about it, never what
 * agents do (`description`, `tools` and the methods' own `guide` stay
 * agent-facing). Null on [Plugin.store] where the plugin has none, such as
 * a team's own: the plain listing shows it then.
 */
@Immutable
data class PluginStore(
    /** One human line, at most 80 characters. */
    val tagline: String,
    val category: StoreCategory,
    val publisher: StorePublisher,
    val pricing: StorePricing,
    /** Markdown. */
    val about: String,
    /** Up to two facts of the plugin's own, after the typed ones. */
    val facts: List<StoreFact>,
    /** A phone shows only [StorePreview.phone] ones. */
    val previews: List<StorePreview>,
    val featured: StoreFeatured?,
    val toolGroups: List<ToolGroup>,
    /** Joined on [PluginAuthMethod.id]. */
    val methods: List<StoreMethod>,
) {
    /** Every action agents get, the facts row's count. */
    val actions: Int get() = toolGroups.sumOf { it.tools.size }

    fun method(id: String): StoreMethod? = methods.firstOrNull { it.id == id }
}

/** A shelf: [order] places it, 0 first. */
@Immutable
data class StoreCategory(val id: String, val title: String, val order: Int)

@Immutable
data class StorePublisher(val name: String, val url: String?, val builtIn: Boolean)

/** What using it costs, as a kind: never a price. */
@Immutable
data class StorePricing(val kind: Kind, val note: String?) {
    enum class Kind { Free, PayPerUse, OwnAccount }
}

@Immutable
data class StoreFact(val label: String, val value: String, val detail: String?)

@Immutable
data class StorePreview(val phone: Boolean, val image: StoreAsset, val caption: String?)

@Immutable
data class StoreFeatured(val eyebrow: String, val headline: String, val image: StoreAsset)

/** One thing agents can do with the plugin, in people's words, with the tools it holds. */
@Immutable
data class ToolGroup(
    val id: String,
    val title: String,
    val description: String,
    /** An Ionicons name. */
    val icon: String,
    val tools: List<GroupTool>,
)

/** [name] is the tool's own ID (as default tools name it); [title] and [description] are for people. */
@Immutable
data class GroupTool(val name: String, val title: String, val description: String?)

/** What the store says of one sign-in method. */
@Immutable
data class StoreMethod(val id: String, val summary: String, val recommended: Boolean, val setupGuide: SetupGuide?)

/** A method's guide: Markdown whose `![alt](name)` names one of [assets]. */
@Immutable
data class SetupGuide(val markdown: String, val link: GuideLink?, val assets: List<StoreAsset>) {
    fun asset(name: String): StoreAsset? = assets.firstOrNull { it.name == name }
}

@Immutable
data class GuideLink(val label: String, val url: String)

/** A picture or video the store serves by digest; a video's size and ThumbHash are its [poster]'s. */
@Immutable
data class StoreAsset(
    val name: String,
    val video: Boolean,
    val image: PluginImage,
    val mime: String,
    val width: Int,
    val height: Int,
    val poster: StoreAsset?,
)

/** Which button a plugin wears: Install, Configure or Open, and the installation the last two act on. */
@Immutable
data class PluginInstall(val state: State, val installationId: String?) {
    enum class State { NotInstalled, NeedsSetup, Ready }
}

/** How much of a tool group an installation lets agents use by default. */
enum class GroupState { On, Off, Partial }
