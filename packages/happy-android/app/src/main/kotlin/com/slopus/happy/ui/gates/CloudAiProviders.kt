package com.slopus.happy.ui.gates

import android.content.ClipData
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.saveable.LocalSaveableStateRegistry
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.SubcomposeLayout
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.CloudCapabilities
import com.slopus.happy.agent.CloudConnection
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProviderException
import com.slopus.happy.agent.CloudProviders
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.agent.CloudSignInHandle
import com.slopus.happy.agent.CloudSignInRun
import com.slopus.happy.ui.connection.FollowBrowserSignIn
import com.slopus.happy.ui.connection.ChatGptFailureAlert
import com.slopus.happy.agent.CustomProvider
import com.slopus.happy.text.pluralResource
import com.slopus.happy.ui.components.HappyTextField
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.components.Segment
import com.slopus.happy.ui.components.SegmentedTabs
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.connection.CloudSpec
import com.slopus.happy.ui.connection.openSignInPage
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.settings.SettingsTiles
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * The providers Happy Cloud onboarding's AI step offers, in desktop's order
 * (CloudOnboardingProviderRows): plans first. [vendors] are the credential
 * vendors its row counts as its accounts; a plan and an API key of one family
 * are one row. A custom endpoint is counted from the team's own providers.
 */
enum class AiProvider(val vendors: Set<String>) {
    ChatGpt(setOf(CloudProviders.CODEX, CloudProviders.OPENAI)),
    Claude(setOf(CloudProviders.CLAUDE_CODE, CloudProviders.ANTHROPIC)),
    Xai(setOf(CloudProviders.GROK)),
    Bedrock(setOf(CloudProviders.BEDROCK)),
    Custom(emptySet()),
}

/** One way to connect a provider: ChatGPT's plan sign-in, a Claude setup token, or a key. */
enum class AiWay { Plan, Token, Key }

object AiProviderTags {
    const val SHEET = "cloudAi.sheet"
    const val CLOSE = "cloudAi.close"
    const val CODE = "cloudAi.code"
    const val COPY = "cloudAi.copy"
    const val FIELD = "cloudAi.field"
    const val SUBMIT = "cloudAi.submit"
    const val ERROR = "cloudAi.error"
    const val DONE = "cloudAi.done"
    const val ANOTHER = "cloudAi.another"
    const val SUCCESS = "cloudAi.success"
    /** The sheet's content at its one height ([AiProviderPanel]), and its actions at the foot. */
    const val PANEL = "cloudAi.panel"
    const val ACTIONS = "cloudAi.actions"
    fun row(provider: AiProvider) = "cloudAi.row.${provider.name}"
    fun accounts(provider: AiProvider) = "cloudAi.accounts.${provider.name}"
    fun addAnother(provider: AiProvider) = "cloudAi.addAnother.${provider.name}"
    fun way(way: AiWay) = "cloudAi.way.${way.name}"
    fun mark(provider: AiProvider) = "cloudAi.mark.${provider.name}"
    fun field(name: String) = "cloudAi.field.$name"
}

/** The AI step's sizes (desktop's rows, a little shorter than the tools' so more of the five show). */
object AiProviderSpec {
    val rowMinHeight = 68.dp
    val rowGap = 8.dp
    val rowPadding = 12.dp
    val mark = 44.dp
    val markRadius = 12.dp
    val markGlyph = 24.dp
    val sheetMark = 36.dp
    val sheetMarkRadius = 10.dp
    val sheetMarkGlyph = 20.dp
    val sheetClose = 32.dp
    val sheetPadding = 20.dp
    /** Under the mark and name, over "Connect with" or the form. */
    val headerGap = 20.dp
    /** Under the sheet's actions, over the keyboard or the navigation bar (iOS's 16). */
    val sheetFoot = 16.dp
    /** Between what scrolls and the sheet's actions under it (iOS's 12 and 12). */
    val actionsGap = 24.dp
    val pillHeight = 32.dp
}

/**
 * The inference gate's providers, from the server: its connections (each
 * row's accounts), what it lets people add, the team's own endpoints, and
 * each provider's connect steps. [allowed] is where the person may keep what
 * they add (My account with providers.own, the team's with providers.manage).
 */
class InferenceHost(
    val providers: StateFlow<CloudProvidersSource.State>,
    val capabilities: StateFlow<CloudCapabilities?>,
    val customCount: StateFlow<Int>,
    val allowed: List<CloudDestination>,
    /** Checks and keeps a key or setup token ([CloudProviders.addCredential]) in [to]'s connection for [vendor]. */
    val addCredential: suspend (to: CloudDestination, vendor: String, kind: String, secret: String) -> Unit,
    /** ChatGPT's plan sign-in into [to], not yet started. */
    val signIn: (to: CloudDestination, scope: CoroutineScope) -> CloudSignInHandle,
    val defineCustom: suspend (CustomProvider) -> Unit,
    val saveBedrockRegion: suspend (String) -> Unit,
    /** Something was connected: the connections and the gate are read again. */
    val changed: () -> Unit,
) {
    val team: Boolean get() = CloudDestination.Team in allowed
}

/**
 * The rows the server offers, in desktop's order: a provider shows only
 * with a way the server lets people add it by ([capabilities]); Bedrock's
 * keys and a custom endpoint are the team's alone, so only for someone who
 * may add for the team.
 */
internal fun aiProviders(capabilities: CloudCapabilities?, team: Boolean): List<AiProvider> {
    capabilities ?: return emptyList()
    return AiProvider.entries.filter { aiWays(it, capabilities).isNotEmpty() || (it == AiProvider.Custom && team) }
        .filter { (it != AiProvider.Bedrock && it != AiProvider.Custom) || team }
}

