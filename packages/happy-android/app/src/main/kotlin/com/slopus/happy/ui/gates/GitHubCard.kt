package com.slopus.happy.ui.gates

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.theme.happyTextStyle

/** The GitHub card's measures and colours, shared with iOS's. */
internal object GitHubCardSpec {
    val radius = 28.dp
    /** The card's ground, dark on either theme: [top] down to [bottom]. */
    val top = Color(0xFF1B2230)
    val bottom = Color(0xFF0D1117)
    /** The doodles: white ink, faint, turned and enlarged so they run past the card's edges. */
    const val ART_ALPHA = 0.22f
    const val ART_ROTATION = -8f
    const val ART_SCALE = 1.1f
    /**
     * How much of the doodles shows along the card's diagonal, from its
     * bottom start corner to its top end corner: nearly none behind the
     * words, all of it in the corner beside the name, where nothing is
     * written. Stops of the diagonal, each with the share of [ART_ALPHA]
     * kept there.
     */
    val artFade = arrayOf(0f to 0.05f, 0.6f to 0.1f, 0.72f to 0.3f, 0.86f to 1f, 1f to 1f)
    val padding = 20.dp
    val picture = 56.dp
    val pictureRadius = 14.dp
    val pictureGap = 14.dp
    val pointsLead = 16.dp
    val pointGap = 10.dp
    val pointIcon = 18.dp
    val pointIconGap = 10.dp
    /** The points' glyphs, and nothing else: the secondary ink on the dark card. */
    const val SECONDARY_ALPHA = 0.66f
    val buttonLead = 20.dp
    /** The button, white on the dark card on either theme, and pressed. */
    val button = Color.White
    val buttonPressed = Color(0xFFD9D9D9)
    /** Connected: the button stays, disabled as every button is, a check [checkGap] before its word. */
    const val DISABLED_ALPHA = 0.5f
    val check = 20.dp
    val checkGap = 6.dp
}

/** What agents can do once GitHub is connected: desktop's three points (CloudOnboardingTools.tsx), its glyphs and words. */
private val GITHUB_POINTS = listOf(
    Ionicon.CodeSlashOutline to R.string.cloud_onboarding_github_point_code,
    Ionicon.GitPullRequestOutline to R.string.cloud_onboarding_github_point_pulls,
    Ionicon.PlayCircleOutline to R.string.cloud_onboarding_github_point_ci,
)

/**
 * GitHub's card on the tools step ([PluginsStep]), desktop's list on a
 * ground of its own, dark on either theme: #1B2230 down to #0D1117 with a
 * [GitHubCardSpec.radius] corner, and behind the words the code doodles,
 * cropped to fill, white at 22%, turned −8° and scaled 1.1, whole in the
 * top end corner and fading out toward the bottom start one, so the words
 * read ([GitHubCardSpec.artFade]).
 * [GitHubCardSpec.padding] on every side. The plugin's picture 56 (radius
 * 14) with its name 20/24 bold white beside it and, under the name, why one
 * would connect it ("Let your agents ship"; the card says Connect once, on its button), 14/19 white at 66%, the two centred on the picture; 16 under, the three points
 * 10 apart, each an 18 glyph in white at 66% and a line 15/20 white; 20
 * under them a white pill as wide as the card and as tall as the step's
 * own (50), "Connect" 17 semibold in #0D1117. Connected, the pill stays as
 * it is, disabled (50%), a 20 check and "Connected" in its place, and
 * nothing moves (Kirill). Only the pill is a button.
 */
