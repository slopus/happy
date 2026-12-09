package com.slopus.happy.ui.gates

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.onboarding.EmailAddress
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.TeamInvite
import com.slopus.happy.onboarding.TeamInviteRefusal
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.Plugin
import com.slopus.happy.plugins.PluginsState
import com.slopus.happy.ui.components.Avatar
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.CloudAction
import com.slopus.happy.ui.connection.CloudField
import com.slopus.happy.ui.connection.CloudSpec
import com.slopus.happy.ui.connection.CloudFrame
import com.slopus.happy.ui.connection.NotePill
import com.slopus.happy.ui.plugins.PluginMark
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

object OnboardingStepTags {
    const val INVITE_EMAIL = "cloudOnboarding.inviteEmail"
    const val MORE = "cloudOnboarding.morePlugins"
    fun plugin(id: String) = "cloudOnboarding.plugin.$id"
    fun sent(index: Int) = "cloudOnboarding.sent.$index"
}

/** The plugins gate's catalog, read as Plugins reads it, and opening a plugin's own page. */
class PluginsHost(
    val state: StateFlow<PluginsState>,
    val open: (pluginKey: String) -> Unit,
    val refresh: () -> Unit,
)

/** Runs [act] once at a time, saying [failed] where it threw. */
@Composable
private fun rememberRunner(): Runner {
    val scope = rememberCoroutineScope()
    return remember { Runner(scope) }
}

private class Runner(private val scope: kotlinx.coroutines.CoroutineScope) {
    var running by mutableStateOf<Int?>(null)
    var problem by mutableStateOf<String?>(null)

    fun run(which: Int, failed: String, act: suspend () -> Unit) {
        if (running != null) return
        running = which
        problem = null
        scope.launch {
            try {
                act()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                problem = failed
            } finally {
                running = null
            }
        }
    }
}

@Composable
private fun Problem(text: String?) {
    text?.let { Box(Modifier.testTag(CloudOnboardingTags.PROBLEM)) { NotePill(it, HappyTheme.colors.textDestructive) } }
}

/** Skip for now, on an optional step still open; the step goes once skipped. */
@Composable
private fun skipAction(actions: OnboardingActions, runner: Runner, gateId: String?): CloudAction? {
    if (!actions.skippable || actions.done || gateId == null) return null
    val failed = stringResource(R.string.cloud_onboarding_couldnt_skip)
    return CloudAction(stringResource(R.string.cloud_onboarding_skip), { runner.run(1, failed) { actions.skip(gateId) } }, enabled = runner.running == null)
}

/**
 * The inference gate, desktop's AI step: the providers the server offers on
 * the page under the llama ([AiProviderRows]), each with how many of its
 * accounts are connected; a row or its Add another opens that provider's
 * sheet ([AiProviderSheet]), never the chooser. After a connection the step
 * stays for more accounts: Continue, on once an account is connected or the
 * server says the gate is done, leaves it. Skip for now while optional.
 */
@Composable
internal fun InferenceStep(gate: OnboardingGate, actions: OnboardingActions, server: String) {
    val host = actions.inference
    val runner = rememberRunner()
    val capabilities = host?.capabilities?.collectAsStateWithLifecycle()?.value
    val state = host?.providers?.collectAsStateWithLifecycle()?.value
    val custom = host?.customCount?.collectAsStateWithLifecycle()?.value ?: 0
    val connections = (state as? CloudProvidersSource.State.Loaded)?.connections.orEmpty()
    val providers = if (host == null || host.allowed.isEmpty()) emptyList() else aiProviders(capabilities, host.team)
    val accounts = { provider: AiProvider -> aiAccounts(provider, connections, custom) }
    val connected = providers.any { accounts(it) > 0 }
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_inference_title),
        onBack = actions.onBack,
        closeAction = exitAction(actions),
        body = stringResource(R.string.cloud_onboarding_inference_body),
        art = R.raw.state_llama,
        primary = CloudAction(stringResource(R.string.common_continue), actions.leave, enabled = (connected || actions.done) && runner.running == null),
        secondary = skipAction(actions, runner, gate.id),
    ) {
        when {
            host == null || host.allowed.isEmpty() -> NotePill(stringResource(R.string.cloud_onboarding_inference_not_allowed), null)
            capabilities == null -> CircularProgressIndicator(color = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText, strokeWidth = 2.5.dp, modifier = Modifier.padding(8.dp))
            else -> AiProviderRows(providers, accounts, onOpen = { open = it.name })
        }
        Problem(runner.problem)
    }
    val shown = open?.let { name -> AiProvider.entries.firstOrNull { it.name == name } }
    if (shown != null && host != null) AiProviderSheet(shown, host, server, onDismiss = { open = null })
}