/** The ways the server offers to connect [provider], plan first (desktop's providerWays). */
internal fun aiWays(provider: AiProvider, capabilities: CloudCapabilities): List<AiWay> {
    val key = AiWay.Key.takeIf { capabilities.apiKeys }
    return when (provider) {
        AiProvider.ChatGpt -> listOfNotNull(AiWay.Plan.takeIf { capabilities.codexSignIn }, key)
        AiProvider.Claude -> listOfNotNull(AiWay.Token.takeIf { capabilities.claudeSetupToken }, key)
        AiProvider.Xai, AiProvider.Bedrock -> listOfNotNull(key)
        AiProvider.Custom -> emptyList()
    }
}

/**
 * How many accounts of [provider] the server holds, the reader's own and the
 * team's ([connections], Happy (free) aside): the credentials each connection
 * lists for its vendors; one whose credentials the reader may not see counts
 * its [CloudConnection.credentialCount] when it is that vendor's own
 * container, else one where it serves a vendor of the row. A custom endpoint
 * is [custom], the team's own providers.
 */
internal fun aiAccounts(provider: AiProvider, connections: List<CloudConnection>, custom: Int): Int {
    if (provider == AiProvider.Custom) return custom
    return connections.filterNot { it.included }.sumOf { connection ->
        when {
            connection.credentials.isNotEmpty() -> connection.credentials.count { it.vendor in provider.vendors }
            connection.id in provider.vendors -> connection.credentialCount
            connection.vendors.any { it in provider.vendors } -> 1
            else -> 0
        }
    }
}

/** The provider's name, as its row and its sheet say it; brand names stay as they are. */
@Composable
internal fun aiName(provider: AiProvider): String = when (provider) {
    AiProvider.ChatGpt -> "ChatGPT"
    AiProvider.Claude -> "Claude"
    AiProvider.Xai -> "xAI"
    AiProvider.Bedrock -> "Amazon Bedrock"
    AiProvider.Custom -> stringResource(R.string.cloud_ai_custom)
}

@Composable
private fun aiOffer(provider: AiProvider): String = stringResource(
    when (provider) {
        AiProvider.ChatGpt -> R.string.cloud_ai_offer_chatgpt
        AiProvider.Claude -> R.string.cloud_ai_offer_claude
        AiProvider.Xai -> R.string.cloud_ai_offer_xai
        AiProvider.Bedrock -> R.string.cloud_ai_offer_bedrock
        AiProvider.Custom -> R.string.cloud_ai_offer_custom
    },
)

/** A provider's key: who bills it and makes one, its field, and where to get one (desktop's VENDORS). */
private class AiKey(val vendor: String, val keyVendor: String, val label: Int, val placeholder: String, val url: String)

private fun aiKey(provider: AiProvider): AiKey = when (provider) {
    AiProvider.Claude -> AiKey(CloudProviders.ANTHROPIC, "Anthropic", R.string.cloud_families_anthropic_key, "sk-ant-…", "https://console.anthropic.com/settings/keys")
    AiProvider.Xai -> AiKey(CloudProviders.GROK, "xAI", R.string.cloud_families_xai_key, "xai-…", "https://console.x.ai")
    AiProvider.Bedrock -> AiKey(CloudProviders.BEDROCK, "AWS", R.string.cloud_ai_bedrock_key, "ABSK…", "https://console.aws.amazon.com/bedrock")
    else -> AiKey(CloudProviders.OPENAI, "OpenAI", R.string.cloud_families_openai_key, "sk-…", "https://platform.openai.com/api-keys")
}

/** A way as the "Connect with" switch says it. */
@Composable
private fun wayLabel(provider: AiProvider, way: AiWay): String = when (way) {
    AiWay.Plan -> stringResource(R.string.cloud_ai_plan_chatgpt)
    AiWay.Token -> stringResource(R.string.cloud_providers_setup_token)
    AiWay.Key -> stringResource(aiKey(provider).label)
}

@Composable
private fun wayNote(provider: AiProvider, way: AiWay): String = when (way) {
    AiWay.Plan -> stringResource(R.string.cloud_ai_note_plan_chatgpt)
    AiWay.Token -> stringResource(R.string.cloud_ai_note_token)
    AiWay.Key -> stringResource(R.string.cloud_ai_note_key, aiKey(provider).keyVendor)
}

/**
 * A provider's mark on a tile, in the add chooser's colours (FamilyMark):
 * the vendor's own where there is one, desktop's AssistantMark paths as
 * vectors (OpenAI's for ChatGPT, Claude's, Grok's for xAI), all three at
 * one size so none looks smaller; Bedrock and a custom endpoint a glyph.
 */
@Composable
internal fun AiMark(provider: AiProvider, size: Dp = AiProviderSpec.mark, radius: Dp = AiProviderSpec.markRadius, glyph: Dp = AiProviderSpec.markGlyph) {
    val (color, icon, drawable) = when (provider) {
        AiProvider.ChatGpt -> Triple(SettingsTiles.green, null, R.drawable.ai_mark_openai)
        AiProvider.Claude -> Triple(SettingsTiles.orange, null, R.drawable.ai_mark_claude)
        AiProvider.Xai -> Triple(SettingsTiles.gray, null, R.drawable.ai_mark_grok)
        AiProvider.Bedrock -> Triple(SettingsTiles.indigo, Ionicon.CloudOutline, null)
        AiProvider.Custom -> Triple(SettingsTiles.blue, Ionicon.CodeSlashOutline, null)
    }
    Box(Modifier.size(size).clip(RoundedCornerShape(radius)).background(color), contentAlignment = Alignment.Center) {
        if (drawable != null) {
            Image(painterResource(drawable), null, contentScale = ContentScale.Fit, colorFilter = ColorFilter.tint(Color.White), modifier = Modifier.size(glyph * 0.9f).testTag(AiProviderTags.mark(provider)))
        } else if (icon != null) {
            Icon(icon, glyph, Color.White)
        }
    }
}

