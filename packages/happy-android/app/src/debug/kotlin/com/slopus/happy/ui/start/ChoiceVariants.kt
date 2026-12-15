package com.slopus.happy.ui.start

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

private const val QR_DX = 11.6f
private const val QR_DY = 11.3f
private const val CLOUD_DX = -9f
private const val CLOUD_DY = 10.2f
private const val ARROW_DY = 0f
private const val CHEVRON_DX = 7.7f

/** TEMPORARY review harness (never committed): other looks for the choices' two buttons. */
@Composable
fun ChoiceVariant(n: Int) {
    if (n == 1) return StartChoicesScreen(onScan = {}, onCloud = {}, onBack = {})
    // 8-13: round 3, Happy Cloud pitched; the title up at the scanner's offset.
    cloudTitle = if (n >= 12) "Get started with Happy Cloud" else if (n >= 8) "Continue with Happy Cloud on this phone" else null
    cloudBody = when (n) { 8, 10 -> "Get more done with always-on cloud agents."; 9, 11 -> "Always-on agents."; 12, 13 -> "Get more done with always-on cloud agents. Invite others to collaborate and more."; 14, 15, 16, 17, 18, 19, 20 -> "Get more done with always-on agents and invite people to collaborate."; else -> null }
    // Round 4: the title right over the top card, the group centred; no Back.
    val high = n == 7
    val dark = HappyTheme.colors.dark
    val tint = if (dark) StartSpec.darkText else StartSpec.lightText
    Box(Modifier.fillMaxSize()) {
        GrainGradient(palette = if (dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
        BoxWithConstraints(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout))) {
            val viewport = maxHeight
            Column(Modifier.fillMaxSize().padding(bottom = StartSpec.bottomPadding), horizontalAlignment = Alignment.CenterHorizontally) {
                // 7: the title at the scanner's header offset, the cards centred under it.
                if (high) Spacer(Modifier.height(StartSpec.controlsPadding + StartSpec.control + 16.dp)) else Spacer(Modifier.weight(1f))
                Text(
                    stringResource(R.string.start_choice_title),
                    style = StartGallerySpec.title.copy(lineBreak = LineBreak.Heading),
                    color = tint, textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = StartGallerySpec.sidePadding),
                )
                if (high) Spacer(Modifier.weight(1f)) else Spacer(Modifier.height(if (n == 6 || n >= 8) 32.dp else 52.dp))
                Column(
                    Modifier.fillMaxWidth().padding(horizontal = StartGallerySpec.sidePadding).widthIn(max = StartGallerySpec.columnMaxWidth),
                    verticalArrangement = Arrangement.spacedBy(StartChoiceSpec.cardGap),
                ) {
                    val share = (viewport * StartChoiceSpec.CARDS_SHARE - StartChoiceSpec.cardGap) / 2
                    when (n) {
                        2 -> { HeroTile(true, tint, share); HeroTile(false, tint, share) }
                        3 -> { RowCard(true, tint, share, filled = true); RowCard(false, tint, share, filled = false) }
                        4 -> { CornerCard(true, tint, share); CornerCard(false, tint, share) }
                        5 -> Row(Modifier.height(viewport * 0.36f), horizontalArrangement = Arrangement.spacedBy(StartChoiceSpec.cardGap)) {
                            SideTile(true, tint, Modifier.weight(1f)); SideTile(false, tint, Modifier.weight(1f))
                        }
                        6 -> { PillChoice(true, tint); PillChoice(false, tint) }
                        7 -> { RowCard(true, tint, share, filled = false); RowCard(false, tint, share, filled = false) }
                        8, 9 -> { CornerCard(true, tint, share, aligned = true); CornerCard(false, tint, share, aligned = true) }
                        12, 13 -> { CornerCard(true, tint, share, aligned = true, arrow = n == 12, wideTitle = true); CornerCard(false, tint, share, aligned = true, arrow = n == 12, wideTitle = true) }
                        14, 15, 16, 17, 18, 19, 20 -> { CompactCard(true, tint, n - 14); CompactCard(false, tint, n - 14) }
                        10, 11 -> { HeroTile(true, tint, share); HeroTile(false, tint, share) }
                    }
                }
                // Balanced: as much under the cards as over the title (2-5), or under the cards as between (7).
                if (n != 6) Spacer(Modifier.weight(1f))
            }
            Row(Modifier.fillMaxWidth().padding(StartSpec.controlsPadding)) {
                if (n < 8) StartControl(Ionicon.ArrowBack, "Back", tint, {})
                Spacer(Modifier.weight(1f))
                StartMore(tint = tint)
            }
        }
    }
}

