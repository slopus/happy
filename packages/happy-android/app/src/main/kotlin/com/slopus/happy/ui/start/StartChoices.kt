package com.slopus.happy.ui.start

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object StartChoiceTags {
    const val PITCH = "start.pitch"
    const val GET_STARTED = "start.getStarted"
    const val CHOICES = "start.choices"
    const val BACK = "start.choices.back"
    const val DESKTOP = "start.choices.desktop"
    const val CLOUD = "start.choices.cloud"
}

/** The choices' two cards (iOS's): together half the window, never shorter than [cardMin] each. */
internal object StartChoiceSpec {
    val cardMin = 112.dp
    val cardGap = 16.dp
    const val CARDS_SHARE = 0.5f
    val radius = 24.dp
    val padding = 20.dp
    val iconCircle = 52.dp
    val icon = 24.dp
    /** Happy Cloud's mark is wide and drawn on a square: this square shows it as large as a glyph. */
    val cloud = 36.dp
    val iconGap = 16.dp
    val title = happyTextStyle(fontSize = 18, lineHeight = 24, weight = FontWeight.SemiBold)
    val subtitle = happyTextStyle(fontSize = 15, lineHeight = 20)
    const val LIGHT_FILL = 0.72f
    const val DARK_FILL = 0.08f
    const val LIGHT_EDGE = 0.6f
    const val DARK_EDGE = 0.14f
    const val PRESSED = 0.92f
}

/**
 * First launch's welcome: the first screen's slides, as they were
 * ([StartGallery] over [StartSlides]: swipe, dots, art, words), and one Get
 * Started where Start was, 24 above the bottom inset, on every slide. ⋮
 * ([StartMore]) keeps the other ways in.
 */
@Composable
fun PitchScreen(
    onGetStarted: () -> Unit,
    customServerLabel: String? = null,
    onEnterLink: (() -> Unit)? = null,
    onRestore: (() -> Unit)? = null,
    onServer: (() -> Unit)? = null,
) {
    StartFrame(
        tag = StartChoiceTags.PITCH,
        leading = null,
        customServerLabel = customServerLabel,
        onEnterLink = onEnterLink,
        onRestore = onRestore,
        onServer = onServer,
    ) { tint, art, viewport ->
        Spacer(Modifier.weight(1f))
        StartGallery(
            textColor = tint,
            secondaryColor = tint.copy(alpha = StartSpec.SECONDARY_ALPHA),
            dotColor = if (HappyTheme.colors.dark) StartSpec.darkDot else StartSpec.lightDot,
            art = art,
            compact = viewport < StartGallerySpec.compactHeight,
            slides = StartSlides,
        )
        Spacer(Modifier.weight(1f))
        Spacer(Modifier.height(StartGallerySpec.margin))
        // A pill of Start's old size, not the full width.
        Column(Modifier.widthIn(min = StartSpec.connectMinWidth).width(IntrinsicSize.Max)) {
            RoundButton(
                title = stringResource(R.string.start_get_started),
                onClick = onGetStarted,
                modifier = Modifier.testTag(StartChoiceTags.GET_STARTED),
            )
        }
    }
}

/**
 * "How would you like to start?": two cards, together half the window.
 * I already have the desktop app opens Happy's scanner ([onScan]), which
 * reads every code, a computer's sign-in request, its Settings' and a
 * local pairing alike; Set up Happy Cloud on mobile opens Happy Cloud's
 * sign-in ([onCloud]), absent in a build without it. Back to the pitch on
 * first launch ([onBack]), ✕ from Add account ([onClose]).
 */
@Composable
fun StartChoicesScreen(
    onScan: () -> Unit,
    onCloud: (() -> Unit)?,
    scanning: Boolean = false,
    onBack: (() -> Unit)? = null,
    onClose: (() -> Unit)? = null,
    customServerLabel: String? = null,
    onEnterLink: (() -> Unit)? = null,
    onRestore: (() -> Unit)? = null,
    onServer: (() -> Unit)? = null,
) {
    StartFrame(
        tag = StartChoiceTags.CHOICES,
        leading = when {
            onClose != null -> Triple(Ionicon.Close, stringResource(R.string.start_close), onClose)
            onBack != null -> Triple(Ionicon.ArrowBack, stringResource(R.string.common_back), onBack)
            else -> null
        },
        customServerLabel = customServerLabel,
        onEnterLink = onEnterLink,
        onRestore = onRestore,
        onServer = onServer,
    ) { tint, _, viewport ->
        // The title where the scanner, the next screen, has its words; the cards centred under it, as its frame is.
        Text(
            stringResource(R.string.start_choice_title),
            style = StartGallerySpec.title.copy(lineBreak = LineBreak.Heading),
            color = tint,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().padding(horizontal = StartGallerySpec.sidePadding).semantics { heading() },
        )
        Spacer(Modifier.weight(1f))
        Spacer(Modifier.height(StartGallerySpec.margin))
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            // The window's half less the gap: each card at least its least.
            val share = (viewport * StartChoiceSpec.CARDS_SHARE - StartChoiceSpec.cardGap) / 2
            val card = Modifier.heightIn(min = maxOf(StartChoiceSpec.cardMin, share))
            Column(
                Modifier.fillMaxWidth().padding(horizontal = StartGallerySpec.sidePadding).widthIn(max = StartGallerySpec.columnMaxWidth).align(Alignment.Center),
                verticalArrangement = Arrangement.spacedBy(StartChoiceSpec.cardGap),
            ) {
                ChoiceCard(
                    { Icon(icon = Ionicon.QrCodeOutline, size = StartChoiceSpec.icon, color = it) },
                    stringResource(R.string.start_choice_desktop_title),
                    stringResource(R.string.start_choice_desktop_body),
                    tint, enabled = !scanning, onClick = onScan,
                    modifier = card.testTag(StartChoiceTags.DESKTOP),
                )
                if (onCloud != null) {
                    ChoiceCard(
                        { CloudMark(it, Modifier.size(StartChoiceSpec.cloud)) },
                        stringResource(R.string.start_choice_cloud_title),
                        stringResource(R.string.start_choice_cloud_body),
                        tint, enabled = !scanning, onClick = onCloud,
                        modifier = card.testTag(StartChoiceTags.CLOUD),
                    )
                }
            }
        }
        // As much under the cards as over them.
        Spacer(Modifier.weight(1f))
    }
}