/**
 * The AI step's body (desktop's CloudOnboardingProviderRows): one row per
 * provider the server offers, its mark and name; with no accounts its offer
 * and a chevron, with some "✓ 2 accounts" and an Add another pill. The row
 * and its pill open the provider's sheet.
 */
@Composable
internal fun AiProviderRows(providers: List<AiProvider>, accounts: (AiProvider) -> Int, onOpen: (AiProvider) -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(AiProviderSpec.rowGap)) {
        for (provider in providers) AiProviderRow(provider, accounts(provider), onOpen = { onOpen(provider) })
    }
}

/**
 * One provider's row: at least [AiProviderSpec.rowMinHeight], radius
 * [CloudSpec.rowRadius], 12 in; a 44 mark, 12 to the name (17/22
 * semibold) over its line (15/20, one line), then the pill or chevron.
 */
@Composable
internal fun AiProviderRow(provider: AiProvider?, accounts: Int, onOpen: () -> Unit) {
    val colors = HappyTheme.colors
    val name = if (provider == null) stringResource(R.string.cloud_onboarding_inference_title) else aiName(provider)
    val count = if (accounts > 0) pluralResource(R.plurals.cloud_ai_accounts, accounts, accounts) else null
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = AiProviderSpec.rowMinHeight)
            .clip(RoundedCornerShape(CloudSpec.rowRadius))
            .background(if (provider == null) colors.surfaceHigh else colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA))
            .then(if (provider == null) Modifier else Modifier.clickable(role = Role.Button, onClick = onOpen))
            .semantics { if (count != null) contentDescription = "$name, $count" }
            .padding(AiProviderSpec.rowPadding)
            .then(if (provider == null) Modifier else Modifier.testTag(AiProviderTags.row(provider))),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (provider == null) {
            // No vendor has been selected yet. Show the chooser’s own provider marks.
            Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
                AiMark(AiProvider.ChatGpt, 32.dp, 9.dp, 22.dp)
                AiMark(AiProvider.Claude, 32.dp, 9.dp, 22.dp)
            }
            Text(name, Modifier.weight(1f), style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold), color = colors.text)
            Icon(Ionicon.ChevronForward, 16.dp, colors.textSecondary)
            return@Row
        }
        AiMark(provider)
        Column(Modifier.weight(1f)) {
            Text(name, style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (count != null) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.testTag(AiProviderTags.accounts(provider))) {
                    Icon(Ionicon.Checkmark, 14.dp, colors.success)
                    Text(count, style = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.Medium), color = colors.success, maxLines = 1)
                }
            } else {
                Text(aiOffer(provider), style = happyTextStyle(fontSize = 15, lineHeight = 20), color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (count != null) {
            Row(
                Modifier
                    .heightIn(min = AiProviderSpec.pillHeight)
                    .clip(RoundedCornerShape(50))
                    .background(colors.surfaceHigh)
                    .clickable(role = Role.Button, onClick = onOpen)
                    .padding(horizontal = 12.dp)
                    .testTag(AiProviderTags.addAnother(provider)),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Icon(Ionicon.Add, 16.dp, colors.text)
                Text(stringResource(R.string.cloud_ai_add_another), style = happyTextStyle(fontSize = 14, lineHeight = 18, weight = FontWeight.SemiBold), color = colors.text, maxLines = 1)
            }
        } else {
            Icon(Ionicon.ChevronForward, 16.dp, colors.textSecondary)
        }
    }
}

/**
 * One provider's sheet over the step (desktop's CloudOnboardingProviderDialog,
 * from the bottom): only that provider, never the chooser. It closes by its ✕,
 * a drag or back, but not while something typed is on its way.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AiProviderSheet(provider: AiProvider, host: InferenceHost, server: String, startPrivatePlan: Boolean = false, onDismiss: () -> Unit) {
    var busy by remember { mutableStateOf(false) }
    val locked by rememberUpdatedState(busy)
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { it != SheetValue.Hidden || !locked })
    val scope = rememberCoroutineScope()
    val close = {
        if (!busy) scope.launch { sheet.hide() }.invokeOnCompletion { if (!sheet.isVisible) onDismiss() }
    }
    com.slopus.happy.analytics.OverlayShown(if (provider == AiProvider.Custom) com.slopus.happy.analytics.Screen.ProviderCustom else com.slopus.happy.analytics.Screen.ProviderAdd)
    ModalBottomSheet(
        onDismissRequest = { if (!busy) { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.SwipeDismiss); onDismiss() } },
        sheetState = sheet,
        sheetMaxWidth = ContentTokens.sheetMaxWidth,
        containerColor = HappyTheme.colors.surface,
        modifier = Modifier.testTag(AiProviderTags.SHEET),
    ) {
        SheetStatusIcons()
        AiProviderPanel(provider, host, server, startPrivatePlan = startPrivatePlan, onBusy = { busy = it }, onClose = { close() })
    }
}

/**
 * What the sheet shows, top to bottom (desktop's dialog): the mark (36) and
 * name (20 semibold) with a 32 ✕; "Connect with" and its switch where there
 * is more than one way (tight, its segments one width, at the start), with
 * what that way uses; that way's steps; the action. Once connected,
 * "<Provider> connected" with Add another (the same form again) and Done.
 * No save line during onboarding (Kirill): what is added goes where it
 * would by default, the team's where the person may add for it, else
 * their own, and the connected view says which.
 *
 * Its height never follows what it shows (iOS's, Steve 2026-12-14): it is
 * the tallest of every state it can show (each way, Bedrock's two kinds of
 * key, connected), laid out once at its width
 * ([StableHeight]), so picking a way, typing, waiting or connecting moves
 * nothing. The actions sit at its foot, [AiProviderSpec.actionsGap] under
 * what scrolls over them and [AiProviderSpec.sheetFoot] over the keyboard
 * while it is up; what grows past the height (an error) scrolls.
 */
