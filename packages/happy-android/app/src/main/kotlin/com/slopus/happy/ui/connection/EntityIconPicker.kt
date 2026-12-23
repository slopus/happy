package com.slopus.happy.ui.connection

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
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
    const val UPLOAD_ICON = "entityIconPicker.uploadIcon"
    const val HINT = "entityIconPicker.hint"
    const val REMOVE = "entityIconPicker.remove"
    fun icon(name: String) = "entityIconPicker.icon.$name"
    fun color(index: Int) = "entityIconPicker.color.$index"
}

/** The picker's measures: 24 inset as a sheet's form, 48 Upload image and Upload icon buttons side by side, a muted hint, 32 swatches in a 2 ring, 52 tiles, each icon drawn full-tile, at least 6 apart. */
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
    val buttonGap = 8.dp
    val hint = happyTextStyle(13, 18)
}

/** What the picker is opened on: the task's, Space's or channel's [id], its [name] and its [icon] now. */
@Immutable
data class EntityIconTarget(val id: String, val name: String, val icon: EntityIcon?)

/**
 * Change icon… where the server offers its built-in icons (`capabilities.entityIcons`), as
 * desktop's picker: the current icon beside the name (editable where [onRename] is given), Upload
 * image (the photo picker, [onUpload]) beside Upload icon (artwork tinted in the colour chosen,
 * [onUploadIcon]) with a hint under them, the server's colours in one row, then its
 * icons in its order, and Remove icon at the bottom. The icons are drawn by the server in the chosen colour, two-tone as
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
    onIcon: (EntityIconLook) -> Unit,
    onUpload: () -> Unit,
    /** Upload icon: artwork of the person's as a custom icon, tinted in the colour chosen. */
    onUploadIcon: (color: String) -> Unit,
    /** Remove icon, offered where [target] has one. */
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
        CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
            EntityIconPickerForm(target, session::entityIcons, onRename, onIcon, onUpload, onUploadIcon, onRemove, onDismiss)
        }
    }
}