private fun Modifier.glass(dark: Boolean, shape: RoundedCornerShape = RoundedCornerShape(StartChoiceSpec.radius)) = this
    .clip(shape)
    .background(Color.White.copy(alpha = if (dark) StartChoiceSpec.DARK_FILL else StartChoiceSpec.LIGHT_FILL))
    .border(1.dp, Color.White.copy(alpha = if (dark) StartChoiceSpec.DARK_EDGE else StartChoiceSpec.LIGHT_EDGE), shape)

private var cloudTitle: String? = null
private var cloudBody: String? = null
@Composable private fun title(desktop: Boolean) = if (desktop) stringResource(R.string.start_choice_desktop_title) else cloudTitle ?: stringResource(R.string.start_choice_cloud_title)
@Composable private fun body(desktop: Boolean) = if (desktop) stringResource(R.string.start_choice_desktop_body) else cloudBody ?: stringResource(R.string.start_choice_cloud_body)

@Composable
private fun Art(desktop: Boolean, tint: Color, side: Dp, metal: Boolean = false) {
    Box(Modifier.size(side), contentAlignment = Alignment.Center) {
        when {
            desktop -> Icon(icon = Ionicon.QrCodeOutline, size = side * 0.85f, color = tint)
            metal -> LiquidMetalMark(Modifier.wrapContentSize(unbounded = true).requiredSize(side * 1.3f), fallbackColor = tint)
            else -> CloudMark(tint, Modifier.size(side))
        }
    }
}

/** 2: art on top, words centred under it, no chevron. */
@Composable
private fun HeroTile(desktop: Boolean, tint: Color, height: Dp) {
    Column(
        Modifier.fillMaxWidth().heightIn(min = height).glass(HappyTheme.colors.dark).padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
    ) {
        Art(desktop, tint, 64.dp, metal = true)
        Spacer(Modifier.height(16.dp))
        Text(title(desktop), style = StartChoiceSpec.title, color = tint, textAlign = TextAlign.Center)
        Spacer(Modifier.height(4.dp))
        Text(body(desktop), style = StartChoiceSpec.subtitle, color = tint.copy(alpha = StartSpec.SECONDARY_ALPHA), textAlign = TextAlign.Center)
    }
}

/** 3: the current row, the first filled as the main way. */
@Composable
private fun RowCard(desktop: Boolean, tint: Color, height: Dp, filled: Boolean) {
    val ink = if (filled) (if (HappyTheme.colors.dark) Color.Black else Color.White) else tint
    val shape = RoundedCornerShape(StartChoiceSpec.radius)
    Row(
        Modifier.fillMaxWidth().heightIn(min = height).then(if (filled) Modifier.clip(shape).background(tint) else Modifier.glass(HappyTheme.colors.dark)).padding(20.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(52.dp).clip(CircleShape).background(ink.copy(alpha = 0.12f)), contentAlignment = Alignment.Center) {
            Art(desktop, ink, if (desktop) 28.dp else 32.dp)
        }
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f)) {
            Text(title(desktop), style = StartChoiceSpec.title, color = ink)
            Spacer(Modifier.height(2.dp))
            Text(body(desktop), style = StartChoiceSpec.subtitle, color = ink.copy(alpha = 0.75f))
        }
        Spacer(Modifier.width(12.dp))
        Icon(icon = Ionicon.ChevronForward, size = 20.dp, color = ink.copy(alpha = 0.75f))
    }
}