/** One row of the plugins gate: a plugin and whether it is connected. */
internal data class PluginRow(val key: String, val id: String, val name: String, val required: Boolean, val active: Boolean)

private const val GITHUB = "github"

/**
 * The gate's rows on a phone: GitHub first wherever it is offered, then the
 * plugins the server needs, in its order; each connected as the catalog's
 * installations say, else as the gate did. Every other tool is only shown
 * ([morePlugins]), never set up here.
 */
internal fun pluginRows(gate: OnboardingGate.Kind.Plugins, state: PluginsState): List<PluginRow> {
    val snapshot = (state as? PluginsState.Loaded)?.snapshot
    fun active(key: String, fallback: Boolean) =
        snapshot?.installationsOf(key)?.any { it.status == InstallationStatus.Active } ?: fallback
    fun row(p: OnboardingGate.Kind.Plugins.Plugin, required: Boolean): PluginRow {
        val plugin = snapshot?.plugins?.firstOrNull { it.id == p.id }
        return PluginRow(plugin?.key ?: p.id, p.id, plugin?.name ?: p.name, required, active(plugin?.key ?: p.id, p.active))
    }
    val needed = gate.plugins.filter { it.required || it.id in gate.required }
    val github = gate.plugins.firstOrNull { it.id == GITHUB }?.let { row(it, it in needed) }
        ?: snapshot?.plugins?.firstOrNull { it.id == GITHUB && !it.feature }?.let { PluginRow(it.key, it.id, it.name, required = false, active = active(it.key, false)) }
    return listOfNotNull(github) + needed.filter { it.id != GITHUB }.map { row(it, required = true) }
}

/** The other tools the team can connect later, from Plugins: the catalog's integrations not in [pluginRows], as a promise. */
internal fun morePlugins(gate: OnboardingGate.Kind.Plugins, state: PluginsState): List<Plugin> {
    val shown = pluginRows(gate, state).map { it.id }.toSet()
    return (state as? PluginsState.Loaded)?.snapshot?.plugins.orEmpty().filter { !it.feature && it.id !in shown }
}

/**
 * The plugins gate on a phone: GitHub at the top, then any plugin the
 * server needs, each with Set up (its own page, pushed over the flow) or
 * Connected. Every other tool is only shown, as icons under the rows:
 * setting them up is for a computer, or Plugins later. Read again on
 * coming back. Continue, once nothing needed is left, moves on: skipping
 * the gate while it is optional and still open.
 */
