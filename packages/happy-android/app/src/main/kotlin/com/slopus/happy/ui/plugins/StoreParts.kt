package com.slopus.happy.ui.plugins

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.plugins.PluginImage
import com.slopus.happy.plugins.PluginInstall
import com.slopus.happy.plugins.StoreAsset
import com.slopus.happy.ui.components.GlyphIcon
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.IoniconsFamily
import com.slopus.happy.ui.components.GlyphNames
import com.slopus.happy.ui.connection.AgentPicture
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sign
import kotlin.math.sin

/**
 * The plugin store's sizes (Steve's store, phone; Google Play's proportions):
 * a flat page on the surface, 16 margins, squircle icons with no outline.
 */
object StoreSpec {
    val margin = 16.dp

    // The listing.
    val searchHeight = 48.dp
    val searchTop = 8.dp
    val searchGlyph = 20.dp
    val search = happyTextStyle(fontSize = 16, lineHeight = 22)
    val chipHeight = 32.dp
    val chipPadding = 14.dp
    val chipGap = 8.dp
    val chipsTop = 12.dp
    val chip = happyTextStyle(fontSize = 14, lineHeight = 20, weight = FontWeight.Medium)
    val featuredWidth = 300.dp
    val featuredHeight = 168.dp
    val featuredRadius = 20.dp
    val featuredGap = 12.dp
    val featuredIcon = 40.dp
    val eyebrow = happyTextStyle(fontSize = 12, lineHeight = 16, letterSpacing = 0.8f, weight = FontWeight.SemiBold)
    val headline = happyTextStyle(fontSize = 20, lineHeight = 26, weight = FontWeight.SemiBold)
    val shelfTop = 24.dp
    val shelfTitle = happyTextStyle(fontSize = 20, lineHeight = 26, weight = FontWeight.SemiBold)
    val rowHeight = 80.dp
    val rowIcon = 56.dp
    val rowGap = 16.dp
    val rowName = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.Medium)
    val rowTagline = happyTextStyle(fontSize = 14, lineHeight = 20)
    val pillHeight = 32.dp
    val pillMinWidth = 76.dp
    val pillPadding = 16.dp
    val pillGap = 12.dp
    val pill = happyTextStyle(fontSize = 14, lineHeight = 20, weight = FontWeight.SemiBold)

    // The plugin's page.
    val heroIcon = 80.dp
    val heroTop = 8.dp
    val heroName = happyTextStyle(fontSize = 22, lineHeight = 28, weight = FontWeight.SemiBold)
    val heroTagline = happyTextStyle(fontSize = 14, lineHeight = 20)
    val heroMaker = happyTextStyle(fontSize = 14, lineHeight = 20, weight = FontWeight.Medium)
    val factsTop = 20.dp
    val factHeight = 64.dp
    val factPadding = 16.dp
    val factValue = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.SemiBold)
    val factLabel = happyTextStyle(fontSize = 12, lineHeight = 16)
    val factDivider = 24.dp
    val buttonTop = 16.dp
    val buttonHeight = 48.dp
    val button = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.SemiBold)
    val note = happyTextStyle(fontSize = 13, lineHeight = 18)
    val bannerTop = 16.dp
    val bannerRadius = 16.dp
    val bannerText = happyTextStyle(fontSize = 14, lineHeight = 20)
    val sectionTop = 32.dp
    val sectionGap = 12.dp
    val previewHeight = 296.dp
    val previewGap = 8.dp
    val previewRadius = 12.dp
    val cardRadius = 20.dp
    val groupTile = 40.dp
    val groupTileRadius = 12.dp
    val groupTitle = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.Medium)
    val groupBody = happyTextStyle(fontSize = 14, lineHeight = 20)
    val groupCount = happyTextStyle(fontSize = 13, lineHeight = 18)
    val toolChipHeight = 28.dp
    val toolChip = happyTextStyle(fontSize = 13, lineHeight = 18)
    val infoRow = 48.dp
    val info = happyTextStyle(fontSize = 14, lineHeight = 20)
}

