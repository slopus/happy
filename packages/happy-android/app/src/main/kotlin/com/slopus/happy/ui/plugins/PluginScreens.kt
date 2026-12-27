package com.slopus.happy.ui.plugins

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.chat.markdown.parseMarkdown
import com.slopus.happy.plugins.CustomPlugin
import com.slopus.happy.plugins.Installability
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.Plugin
import com.slopus.happy.plugins.PluginImage
import com.slopus.happy.plugins.PluginInstall
import com.slopus.happy.plugins.PluginInstallation
import com.slopus.happy.plugins.PluginsSnapshot
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.plugins.StorePricing
import com.slopus.happy.plugins.ToolGroup
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.ItemList
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.connection.AgentPicture
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.connection.TileMark
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.policies.PolicyTags
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import com.slopus.happy.ui.theme.HappyTheme

object PluginsTags {
    const val LIST = "plugins.list"
    const val PAGE = "plugins.page"
    const val HERO = "plugins.hero"
    const val RETRY = "plugins.retry"
    const val SEARCH = "plugins.search"
    const val SEARCH_FIELD = "plugins.searchField"
    const val FACTS = "plugins.facts"
    const val BUTTON = "plugins.button"
    const val NOTE = "plugins.note"
    const val BANNER = "plugins.banner"
    const val PREVIEWS = "plugins.previews"
    /** The Plugins row in an agent's Settings. */
    const val ROW = "plugins.settingsRow"
    fun tab(tab: StoreTab) = "plugins.tab.${tab.name}"
    fun installation(id: String) = "plugins.installation.$id"
    fun available(key: String) = "plugins.available.$key"
    fun pill(key: String) = "plugins.pill.$key"
    fun featured(key: String) = "plugins.featured.$key"
    fun shelf(id: String) = "plugins.shelf.$id"
    fun group(id: String) = "plugins.group.$id"
    fun preview(index: Int) = "plugins.preview.$index"
}

/** Sizes of the plain plugin pages: an installation's. */
object PluginsSpec {
    /** A row's picture: the Item icon slot. */
    val rowMark = 32.dp
    val heroPadding = 24.dp
}

/**
 * A plugin's picture as a rounded square ([radius]), for places outside the
 * store that draw it so (onboarding's tool pills); the store's own rows and
 * pages wear [PluginIcon]'s squircle.
 */
@Composable
internal fun PluginMark(image: PluginImage?, size: Dp, radius: Dp? = null) {
    if (radius == null) PluginIcon(image, size)
    else if (image != null) AgentPicture(image.path, image.thumbhash, size, radius, fades = false)
    else TileMark(Ionicon.ExtensionPuzzleOutline, RowTile.Orange, size)
}

/** How one installation is named to people: what it is connected to, with its label when it has one. */
internal fun installationTitle(installation: PluginInstallation): String =
    installation.label?.let { "${installation.connectedName} · $it" } ?: installation.connectedName

@Composable
internal fun statusWords(installation: PluginInstallation): String = when {
    !installation.available -> stringResource(R.string.plugins_status_unavailable)
    else -> when (installation.status) {
        InstallationStatus.Active -> stringResource(R.string.plugins_status_ready)
        InstallationStatus.NeedsSetup -> stringResource(R.string.plugins_status_needs_setup)
        InstallationStatus.MethodUnavailable -> stringResource(R.string.plugins_status_setup_again)
        InstallationStatus.Installing -> stringResource(R.string.plugins_status_installing)
        is InstallationStatus.Failed -> stringResource(R.string.plugins_status_failed)
    }
}

/** Ready reads quiet; anything that waits on the person reads in the attention colour. */
@Composable
internal fun statusColor(installation: PluginInstallation): Color {
    val colors = HappyTheme.colors
    return when {
        !installation.available || installation.status == InstallationStatus.Active || installation.status == InstallationStatus.Installing -> colors.textSecondary
        installation.status is InstallationStatus.Failed -> colors.textDestructive
        else -> attentionColors().ink
    }
}

/** The listing's three views. */
enum class StoreTab { Discover, Installed, Team }

/** What a listing row may say of a plugin: the store's tagline, else its own description. */
internal val Plugin.tagline: String get() = store?.tagline ?: description

/** Made by the team: a custom plugin (no store page) or one whose publisher isn't Happy. */
internal val Plugin.madeByTeam: Boolean get() = store?.publisher?.builtIn != true

/**
 * The connection's plugin store (home's Plugins row; desktop's store page),
 * Google Play's listing on a phone: a 48 search pill, then the Discover,
 * Installed and Made by your team chips (32, 8 apart), then on Discover the
 * featured cards (300 × 168, radius 20, scrolling sideways) and one shelf
 * per category in the server's order, rows by name: every plugin, installed
 * or not, since one may be installed more than once (Kirill). The Installed
 * chip lists the installed ones alone.
 * A row (at least 80) is the plugin's 56 squircle, its name (16/22) over its
 * tagline (14/20, two lines) or its state, how many times it is installed,
 * and one pill: Install, Configure
 * or Open ([onAction]); the rest of the row opens the plugin's page.
 * A search reads names and taglines in the chosen view. A member who may not
 * manage plugins reads why under the shelves.
 */