@Composable
internal fun AiProviderPanel(provider: AiProvider, host: InferenceHost, server: String, onBusy: (Boolean) -> Unit, onClose: () -> Unit, startPrivatePlan: Boolean = false) {
    val capabilities by host.capabilities.collectAsStateWithLifecycle()
    val ways = aiWays(provider, capabilities ?: CloudCapabilities.Permissive)
    // Each Add another is a new form: what was typed and the sign-in are let go.
    var attempt by remember { mutableIntStateOf(0) }
    var way by remember(attempt) { mutableStateOf(ways.firstOrNull() ?: AiWay.Key) }
    val teamOnly = provider == AiProvider.Bedrock || provider == AiProvider.Custom
    val to = if (teamOnly || host.team) CloudDestination.Team else CloudDestination.Private
    var done by remember(attempt) { mutableStateOf(false) }
    var busy by remember(attempt) { mutableStateOf(false) }
    LaunchedEffect(busy) { onBusy(busy) }
    BackHandler(enabled = !busy) { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Back); onClose() }
    val calls = SheetCalls(
        onWay = { way = it },
        onBusy = { busy = it },
        onConnected = {
            done = true
            host.changed()
        },
        onAnother = { attempt++ },
        startPrivatePlan = startPrivatePlan && attempt == 0 && to == CloudDestination.Private && capabilities?.codexSignIn == true,
        onClose = onClose,
    )
    // Every state it can show, drawn over a host with nothing behind it: the tallest is the sheet's height.
    val idle = remember(host) { host.idle() }
    val shownWays = ways.ifEmpty { listOf(way) }
    val keys = if (provider == AiProvider.Bedrock) listOf(false, true) else listOf(false)
    val looks = shownWays.flatMap { w -> keys.map { aws -> SheetLook(w, to, done = false, awsKeys = aws) } } +
        shownWays.map { w -> SheetLook(w, to, done = true) }
    Box(
        Modifier
            .fillMaxWidth()
            .imePadding()
            .navigationBarsPadding()
            .padding(start = AiProviderSpec.sheetPadding, end = AiProviderSpec.sheetPadding, bottom = AiProviderSpec.sheetFoot),
    ) {
        StableHeight(looks, measure = { SheetContent(provider, idle, server, ways, it, busy = false, SheetCalls.None) }) {
            androidx.compose.runtime.key(attempt) {
                SheetContent(provider, host, server, ways, SheetLook(way, to, done), busy, calls)
            }
        }
    }
}

/** One state of the sheet: the way picked, where it is kept, connected or not, and Bedrock's AWS keys picked. */
private data class SheetLook(val way: AiWay, val to: CloudDestination, val done: Boolean, val awsKeys: Boolean = false)

/** What the sheet's controls do; [None] for a state only measured. */
private class SheetCalls(
    val onWay: (AiWay) -> Unit,
    val onBusy: (Boolean) -> Unit,
    val onConnected: () -> Unit,
    val onAnother: () -> Unit,
    val onClose: () -> Unit,
    val startPrivatePlan: Boolean = false,
) {
    companion object {
        val None = SheetCalls({}, {}, {}, {}, {})
    }
}

/** The sheet in [look]: the header and way switch over that way's form, or the connected view. */
@Composable
private fun SheetContent(provider: AiProvider, host: InferenceHost, server: String, ways: List<AiWay>, look: SheetLook, busy: Boolean, calls: SheetCalls) {
    val colors = HappyTheme.colors
    val top: @Composable ColumnScope.() -> Unit = {
        Row(Modifier.fillMaxWidth().heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            AiMark(provider, AiProviderSpec.sheetMark, AiProviderSpec.sheetMarkRadius, AiProviderSpec.sheetMarkGlyph)
            Text(aiName(provider), style = happyTextStyle(fontSize = 20, lineHeight = 25, weight = FontWeight.SemiBold), color = colors.text, modifier = Modifier.weight(1f))
            Box(
                Modifier
                    .size(AiProviderSpec.sheetClose)
                    .clip(CircleShape)
                    .background(colors.surfaceHigh)
                    .clickable(enabled = !busy, role = Role.Button, onClick = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Close); calls.onClose() })
                    .testTag(AiProviderTags.CLOSE),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Ionicon.Close, 16.dp, colors.textSecondary, contentDescription = stringResource(R.string.cloud_ai_close))
            }
        }
        Spacer(Modifier.height(AiProviderSpec.headerGap))
        if (!look.done && ways.size > 1) {
            Label(stringResource(R.string.cloud_ai_connect_with))
            SegmentedTabs(
                segments = ways.map { Segment(wayLabel(provider, it), AiProviderTags.way(it)) },
                selected = ways.indexOf(look.way).coerceAtLeast(0),
                onPick = { if (!busy) calls.onWay(ways[it]) },
                equal = true,
            )
            Text(wayNote(provider, look.way), style = happyTextStyle(fontSize = 14, lineHeight = 19), color = colors.textSecondary, modifier = Modifier.padding(top = 8.dp, bottom = 20.dp, start = 2.dp, end = 2.dp))
        }
    }
    if (look.done) {
        SheetLayout(
            top,
            actions = {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    RoundButton(
                        title = stringResource(R.string.cloud_ai_add_another),
                        onClick = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.ProviderAdd); calls.onAnother() },
                        display = RoundButtonDisplay.Inverted,
                        contentColor = colors.text,
                        modifier = Modifier.weight(1f).clip(RoundedCornerShape(50)).background(colors.surfaceHigh).testTag(AiProviderTags.ANOTHER),
                    )
                    RoundButton(title = stringResource(R.string.cloud_ai_done), onClick = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Done); calls.onClose() }, modifier = Modifier.weight(1f).testTag(AiProviderTags.DONE))
                }
            },
        ) { Success(provider, look.way, look.to, server) }
        return
    }
    val onBusy = calls.onBusy
    val onDone = calls.onConnected
    // Keyed by everything that makes it another form, so nothing typed or started carries over.
    androidx.compose.runtime.key(look.way, look.to) {
        when {
            provider == AiProvider.Custom -> CustomForm(top, host, onBusy, onDone)
            look.way == AiWay.Plan -> ChatGptPlan(top, host, look.to, onDone, calls.startPrivatePlan)
            look.way == AiWay.Token -> ClaudeToken(top, host, look.to, onBusy, onDone)
            provider == AiProvider.Bedrock -> BedrockKeys(top, host, look.awsKeys, onBusy, onDone)
            else -> KeyForm(top, provider, host, look.to, onBusy, onDone)
        }
    }
}

