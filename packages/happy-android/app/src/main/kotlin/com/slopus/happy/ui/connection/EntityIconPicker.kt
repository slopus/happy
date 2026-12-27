package com.slopus.happy.ui.connection

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalDensity
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.agent.EntityIconCatalog
import com.slopus.happy.agent.EntityIconLook
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.components.HappyTextField
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException

object EntityIconPickerTags {
    const val SHEET = "entityIconPicker"
    const val PREVIEW = "entityIconPicker.preview"
    const val NAME = "entityIconPicker.name"
    const val SAVE = "entityIconPicker.save"
    const val UPLOAD = "entityIconPicker.upload"
    const val REMOVE = "entityIconPicker.remove"
    const val GRID = "entityIconPicker.grid"
    const val SEARCH = "entityIconPicker.search"
    fun icon(name: String) = "entityIconPicker.icon.$name"
    fun art(name: String) = "entityIconPicker.art.$name"
    fun section(name: String) = "entityIconPicker.section.$name"
    fun emoji(emoji: String) = "entityIconPicker.emoji.$emoji"
    fun tab(tab: EntityIconTab) = "entityIconPicker.tab.${tab.name.lowercase()}"
    fun color(index: Int) = "entityIconPicker.color.$index"
}

/** The picker's measures: 24 inset as a sheet's form, a 48 Upload image button, 32 swatches in a 2 ring, 52 tiles, each icon drawn full-tile, at least 6 apart. */
object EntityIconPickerSpec {
    val inset = 24.dp
    val preview = 52.dp
    val previewRadius = 12.dp
    val tile = 52.dp
    val tileRadius = 12.dp
    val tileGap = 6.dp
    val swatch = 32.dp
    val ring = 2.dp
    val section = happyTextStyle(13, 18, weight = FontWeight.SemiBold)
    val name = happyTextStyle(17, 22)
    val action = happyTextStyle(16, 21, weight = FontWeight.SemiBold)
    val button = 48.dp
    val buttonRadius = 12.dp
}

/**
 * What the picker is opened on: the task's, Space's, channel's or bot's [id], its [name], its [icon]
 * of its own now, and what it [wears] without one, drawn as its row draws it at a size and radius
 * (its placeholder, its author's face, a bot's picture, the # mark).
 */
@Immutable
data class EntityIconTarget(
    val id: String,
    val name: String,
    val icon: EntityIcon?,
    /** The longest name the server takes for this kind of thing. */
    val nameMax: Int = 200,
    val wears: (@Composable (size: androidx.compose.ui.unit.Dp, radius: androidx.compose.ui.unit.Dp) -> Unit)? = null,
)

/**
 * Edit name and icon…, one sheet for tasks, Spaces, channels and bots, as desktop's picker: the
 * current icon beside the name (editable where [onRename] is given), an Upload image button (the
 * photo picker, [onUpload]; left out, with Remove, where only the name can change), then, where the server draws built-in icons for this kind of thing
 * ([onIcon]), its tabs: Icons (its full-colour art in its sections, `capabilities.entityArt`),
 * Minimal (its colours in one row over its tinted icons) and Emoji (searched, by category,
 * `capabilities.entityEmoji`); and
 * Remove icon at the bottom. In dark mode the icons and colours are drawn in their dark tones. The icons are drawn by the server in the chosen colour, two-tone as
 * Material's (`GET /v0/entity-icons/{name}.png`), read again when the colour changes. Save hands the changes
 * to the caller, which puts them to the server and shows what it answers; nothing here is optimistic.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EntityIconPicker(
    session: AgentSession,
    target: EntityIconTarget,
    /** A new name; null where this kind of thing can't be renamed here. */
    onRename: ((String) -> Unit)?,
    /** A built-in icon or a re-tint; null where the server takes only pictures for this kind of thing. */
    onIcon: ((EntityIconLook) -> Unit)?,
    /** The photo picker; null where only the name can be changed (a vault, a computer, a picture that isn't the person's). */
    onUpload: (() -> Unit)?,
    /** Remove icon, offered where [target] has one and its picture can be changed. */
    onRemove: () -> Unit,
    onDismiss: () -> Unit,
) {
    TrackOverlay(true, onDismiss)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetMaxWidth = ContentTokens.sheetMaxWidth,
        containerColor = HappyTheme.colors.surface,
        modifier = Modifier.testTag(EntityIconPickerTags.SHEET),
    ) {
        SheetStatusIcons()
        val art by session.entityArtAvailable.collectAsStateWithLifecycle()
        val emoji by session.entityEmojiAvailable.collectAsStateWithLifecycle()
        CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
            EntityIconPickerForm(target, session::entityIcons, onRename, onIcon, onUpload, onRemove, onDismiss, art, emoji)
        }
    }
}