@Composable
fun PluginsScreen(
    state: PluginsState,
    onOpen: (pluginKey: String) -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
    onAction: (Plugin, StoreAction) -> Unit = { plugin, _ -> onOpen(plugin.key) },
    /** The plugin being installed from its pill, by key. */
    pending: String? = null,
) {
    Screen(header = { StackHeader(stringResource(R.string.plugins_title), onBack) }, ground = HappyTheme.colors.surface) {
        when (state) {
            is PluginsState.Loaded -> Store(state.snapshot, onOpen, onAction, pending)
            else -> ItemList(modifier = Modifier.testTag(PluginsTags.LIST)) {
                when (state) {
                    PluginsState.Loading -> ItemGroup { Item(title = stringResource(R.string.plugins_loading), loading = true, showChevron = false) }
                    PluginsState.Failed -> ItemGroup {
                        Item(
                            title = stringResource(R.string.plugins_failed),
                            subtitle = stringResource(R.string.plugins_tap_to_retry),
                            onClick = onRetry,
                            showChevron = false,
                            modifier = Modifier.testTag(PluginsTags.RETRY),
                        )
                    }
                    else -> ItemGroup { Item(title = stringResource(R.string.plugins_empty), titleColor = HappyTheme.colors.textSecondary, showChevron = false) }
                }
            }
        }
    }
}

@Composable
private fun Store(snapshot: PluginsSnapshot, onOpen: (String) -> Unit, onAction: (Plugin, StoreAction) -> Unit, pending: String?) {
    val colors = HappyTheme.colors
    var query by rememberSaveable { mutableStateOf("") }
    var tab by rememberSaveable { mutableStateOf(StoreTab.Discover) }
    val installed = snapshot.plugins.filter { snapshot.installOf(it).state != PluginInstall.State.NotInstalled }
    // Installations of a plugin the server stopped offering, still listed where they are.
    val orphans = snapshot.installations.filter { snapshot.plugin(it.pluginKey) == null }
    val team = snapshot.plugins.filter { it.madeByTeam }
    val words = query.trim()
    fun Plugin.matches() = words.isEmpty() || name.contains(words, ignoreCase = true) || tagline.contains(words, ignoreCase = true)
    val row: @Composable (Plugin) -> Unit = { plugin -> PluginRow(plugin, snapshot, onOpen, onAction, pending == plugin.key) }
    ItemList(modifier = Modifier.testTag(PluginsTags.LIST), ground = colors.surface) {
        val layout = LocalWindowLayout.current
        Column(Modifier.fillMaxWidth().contentMaxWidth(layout)) {
            SearchPill(query, { query = it }, stringResource(R.string.plugins_search), PluginsTags.SEARCH, PluginsTags.SEARCH_FIELD)
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = StoreSpec.margin).padding(top = StoreSpec.chipsTop),
                horizontalArrangement = Arrangement.spacedBy(StoreSpec.chipGap),
            ) {
                StoreChip(stringResource(R.string.plugins_tab_discover), null, tab == StoreTab.Discover, Modifier.testTag(PluginsTags.tab(StoreTab.Discover))) { tab = StoreTab.Discover }
                StoreChip(stringResource(R.string.plugins_installed), installed.size + orphans.size, tab == StoreTab.Installed, Modifier.testTag(PluginsTags.tab(StoreTab.Installed))) { tab = StoreTab.Installed }
                StoreChip(stringResource(R.string.plugins_tab_team), team.size + snapshot.custom.size, tab == StoreTab.Team, Modifier.testTag(PluginsTags.tab(StoreTab.Team))) { tab = StoreTab.Team }
            }
            Spacer(Modifier.height(8.dp))
            if (snapshot.plugins.isEmpty() && snapshot.installations.isEmpty() && snapshot.custom.isEmpty()) {
                Empty(stringResource(R.string.plugins_empty))
                return@Column
            }
            when {
                words.isNotEmpty() -> {
                    val pool = when (tab) {
                        StoreTab.Discover -> snapshot.plugins
                        StoreTab.Installed -> installed
                        StoreTab.Team -> team
                    }.filter { it.matches() }
                    val custom = snapshot.custom.filter { tab == StoreTab.Team && (it.name.contains(words, ignoreCase = true) || it.description.contains(words, ignoreCase = true)) }
                    if (pool.isEmpty() && custom.isEmpty()) Empty(stringResource(R.string.plugins_search_empty, words))
                    pool.forEach { row(it) }
                    custom.forEach { CustomRow(it, onOpen) }
                }
                tab == StoreTab.Installed -> {
                    if (installed.isEmpty() && orphans.isEmpty()) Empty(stringResource(R.string.plugins_installed_empty))
                    installed.forEach { row(it) }
                    orphans.forEach { OrphanRow(it, onOpen) }
                }
                tab == StoreTab.Team -> {
                    if (team.isEmpty() && snapshot.custom.isEmpty()) Empty(stringResource(R.string.plugins_team_empty))
                    team.forEach { row(it) }
                    snapshot.custom.forEach { CustomRow(it, onOpen) }
                }
                else -> Discover(snapshot, snapshot.plugins, row, onOpen, onAction, pending)
            }
            // A member who may install their own reads who a plugin is for on its page.
            if (!snapshot.canManage && snapshot.plugins.any { !it.feature } && snapshot.plugins.none { !it.feature && snapshot.mayInstall(it) }) {
                Text(
                    stringResource(R.string.plugins_manage_note),
                    style = StoreSpec.note,
                    color = colors.textSecondary,
                    modifier = Modifier.padding(horizontal = StoreSpec.margin).padding(top = 24.dp),
                )
            }
        }
    }
}