/**
 * An app icon's continuous corners: a superellipse, |x|ⁿ + |y|ⁿ = 1 with
 * n = 5, close to iOS's and One UI's squircle. Plugins wear it with no
 * outline (Steve).
 */
@Immutable
object Squircle : Shape {
    private const val EXPONENT = 5.0
    private const val STEPS = 96

    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline {
        val path = Path()
        val a = size.width / 2f
        val b = size.height / 2f
        for (step in 0..STEPS) {
            val t = 2 * Math.PI * step / STEPS
            val c = cos(t)
            val s = sin(t)
            val x = a + a * (abs(c).pow(2 / EXPONENT) * sign(c)).toFloat()
            val y = b + b * (abs(s).pow(2 / EXPONENT) * sign(s)).toFloat()
            if (step == 0) path.moveTo(x, y) else path.lineTo(x, y)
        }
        path.close()
        return Outline.Generic(path)
    }
}

/**
 * A plugin's icon: its own picture in a [Squircle] over its ThumbHash, at
 * full strength as soon as it is read; the puzzle glyph on the orange tile
 * where it has none.
 */
@Composable
fun PluginIcon(image: PluginImage?, size: Dp, modifier: Modifier = Modifier) {
    if (image != null) {
        Box(modifier) { AgentPicture(image.path, image.thumbhash, Modifier.size(size), Squircle, fades = false) }
    } else {
        val dark = HappyTheme.colors.dark
        Box(modifier.size(size).clip(Squircle).background(RowTile.Orange.fill(dark)), contentAlignment = Alignment.Center) {
            Icon(Ionicon.ExtensionPuzzleOutline, size * 0.5f, RowTile.Orange.ink(dark))
        }
    }
}

/** A store picture at [width] × [height]: a preview, a featured image, a guide's figure or a video's poster. */
@Composable
fun StorePicture(asset: StoreAsset, modifier: Modifier, radius: Dp) {
    val still = asset.poster ?: asset
    AgentPicture(still.image.path, still.image.thumbhash, modifier, RoundedCornerShape(radius), fades = false)
}

/** An Ionicons name from the wire, drawn as desktop does; anything unknown is the puzzle. */
@Composable
fun NamedGlyph(name: String, size: Dp, color: Color) {
    val codepoint = GlyphNames.ionicon(name.removePrefix("ionicons:")) ?: Ionicon.ExtensionPuzzleOutline.codepoint
    GlyphIcon(codepoint, IoniconsFamily, size, color)
}

/** What a row's or a page's one button says and how it looks. */
enum class StoreAction { Install, Configure, Open }

fun PluginInstall.State.action(): StoreAction = when (this) {
    PluginInstall.State.NotInstalled -> StoreAction.Install
    PluginInstall.State.NeedsSetup -> StoreAction.Configure
    PluginInstall.State.Ready -> StoreAction.Open
}

@Composable
fun StoreAction.label(): String = stringResource(
    when (this) {
        StoreAction.Install -> R.string.plugins_install
        StoreAction.Configure -> R.string.plugins_configure
        StoreAction.Open -> R.string.plugins_open
    },
)

/** Configure's warm tint and its ink (AA on the tint), the setup banner's too. */
@Immutable
data class AttentionColors(val fill: Color, val ink: Color)

@Composable
fun attentionColors(): AttentionColors =
    if (HappyTheme.colors.dark) AttentionColors(Color(0x33FF9F0A), Color(0xFFFFB340)) else AttentionColors(Color(0xFFFFF1DF), Color(0xFFA14F00))

/**
 * A row's one button, Play's pill: 32 high, at least 76 wide, 16 a side,
 * 14 semibold. Install and Open on the raised grey, Configure in the
 * attention tint. While [loading] the label keeps its room under a spinner.
 */