/**
 * One state of the sheet: [top] and [fields] in one scroll, and [actions]
 * [AiProviderSpec.actionsGap] under it. Given a height ([StableHeight]'s),
 * it fills it, the actions on its foot and the rest scrolling over them;
 * given none, as it is measured, it is as tall as all of it.
 */
@Composable
private fun SheetLayout(top: @Composable ColumnScope.() -> Unit, actions: @Composable () -> Unit, fields: @Composable ColumnScope.() -> Unit) {
    val scroll = rememberScrollState()
    Layout(
        contents = listOf(
            { Column(Modifier.fillMaxWidth().verticalScroll(scroll)) { top(); fields() } },
            { Box(Modifier.fillMaxWidth().testTag(AiProviderTags.ACTIONS)) { actions() } },
        ),
    ) { (body, foot), constraints ->
        val loose = constraints.copy(minHeight = 0)
        val footer = foot.single().measure(loose)
        val gap = AiProviderSpec.actionsGap.roundToPx()
        val bounded = constraints.hasBoundedHeight
        // Measured, a scroll still needs a bound: one far past any sheet.
        val room = if (bounded) (constraints.maxHeight - gap - footer.height).coerceAtLeast(0) else MEASURED_ROOM
        val main = body.single().measure(loose.copy(maxHeight = room))
        val height = if (bounded) constraints.maxHeight else main.height + gap + footer.height
        layout(constraints.maxWidth, height) {
            main.place(0, 0)
            footer.place(0, height - footer.height)
        }
    }
}

/**
 * [content] as tall as the tallest of [states] ([measure] draws each), each
 * laid out once at the width given and again only at another width or for
 * other [states]; never shown, and with no saved state of its own. Less
 * where there is less room (the keyboard up), never more.
 */
@Composable
private fun <T> StableHeight(states: List<T>, measure: @Composable (T) -> Unit, content: @Composable () -> Unit) {
    // The width last measured at, and the tallest there.
    val measured = remember(states) { intArrayOf(-1, 0) }
    SubcomposeLayout(Modifier.fillMaxWidth().testTag(AiProviderTags.PANEL)) { constraints ->
        val width = constraints.maxWidth
        if (measured[0] != width) {
            val free = Constraints(maxWidth = width)
            measured[1] = subcompose(StableSlot.States) {
                CompositionLocalProvider(LocalSaveableStateRegistry provides null) {
                    for (state in states) Box(Modifier.clearAndSetSemantics { hideFromAccessibility() }) { measure(state) }
                }
            }.maxOfOrNull { it.measure(free).height } ?: 0
            measured[0] = width
        }
        val height = measured[1].coerceIn(constraints.minHeight, constraints.maxHeight)
        val placeables = subcompose(StableSlot.Content, content).map { it.measure(constraints.copy(minHeight = height, maxHeight = height)) }
        layout(width, height) { placeables.forEach { it.place(0, 0) } }
    }
}

private enum class StableSlot { States, Content }

/** The room a state laid out only to be measured gets: more than any sheet's, in pixels, and within what a constraint holds. */
private const val MEASURED_ROOM = 1 shl 16

/** [this] host with nothing behind it, for a sheet's states laid out only to be measured: nothing it is asked goes anywhere. */
private fun InferenceHost.idle() = InferenceHost(
    providers, capabilities, customCount, allowed,
    addCredential = { _, _, _, _ -> },
    signIn = { _, _ -> IdleSignIn },
    defineCustom = {},
    saveBedrockRegion = {},
    changed = {},
)

private object IdleSignIn : CloudSignInHandle {
    override val current = MutableStateFlow<CloudSignInRun.State>(CloudSignInRun.State.Idle)
    override fun start() {}
    override fun close() {}
}

@Composable
private fun Label(text: String) {
    Text(text, style = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold), color = HappyTheme.colors.textSecondary, modifier = Modifier.padding(bottom = 8.dp))
}

/** A numbered step: what to do, in the order to do it. */
@Composable
private fun Step(n: Int, title: String, content: @Composable () -> Unit = {}) {
    val colors = HappyTheme.colors
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("$n.", style = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.SemiBold), color = colors.textSecondary, modifier = Modifier.width(18.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.SemiBold), color = colors.text)
            content()
        }
    }
}

@Composable
private fun Steps(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(18.dp)) { content() }
}

/** A small pill: dark for the step's own action, light for Copy. */
@Composable
private fun SmallButton(title: String, onClick: () -> Unit, dark: Boolean, tag: String, enabled: Boolean = true, external: Boolean = false) {
    val colors = HappyTheme.colors
    val ink = if (dark) colors.button.primaryTint else colors.text
    Row(
        Modifier
            .heightIn(min = 34.dp)
            .clip(RoundedCornerShape(50))
            .background(if (dark) colors.button.primaryBackground else colors.surfaceHigh)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(title, style = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold), color = ink)
        if (external) Icon(Ionicon.OpenOutline, 14.dp, ink)
    }
}