@Composable
private fun Discover(
    snapshot: PluginsSnapshot,
    plugins: List<Plugin>,
    row: @Composable (Plugin) -> Unit,
    onOpen: (String) -> Unit,
    onAction: (Plugin, StoreAction) -> Unit,
    pending: String?,
) {
    val featured = plugins.filter { it.store?.featured != null }
    if (featured.isNotEmpty()) {
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = StoreSpec.margin).padding(top = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(StoreSpec.featuredGap),
        ) {
            featured.forEach { FeaturedCard(it, snapshot, onOpen, onAction, pending == it.key) }
        }
    }
    val shelves = plugins.filter { it.store != null }.groupBy { it.store!!.category.id }.values
        .sortedWith(compareBy({ it.first().store!!.category.order }, { it.first().store!!.category.title }))
    for (shelf in shelves) {
        val category = shelf.first().store!!.category
        Shelf(category.title, category.id) { shelf.forEach { row(it) } }
    }
    val plain = plugins.filter { it.store == null }
    if (plain.isNotEmpty()) {
        Shelf(stringResource(if (shelves.isEmpty()) R.string.plugins_title else R.string.plugins_more), "more") { plain.forEach { row(it) } }
    }
}

@Composable
private fun Shelf(title: String, id: String, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().testTag(PluginsTags.shelf(id))) {
        SectionTitle(title, Modifier.padding(top = StoreSpec.shelfTop, bottom = 4.dp).semantics { heading() })
        content()
    }
}

@Composable
private fun Empty(text: String) {
    Text(
        text,
        style = StoreSpec.rowTagline,
        color = HappyTheme.colors.textSecondary,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth().padding(horizontal = StoreSpec.margin, vertical = 48.dp),
    )
}

/** One plugin's row: its state as the second line once installed, else its tagline, and how many times it is installed. */
@Composable
private fun PluginRow(plugin: Plugin, snapshot: PluginsSnapshot, onOpen: (String) -> Unit, onAction: (Plugin, StoreAction) -> Unit, loading: Boolean) {
    val install = snapshot.installOf(plugin)
    val action = install.state.action()
    val count = if (plugin.feature) 0 else snapshot.countOf(plugin.key)
    val installed = if (count > 0) pluralStringResource(R.plurals.plugins_installed_count, count, count) else null
    StoreRow(
        name = plugin.name,
        line = {
            when (install.state) {
                PluginInstall.State.NotInstalled -> Tagline(listOfNotNull(installed, plugin.tagline.ifBlank { null }).joinToString(" · "))
                PluginInstall.State.Ready ->
                    StatusLine(listOfNotNull(stringResource(R.string.plugins_status_ready), installed).joinToString(" · "), HappyTheme.colors.textSecondary, HappyTheme.colors.success)
                PluginInstall.State.NeedsSetup -> attentionColors().let { StatusLine(listOfNotNull(stringResource(R.string.plugins_status_needs_setup), installed).joinToString(" · "), it.ink, it.ink) }
            }
        },
        image = plugin.image,
        onOpen = { onOpen(plugin.key) },
        modifier = Modifier.fillMaxWidth().testTag(PluginsTags.available(plugin.key)),
    ) {
        StorePill(action, { onAction(plugin, action) }, Modifier.testTag(PluginsTags.pill(plugin.key)), loading = loading)
    }
}

/** An installation of a plugin the server no longer offers: it can only be read. */
@Composable
private fun OrphanRow(installation: PluginInstallation, onOpen: (String) -> Unit) {
    StoreRow(
        name = installationTitle(installation),
        line = { StatusLine(statusWords(installation), HappyTheme.colors.textSecondary, HappyTheme.colors.textSecondary) },
        image = installation.image,
        onOpen = { onOpen(installation.pluginKey) },
        modifier = Modifier.fillMaxWidth().testTag(PluginsTags.installation(installation.id)),
    ) {}
}

/** A plugin made on the server: nothing to install, so no pill. */
@Composable
private fun CustomRow(plugin: CustomPlugin, onOpen: (String) -> Unit) {
    StoreRow(
        name = plugin.name,
        line = { Tagline(plugin.description) },
        image = plugin.image,
        onOpen = { onOpen(plugin.key) },
        modifier = Modifier.fillMaxWidth().testTag(PluginsTags.available(plugin.key)),
    ) {}
}

/** The listing's search, and a tool's on the policies pages: a 48 pill on the raised grey, the glyph 16 in, the words 12 after it. */
@Composable
internal fun SearchPill(query: String, onQuery: (String) -> Unit, placeholder: String, tag: String, fieldTag: String) {
    val colors = HappyTheme.colors
    Row(
        Modifier
            .padding(horizontal = StoreSpec.margin)
            .padding(top = StoreSpec.searchTop)
            .fillMaxWidth()
            .testTag(tag)
            .heightIn(min = StoreSpec.searchHeight)
            .clip(RoundedCornerShape(50))
            .background(colors.surfaceHighest)
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ionicon.SearchOutline, StoreSpec.searchGlyph, colors.textSecondary)
        Spacer(Modifier.width(12.dp))
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (query.isEmpty()) Text(placeholder, style = StoreSpec.search, color = colors.textSecondary, maxLines = 1)
            BasicTextField(
                query,
                onQuery,
                singleLine = true,
                textStyle = StoreSpec.search.copy(color = colors.text),
                cursorBrush = SolidColor(colors.text),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                modifier = Modifier.fillMaxWidth().testTag(fieldTag),
            )
        }
        if (query.isNotEmpty()) {
            Icon(
                Ionicon.CloseCircle,
                StoreSpec.searchGlyph,
                colors.textSecondary,
                contentDescription = stringResource(R.string.browser_close),
                modifier = Modifier.clip(RoundedCornerShape(50)).clickable { onQuery("") },
            )
        }
    }
}