/** 4: big words at the top, big art in the corner, an arrow at the start. */
@Composable
private fun CornerCard(desktop: Boolean, tint: Color, height: Dp, aligned: Boolean = false, centred: Boolean = false, arrow: Boolean = true, wideTitle: Boolean = false) {
    Box(Modifier.fillMaxWidth().height(maxOf(height, 160.dp)).glass(HappyTheme.colors.dark).padding(20.dp)) {
        // wideTitle: the title the card's width, over the art; the line under it kept clear of the art.
        Column(Modifier.fillMaxWidth(if (wideTitle) 1f else 0.78f)) {
            Text(title(desktop), style = happyTextStyle(fontSize = 22, lineHeight = 27, weight = FontWeight.SemiBold), color = tint)
            Spacer(Modifier.height(6.dp))
            Text(body(desktop), style = StartChoiceSpec.subtitle, color = tint.copy(alpha = StartSpec.SECONDARY_ALPHA), modifier = Modifier.fillMaxWidth(if (wideTitle) 0.78f else 1f))
        }
        // aligned: the art's ink as far from the end and the bottom as the arrow is from the start and the bottom.
        val nudge = if (!aligned) Modifier else if (desktop) Modifier.offset(QR_DX.dp, QR_DY.dp) else Modifier.offset(CLOUD_DX.dp, CLOUD_DY.dp)
        Box(Modifier.align(Alignment.BottomEnd).then(nudge)) { Art(desktop, tint, if (aligned && !desktop) 80.dp else 88.dp, metal = true) }
        if (arrow) Box(Modifier.align(Alignment.BottomStart).offset(y = if (centred) ARROW_DY.dp else 0.dp).size(44.dp).clip(CircleShape).background(tint), contentAlignment = Alignment.Center) {
            Icon(icon = Ionicon.ChevronForward, size = 22.dp, color = if (HappyTheme.colors.dark) Color.Black else Color.White)
        }
    }
}

/** 5: two tall tiles side by side. */
@Composable
private fun SideTile(desktop: Boolean, tint: Color, modifier: Modifier) {
    Column(modifier.fillMaxHeight().glass(HappyTheme.colors.dark).padding(18.dp), verticalArrangement = Arrangement.SpaceBetween) {
        Art(desktop, tint, 64.dp, metal = true)
        Column {
            Text(title(desktop), style = StartChoiceSpec.title, color = tint)
            Spacer(Modifier.height(6.dp))
            Text(body(desktop), style = StartChoiceSpec.subtitle, color = tint.copy(alpha = StartSpec.SECONDARY_ALPHA))
        }
    }
}