@Composable
internal fun PluginsStep(plugins: OnboardingGate.Kind.Plugins, actions: OnboardingActions, gateId: String = "plugins") {
    val host = actions.plugins
    val state = host?.state?.collectAsStateWithLifecycle()?.value ?: PluginsState.Loading
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { host?.refresh?.invoke() }
    val runner = rememberRunner()
    val rows = pluginRows(plugins, state)
    val more = morePlugins(plugins, state).take(MORE_ICONS)
    val github = rows.any { it.id == GITHUB }
    val skip = skipAction(actions, runner, gateId)
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_plugins_title),
        onBack = actions.onBack,
        closeAction = exitAction(actions),
        body = stringResource(if (github) R.string.cloud_onboarding_plugins_body_github else R.string.cloud_onboarding_plugins_body),
        art = R.raw.state_wand,
        primary = when {
            state == PluginsState.Failed -> CloudAction(stringResource(R.string.cloud_onboarding_try_again), { host?.refresh?.invoke() })
            actions.done -> continueAction(actions)
            // Continue past it while optional: what is left is for Plugins later.
            skip != null && rows.all { !it.required || it.active } -> CloudAction(stringResource(R.string.common_continue), skip.onClick, enabled = skip.enabled)
            else -> null
        },
    ) {
        if (state == PluginsState.Loading && rows.isEmpty()) {
            val text = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText
            CircularProgressIndicator(color = text, strokeWidth = 2.5.dp, modifier = Modifier.padding(8.dp))
        }
        Column(verticalArrangement = Arrangement.spacedBy(CloudSpec.rowGap)) {
            for (row in rows) PluginGateRow(row, onOpen = { host?.open?.invoke(row.key) })
        }
        if (more.isNotEmpty()) MoreTools(more)
        if (state == PluginsState.Failed) Problem(stringResource(R.string.cloud_onboarding_plugins_failed))
        Problem(runner.problem)
    }
}

/** At most this many of the other tools' icons; Plugins lists every one. */
private const val MORE_ICONS = 12

/** The other tools, shown and not set up here: their icons, and that they connect later. */
@Composable
private fun MoreTools(plugins: List<Plugin>) {
    Column(Modifier.fillMaxWidth().padding(top = 16.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        FlowRow(
            Modifier.fillMaxWidth().testTag(OnboardingStepTags.MORE),
            horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            for (plugin in plugins) PluginMark(plugin.image, 36.dp)
        }
        Text(
            stringResource(R.string.cloud_onboarding_plugins_more, plugins.take(3).joinToString(", ") { it.name }),
            style = happyTextStyle(fontSize = 15, lineHeight = 21),
            color = HappyTheme.colors.textSecondary,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun PluginGateRow(row: PluginRow, onOpen: () -> Unit) {
    val colors = HappyTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(CloudSpec.rowRadius))
            .background(colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA))
            .clickable(enabled = !row.active, role = Role.Button, onClick = onOpen)
            .padding(horizontal = CloudSpec.rowPadding, vertical = 12.dp)
            .testTag(OnboardingStepTags.plugin(row.id)),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Text(row.name, style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold), color = colors.text)
            if (row.required && !row.active) {
                Text(stringResource(R.string.cloud_onboarding_required), style = happyTextStyle(fontSize = 13, lineHeight = 18), color = colors.textSecondary)
            }
        }
        if (row.active) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(Ionicon.CheckmarkCircle, 18.dp, colors.textSecondary)
                Text(stringResource(R.string.cloud_onboarding_connected), style = happyTextStyle(fontSize = 15, lineHeight = 20), color = colors.textSecondary)
            }
        } else {
            Text(stringResource(R.string.cloud_onboarding_set_up), style = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold), color = colors.textLink)
        }
    }
}

/** The teammates gate's invites, made on the server; a link goes out from the share sheet. */
class TeammatesHost(
    val invite: suspend (email: String?) -> TeamInvite,
    val share: (link: String) -> Unit,
)

/** An invite sent from the teammates step: to [email], or a link when null. */
internal data class SentInvite(val email: String?, val invite: TeamInvite)

/**
 * The teammates gate: inviting people by email (`POST /v0/invites`), one
 * address after another, each a row under the field once sent: Sent, or
 * Share where its email didn't go out. A server that can't send email
 * makes a link instead, shared from the share sheet; one without the
 * route sends the person to the web. The first invite completes the
 * gate, but the step stays for more until Continue. Skip for now while
 * optional and nothing is sent.
 */