/** A view's chip: 32 high, 14 a side; the picked one in the text colour, its count after its label. */
@Composable
internal fun StoreChip(label: String, count: Int?, picked: Boolean, modifier: Modifier, onPick: () -> Unit) {
    val colors = HappyTheme.colors
    val ink = if (picked) colors.surface else colors.text
    Row(
        modifier
            .heightIn(min = StoreSpec.chipHeight)
            .clip(RoundedCornerShape(50))
            .background(if (picked) colors.text else colors.surfaceHighest)
            .clickable(role = Role.Tab, onClick = onPick)
            .semantics { selected = picked }
            .padding(horizontal = StoreSpec.chipPadding),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = StoreSpec.chip, color = ink, maxLines = 1)
        if (count != null && count > 0) {
            Spacer(Modifier.width(6.dp))
            Text(count.toString(), style = StoreSpec.chip.copy(fontWeight = FontWeight.Normal), color = ink.copy(alpha = 0.6f), maxLines = 1)
        }
    }
}

/**
 * A featured plugin, Play's editorial card: its picture (300 × 168, radius
 * 20) with the eyebrow and headline over a scrim at its foot, then its row:
 * 40 squircle, name over tagline, its pill.
 */
@Composable
private fun FeaturedCard(plugin: Plugin, snapshot: PluginsSnapshot, onOpen: (String) -> Unit, onAction: (Plugin, StoreAction) -> Unit, loading: Boolean) {
    val featured = plugin.store?.featured ?: return
    val colors = HappyTheme.colors
    val action = snapshot.installOf(plugin).state.action()
    Column(Modifier.width(StoreSpec.featuredWidth).testTag(PluginsTags.featured(plugin.key))) {
        Box(
            Modifier
                .size(StoreSpec.featuredWidth, StoreSpec.featuredHeight)
                .clip(RoundedCornerShape(StoreSpec.featuredRadius))
                .clickable { onOpen(plugin.key) },
        ) {
            StorePicture(featured.image, Modifier.size(StoreSpec.featuredWidth, StoreSpec.featuredHeight), StoreSpec.featuredRadius)
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.35f to Color.Transparent, 1f to Color(0x99000000))))
            Column(Modifier.align(Alignment.BottomStart).padding(16.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(featured.eyebrow.uppercase(), style = StoreSpec.eyebrow, color = Color.White.copy(alpha = 0.85f), maxLines = 1)
                Text(featured.headline, style = StoreSpec.headline, color = Color.White, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        Row(Modifier.padding(top = 12.dp).clickable { onOpen(plugin.key) }, verticalAlignment = Alignment.CenterVertically) {
            PluginIcon(plugin.image, StoreSpec.featuredIcon)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(plugin.name, style = StoreSpec.rowName, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(plugin.tagline, style = StoreSpec.rowTagline, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.width(StoreSpec.pillGap))
            StorePill(action, { onAction(plugin, action) }, loading = loading)
        }
    }
}

/**
 * One plugin's store page (desktop's plugin page, Play's app page): its 80
 * squircle beside its name (22/28), tagline and maker; a "setup needed"
 * banner while it waits for a sign-in; the facts strip (actions, pricing
 * kind, setup, maker, then the plugin's own, scrolling sideways); the one
 * full-width 48 button (Install, Configure or Open; Install another once
 * there are several) with its note; its installations, the team's then
 * people's own ([Installations]); the phone previews in one row 296 high;
 * what agents can do, each group opening onto its actions; the policies on
 * each installation the reader may see ([PoliciesItem]); About;
 * Information. A plugin without a store page wears its description and
 * tools instead.
 */
@Composable
fun PluginScreen(
    state: PluginsState,
    pluginKey: String,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    acts: PluginActs = remember { PluginActs() },
    onInstall: (Plugin) -> Unit = {},
    onConfigure: (Plugin, installationId: String) -> Unit = { _, _ -> },
    onOpen: (Plugin, installationId: String) -> Unit = { _, _ -> },
    onUninstall: (Plugin) -> Unit = {},
    onLink: (String) -> Unit = {},
    /** The team's people, for the names and faces of those with one of their own. */
    people: Map<String, TeamUser> = emptyMap(),
    onInstallation: (PluginInstallation) -> Unit = {},
    /** Opens the policies on one installation; null where the server has none. */
    onPolicies: ((PluginInstallation) -> Unit)? = null,
    onCustomPolicies: ((CustomPlugin) -> Unit)? = null,
) {
    val snapshot = (state as? PluginsState.Loaded)?.snapshot
    val plugin = snapshot?.plugin(pluginKey)
    val installations = snapshot?.installationsOf(pluginKey).orEmpty()
    val scroll = rememberScrollState()
    val heroBottom = with(LocalDensity.current) { 96.dp.toPx() }
    val custom = snapshot?.custom(pluginKey)
    val title = plugin?.name ?: custom?.name ?: installations.firstOrNull()?.name ?: stringResource(R.string.plugins_title)
    Screen(
        header = { StackHeader(title, onBack, titleAlpha = { ((scroll.value - heroBottom / 2) / (heroBottom / 2)).coerceIn(0f, 1f) }) },
        ground = HappyTheme.colors.surface,
    ) {
        ItemList(modifier = Modifier.testTag(PluginsTags.PAGE), scrollState = scroll, ground = HappyTheme.colors.surface) {
            when {
                state == PluginsState.Loading -> ItemGroup { Item(title = stringResource(R.string.plugins_loading), loading = true, showChevron = false) }
                state == PluginsState.Failed -> ItemGroup {
                    Item(title = stringResource(R.string.plugins_failed), subtitle = stringResource(R.string.plugins_tap_to_retry), onClick = onRetry, showChevron = false)
                }
                custom != null -> Column(Modifier.fillMaxWidth().contentMaxWidth(LocalWindowLayout.current)) { CustomPage(custom, onCustomPolicies) }
                snapshot == null || (plugin == null && installations.isEmpty()) ->
                    ItemGroup { Item(title = stringResource(R.string.plugins_not_offered), titleColor = HappyTheme.colors.textSecondary, showChevron = false) }
                plugin == null -> {
                    Hero(installations.first().name, null, null, installations.first().image)
                    ItemGroup(title = stringResource(R.string.plugins_installed), footer = stringResource(R.string.plugins_no_longer_offered)) {
                        installations.forEach { OrphanInstallation(it) }
                    }
                }
                else -> Column(Modifier.fillMaxWidth().contentMaxWidth(LocalWindowLayout.current)) {
                    PluginPage(plugin, snapshot, installations, acts, onInstall, onConfigure, onOpen, onUninstall, onLink, people, onInstallation, onPolicies)
                }
            }
        }
    }
}

@Composable
private fun PluginPage(
    plugin: Plugin,
    snapshot: PluginsSnapshot,
    installations: List<PluginInstallation>,
    acts: PluginActs,
    onInstall: (Plugin) -> Unit,
    onConfigure: (Plugin, String) -> Unit,
    onOpen: (Plugin, String) -> Unit,
    onUninstall: (Plugin) -> Unit,
    onLink: (String) -> Unit,
    people: Map<String, TeamUser>,
    onInstallation: (PluginInstallation) -> Unit,
    onPolicies: ((PluginInstallation) -> Unit)?,
) {
    val store = plugin.store
    val install = snapshot.installOf(plugin)
    val colors = HappyTheme.colors
    Hero(plugin.name, plugin.tagline.ifBlank { null }, store?.publisher?.name?.takeIf { it.isNotBlank() }, plugin.image, store?.publisher?.url?.let { url -> { onLink(url) } })
    // Of several, each row says where it stands.
    if (install.state == PluginInstall.State.NeedsSetup && !plugin.feature && installations.size < 2) {
        val id = install.installationId
        SetupBanner(plugin.name, if (id != null && snapshot.mayChange(id)) ({ onConfigure(plugin, id) }) else null)
    }
    Facts(plugin)
    val several = !plugin.feature && installations.size > 1
    val another = !plugin.feature && plugin.multiInstance && snapshot.mayInstall(plugin) && plugin.installability == Installability.Installable
    MainButton(plugin, snapshot, install, installations, another && several, acts, onInstall, onConfigure, onOpen, onUninstall)
    val count = if (plugin.feature) 0 else snapshot.countOf(plugin.key)
    if (count > 0) {
        PageSection(pluralStringResource(R.plurals.plugins_installed_count, count, count)) {
            if (another && !several && installations.isNotEmpty()) {
                Text(
                    stringResource(R.string.plugins_install_again),
                    style = StoreSpec.heroMaker,
                    color = colors.textLink,
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(enabled = acts.pending == null) { onInstall(plugin) }
                        .padding(4.dp).testTag(PluginActionTags.INSTALL_AGAIN),
                )
            }
        }
        Card { Installations(plugin, snapshot, people, onInstallation) }
    }
    val previews = store?.previews.orEmpty().filter { it.phone }
    if (previews.isNotEmpty()) {
        PageSection(stringResource(R.string.plugins_preview))
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = StoreSpec.margin).testTag(PluginsTags.PREVIEWS),
            horizontalArrangement = Arrangement.spacedBy(StoreSpec.previewGap),
        ) {
            previews.forEachIndexed { index, preview ->
                val width = StoreSpec.previewHeight * (preview.image.width.toFloat() / preview.image.height)
                Column(Modifier.width(width)) {
                    StorePicture(preview.image, Modifier.size(width, StoreSpec.previewHeight).testTag(PluginsTags.preview(index)), StoreSpec.previewRadius)
                    preview.caption?.let { Text(it, style = StoreSpec.note, color = colors.textSecondary, modifier = Modifier.padding(top = 6.dp)) }
                }
            }
        }
    }
    val groups = store?.toolGroups.orEmpty()
    if (groups.isNotEmpty() || plugin.tools.isNotEmpty()) {
        PageSection(stringResource(R.string.plugins_what_agents_can_do))
        Card {
            if (groups.isNotEmpty()) {
                groups.forEachIndexed { index, group -> GroupRow(group, index, last = index == groups.lastIndex) }
            } else {
                plugin.tools.forEachIndexed { index, tool ->
                    Column(Modifier.fillMaxWidth().padding(16.dp)) {
                        Text(tool.name, style = StoreSpec.groupTitle, color = colors.text)
                        if (tool.summary.isNotBlank()) Text(tool.summary, style = StoreSpec.groupBody, color = colors.textSecondary)
                    }
                    if (index < plugin.tools.lastIndex) Divider(start = 16.dp)
                }
            }
        }
    }
    if (onPolicies != null && installations.isNotEmpty() && !plugin.feature) {
        Spacer(Modifier.height(StoreSpec.sectionGap))
        Card { installations.forEach { PoliciesItem(it, named = installations.size > 1, onPolicies) } }
    }
    if (store != null && store.about.isNotBlank()) {
        PageSection(stringResource(R.string.plugins_about))
        MarkdownView(parseMarkdown(store.about), Modifier.padding(horizontal = StoreSpec.margin), onLink = onLink)
    }
    Information(plugin, installations)
    Spacer(Modifier.height(24.dp))
}