@Composable
fun StorePill(action: StoreAction, onClick: () -> Unit, modifier: Modifier = Modifier, loading: Boolean = false, enabled: Boolean = true) {
    val colors = HappyTheme.colors
    val attention = attentionColors()
    val (fill, ink) = when (action) {
        StoreAction.Configure -> attention.fill to attention.ink
        else -> colors.surfaceHighest to colors.text
    }
    Box(
        modifier
            .heightIn(min = StoreSpec.pillHeight)
            .widthIn(min = StoreSpec.pillMinWidth)
            .clip(RoundedCornerShape(50))
            .background(fill)
            .clickable(enabled = enabled && !loading, role = Role.Button, onClick = onClick)
            .padding(horizontal = StoreSpec.pillPadding),
        contentAlignment = Alignment.Center,
    ) {
        Text(action.label(), style = StoreSpec.pill, color = ink, maxLines = 1, modifier = Modifier.alpha(if (loading) 0f else 1f))
        if (loading) CircularProgressIndicator(Modifier.size(16.dp), color = ink, strokeWidth = 2.dp)
    }
}

/**
 * The page's main button: full width, 48 high, a pill in the button
 * colours (Configure in the attention tint); [quiet] is a grey one, for
 * Uninstall.
 */
@Composable
fun StoreButton(title: String, onClick: () -> Unit, modifier: Modifier = Modifier, attention: Boolean = false, quiet: Boolean = false, loading: Boolean = false, enabled: Boolean = true) {
    val colors = HappyTheme.colors
    val warm = attentionColors()
    val (fill, ink) = when {
        attention -> warm.fill to warm.ink
        quiet -> colors.surfaceHighest to colors.text
        colors.dark -> Color.White to Color.Black
        else -> colors.button.primaryBackground to colors.button.primaryTint
    }
    Box(
        modifier
            .heightIn(min = StoreSpec.buttonHeight)
            .clip(RoundedCornerShape(50))
            .background(fill)
            .alpha(if (enabled) 1f else 0.5f)
            .clickable(enabled = enabled && !loading, role = Role.Button, onClick = onClick)
            .padding(horizontal = 24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(title, style = StoreSpec.button, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.alpha(if (loading) 0f else 1f))
        if (loading) CircularProgressIndicator(Modifier.size(20.dp), color = ink, strokeWidth = 2.dp)
    }
}

/** A row of the listing: 56 icon, 16, name over tagline, 12, the pill; at least 80 high. */
@Composable
fun StoreRow(
    name: String,
    line: @Composable () -> Unit,
    image: PluginImage?,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
    pill: @Composable () -> Unit,
) {
    Row(
        modifier
            .heightIn(min = StoreSpec.rowHeight)
            .clickable(onClick = onOpen)
            .padding(horizontal = StoreSpec.margin, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PluginIcon(image, StoreSpec.rowIcon)
        Spacer(Modifier.width(StoreSpec.rowGap))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(name, style = StoreSpec.rowName, color = HappyTheme.colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            line()
        }
        Spacer(Modifier.width(StoreSpec.pillGap))
        pill()
    }
}

/** A row's second line: the tagline, two lines at most. */
@Composable
fun Tagline(text: String) {
    Text(text, style = StoreSpec.rowTagline, color = HappyTheme.colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
}

/** An installed row's second line: a dot in its state's colour, then the state. */
@Composable
fun StatusLine(text: String, color: Color, dot: Color) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).clip(RoundedCornerShape(50)).background(dot))
        Spacer(Modifier.width(6.dp))
        Text(text, style = StoreSpec.rowTagline, color = color, maxLines = 1)
    }
}

/** A section's title on the page or a shelf's on the listing: 20/26 semibold on the keyline. */
@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, trailing: @Composable () -> Unit = {}) {
    Row(modifier.padding(horizontal = StoreSpec.margin), verticalAlignment = Alignment.CenterVertically) {
        Text(text, style = StoreSpec.shelfTitle, color = HappyTheme.colors.text, modifier = Modifier.weight(1f))
        trailing()
    }
}