@Composable
internal fun TeammatesStep(server: String, actions: OnboardingActions, gateId: String = "teammates") {
    val host = actions.teammates
    var email by rememberSaveable { mutableStateOf("") }
    val sent = remember { mutableStateListOf<SentInvite>() }
    var linksOnly by rememberSaveable { mutableStateOf(false) }
    var unsupported by rememberSaveable { mutableStateOf(false) }
    var note by remember { mutableStateOf<String?>(null) }
    val runner = rememberRunner()
    val context = LocalContext.current
    val failed = stringResource(R.string.cloud_onboarding_invite_failed)
    val noEmail = stringResource(R.string.cloud_onboarding_no_email)
    val onWeb = stringResource(R.string.cloud_onboarding_invites_on_web)
    val address = email.trim()

    fun send(to: String?) {
        if (host == null) return
        note = null
        runner.run(0, failed) {
            // The invite completes the gate; the step stays for more until Continue.
            try {
                val invite = host.invite(to)
                sent += SentInvite(to, invite)
                if (to == null) invite.link?.let(host.share) else email = ""
                runCatching { actions.check() }
            } catch (e: TeamInviteRefusal.EmailNotConfigured) {
                linksOnly = true
                note = noEmail
            } catch (e: TeamInviteRefusal.Unsupported) {
                unsupported = true
                note = onWeb
            } catch (e: TeamInviteRefusal.Refused) {
                runner.problem = e.message ?: failed
            }
        }
    }

    val primary = when {
        unsupported -> actions.web?.let { url -> CloudAction(stringResource(R.string.cloud_onboarding_open_web), { openUrl(context, url) }) }
        linksOnly && sent.isEmpty() && !actions.done -> CloudAction(stringResource(R.string.cloud_onboarding_share_invite_link), { send(null) }, enabled = runner.running == null, loading = runner.running == 0)
        linksOnly || (address.isEmpty() && (sent.isNotEmpty() || actions.done)) -> CloudAction(stringResource(R.string.common_continue), actions.leave, enabled = runner.running == null)
        else -> CloudAction(
            stringResource(R.string.cloud_onboarding_send_invite),
            { send(address) },
            enabled = EmailAddress.looksValid(address) && runner.running == null,
            loading = runner.running == 0,
        )
    }
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_teammates_title),
        onBack = actions.onBack,
        closeAction = exitAction(actions),
        body = stringResource(R.string.cloud_onboarding_teammates_body, server),
        art = R.raw.state_open_hands,
        primary = primary,
        secondary = skipAction(actions, runner, gateId.takeIf { sent.isEmpty() }),
    ) {
        if (!linksOnly && !unsupported) {
            CloudField(
                value = email,
                onChange = {
                    email = it.take(254)
                    runner.problem = null
                },
                placeholder = stringResource(R.string.cloud_onboarding_email_placeholder),
                tag = OnboardingStepTags.INVITE_EMAIL,
                enabled = runner.running == null,
                keyboard = KeyboardType.Email,
                ime = ImeAction.Send,
                autofill = ContentType.EmailAddress,
                onIme = { if (EmailAddress.looksValid(address)) send(address) },
            )
        }
        if (sent.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(CloudSpec.rowGap)) {
                sent.forEachIndexed { index, item -> SentInviteRow(index, item, onShare = { link -> host?.share?.invoke(link) }) }
            }
        }
        note?.let { NotePill(it, null) }
        Problem(runner.problem)
    }
}

