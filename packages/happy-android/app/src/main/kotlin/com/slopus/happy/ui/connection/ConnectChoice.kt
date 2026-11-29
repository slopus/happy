package com.slopus.happy.ui.connection

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.navigation.NavHostController
import com.slopus.happy.R
import com.slopus.happy.ui.connect.ConnectFlow
import com.slopus.happy.ui.start.InstallDesktopRoute
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.serialization.Serializable

/**
 * Connect: every add on a phone starts here while Happy Cloud is offered,
 * in desktop's Welcome chooser's words (happy-desktop
 * happyAgentWelcomeChoice.ts), as iOS's ConnectChoiceViewController:
 * Happy Cloud, the filled main way, then Local Happy under it, as large
 * and outlined. Happy Cloud opens its sign-in or the account's servers;
 * Local Happy, Open Happy on your computer and then the scanner.
 */
@Serializable data object ConnectChoiceRoute

object ConnectChoiceTags {
    const val CLOUD = "connectChoice.cloud"
    const val LOCAL = "connectChoice.local"
}

/** The account menu's Connect and Settings' Add ([rememberConnect]); null where nothing provides it (tests). */
val LocalConnect: ProvidableCompositionLocal<(() -> Unit)?> = compositionLocalOf { null }

/**
 * What Connect does: the choice while Happy Cloud is offered ([cloud]);
 * else Add's scanner, as before Happy Cloud.
 */
@Composable
fun rememberConnect(nav: NavHostController, add: ConnectFlow, cloud: (() -> Unit)?): () -> Unit {
    val offered = cloud != null
    return remember(nav, add, offered) {
        if (offered) ({ nav.navigate(ConnectChoiceRoute) { launchSingleTop = true } }) else add::scan
    }
}

@Composable
fun ConnectChoice(nav: NavHostController) {
    val cloud = LocalCloudConnect.current
    ConnectChoiceScreen(
        onCloud = { cloud?.invoke() },
        onLocal = { nav.navigate(InstallDesktopRoute) },
        onBack = { nav.popBackStack() },
    )
}

@Composable
internal fun ConnectChoiceScreen(onCloud: () -> Unit, onLocal: () -> Unit, onBack: () -> Unit) {
    CloudFrame(
        title = stringResource(R.string.connect_choice_title),
        onBack = onBack,
        body = stringResource(R.string.connect_choice_body),
        art = R.raw.state_sparkles,
    ) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(ConnectChoiceSpec.gap)) {
            ConnectChoiceButton(
                title = stringResource(R.string.cloud_title),
                tag = stringResource(R.string.connect_choice_cloud_tag),
                subtitle = stringResource(R.string.connect_choice_cloud_subtitle),
                action = stringResource(R.string.cloud_connect_row),
                filled = true,
                onClick = onCloud,
                modifier = Modifier.testTag(ConnectChoiceTags.CLOUD),
            )
            ConnectChoiceButton(
                title = stringResource(R.string.connect_choice_local_title),
                tag = null,
                subtitle = stringResource(R.string.connect_choice_local_subtitle),
                action = stringResource(R.string.connect_choice_local_action),
                filled = false,
                onClick = onLocal,
                modifier = Modifier.testTag(ConnectChoiceTags.LOCAL),
            )
        }
    }
}

object ConnectChoiceSpec {
    val paddingH = 20.dp
    val paddingV = 16.dp
    val tagGap = 8.dp
    val lineGap = 2.dp
    val radius = 20.dp
    val gap = 12.dp
}

/**
 * One way in, as large as a card: its name (with a Beta pill) over what it
 * is; read as its action ("Connect to Happy Cloud"). Filled, the primary
 * button's colors; outlined, the welcome's provider pills'.
 */
@Composable
private fun ConnectChoiceButton(
    title: String,
    tag: String?,
    subtitle: String,
    action: String,
    filled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = HappyTheme.colors
    val dark = colors.dark
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val ink: Color
    val fill: Color
    if (filled) {
        ink = if (dark) Color(0xFF111111) else colors.button.primaryTint
        fill = when {
            dark && pressed -> Color(0xFFD9D9D9)
            dark -> Color(0xFFF5F5F5)
            pressed -> Color(0xFF333333)
            else -> colors.button.primaryBackground
        }
    } else {
        ink = if (dark) StartSpec.darkText else StartSpec.lightText
        fill = when {
            dark && pressed -> CloudProviderSpec.darkFillPressed
            dark -> CloudProviderSpec.darkFill
            pressed -> CloudProviderSpec.lightFillPressed
            else -> CloudProviderSpec.lightFill
        }
    }
    val line = if (dark) CloudProviderSpec.darkLine else CloudProviderSpec.lightLine
    val shape = RoundedCornerShape(ConnectChoiceSpec.radius)
    Column(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(fill)
            .then(if (filled) Modifier else Modifier.border(CloudProviderSpec.line, line, shape))
            .clickable(interaction, indication = null, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = action }
            .padding(horizontal = ConnectChoiceSpec.paddingH, vertical = ConnectChoiceSpec.paddingV),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(ConnectChoiceSpec.lineGap),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(ConnectChoiceSpec.tagGap)) {
            Text(title, style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold), color = ink, maxLines = 1)
            if (tag != null) {
                Text(
                    tag,
                    style = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold),
                    color = ink,
                    modifier = Modifier
                        .clip(RoundedCornerShape(percent = 50))
                        .background(ink.copy(alpha = if (filled) 0.2f else 0.12f))
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }
        }
        Text(subtitle, style = happyTextStyle(fontSize = 15, lineHeight = 20), color = ink.copy(alpha = 0.8f))
    }
}