/** What a step waits on, or why it stopped: a spinner, or the words in the destructive colour. */
@Composable
private fun Waiting(text: String, failed: Boolean) {
    val colors = HappyTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (!failed) CircularProgressIndicator(color = colors.textSecondary, strokeWidth = 2.dp, modifier = Modifier.size(14.dp))
        Text(
            text,
            style = happyTextStyle(fontSize = 14, lineHeight = 19),
            color = if (failed) colors.textDestructive else colors.textSecondary,
            modifier = if (failed) Modifier.testTag(AiProviderTags.ERROR) else Modifier,
        )
    }
}

/** The sheet's action at its foot ([SheetLayout]'s actions), as wide as the sheet. */
@Composable
private fun SheetAction(title: String, onClick: () -> Unit, enabled: Boolean = true, loading: Boolean = false) {
    RoundButton(title = title, onClick = onClick, enabled = enabled, loading = loading, size = RoundButtonSize.Large, modifier = Modifier.fillMaxWidth().testTag(AiProviderTags.SUBMIT))
}

/** A labelled field; its hint under it, or what was refused in its place. */
@Composable
private fun SheetField(
    value: String,
    onChange: (String) -> Unit,
    placeholder: String,
    tag: String,
    enabled: Boolean,
    label: String? = null,
    hidden: Boolean = false,
    monospace: Boolean = false,
    keyboard: KeyboardType = KeyboardType.Ascii,
    hint: String? = null,
    error: String? = null,
    onDone: (() -> Unit)? = null,
) {
    val colors = HappyTheme.colors
    Column(Modifier.fillMaxWidth()) {
        if (label != null) Label(label)
        HappyTextField(
            value = value,
            onValueChange = onChange,
            placeholder = placeholder,
            textStyle = happyTextStyle(fontSize = if (monospace) 15 else 17, lineHeight = 22).let { if (monospace) it.copy(fontFamily = FontFamily.Monospace) else it },
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
            minHeight = 52.dp,
            cornerRadius = CloudSpec.fieldRadius,
            singleLine = true,
            enabled = enabled,
            visualTransformation = if (hidden) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(keyboardType = if (hidden) KeyboardType.Password else keyboard, imeAction = if (onDone != null) ImeAction.Done else ImeAction.Next, autoCorrectEnabled = false),
            keyboardActions = KeyboardActions(onDone = { onDone?.invoke() }),
            modifier = Modifier.testTag(tag),
        )
        val under = error ?: hint
        if (under != null) {
            Text(
                under,
                style = happyTextStyle(fontSize = 14, lineHeight = 19),
                color = if (error != null) colors.textDestructive else colors.textSecondary,
                modifier = Modifier.padding(top = 6.dp, start = 2.dp).then(if (error != null) Modifier.testTag(AiProviderTags.ERROR) else Modifier),
            )
        }
    }
}

/** Sends what was typed once at a time: [busy] meanwhile, the server's refusal in its words, else [failed]. */
private suspend fun attempt(failed: String, onBusy: (Boolean) -> Unit, setError: (String?) -> Unit, act: suspend () -> Unit): Boolean {
    onBusy(true)
    setError(null)
    return try {
        act()
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: CloudProviderException) {
        setError(e.message.ifBlank { failed })
        false
    } catch (_: Exception) {
        setError(failed)
        false
    } finally {
        onBusy(false)
    }
}

/**
 * ChatGPT's plan, one button: its tap opens ChatGPT's page in a Custom Tab,
 * which calls the app back, and the button spins until the server says how
 * it went. A cancel puts the button back with nothing said; a failure is
 * the app's usual alert ([ChatGptFailureAlert]).
 */
@Composable
private fun ChatGptPlan(top: @Composable ColumnScope.() -> Unit, host: InferenceHost, to: CloudDestination, onDone: () -> Unit, start: Boolean) {
    val scope = rememberCoroutineScope()
    val run = remember { host.signIn(to, scope) }
    DisposableEffect(run) { onDispose { run.close() } }
    val state by run.current.collectAsStateWithLifecycle()
    LaunchedEffect(state) { if (state == CloudSignInRun.State.Done) onDone() }
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    FollowBrowserSignIn(state, run) { openSignInPage(context, it, dark) }
    val running = state is CloudSignInRun.State.Starting || state is CloudSignInRun.State.Waiting
    ChatGptFailureAlert(state, onDismiss = run::dismissFailure)
    val signIn = com.slopus.happy.ui.connection.trackedSignIn(state, com.slopus.happy.analytics.Control.ProviderSignIn, run::start)
    var started by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(start) { if (start && !started) { started = true; signIn() } }
    SheetLayout(top, actions = { SheetAction(stringResource(R.string.cloud_providers_add_chatgpt), signIn, loading = running) }) {}
}