@Composable
private fun SentInviteRow(index: Int, item: SentInvite, onShare: (String) -> Unit) {
    val colors = HappyTheme.colors
    val link = item.invite.link
    // A link to share by hand: one made as a link, or an email that didn't go out.
    val shares = link != null && (item.email == null || item.invite.emailFailed)
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(CloudSpec.rowRadius))
            .background(colors.surface.copy(alpha = CloudSpec.SURFACE_ALPHA))
            .padding(horizontal = CloudSpec.rowPadding, vertical = 10.dp)
            .testTag(OnboardingStepTags.sent(index)),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (item.email != null) {
            Avatar(item.email, 36.dp, animated = false)
        } else {
            Box(Modifier.size(36.dp).clip(CircleShape).background(colors.surfaceHigh), contentAlignment = Alignment.Center) {
                Icon(Ionicon.LinkOutline, 20.dp, colors.text)
            }
        }
        Column(Modifier.weight(1f)) {
            Text(
                item.email ?: stringResource(R.string.cloud_onboarding_invite_link),
                style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold),
                color = colors.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            // As desktop's: the address alone, Invited at the end; one not mailed says so under it.
            val subtitle = when {
                item.email == null -> R.string.cloud_onboarding_invite_link_note
                item.invite.emailFailed -> R.string.cloud_onboarding_email_failed
                else -> null
            }
            if (subtitle != null) Text(stringResource(subtitle), style = happyTextStyle(fontSize = 13, lineHeight = 18), color = colors.textSecondary)
        }
        if (shares) {
            Text(
                stringResource(R.string.cloud_onboarding_share),
                style = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold),
                color = colors.textLink,
                modifier = Modifier
                    .clip(RoundedCornerShape(50))
                    .clickable(role = Role.Button) { onShare(link!!) }
                    .padding(horizontal = 8.dp, vertical = 6.dp),
            )
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                Icon(Ionicon.CheckmarkCircle, 18.dp, colors.textSecondary)
                Text(stringResource(R.string.cloud_onboarding_sent), style = happyTextStyle(fontSize = 15, lineHeight = 20), color = colors.textSecondary)
            }
        }
    }
}

/** What came of Turn on notifications. */
enum class PushOutcome { Registered, Denied, Unsupported }

/** The mobileApp gate's push: asking Android, then registering this phone on the server. */
class NotificationsHost(
    /** Asks for notifications where they can still be asked for, then registers; throws where the server didn't take it. */
    val turnOn: suspend () -> PushOutcome,
    /** The app's notification settings. */
    val openSettings: () -> Unit,
    /** Happy on Google Play, for a build that can't get notifications. */
    val store: () -> Unit,
)

/**
 * The mobileApp gate, on the phone: the app is here already, so what the
 * server waits for is this phone's push registration. Turn on
 * notifications asks Android, then registers, and the server says the
 * gate is done. Turned off for Happy, it opens the settings, and coming
 * back registers quietly; a build without push offers Google Play's.
 * Once the server says the gate is done, Continue. Skip for now while
 * optional.
 */
@Composable
internal fun NotificationsStep(actions: OnboardingActions, gateId: String = "mobileApp") {
    val host = actions.notifications
    var next by rememberSaveable { mutableStateOf(PushOutcome.Registered) }
    var note by remember { mutableStateOf<String?>(null) }
    val runner = rememberRunner()
    val failed = stringResource(R.string.cloud_onboarding_notifications_failed)
    val off = stringResource(R.string.cloud_onboarding_notifications_off)
    val unsupported = stringResource(R.string.cloud_onboarding_notifications_unsupported)
    val primary = if (actions.done) continueAction(actions) else when (next) {
        PushOutcome.Registered -> CloudAction(
            stringResource(R.string.cloud_onboarding_turn_on_notifications),
            {
                if (host == null) {
                    next = PushOutcome.Unsupported
                    note = unsupported
                } else {
                    note = null
                    runner.run(0, failed) {
                        when (host.turnOn()) {
                            PushOutcome.Registered -> actions.check()
                            PushOutcome.Denied -> { next = PushOutcome.Denied; note = off }
                            PushOutcome.Unsupported -> { next = PushOutcome.Unsupported; note = unsupported }
                        }
                    }
                }
            },
            enabled = runner.running == null,
            loading = runner.running == 0,
        )
        PushOutcome.Denied -> CloudAction(stringResource(R.string.cloud_onboarding_open_settings), { host?.openSettings?.invoke() })
        PushOutcome.Unsupported -> CloudAction(stringResource(R.string.cloud_onboarding_update_action), { host?.store?.invoke() })
    }
    CloudFrame(
        pinActions = true,
        raised = true,
        title = stringResource(R.string.cloud_onboarding_notifications_title),
        onBack = actions.onBack,
        closeAction = exitAction(actions),
        body = stringResource(R.string.cloud_onboarding_notifications_body),
        art = R.raw.state_owl,
        primary = primary,
        secondary = skipAction(actions, runner, gateId),
    ) {
        note?.let { NotePill(it, null) }
        Problem(runner.problem)
    }
}