/** A plugin made on the server: what it is, whose, and the policies on it. */
@Composable
private fun CustomPage(plugin: CustomPlugin, onPolicies: ((CustomPlugin) -> Unit)?) {
    Hero(plugin.name, null, null, plugin.image)
    val about = listOfNotNull(plugin.description.ifBlank { null }, if (plugin.own) stringResource(R.string.plugins_note_private_only) else null)
    about.forEach {
        Text(it, style = StoreSpec.groupBody, color = HappyTheme.colors.textSecondary, modifier = Modifier.padding(horizontal = StoreSpec.margin).padding(top = 16.dp))
    }
    if (onPolicies != null) {
        Spacer(Modifier.height(StoreSpec.sectionGap))
        Card { PoliciesItem(plugin.installationId, null) { onPolicies(plugin) } }
    }
    Spacer(Modifier.height(24.dp))
}

/** The way to the policies on [installation]; it says which one where there are several ([named]). */
@Composable
internal fun PoliciesItem(installation: PluginInstallation, named: Boolean, onOpen: (PluginInstallation) -> Unit) =
    PoliciesItem(installation.id, if (named) installationTitle(installation) else null) { onOpen(installation) }

@Composable
private fun PoliciesItem(installationId: String, name: String?, onOpen: () -> Unit) {
    Item(
        title = stringResource(R.string.policies_title),
        subtitle = name,
        icon = { SettingsTile(Ionicon.ShieldOutline, SettingsTiles.blue) },
        onClick = onOpen,
        modifier = Modifier.testTag(PolicyTags.entry(installationId)),
    )
}

