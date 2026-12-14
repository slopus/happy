package com.slopus.happy.ui.start

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.theme.happyTextStyle

object DesktopMiniatureTags {
    const val TOGGLE = "desktopMiniature.toggle"
    const val BUTTON = "desktopMiniature.button"
}

/**
 * Happy Desktop's welcome, small (desktop's dark first screen: its toggle
 * and its buttons, as the onboarding mockup draws them). Fixed colours,
 * since it stands for the computer's screen, not this phone's theme.
 */
object DesktopMiniatureSpec {
    /** Under the steps, and from the miniature to the note under it. */
    val gap = 16.dp
    val noteGap = 12.dp
    val width = 248.dp
    val radius = 12.dp
    val padding = 10.dp
    val inner = 8.dp
    val dot = 5.dp
    val toggleHeight = 26.dp
    val buttonHeight = 30.dp
    val mark = 15.dp
    val ground = Color(0xFF0C0C17)
    val glow = Color(0xFF433890)
    val line = Color(0xFF24243F)
    val caption = Color(0xFFD1D1E8)
    val dots = Color(0xA6D1D1E8)
    val track = Color(0x0EFFFFFF)
    val trackLine = Color(0x30FFFFFF)
    val thumb = Color(0xFFFFFFFF)
    val thumbText = Color(0xFF121217)
    val offText = Color(0xCCFFFFFF)
    /** Self host on this computer: desktop's white primary. */
    val primary = Color(0xFFFFFFFF)
    val primaryText = Color(0xFF121217)
    /** Resume mobile onboarding: desktop's violet secondary with the Cloud mark. */
    val resume = Color(0x20A29AFF)
    val resumeLine = Color(0x4DB6B4FF)
    val resumeText = Color(0xFFDFDCFF)
    val captionStyle = happyTextStyle(fontSize = 10, lineHeight = 12)
    val label = happyTextStyle(fontSize = 11, lineHeight = 14, weight = FontWeight.SemiBold)
}

/**
 * Happy on the computer, small, dark and still, showing the one button the
 * guide says to click there: under "Desktop preview" (three window dots
 * before it), the Self Hosted / Cloud toggle with Self Hosted chosen over a white "Self host on
 * this computer", or Happy Cloud's mark and "Resume mobile onboarding" on
 * desktop's violet. A picture only: nothing in it can be tapped, and a
 * screen reader hears it as one ("Desktop preview, Self host on this
 * computer").
 */
@Composable
fun DesktopMiniature(guide: DesktopGuide, modifier: Modifier = Modifier) {
    val spec = DesktopMiniatureSpec
    val shape = RoundedCornerShape(spec.radius)
    val preview = stringResource(R.string.start_desktop_preview)
    val action = stringResource(if (guide == DesktopGuide.SelfHosted) R.string.start_desktop_self_host else R.string.start_desktop_resume)
    Column(
        modifier
            .width(spec.width)
            .clip(shape)
            .background(spec.ground)
            // Desktop's violet glow from the top right corner.
            .background(Brush.linearGradient(listOf(spec.glow, Color.Transparent), start = Offset(Float.POSITIVE_INFINITY, 0f), end = Offset(0f, Float.POSITIVE_INFINITY)))
            .border(1.dp, spec.line, shape)
            .clearAndSetSemantics { contentDescription = "$preview, $action" }
            .padding(spec.padding),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(spec.inner),
    ) {
        Box(Modifier.fillMaxWidth()) {
            Row(Modifier.align(Alignment.CenterStart), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                repeat(3) { Box(Modifier.size(spec.dot).clip(CircleShape).background(spec.dots)) }
            }
            Text(preview, style = spec.captionStyle, color = spec.caption, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp))
        }
        if (guide == DesktopGuide.SelfHosted) MiniToggle(Modifier.testTag(DesktopMiniatureTags.TOGGLE))
        val pill = RoundedCornerShape(percent = 50)
        val selfHosted = guide == DesktopGuide.SelfHosted
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = spec.buttonHeight)
                .clip(pill)
                .background(if (selfHosted) spec.primary else spec.resume)
                .then(if (selfHosted) Modifier else Modifier.border(1.dp, spec.resumeLine, pill))
                .padding(horizontal = 8.dp)
                .testTag(DesktopMiniatureTags.BUTTON),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
        ) {
            if (!selfHosted) {
                Image(
                    painterResource(R.drawable.cloud_mark),
                    contentDescription = null,
                    colorFilter = ColorFilter.tint(spec.resumeText),
                    modifier = Modifier.size(spec.mark),
                )
            }
            Text(action, style = spec.label, color = if (selfHosted) spec.primaryText else spec.resumeText, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** Desktop's Self Hosted / Cloud toggle, small, with Self Hosted chosen. */
@Composable
private fun MiniToggle(modifier: Modifier = Modifier) {
    val spec = DesktopMiniatureSpec
    val pill = RoundedCornerShape(percent = 50)
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = spec.toggleHeight)
            .clip(pill)
            .background(spec.track)
            .border(1.dp, spec.trackLine, pill)
            .padding(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.weight(1f).heightIn(min = spec.toggleHeight - 4.dp).clip(pill).background(spec.thumb), contentAlignment = Alignment.Center) {
            Text(stringResource(R.string.start_toggle_self_hosted), style = spec.label, color = spec.thumbText, maxLines = 1)
        }
        Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
            Text(stringResource(R.string.start_toggle_cloud), style = spec.label, color = spec.offText, maxLines = 1)
        }
    }
}