/** Happy Cloud's mark, the cloud with Happy's H cut out of it, flat in [tint]. */
@Composable
internal fun CloudMark(tint: Color, modifier: Modifier = Modifier) {
    Image(painterResource(R.drawable.cloud_mark), contentDescription = null, colorFilter = ColorFilter.tint(tint), modifier = modifier)
}

/**
 * The first screens' frame (the first screen's): the Grain Gradient behind
 * the bars, a top row with [leading] at the start and ⋮ at the end, and a
 * column that scrolls if it outgrows the window, 24 kept above the bottom
 * inset under its lowest part.
 */
@Composable
private fun StartFrame(
    tag: String,
    leading: Triple<Ionicon, String, () -> Unit>?,
    customServerLabel: String?,
    onEnterLink: (() -> Unit)?,
    onRestore: (() -> Unit)?,
    onServer: (() -> Unit)?,
    content: @Composable ColumnScope.(tint: Color, art: Dp, viewport: Dp) -> Unit,
) {
    val dark = HappyTheme.colors.dark
    val tint = if (dark) StartSpec.darkText else StartSpec.lightText
    Box(Modifier.fillMaxSize().testTag(tag)) {
        GrainGradient(palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
        BoxWithConstraints(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout))) {
            val art = StartGallerySpec.artFor(maxWidth, maxHeight)
            val viewport = maxHeight
            Column(
                Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxHeight).padding(bottom = StartSpec.bottomPadding),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Spacer(Modifier.height(StartSpec.controlsPadding + StartSpec.control))
                Spacer(Modifier.height(StartGallerySpec.margin))
                content(tint, art, viewport)
            }
            Row(Modifier.fillMaxWidth().padding(StartSpec.controlsPadding)) {
                if (leading != null) {
                    val (icon, label, onClick) = leading
                    StartControl(icon, label, tint, onClick, Modifier.testTag(if (icon == Ionicon.Close) StartTags.CLOSE else StartChoiceTags.BACK))
                }
                Spacer(Modifier.weight(1f))
                StartMore(
                    tint = tint,
                    modifier = Modifier.testTag(StartTags.MORE),
                    customServerLabel = customServerLabel,
                    onEnterLink = onEnterLink,
                    onRestore = onRestore,
                    onServer = onServer,
                )
            }
        }
    }
}

/** One way in: its [art] in a circle, the title over a line, a chevron; the whole card one button. */
@Composable
private fun ChoiceCard(art: @Composable (Color) -> Unit, title: String, body: String, tint: Color, enabled: Boolean, onClick: () -> Unit, modifier: Modifier) {
    val spec = StartChoiceSpec
    val dark = HappyTheme.colors.dark
    val shape = RoundedCornerShape(spec.radius)
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val secondary = tint.copy(alpha = StartSpec.SECONDARY_ALPHA)
    Row(
        modifier
            .fillMaxWidth()
            .alpha(if (pressed) spec.PRESSED else 1f)
            .clip(shape)
            .background(Color.White.copy(alpha = if (dark) spec.DARK_FILL else spec.LIGHT_FILL))
            .border(1.dp, Color.White.copy(alpha = if (dark) spec.DARK_EDGE else spec.LIGHT_EDGE), shape)
            .clickable(interactionSource = interaction, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(spec.padding),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(spec.iconCircle).clip(CircleShape).background(tint.copy(alpha = 0.08f)), contentAlignment = Alignment.Center) {
            art(tint)
        }
        Spacer(Modifier.width(spec.iconGap))
        Column(Modifier.weight(1f)) {
            Text(title, style = spec.title, color = tint)
            Spacer(Modifier.height(2.dp))
            Text(body, style = spec.subtitle, color = secondary)
        }
        Spacer(Modifier.width(12.dp))
        Icon(icon = Ionicon.ChevronForward, size = 20.dp, color = secondary)
    }
}