/** The page's head: the 80 squircle, 16, then the name, the tagline and the maker in the link colour. */
@Composable
private fun Hero(name: String, tagline: String?, maker: String?, image: PluginImage?, onMaker: (() -> Unit)? = null) {
    val colors = HappyTheme.colors
    Row(
        Modifier.fillMaxWidth().padding(horizontal = StoreSpec.margin).padding(top = StoreSpec.heroTop).testTag(PluginsTags.HERO),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PluginIcon(image, StoreSpec.heroIcon)
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(name, style = StoreSpec.heroName, color = colors.text, modifier = Modifier.semantics { heading() })
            tagline?.let { Text(it, style = StoreSpec.heroTagline, color = colors.textSecondary, maxLines = 3, overflow = TextOverflow.Ellipsis) }
            maker?.let {
                Text(
                    it,
                    style = StoreSpec.heroMaker,
                    color = colors.textLink,
                    modifier = if (onMaker != null) Modifier.clickable(onClick = onMaker) else Modifier,
                )
            }
        }
    }
}

@Composable
private fun SetupBanner(name: String, onClick: (() -> Unit)?) {
    val colors = HappyTheme.colors
    val warm = attentionColors()
    Row(
        Modifier
            .padding(horizontal = StoreSpec.margin)
            .padding(top = StoreSpec.bannerTop)
            .fillMaxWidth()
            .clip(RoundedCornerShape(StoreSpec.bannerRadius))
            .background(warm.fill)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(16.dp)
            .testTag(PluginsTags.BANNER),
        verticalAlignment = Alignment.Top,
    ) {
        Icon(Ionicon.WarningOutline, 20.dp, warm.ink)
        Spacer(Modifier.width(12.dp))
        Text(
            buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(stringResource(R.string.plugins_banner_title)) }
                append(" ")
                append(stringResource(R.string.plugins_banner_body, name))
            },
            style = StoreSpec.bannerText,
            color = colors.text,
        )
    }
}

/** One cell of the facts strip: its label in small capitals, its value, then a detail. */
private data class Fact(val label: String, val value: String, val detail: String?, val ok: Boolean = false)