/** A Claude setup token: `claude setup-token` run where Claude Code is signed in, then what it prints. */
@Composable
private fun ClaudeToken(top: @Composable ColumnScope.() -> Unit, host: InferenceHost, to: CloudDestination, onBusy: (Boolean) -> Unit, onDone: () -> Unit) {
    val colors = HappyTheme.colors
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    var token by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val failed = stringResource(R.string.cloud_providers_key_failed)
    fun submit() {
        if (busy || token.isBlank()) return
        com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.ProviderConnect)
        scope.launch {
            val ok = attempt(failed, { busy = it; onBusy(it) }, { error = it }) {
                host.addCredential(to, CloudProviders.CLAUDE_CODE, "oauth_token", token.trim())
            }
            if (ok) onDone()
        }
    }
    SheetLayout(top, actions = { SheetAction(stringResource(R.string.cloud_ai_connect), ::submit, enabled = token.isNotBlank(), loading = busy) }) {
        Steps {
            Step(1, stringResource(R.string.cloud_ai_run_setup_token)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        SETUP_TOKEN_COMMAND,
                        style = happyTextStyle(fontSize = 15, lineHeight = 20).copy(fontFamily = FontFamily.Monospace),
                        color = colors.text,
                        modifier = Modifier.clip(RoundedCornerShape(10.dp)).background(colors.surfaceHigh).padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                    SmallButton(
                        stringResource(R.string.common_copy),
                        { scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(SETUP_TOKEN_COMMAND, SETUP_TOKEN_COMMAND))) } },
                        dark = false,
                        tag = AiProviderTags.COPY,
                    )
                }
            }
            Step(2, stringResource(R.string.cloud_ai_paste_token)) {
                SheetField(
                    token,
                    { token = it; error = null },
                    placeholder = "sk-ant-oat01-…",
                    tag = AiProviderTags.FIELD,
                    enabled = !busy,
                    hidden = true,
                    hint = stringResource(R.string.cloud_ai_token_hint),
                    error = error,
                    onDone = ::submit,
                )
            }
        }
    }
}

private const val SETUP_TOKEN_COMMAND = "claude setup-token"

/** An OpenAI, Anthropic or xAI key, checked with its vendor and kept in [to]. */
@Composable
private fun KeyForm(top: @Composable ColumnScope.() -> Unit, provider: AiProvider, host: InferenceHost, to: CloudDestination, onBusy: (Boolean) -> Unit, onDone: () -> Unit) {
    val key = aiKey(provider)
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    val scope = rememberCoroutineScope()
    var secret by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val failed = stringResource(R.string.cloud_providers_key_failed)
    fun submit() {
        if (busy || secret.isBlank()) return
        com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.ProviderConnect)
        scope.launch {
            val ok = attempt(failed, { busy = it; onBusy(it) }, { error = it }) { host.addCredential(to, key.vendor, "api_key", secret.trim()) }
            if (ok) onDone()
        }
    }
    SheetLayout(top, actions = { SheetAction(stringResource(R.string.cloud_ai_add_key), ::submit, enabled = secret.isNotBlank(), loading = busy) }) {
        SheetField(
            secret,
            { secret = it; error = null },
            placeholder = key.placeholder,
            tag = AiProviderTags.FIELD,
            enabled = !busy,
            label = stringResource(key.label),
            hidden = true,
            monospace = true,
            hint = stringResource(R.string.cloud_ai_key_hint, key.keyVendor),
            error = error,
            onDone = ::submit,
        )
        Text(
            stringResource(R.string.cloud_ai_get_key, key.keyVendor) + " ↗",
            style = happyTextStyle(fontSize = 14, lineHeight = 19, weight = FontWeight.SemiBold),
            color = HappyTheme.colors.textLink,
            modifier = Modifier.padding(top = 8.dp).clip(RoundedCornerShape(6.dp)).clickable(role = Role.Button) { openSignInPage(context, key.url, dark) }.padding(2.dp),
        )
    }
}

/**
 * Amazon Bedrock, the team's: a Bedrock API key, with the region every team
 * Bedrock key routes to, or AWS access keys with their own region.
 */
@Composable
private fun BedrockKeys(top: @Composable ColumnScope.() -> Unit, host: InferenceHost, awsKeys: Boolean, onBusy: (Boolean) -> Unit, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    var aws by remember { mutableStateOf(awsKeys) }
    var secret by remember { mutableStateOf("") }
    var accessKeyId by remember { mutableStateOf("") }
    var region by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val failed = stringResource(R.string.cloud_providers_key_failed)
    val ready = if (aws) accessKeyId.isNotBlank() && secret.isNotBlank() else secret.isNotBlank()
    fun submit() {
        if (busy || !ready) return
        com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.ProviderConnect)
        scope.launch {
            val ok = attempt(failed, { busy = it; onBusy(it) }, { error = it }) {
                val to = CloudDestination.Team
                if (aws) {
                    host.addCredential(to, CloudProviders.BEDROCK, CloudProviders.AWS_KEYS, CloudProviders.awsKeys(accessKeyId, secret, region))
                } else {
                    if (region.isNotBlank()) host.saveBedrockRegion(region.trim())
                    host.addCredential(to, CloudProviders.BEDROCK, "api_key", secret.trim())
                }
            }
            if (ok) onDone()
        }
    }
    SheetLayout(top, actions = { SheetAction(stringResource(R.string.cloud_ai_add_keys), ::submit, enabled = ready, loading = busy) }) {
        Label(stringResource(R.string.cloud_ai_sign_with))
        SegmentedTabs(
            segments = listOf(
                Segment(stringResource(R.string.cloud_ai_bedrock_key), AiProviderTags.field("bedrockKey")),
                Segment(stringResource(R.string.cloud_ai_aws_keys), AiProviderTags.field("awsKeys")),
            ),
            selected = if (aws) 1 else 0,
            onPick = {
                if (!busy) {
                    aws = it == 1
                    secret = ""
                    accessKeyId = ""
                    region = ""
                    error = null
                }
            },
            equal = true,
        )
        Spacer(Modifier.height(16.dp))
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            if (aws) {
                SheetField(accessKeyId, { accessKeyId = it; error = null }, "AKIA…", AiProviderTags.field("accessKeyId"), !busy, label = stringResource(R.string.cloud_ai_access_key_id), monospace = true)
                SheetField(region, { region = it }, "us-east-1", AiProviderTags.field("region"), !busy, label = stringResource(R.string.cloud_ai_region))
                SheetField(
                    secret, { secret = it; error = null }, "", AiProviderTags.FIELD, !busy,
                    label = stringResource(R.string.cloud_ai_secret_access_key), hidden = true, monospace = true,
                    hint = stringResource(R.string.cloud_ai_aws_hint), error = error, onDone = ::submit,
                )
            } else {
                SheetField(
                    secret, { secret = it; error = null }, "ABSK…", AiProviderTags.FIELD, !busy,
                    label = stringResource(R.string.cloud_ai_bedrock_key), hidden = true, monospace = true, error = error,
                )
                SheetField(
                    region, { region = it }, "us-east-1", AiProviderTags.field("region"), !busy,
                    label = stringResource(R.string.cloud_ai_region), hint = stringResource(R.string.cloud_ai_region_hint), onDone = ::submit,
                )
            }
        }
    }
}