/** [content], a mark drawn at [base], at [size] instead: the picker's preview of what a row wears. */
@Composable
internal fun ScaledMark(size: androidx.compose.ui.unit.Dp, base: androidx.compose.ui.unit.Dp, content: @Composable () -> Unit) {
    Box(Modifier.size(size), contentAlignment = Alignment.Center) {
        Box(Modifier.requiredSize(base).graphicsLayer { scaleX = size / base; scaleY = size / base }, contentAlignment = Alignment.Center) { content() }
    }
}

/** The picker's tabs, in order: Icons, the server's full-colour art; Minimal, its tinted icons with their colours; its emoji. */
enum class EntityIconTab { Icons, Minimal, Emoji }

/** [EntityIconPicker]'s content, apart from its sheet. */
@Composable
internal fun EntityIconPickerForm(
    target: EntityIconTarget,
    catalog: suspend () -> EntityIconCatalog,
    onRename: ((String) -> Unit)?,
    onIcon: ((EntityIconLook) -> Unit)?,
    onUpload: (() -> Unit)?,
    onRemove: () -> Unit,
    onDismiss: () -> Unit,
    /** Icons, the server's full-colour art, before Minimal (`capabilities.entityArt`). */
    art: Boolean = false,
    /** Emoji, the server's emoji, after Minimal (`capabilities.entityEmoji`). */
    emoji: Boolean = false,
) {
    val colors = HappyTheme.colors
    val dark = colors.dark
    var attempt by rememberSaveable { mutableIntStateOf(0) }
    val read by produceState<Result<EntityIconCatalog>?>(null, attempt) {
        if (onIcon == null) return@produceState
        value = try {
            Result.success(catalog())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Result.failure(e)
        }
    }
    val offered = read?.getOrNull()
    val now = target.icon?.look
    val tabs = if (onIcon == null) emptyList() else listOfNotNull(EntityIconTab.Icons.takeIf { art }, EntityIconTab.Minimal, EntityIconTab.Emoji.takeIf { emoji })
    // Open on the tab of what it wears now; with nothing of its own, on Icons.
    var tab by rememberSaveable(target.id) {
        mutableStateOf(when (now) {
            is EntityIconLook.Art -> EntityIconTab.Icons
            is EntityIconLook.Emoji -> EntityIconTab.Emoji
            is EntityIconLook.Tinted -> EntityIconTab.Minimal
            null -> EntityIconTab.Icons
        })
    }
    if (tab !in tabs) tab = tabs.firstOrNull() ?: EntityIconTab.Minimal
    var title by rememberSaveable(target.id) { mutableStateOf(target.name) }
    // What is picked, as `icon:`, `art:` or `emoji:` and its name; a custom icon picks nothing, its colour retints it until something is.
    var picked by rememberSaveable(target.id) {
        mutableStateOf(when (now) {
            is EntityIconLook.Catalog -> "icon:" + now.name
            is EntityIconLook.Art -> "art:" + now.name
            is EntityIconLook.Emoji -> "emoji:" + now.emoji
            else -> null
        })
    }
    var chosen by rememberSaveable(target.id) { mutableStateOf((now as? EntityIconLook.Tinted)?.color) }
    var query by rememberSaveable(target.id) { mutableStateOf("") }
    val color = chosen ?: offered?.colors?.firstOrNull()
    val pick = picked
    val look: EntityIconLook? = when {
        pick == null -> color?.takeIf { now is EntityIconLook.Custom }?.let { EntityIconLook.Custom(it) }
        pick.startsWith("icon:") -> color?.let { EntityIconLook.Catalog(pick.removePrefix("icon:"), it) }
        pick.startsWith("art:") -> EntityIconLook.Art(pick.removePrefix("art:"))
        else -> EntityIconLook.Emoji(pick.removePrefix("emoji:"))
    }
    val renamed = onRename != null && title.isNotBlank() && title.trim() != target.name
    val changed = onIcon != null && look != null && look != now
    fun save() {
        if (renamed) onRename?.invoke(title.trim())
        if (changed && look != null) onIcon?.invoke(look)
        onDismiss()
    }
    val emojiShown = remember(offered, query) {
        val q = query.trim().lowercase()
        offered?.emoji.orEmpty().filter { it.matches(q) }.groupBy { it.category }
    }

    // As many tiles a row as fit at the least gap, spread to the column's edges; one lazy grid, so 1,900 emoji draw only as they show.
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val density = LocalDensity.current
        val width = maxWidth - EntityIconPickerSpec.inset * 2
        val columns = ((width + EntityIconPickerSpec.tileGap) / (EntityIconPickerSpec.tile + EntityIconPickerSpec.tileGap)).toInt().coerceAtLeast(1)
        // In whole pixels, down, so the last of a row never wraps on a rounding.
        val gap = if (columns > 1) with(density) { kotlin.math.floor(((width - EntityIconPickerSpec.tile * columns) / (columns - 1)).toPx()).toDp() } else 0.dp
        val tilePx = with(density) { EntityIconPickerSpec.tile.roundToPx() }
        val section = Modifier.padding(bottom = 16.dp)
        LazyVerticalGrid(
            columns = GridCells.Fixed(columns),
            modifier = Modifier.fillMaxWidth().navigationBarsPadding().imePadding().testTag(EntityIconPickerTags.GRID),
            contentPadding = PaddingValues(start = EntityIconPickerSpec.inset, end = EntityIconPickerSpec.inset, bottom = EntityIconPickerSpec.inset),
            horizontalArrangement = Arrangement.spacedBy(gap),
        ) {
            fun line(key: String, content: @Composable () -> Unit) = item(key, span = { GridItemSpan(maxLineSpan) }) { content() }
            fun tile(key: String, selected: Boolean, tag: String, path: String, onClick: () -> Unit) = item(key) {
                Box(Modifier.padding(bottom = gap)) {
                    Tile(selected = selected, tag = tag, onClick = onClick) {
                        // Full-tile: the server's PNG carries its own margin.
                        AgentPicture(path, null, Modifier.size(EntityIconPickerSpec.tile), RoundedCornerShape(EntityIconPickerSpec.tileRadius), background = Color.Transparent)
                    }
                }
            }

            line("title") { Row(section, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.size(EntityIconPickerSpec.preview).testTag(EntityIconPickerTags.PREVIEW)) {
                    // A custom icon is drawn by the server alone: its art as it is, on the tile of the colour chosen, until saved.
                    val shown = when (look) {
                        is EntityIconLook.Catalog -> EntityIcon(look.path, null, look, offered?.darkOf(look.color))
                        is EntityIconLook.Custom -> target.icon?.let { it.copy(look = look, darkColor = offered?.darkOf(look.color) ?: it.darkColor) }
                        is EntityIconLook.Art -> EntityIcon(look.path, null, look)
                        is EntityIconLook.Emoji -> EntityIcon(target.icon?.path.orEmpty(), null, look)
                        null -> target.icon
                    }
                    // Nothing picked and nothing of its own: what it wears now, as its row draws it.
                    val wears = target.wears
                    if (shown != null) EntityIconMark(shown, EntityIconPickerSpec.preview, EntityIconPickerSpec.previewRadius)
                    else if (wears != null) wears(EntityIconPickerSpec.preview, EntityIconPickerSpec.previewRadius)
                    else Box(Modifier.size(EntityIconPickerSpec.preview).clip(RoundedCornerShape(EntityIconPickerSpec.previewRadius)).background(colors.surfaceHigh))
                }
                HappyTextField(
                    value = title,
                    onValueChange = { title = it.take(target.nameMax) },
                    placeholder = stringResource(R.string.entity_icon_name),
                    textStyle = EntityIconPickerSpec.name,
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                    minHeight = 44.dp,
                    cornerRadius = 10.dp,
                    enabled = onRename != null,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                    modifier = Modifier.weight(1f).testTag(EntityIconPickerTags.NAME),
                )
                val ready = renamed || changed
                Text(
                    stringResource(R.string.common_save),
                    style = EntityIconPickerSpec.action,
                    color = if (ready) colors.textLink else colors.textSecondary,
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(enabled = ready, role = Role.Button, onClick = ::save)
                        .heightIn(min = 44.dp).padding(horizontal = 8.dp, vertical = 11.dp).testTag(EntityIconPickerTags.SAVE),
                )
            } }

            // A picture of the person's own, apart from the built-in icons: the photo picker.
            if (onUpload != null) line("upload") { Row(
                section.fillMaxWidth().heightIn(min = EntityIconPickerSpec.button).clip(RoundedCornerShape(EntityIconPickerSpec.buttonRadius))
                    .background(colors.surfaceHigh)
                    .clickable(role = Role.Button) { onDismiss(); onUpload() }
                    .padding(horizontal = 16.dp, vertical = 12.dp)
                    .testTag(EntityIconPickerTags.UPLOAD),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            ) {
                Icon(Ionicon.ImageOutline, 20.dp, colors.text)
                Text(stringResource(R.string.entity_icon_upload), style = EntityIconPickerSpec.action, color = colors.text)
            } }

            if (tabs.size > 1) line("tabs") { Tabs(tabs, tab, section) { tab = it } }

            if (onIcon != null) when {
                read == null -> line("loading") { Text(stringResource(R.string.common_loading), style = happyTextStyle(15, 20), color = colors.textSecondary, modifier = section) }
                offered == null -> line("failed") { Row(section, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(stringResource(R.string.entity_icon_catalog_failed), style = happyTextStyle(15, 20), color = colors.textSecondary, modifier = Modifier.weight(1f))
                    Text(stringResource(R.string.common_retry), style = EntityIconPickerSpec.action, color = colors.textLink,
                        modifier = Modifier.clickable(role = Role.Button) { attempt++ }.padding(8.dp))
                } }
                tab == EntityIconTab.Minimal -> {
                    // The colours in dark mode's tones there (`darkColors`); the light one is what is saved.
                    line("colors") { Box(section) {
                        Swatches(stringResource(R.string.entity_icon_color), offered.colors, color, { hex -> offered.darkOf(hex)?.takeIf { dark } ?: hex }, EntityIconPickerTags::color) { index ->
                            chosen = offered.colors[index]
                        }
                    } }
                    if (color != null) for (icon in offered.icons) {
                        val drawn = EntityIcon.themed(EntityIcon.sized(EntityIconLook.Catalog(icon, color).path, tilePx), dark)
                        tile("icon:$icon", picked == "icon:$icon", EntityIconPickerTags.icon(icon), drawn) { picked = "icon:$icon" }
                    }
                }
                // In the server's sections, each under its title; art it gives no section is one untitled section, first.
                tab == EntityIconTab.Icons -> for ((section, entries) in offered.art.groupBy { it.section }) {
                    if (section != null) line("section:$section") {
                        Text(section.replaceFirstChar { it.uppercase() }, style = EntityIconPickerSpec.section, color = colors.textSecondary,
                            modifier = Modifier.padding(top = 4.dp, bottom = 8.dp).testTag(EntityIconPickerTags.section(section)))
                    }
                    for (entry in entries) {
                        val name = entry.name
                        tile("art:$name", picked == "art:$name", EntityIconPickerTags.art(name), EntityIcon.sized(EntityIconLook.Art(name).path, tilePx)) { picked = "art:$name" }
                    }
                }
                else -> {
                    line("search") { HappyTextField(
                        value = query,
                        onValueChange = { query = it.take(100) },
                        placeholder = stringResource(R.string.entity_icon_emoji_search),
                        textStyle = EntityIconPickerSpec.name,
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
                        minHeight = 44.dp,
                        cornerRadius = 10.dp,
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        modifier = section.fillMaxWidth().testTag(EntityIconPickerTags.SEARCH),
                    ) }
                    if (emojiShown.isEmpty()) line("none") { Text(stringResource(R.string.entity_icon_emoji_none), style = happyTextStyle(15, 20), color = colors.textSecondary, modifier = section) }
                    for ((category, entries) in emojiShown) {
                        line("category:$category") { Text(emojiCategory(category), style = EntityIconPickerSpec.section, color = colors.textSecondary, modifier = Modifier.padding(top = 4.dp, bottom = 8.dp)) }
                        for (entry in entries) {
                            // The phone's own emoji, as an avatar wears it: nothing is read for them.
                            item("emoji:${entry.emoji}") {
                                Box(Modifier.padding(bottom = gap)) {
                                    Tile(selected = picked == "emoji:${entry.emoji}", tag = EntityIconPickerTags.emoji(entry.emoji), onClick = { picked = "emoji:${entry.emoji}" }) {
                                        EmojiGlyph(entry.emoji, EntityIconPickerSpec.tile)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if (target.icon != null && onUpload != null) line("remove") { Text(
                stringResource(R.string.entity_icon_remove),
                style = EntityIconPickerSpec.action,
                color = colors.textDestructive,
                modifier = Modifier.padding(top = 16.dp - gap.coerceAtMost(16.dp)).clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { onDismiss(); onRemove() }
                    .heightIn(min = 44.dp).padding(vertical = 11.dp).testTag(EntityIconPickerTags.REMOVE),
            ) }
        }
    }
}

/** The tabs over the grid, as a segmented control: one wide, the chosen one raised. */
@Composable
private fun Tabs(tabs: List<EntityIconTab>, chosen: EntityIconTab, modifier: Modifier, onPick: (EntityIconTab) -> Unit) {
    val colors = HappyTheme.colors
    Row(modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(colors.surfaceHigh).padding(2.dp)) {
        for (tab in tabs) {
            val selected = tab == chosen
            Box(
                Modifier.weight(1f).heightIn(min = 36.dp).clip(RoundedCornerShape(8.dp))
                    .background(if (selected) colors.surface else Color.Transparent)
                    .semantics { this.selected = selected }
                    .clickable(role = Role.Tab) { onPick(tab) }
                    .testTag(EntityIconPickerTags.tab(tab)),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    stringResource(when (tab) {
                        EntityIconTab.Minimal -> R.string.entity_icon_tab_minimal
                        EntityIconTab.Icons -> R.string.entity_icon_tab_icons
                        EntityIconTab.Emoji -> R.string.entity_icon_tab_emoji
                    }),
                    style = happyTextStyle(14, 18, weight = FontWeight.SemiBold),
                    color = if (selected) colors.text else colors.textSecondary,
                )
            }
        }
    }
}

/** An emoji category's title, in the phone's words for the server's nine; any other as the server named it. */
@Composable
private fun emojiCategory(category: String): String = when (category) {
    "smileys" -> stringResource(R.string.entity_icon_emoji_smileys)
    "people" -> stringResource(R.string.entity_icon_emoji_people)
    "animals" -> stringResource(R.string.entity_icon_emoji_animals)
    "food" -> stringResource(R.string.entity_icon_emoji_food)
    "travel" -> stringResource(R.string.entity_icon_emoji_travel)
    "activities" -> stringResource(R.string.entity_icon_emoji_activities)
    "objects" -> stringResource(R.string.entity_icon_emoji_objects)
    "symbols" -> stringResource(R.string.entity_icon_emoji_symbols)
    "flags" -> stringResource(R.string.entity_icon_emoji_flags)
    else -> category.replaceFirstChar { it.uppercase() }
}

/** One square of the grid: a ring round it when [selected]. */
@Composable
private fun Tile(selected: Boolean, tag: String, onClick: () -> Unit, content: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(EntityIconPickerSpec.tileRadius)
    Box(
        Modifier.size(EntityIconPickerSpec.tile).clip(shape)
            .background(if (selected) colors.surfaceSelected else colors.surfaceHigh)
            .then(if (selected) Modifier.border(EntityIconPickerSpec.ring, colors.textLink, shape) else Modifier)
            .semantics { this.selected = selected }
            .clickable(role = Role.RadioButton, onClick = onClick)
            .testTag(tag),
        contentAlignment = Alignment.Center,
    ) { content() }
}

/** A row of the server's colours under its [title], each as [shown] (its dark tone in dark mode); [chosen] wears a ring. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Swatches(title: String, colours: List<String>, chosen: String?, shown: (String) -> String, tag: (Int) -> String, onPick: (Int) -> Unit) {
    val colors = HappyTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = EntityIconPickerSpec.section, color = colors.textSecondary)
        // One row, each colour centred in an equal share of the width.
        Row(Modifier.fillMaxWidth()) {
            colours.forEachIndexed { index, hex ->
                val selected = hex == chosen
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) { Box(
                    Modifier.size(EntityIconPickerSpec.swatch + EntityIconPickerSpec.ring * 3)
                        .then(if (selected) Modifier.border(EntityIconPickerSpec.ring, colors.text, CircleShape) else Modifier)
                        .clip(CircleShape)
                        .semantics { this.selected = selected }
                        .clickable(role = Role.RadioButton) { onPick(index) }
                        .testTag(tag(index)),
                    contentAlignment = Alignment.Center,
                ) {
                    Box(Modifier.size(EntityIconPickerSpec.swatch).clip(CircleShape).background(swatchColor(shown(hex))))
                } }
            }
        }
    }
}

/** A colour as the server wrote it, `#rrggbb`. */
private fun swatchColor(hex: String): Color =
    hex.removePrefix("#").toLongOrNull(16)?.takeIf { hex.length == 7 }?.let { Color(0xFF000000 or it) } ?: Color.Transparent