@Composable
private fun Facts(plugin: Plugin) {
    val colors = HappyTheme.colors
    val store = plugin.store
    val facts = buildList {
        val actions = store?.actions?.takeIf { it > 0 } ?: plugin.tools.size
        if (actions > 0) {
            add(Fact(stringResource(R.string.plugins_fact_actions), actions.toString(), store?.toolGroups?.size?.takeIf { it > 0 }?.let { pluralStringResource(R.plurals.plugins_group_count, it, it) }))
        }
        store?.pricing?.let { pricing ->
            val kind = when (pricing.kind) {
                StorePricing.Kind.Free -> R.string.plugins_pricing_free
                StorePricing.Kind.PayPerUse -> R.string.plugins_pricing_pay_per_use
                StorePricing.Kind.OwnAccount -> R.string.plugins_pricing_own_account
            }
            add(Fact(stringResource(R.string.plugins_fact_pricing), stringResource(kind), pricing.note))
        }
        if (!plugin.feature) {
            add(
                if (plugin.authRequired) Fact(stringResource(R.string.plugins_fact_setup), stringResource(R.string.plugins_setup_sign_in), stringResource(R.string.plugins_setup_sign_in_detail))
                else Fact(stringResource(R.string.plugins_fact_setup), stringResource(R.string.plugins_setup_none), stringResource(R.string.plugins_setup_none_detail), ok = true),
            )
        }
        store?.publisher?.takeIf { it.name.isNotBlank() }?.let {
            add(Fact(stringResource(R.string.plugins_fact_made_by), it.name, if (it.builtIn) stringResource(R.string.plugins_built_in) else null))
        }
        store?.facts?.forEach { add(Fact(it.label, it.value, it.detail)) }
    }
    if (facts.isEmpty()) return
    Row(
        Modifier
            .padding(top = StoreSpec.factsTop)
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 4.dp)
            .height(IntrinsicSize.Min)
            .testTag(PluginsTags.FACTS),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        facts.forEachIndexed { index, fact ->
            if (index > 0) Box(Modifier.width(hairline()).height(StoreSpec.factDivider).background(colors.divider))
            Column(
                Modifier.heightIn(min = StoreSpec.factHeight).widthIn(min = 88.dp, max = 168.dp).padding(horizontal = 12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Text(fact.label.uppercase(), style = StoreSpec.eyebrow.copy(fontSize = StoreSpec.factLabel.fontSize, lineHeight = StoreSpec.factLabel.lineHeight), color = colors.textSecondary, maxLines = 1)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (fact.ok) {
                        Icon(Ionicon.CheckmarkCircle, 16.dp, colors.success)
                        Spacer(Modifier.width(4.dp))
                    }
                    Text(fact.value, style = StoreSpec.factValue, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                fact.detail?.let { Text(it, style = StoreSpec.factLabel, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center) }
            }
        }
    }
}

/**
 * The one button and its note. Install for whoever may install it (a
 * feature plugin's anyone); Configure, in the attention tint, once
 * installed and waiting for a sign-in; Open once ready; a feature plugin
 * installed offers Uninstall (quiet), saying it keeps the data. Someone
 * who may not manage plugins reads why instead of a button they can't use.
 */
@Composable
private fun MainButton(
    plugin: Plugin,
    snapshot: PluginsSnapshot,
    install: PluginInstall,
    installations: List<PluginInstallation>,
    /** There are several, each with its own row: one button could only guess which is meant, so it installs another. */
    another: Boolean,
    acts: PluginActs,
    onInstall: (Plugin) -> Unit,
    onConfigure: (Plugin, String) -> Unit,
    onOpen: (Plugin, String) -> Unit,
    onUninstall: (Plugin) -> Unit,
) {
    val colors = HappyTheme.colors
    val id = install.installationId
    val refused = plugin.installability as? Installability.Refused
    val pricing = plugin.store?.pricing?.note
    val buttonModifier = Modifier.fillMaxWidth()
    val mayInstall = snapshot.mayInstall(plugin)
    val mayChange = id?.let(snapshot::mayChange) ?: snapshot.canManage
    val mine = installations.singleOrNull()?.own == true
    var note: String? = null
    Column(Modifier.fillMaxWidth().padding(horizontal = StoreSpec.margin).padding(top = StoreSpec.buttonTop), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        when {
            plugin.feature -> {
                if (install.state == PluginInstall.State.NotInstalled) {
                    StoreButton(stringResource(R.string.plugins_install), { onInstall(plugin) }, buttonModifier.testTag(PluginActionTags.INSTALL), loading = acts.pending == PluginActionTags.INSTALL, enabled = acts.pending == null)
                } else {
                    StoreButton(stringResource(R.string.plugins_uninstall), { onUninstall(plugin) }, buttonModifier.testTag(PluginActionTags.UNINSTALL), quiet = true, loading = acts.pending == PluginActionTags.UNINSTALL, enabled = acts.pending == null)
                }
                note = stringResource(R.string.plugins_feature_note, plugin.name)
            }
            another -> {
                StoreButton(stringResource(R.string.plugins_install_again), { onInstall(plugin) }, buttonModifier.testTag(PluginsTags.BUTTON), loading = acts.pending == PluginActionTags.INSTALL, enabled = acts.pending == null)
                note = whoWords(plugin)
            }
            refused != null && install.state == PluginInstall.State.NotInstalled -> note = refused.reason ?: stringResource(R.string.plugins_not_installable)
            install.state == PluginInstall.State.NotInstalled -> {
                StoreButton(stringResource(R.string.plugins_install), { onInstall(plugin) }, buttonModifier.testTag(PluginsTags.BUTTON), loading = acts.pending == PluginActionTags.INSTALL, enabled = mayInstall && acts.pending == null)
                note = if (mayInstall) listOfNotNull(whoWords(plugin), pricing?.let(::sentence)).joinToString(" ")
                else stringResource(R.string.plugins_manage_note)
            }
            install.state == PluginInstall.State.NeedsSetup -> {
                StoreButton(stringResource(R.string.plugins_configure), { id?.let { onConfigure(plugin, it) } }, buttonModifier.testTag(PluginsTags.BUTTON), attention = true, enabled = mayChange && id != null)
                note = when {
                    !mayChange -> stringResource(R.string.plugins_manage_note)
                    mine -> listOf(stringResource(R.string.plugins_installed_for_you), stringResource(R.string.plugins_connect_to_turn_on)).joinToString(" ")
                    else -> stringResource(R.string.plugins_note_needs_setup)
                }
            }
            else -> {
                StoreButton(stringResource(R.string.plugins_open), { id?.let { onOpen(plugin, it) } }, buttonModifier.testTag(PluginsTags.BUTTON), enabled = id != null)
                note = listOfNotNull(stringResource(if (mine) R.string.plugins_installed_for_you else R.string.plugins_note_installed), pricing?.let(::sentence)).joinToString(" ")
            }
        }
        note?.let { Text(it, style = StoreSpec.note, color = colors.textSecondary, modifier = Modifier.fillMaxWidth().testTag(if (plugin.feature) PluginActionTags.FEATURE_NOTE else PluginsTags.NOTE)) }
    }
}

/** A note as a sentence: a full stop where it has none. */
private fun sentence(note: String): String = if (note.trimEnd().last() in ".!?。") note else "$note."

/** A page section's title: 20/26, 32 above, 12 below. */
@Composable
private fun PageSection(title: String, trailing: @Composable () -> Unit = {}) {
    SectionTitle(title, Modifier.padding(top = StoreSpec.sectionTop, bottom = StoreSpec.sectionGap).semantics { heading() }, trailing)
}

/** A card on the page: the raised surface, radius 20, on the keyline. */
@Composable
private fun Card(content: @Composable () -> Unit) {
    Column(
        Modifier
            .padding(horizontal = StoreSpec.margin)
            .fillMaxWidth()
            .clip(RoundedCornerShape(StoreSpec.cardRadius))
            .background(if (HappyTheme.colors.dark) HappyTheme.colors.surfaceHigh else HappyTheme.colors.grouped.background),
    ) { content() }
}

@Composable
internal fun Divider(start: Dp) {
    Box(Modifier.padding(start = start).fillMaxWidth().height(hairline()).background(HappyTheme.colors.divider))
}

/** A tool group's tiles take the home rows' tints in turn. */
internal val GroupTiles = listOf(RowTile.Green, RowTile.Orange, RowTile.Blue, RowTile.Indigo, RowTile.Purple, RowTile.Red, RowTile.Teal)

/** The group's glyph on its tint: 40, radius 12. */
@Composable
internal fun GroupTile(group: ToolGroup, index: Int, size: Dp = StoreSpec.groupTile) {
    val dark = HappyTheme.colors.dark
    val tile = GroupTiles[index % GroupTiles.size]
    Box(Modifier.size(size).clip(RoundedCornerShape(StoreSpec.groupTileRadius)).background(tile.fill(dark)), contentAlignment = Alignment.Center) {
        NamedGlyph(group.icon, size * 0.5f, tile.ink(dark))
    }
}

/**
 * One thing agents can do: its tile, its title (16/22) over its line
 * (14/20), its action count with a chevron at the end; a tap opens its
 * actions as chips, each one's own words.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun GroupRow(group: ToolGroup, index: Int, last: Boolean) {
    val colors = HappyTheme.colors
    var open by rememberSaveable(group.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().animateContentSize().testTag(PluginsTags.group(group.id))) {
        Row(
            Modifier.fillMaxWidth().clickable(enabled = group.tools.isNotEmpty()) { open = !open }.padding(16.dp),
            verticalAlignment = Alignment.Top,
        ) {
            GroupTile(group, index)
            Spacer(Modifier.width(16.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(group.title, style = StoreSpec.groupTitle, color = colors.text, modifier = Modifier.weight(1f))
                    if (group.tools.isNotEmpty()) {
                        Text(pluralStringResource(R.plurals.plugins_action_count, group.tools.size, group.tools.size), style = StoreSpec.groupCount, color = colors.textSecondary)
                        Icon(if (open) Ionicon.ChevronDown else Ionicon.ChevronForward, 16.dp, colors.textSecondary, Modifier.padding(start = 4.dp))
                    }
                }
                if (group.description.isNotBlank()) Text(group.description, style = StoreSpec.groupBody, color = colors.textSecondary)
                if (open) {
                    FlowRow(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        group.tools.forEach { tool ->
                            Text(
                                tool.title,
                                style = StoreSpec.toolChip,
                                color = colors.text,
                                modifier = Modifier
                                    .heightIn(min = StoreSpec.toolChipHeight)
                                    .clip(RoundedCornerShape(50))
                                    .background(colors.surface)
                                    .padding(horizontal = 12.dp, vertical = 5.dp),
                            )
                        }
                    }
                }
            }
        }
        if (!last) Divider(start = 72.dp)
    }
}

/** Information: each fact on its 48 row, its name at the start and its value at the end. */
@Composable
private fun Information(plugin: Plugin, installations: List<PluginInstallation>) {
    val colors = HappyTheme.colors
    val store = plugin.store
    val rows = buildList {
        store?.publisher?.name?.takeIf { it.isNotBlank() }?.let { add(stringResource(R.string.plugins_fact_made_by) to it) }
        store?.category?.let { add(stringResource(R.string.plugins_info_category) to it.title) }
        // Of several, the rows above say whose each is.
        installations.singleOrNull()?.let {
            add(stringResource(R.string.plugins_info_installed_for) to stringResource(if (plugin.feature || it.own) R.string.plugins_just_you else R.string.plugins_whole_team))
        }
        plugin.version.takeIf { it.isNotBlank() }?.let { add(stringResource(R.string.plugins_info_version) to it) }
        store?.publisher?.url?.let { add(stringResource(R.string.plugins_info_website) to it.removePrefix("https://").trimEnd('/')) }
    }
    PageSection(stringResource(R.string.plugins_information))
    Column(Modifier.padding(horizontal = StoreSpec.margin)) {
        rows.forEachIndexed { index, (label, value) ->
            Row(Modifier.fillMaxWidth().heightIn(min = StoreSpec.infoRow), verticalAlignment = Alignment.CenterVertically) {
                Text(label, style = StoreSpec.info, color = colors.textSecondary)
                Spacer(Modifier.width(16.dp).weight(1f))
                Text(value, style = StoreSpec.info.copy(fontWeight = FontWeight.Medium), color = colors.text, textAlign = TextAlign.End, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            if (index < rows.lastIndex) Box(Modifier.fillMaxWidth().height(hairline()).background(colors.divider))
        }
    }
}

@Composable
private fun OrphanInstallation(installation: PluginInstallation) {
    Item(
        title = installationTitle(installation),
        subtitle = statusWords(installation),
        subtitleColor = statusColor(installation),
        showChevron = false,
        modifier = Modifier.testTag(PluginsTags.installation(installation.id)),
    )
}