/**
 * The team's own endpoint in one form (Settings › Inference's): its name,
 * the ID its models go by (from the name until edited), an https base URL,
 * its model IDs and its key. What the server would refuse is said under
 * its field before anything is sent.
 */
@Composable
private fun CustomForm(top: @Composable ColumnScope.() -> Unit, host: InferenceHost, onBusy: (Boolean) -> Unit, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var id by remember { mutableStateOf("") }
    var idEdited by remember { mutableStateOf(false) }
    var baseUrl by remember { mutableStateOf("") }
    var models by remember { mutableStateOf("") }
    var apiKey by remember { mutableStateOf("") }
    var shown by remember { mutableStateOf<CustomProvider.Problem?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val draft = CustomProvider(name, if (idEdited) id else CustomProvider.idFor(name), baseUrl, models, apiKey)
    val failed = stringResource(R.string.cloud_custom_failed)
    val taken = stringResource(R.string.cloud_custom_exists)
    fun submit() {
        shown = draft.problem()
        if (shown != null || busy) return
        com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.ProviderConnect)
        scope.launch {
            val ok = attempt(failed, { busy = it; onBusy(it) }, { error = it }) {
                try {
                    host.defineCustom(draft)
                } catch (e: CloudProviderException) {
                    if (e.kind == CustomProvider.EXISTS) throw CloudProviderException(e.kind, taken) else throw e
                }
            }
            if (ok) onDone()
        }
    }
    @Composable
    fun problem(field: CustomProvider.Problem, text: Int) = if (shown == field) stringResource(text) else null
    val ready = name.isNotBlank() && baseUrl.isNotBlank() && models.isNotBlank() && apiKey.isNotBlank()
    SheetLayout(top, actions = { SheetAction(stringResource(R.string.cloud_ai_add_endpoint), ::submit, enabled = ready, loading = busy) }) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            SheetField(name, { name = it }, "Acme vLLM", AiProviderTags.field("name"), !busy, label = stringResource(R.string.cloud_custom_name), keyboard = KeyboardType.Text, error = problem(CustomProvider.Problem.Name, R.string.cloud_custom_name_error))
            SheetField(
                draft.id, { id = it.lowercase(); idEdited = true }, "acme", AiProviderTags.field("id"), !busy,
                label = stringResource(R.string.cloud_custom_id), hint = stringResource(R.string.cloud_custom_id_help), error = problem(CustomProvider.Problem.Id, R.string.cloud_custom_id_error),
            )
            SheetField(
                baseUrl, { baseUrl = it }, "https://llm.example.com/v1", AiProviderTags.field("baseUrl"), !busy,
                label = stringResource(R.string.cloud_custom_base_url), keyboard = KeyboardType.Uri, error = problem(CustomProvider.Problem.BaseUrl, R.string.cloud_custom_base_url_error),
            )
            SheetField(
                models, { models = it }, "moonshotai/Kimi-K3.1-Pro", AiProviderTags.field("models"), !busy,
                label = stringResource(R.string.cloud_custom_models), hint = stringResource(R.string.cloud_custom_models_help), error = problem(CustomProvider.Problem.Models, R.string.cloud_custom_models_error),
            )
            SheetField(
                apiKey, { apiKey = it }, stringResource(R.string.cloud_providers_key), AiProviderTags.FIELD, !busy,
                label = stringResource(R.string.cloud_providers_key), hidden = true, monospace = true,
                error = problem(CustomProvider.Problem.ApiKey, R.string.cloud_custom_key_error) ?: error, onDone = ::submit,
            )
        }
    }
}

/** "<Provider> connected", with the way it was connected and who may use it. */
@Composable
private fun Success(provider: AiProvider, way: AiWay, to: CloudDestination, server: String) {
    val colors = HappyTheme.colors
    val who = stringResource(if (to == CloudDestination.Team) R.string.cloud_ai_done_team else R.string.cloud_ai_done_private, server)
    val detail = if (provider == AiProvider.Custom) who else stringResource(R.string.cloud_ai_done_detail, wayLabel(provider, way), who)
    Column(
        Modifier.fillMaxWidth().padding(top = 18.dp, start = 8.dp, end = 8.dp).testTag(AiProviderTags.SUCCESS),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(Modifier.size(56.dp).clip(CircleShape).background(colors.success.copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
            Icon(Ionicon.Checkmark, 26.dp, colors.success)
        }
        Spacer(Modifier.height(14.dp))
        Text(stringResource(R.string.cloud_ai_connected, aiName(provider)), style = happyTextStyle(fontSize = 20, lineHeight = 25, weight = FontWeight.SemiBold), color = colors.text, textAlign = TextAlign.Center)
        Spacer(Modifier.height(6.dp))
        Text(detail, style = happyTextStyle(fontSize = 15, lineHeight = 21), color = colors.textSecondary, textAlign = TextAlign.Center)
    }
}