@Composable
internal fun GitHubCard(row: PluginRow, inline: Boolean = false, onConnect: () -> Unit) {
    val spec = GitHubCardSpec
    Box(
        Modifier
            .fillMaxWidth()
            .testTag(OnboardingStepTags.GITHUB_CARD)
            .clip(RoundedCornerShape(spec.radius))
            .background(Brush.verticalGradient(listOf(spec.top, spec.bottom))),
    ) {
        // The doodles alone are faded, in a layer of their own: the ground under them stays as it is.
        Box(
            Modifier.matchParentSize().graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen).drawWithContent {
                drawContent()
                drawRect(
                    Brush.linearGradient(
                        *spec.artFade.map { (at, kept) -> at to Color.Black.copy(alpha = kept) }.toTypedArray(),
                        start = Offset(0f, size.height),
                        end = Offset(size.width, 0f),
                    ),
                    blendMode = BlendMode.DstIn,
                )
            },
        ) {
            Image(
                painterResource(R.drawable.onboarding_github_doodles),
                contentDescription = null,
                contentScale = ContentScale.Crop,
                colorFilter = ColorFilter.tint(Color.White),
                modifier = Modifier.fillMaxSize().graphicsLayer {
                    alpha = spec.ART_ALPHA
                    rotationZ = spec.ART_ROTATION
                    scaleX = spec.ART_SCALE
                    scaleY = spec.ART_SCALE
                },
            )
        }
        if (inline) {
            Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                ToolLogo(row.id, row.image, 40.dp, 10.dp)
                Text(row.name, Modifier.weight(1f), style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold), color = Color.White)
                ConnectButton(row, onConnect, inline = true)
            }
        } else Column(Modifier.fillMaxWidth().padding(spec.padding)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(spec.pictureGap)) {
                Box(Modifier.testTag(OnboardingStepTags.GITHUB_LOGO)) { ToolLogo(row.id, row.image, spec.picture, spec.pictureRadius) }
                Column {
                    Text(
                        row.name,
                        style = happyTextStyle(fontSize = 20, lineHeight = 24, weight = FontWeight.Bold),
                        color = Color.White,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.testTag(OnboardingStepTags.GITHUB_NAME),
                    )
                    // Why connect it, as the other cards say why under their pitch.
                    Text(
                        stringResource(R.string.cloud_onboarding_github_pitch),
                        style = happyTextStyle(fontSize = 14, lineHeight = 19),
                        color = Color.White.copy(alpha = spec.SECONDARY_ALPHA),
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.testTag(OnboardingStepTags.GITHUB_PITCH),
                    )
                }
            }
            Spacer(Modifier.height(spec.pointsLead))
            Column(verticalArrangement = Arrangement.spacedBy(spec.pointGap)) {
                for ((glyph, words) in GITHUB_POINTS) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(spec.pointIconGap)) {
                        Icon(glyph, spec.pointIcon, Color.White.copy(alpha = spec.SECONDARY_ALPHA))
                        Text(stringResource(words), style = happyTextStyle(fontSize = 15, lineHeight = 20), color = Color.White)
                    }
                }
            }
            Spacer(Modifier.height(spec.buttonLead))
            ConnectButton(row, onConnect)
        }
    }
}

/**
 * The card's button: the step's pill ([RoundButtonSize.Large]), white on
 * the dark card on either theme. Connected, the same pill stays where it
 * is, disabled (50%, as every disabled button) with a check and
 * "Connected" in the label's ink, and is no longer a target.
 */
@Composable
private fun ConnectButton(row: PluginRow, onConnect: () -> Unit, inline: Boolean = false) {
    val spec = GitHubCardSpec
    val size = if (inline) RoundButtonSize.Small else RoundButtonSize.Large
    val interactions = remember { MutableInteractionSource() }
    val pressed by interactions.collectIsPressedAsState()
    val label = if (row.active) {
        "${row.name}, ${stringResource(R.string.cloud_onboarding_connected)}"
    } else {
        stringResource(R.string.cloud_onboarding_connect_plugin, row.name)
    }
    val style = happyTextStyle(fontSize = size.fontSize, lineHeight = size.lineHeight, weight = FontWeight.SemiBold)
    Box(
        Modifier
            .testTag(OnboardingStepTags.plugin(row.id))
            .then(if (inline) Modifier else Modifier.fillMaxWidth())
            .alpha(if (row.active) spec.DISABLED_ALPHA else 1f)
            .heightIn(min = size.height)
            .clip(CircleShape)
            .background(if (pressed) spec.buttonPressed else spec.button)
            .then(if (inline) Modifier else Modifier.clickable(interactions, indication = null, enabled = !row.active, role = Role.Button, onClick = onConnect))
            .semantics { contentDescription = label }
            .padding(horizontal = size.paddingHorizontal),
        contentAlignment = Alignment.Center,
    ) {
        if (row.active) {
            Row(
                Modifier.testTag(OnboardingStepTags.GITHUB_CONNECTED),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(spec.checkGap),
            ) {
                Icon(Ionicon.CheckmarkCircle, spec.check, spec.bottom)
                Text(stringResource(R.string.cloud_onboarding_connected), style = style, color = spec.bottom, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        } else {
            Text(stringResource(R.string.cloud_onboarding_connect), style = style, color = spec.bottom, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}