/** 6: compact, two tall pills with a line under each; the first filled. */
@Composable
private fun PillChoice(desktop: Boolean, tint: Color) {
    val filled = desktop
    val ink = if (filled) (if (HappyTheme.colors.dark) Color.Black else Color.White) else tint
    val shape = RoundedCornerShape(percent = 50)
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Row(
            Modifier.fillMaxWidth().height(64.dp).then(if (filled) Modifier.clip(shape).background(tint) else Modifier.glass(HappyTheme.colors.dark, shape)).padding(horizontal = 22.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Center,
        ) {
            Art(desktop, ink, if (desktop) 24.dp else 30.dp)
            Spacer(Modifier.width(12.dp))
            Text(title(desktop), style = StartChoiceSpec.title, color = ink, maxLines = 1)
        }
        Spacer(Modifier.height(8.dp))
        Text(body(desktop), style = StartChoiceSpec.subtitle, color = tint.copy(alpha = StartSpec.SECONDARY_ALPHA), textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
    }
}

/** Round 6: shorter cards, one-line titles, the QR's centre under the H's. mode 0: no arrow; 1: arrow at the bottom start; 2: art leading, arrow trailing. */
@Composable
private fun CompactCard(desktop: Boolean, tint: Color, mode: Int) {
    val dark = HappyTheme.colors.dark
    val secondary = tint.copy(alpha = StartSpec.SECONDARY_ALPHA)
    val titleStyle = happyTextStyle(fontSize = 22, lineHeight = 27, weight = FontWeight.SemiBold)
    val arrow: @Composable (Modifier) -> Unit = { m ->
        Box(m.size(40.dp).clip(CircleShape).background(tint), contentAlignment = Alignment.Center) {
            Icon(icon = Ionicon.ChevronForward, size = 20.dp, color = if (dark) Color.Black else Color.White)
        }
    }
    if (mode == 2) {
        Column(Modifier.fillMaxWidth().glass(dark).padding(20.dp)) {
            Text(title(desktop), style = titleStyle, color = tint, maxLines = 1)
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.width(70.dp).height(60.dp), contentAlignment = Alignment.Center) { Art(desktop, tint, if (desktop) 64.dp else 56.dp, metal = true) }
                Spacer(Modifier.width(14.dp))
                Text(body(desktop), style = StartChoiceSpec.subtitle, color = secondary, modifier = Modifier.weight(1f))
                Spacer(Modifier.width(8.dp))
                arrow(Modifier)
            }
        }
        return
    }
    if (mode >= 4) {
        // Swapped: the words above, the art at the bottom start, the arrow at the bottom end.
        Box(Modifier.fillMaxWidth().height(182.dp).glass(dark).padding(20.dp)) {
            Column(Modifier.fillMaxWidth()) {
                Text(title(desktop), style = titleStyle, color = tint, maxLines = 1)
                Spacer(Modifier.height(6.dp))
                Text(body(desktop), style = StartChoiceSpec.subtitle, color = secondary)
            }
            val nudge = if (desktop) Modifier.offset(3.6.dp, 9.9.dp) else Modifier.offset(7.5.dp, 8.7.dp)
            Box(Modifier.align(Alignment.BottomStart).then(nudge)) { Art(desktop, tint, if (desktop) 76.dp else 68.dp, metal = true) }
            when (mode) {
                // 5: the chevron alone, its ink at the end, level with the art's middle.
                5 -> Box(Modifier.align(Alignment.BottomEnd).offset(CHEVRON_DX.dp, if (desktop) (-7.8).dp else (-9.5).dp).size(40.dp), contentAlignment = Alignment.Center) {
                    Icon(icon = Ionicon.ChevronForward, size = 24.dp, color = secondary)
                }
                // 6: a ring, not a disc.
                6 -> Box(Modifier.align(Alignment.BottomEnd).size(40.dp).border(1.5.dp, tint, CircleShape), contentAlignment = Alignment.Center) {
                    Icon(icon = Ionicon.ChevronForward, size = 20.dp, color = tint)
                }
                else -> arrow(Modifier.align(Alignment.BottomEnd))
            }
        }
        return
    }
    Box(Modifier.fillMaxWidth().height(if (mode == 1 || mode == 3) 182.dp else 148.dp).glass(dark).padding(20.dp)) {
        Column(Modifier.fillMaxWidth()) {
            Text(title(desktop), style = titleStyle, color = tint, maxLines = 1)
            Spacer(Modifier.height(6.dp))
            Text(body(desktop), style = StartChoiceSpec.subtitle, color = secondary, modifier = Modifier.fillMaxWidth(0.64f))
        }
        // The cloud's ink 20 from the end and the bottom; the QR's centre under the cloud's, the H's.
        val nudge = if (desktop) Modifier.offset((QR_DX - 16.8f).dp, QR_DY.dp) else Modifier.offset(CLOUD_DX.dp, CLOUD_DY.dp)
        Box(Modifier.align(Alignment.BottomEnd).then(nudge)) { Art(desktop, tint, if (desktop) 88.dp else 80.dp, metal = true) }
        if (mode == 1) arrow(Modifier.align(Alignment.BottomStart))
    }
}