/** [EntityIconPicker]'s content, apart from its sheet. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun EntityIconPickerForm(
    target: EntityIconTarget,
    catalog: suspend () -> EntityIconCatalog,
    onRename: ((String) -> Unit)?,
    onIcon: (EntityIconLook) -> Unit,
    onUpload: () -> Unit,
    onUploadIcon: (color: String) -> Unit,
    onRemove: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = HappyTheme.colors
    var attempt by rememberSaveable { mutableIntStateOf(0) }
    val read by produceState<Result<EntityIconCatalog>?>(null, attempt) {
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
    var title by rememberSaveable(target.id) { mutableStateOf(target.name) }
    // A catalog icon preselects its name and colour; a custom one its colour alone, which retints it until an icon is picked.
    var name by rememberSaveable(target.id) { mutableStateOf((now as? EntityIconLook.Catalog)?.name) }
    var chosen by rememberSaveable(target.id) { mutableStateOf(now?.color) }
    val color = chosen ?: offered?.colors?.firstOrNull()
    val look: EntityIconLook? = color?.let { c ->
        name?.let { EntityIconLook.Catalog(it, c) } ?: if (now is EntityIconLook.Custom) EntityIconLook.Custom(c) else null
    }
    val renamed = onRename != null && title.isNotBlank() && title.trim() != target.name
    val changed = look != null && look != now
    fun save() {
        if (renamed) onRename?.invoke(title.trim())
        if (changed && look != null) onIcon(look)
        onDismiss()
    }

    Column(
        Modifier.fillMaxWidth().navigationBarsPadding().imePadding().verticalScroll(rememberScrollState())
            .padding(horizontal = EntityIconPickerSpec.inset).padding(bottom = EntityIconPickerSpec.inset),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Box(Modifier.size(EntityIconPickerSpec.preview).testTag(EntityIconPickerTags.PREVIEW)) {
                // A custom icon is drawn by the server alone: its art as it is, on the tile of the colour chosen, until saved.
                val shown = when (look) {
                    is EntityIconLook.Catalog -> EntityIcon(look.path, null, look)
                    is EntityIconLook.Custom -> target.icon?.copy(look = look)
                    null -> target.icon
                }
                if (shown != null) EntityIconMark(shown, EntityIconPickerSpec.preview, EntityIconPickerSpec.previewRadius)
                else Box(Modifier.size(EntityIconPickerSpec.preview).clip(RoundedCornerShape(EntityIconPickerSpec.previewRadius)).background(colors.surfaceHigh))
            }
            HappyTextField(
                value = title,
                onValueChange = { title = it.take(200) },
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
        }

        // The person's own: a picture (the photo picker, cropped square), or artwork the server makes a tintable icon of.
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(EntityIconPickerSpec.buttonGap)) {
                UploadButton(stringResource(R.string.entity_icon_upload), Ionicon.ImageOutline, EntityIconPickerTags.UPLOAD, enabled = true) { onDismiss(); onUpload() }
                UploadButton(stringResource(R.string.entity_icon_upload_icon), Ionicon.ColorPaletteOutline, EntityIconPickerTags.UPLOAD_ICON, enabled = color != null) {
                    color?.let { onDismiss(); onUploadIcon(it) }
                }
            }
            Text(stringResource(R.string.entity_icon_artwork_hint), style = EntityIconPickerSpec.hint, color = colors.textSecondary, modifier = Modifier.testTag(EntityIconPickerTags.HINT))
        }

        when {
            read == null -> Text(stringResource(R.string.common_loading), style = happyTextStyle(15, 20), color = colors.textSecondary)
            offered == null -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(stringResource(R.string.entity_icon_catalog_failed), style = happyTextStyle(15, 20), color = colors.textSecondary, modifier = Modifier.weight(1f))
                Text(stringResource(R.string.common_retry), style = EntityIconPickerSpec.action, color = colors.textLink,
                    modifier = Modifier.clickable(role = Role.Button) { attempt++ }.padding(8.dp))
            }
            else -> {
                Swatches(stringResource(R.string.entity_icon_color), offered.colors, color, EntityIconPickerTags::color) { index ->
                    chosen = offered.colors[index]
                }
                // As many tiles a row as fit at the least gap, spread to the column's edges.
                BoxWithConstraints(Modifier.fillMaxWidth()) {
                val columns = ((maxWidth + EntityIconPickerSpec.tileGap) / (EntityIconPickerSpec.tile + EntityIconPickerSpec.tileGap)).toInt().coerceAtLeast(1)
                // In whole pixels, down, so the last of a row never wraps on a rounding.
                val density = androidx.compose.ui.platform.LocalDensity.current
                val gap = if (columns > 1) with(density) { kotlin.math.floor(((maxWidth - EntityIconPickerSpec.tile * columns) / (columns - 1)).toPx()).toDp() } else 0.dp
                FlowRow(horizontalArrangement = Arrangement.spacedBy(gap), verticalArrangement = Arrangement.spacedBy(gap), maxItemsInEachRow = columns) {
                    for (icon in offered.icons) {
                        val tile = color?.let { EntityIconLook.Catalog(icon, it) }
                        Tile(selected = icon == name, tag = EntityIconPickerTags.icon(icon), onClick = { name = icon }) {
                            // Full-tile: the server's PNG carries its own margin.
                            if (tile != null) AgentPicture(
                                EntityIcon.sized(tile.path, with(androidx.compose.ui.platform.LocalDensity.current) { EntityIconPickerSpec.tile.roundToPx() }), null,
                                Modifier.size(EntityIconPickerSpec.tile), RoundedCornerShape(EntityIconPickerSpec.tileRadius), background = Color.Transparent,
                            )
                        }
                    }
                }
                }
            }
        }

        if (target.icon != null) Text(
            stringResource(R.string.entity_icon_remove),
            style = EntityIconPickerSpec.action,
            color = colors.textDestructive,
            modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { onDismiss(); onRemove() }
                .heightIn(min = 44.dp).padding(vertical = 11.dp).testTag(EntityIconPickerTags.REMOVE),
        )
    }
}

/** Half of the upload row: a tonal button, its glyph beside its label. */
@Composable
private fun RowScope.UploadButton(label: String, glyph: Ionicon, tag: String, enabled: Boolean, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    Row(
        Modifier.weight(1f).heightIn(min = EntityIconPickerSpec.button).clip(RoundedCornerShape(EntityIconPickerSpec.buttonRadius))
            .background(colors.surfaceHigh)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 12.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        Icon(glyph, 20.dp, if (enabled) colors.text else colors.textSecondary)
        Text(label, style = EntityIconPickerSpec.action, color = if (enabled) colors.text else colors.textSecondary, maxLines = 1, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
    }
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

/** A row of the server's colours under its [title]; [chosen] wears a ring. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Swatches(title: String, colours: List<String>, chosen: String?, tag: (Int) -> String, onPick: (Int) -> Unit) {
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
                    Box(Modifier.size(EntityIconPickerSpec.swatch).clip(CircleShape).background(swatchColor(hex)))
                } }
            }
        }
    }
}

/** A colour as the server wrote it, `#rrggbb`. */
private fun swatchColor(hex: String): Color =
    hex.removePrefix("#").toLongOrNull(16)?.takeIf { hex.length == 7 }?.let { Color(0xFF000000 or it) } ?: Color.Transparent
