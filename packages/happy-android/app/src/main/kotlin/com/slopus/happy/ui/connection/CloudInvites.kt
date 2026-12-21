package com.slopus.happy.ui.connection

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.produceState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.analytics.AnalyticsAccount
import com.slopus.happy.analytics.AnalyticsReasons
import com.slopus.happy.analytics.InviteSurface
import com.slopus.happy.analytics.Screen
import com.slopus.happy.analytics.OverlayShown
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.InviteSource
import com.slopus.happy.agent.ServerInvite
import com.slopus.happy.agent.ServerInvites
import com.slopus.happy.agent.ServerPermissions
import com.slopus.happy.agent.ServerTeam
import com.slopus.happy.agent.Team
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.onboarding.EmailAddress
import com.slopus.happy.onboarding.TeamInviteRefusal
import com.slopus.happy.onboarding.TeamInvites
import com.slopus.happy.text.pluralResource
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.PageProgressIndicator
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.layout.ContentTokens
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What the invite sheet says about the last thing it did, under its buttons: shown until the next. */
@Immutable
internal sealed interface InviteNotice {
    /** A link just made, shown this once: the server keeps none. */
    data class Link(val link: String) : InviteNotice
    data class Sent(val email: String) : InviteNotice
    /** The invite was made, but its email didn't go out (at [at]); [inviteId] can be resent a minute after. */
    data class EmailFailed(val email: String, val inviteId: String, val at: Long) : InviteNotice
    /** Why a make, resend or revoke was refused: our words ([words]), else the server's ([said]). */
    data class Refused(val words: Int, val said: String? = null) : InviteNotice
}

/** What the sheet is waiting on: making an email or a link invite, or resending or revoking one. */
internal sealed interface InviteBusy {
    data object Email : InviteBusy
    data object Link : InviteBusy
    data class Invite(val id: String) : InviteBusy
}

/** Why an invite change was refused, in our words where it has a code we know; the server's otherwise. */
internal fun inviteRefusal(e: Exception): InviteNotice.Refused = when {
    e is TeamInviteRefusal.EmailNotConfigured -> InviteNotice.Refused(R.string.cloud_invites_no_email)
    e is TeamInviteRefusal.Refused && e.status == 429 -> InviteNotice.Refused(R.string.cloud_invites_rate_limited)
    e is TeamInviteRefusal.Refused && e.code == "not_held" -> InviteNotice.Refused(R.string.cloud_team_refused_not_held)
    e is TeamInviteRefusal.Refused && e.code == "not_owner" -> InviteNotice.Refused(R.string.cloud_team_refused_not_owner)
    e is TeamInviteRefusal.Refused && e.code == "forbidden" -> InviteNotice.Refused(R.string.problem_forbidden)
    e is TeamInviteRefusal.Refused -> InviteNotice.Refused(R.string.cloud_failed, e.message?.takeIf(String::isNotBlank))
    e is AgentApiException && e.status == 429 -> InviteNotice.Refused(R.string.cloud_invites_rate_limited)
    e is AgentApiException && e.code == "email_not_configured" -> InviteNotice.Refused(R.string.cloud_invites_no_email)
    e is AgentApiException && e.code == "not_owner" -> InviteNotice.Refused(R.string.cloud_team_refused_not_owner)
    e is AgentApiException && (e.status == 409 || e.status == 404) -> InviteNotice.Refused(R.string.cloud_invites_not_pending)
    e is AgentApiException && e.code == "forbidden" -> InviteNotice.Refused(R.string.problem_forbidden)
    else -> InviteNotice.Refused(R.string.cloud_failed)
}

/**
 * The custom teams the reader may invite people into: those whose own
 * permissions they hold (docs/teams.md 3.5; owners hold everything). The
 * server still decides, and says `not_held` for a team that holds more
 * through a team it is in.
 */
internal fun invitableTeams(teams: List<ServerTeam>, permissions: ServerPermissions): List<ServerTeam> =
    teams.filter { !it.builtIn && (permissions.owner || !permissions.gated || permissions.granted.containsAll(it.permissions)) }

/**
 * Members' invites, desktop's invite sheet as a Material bottom sheet
 * (full height, [ContentTokens.sheetMaxWidth] wide): an email and Send
 * invite, the custom teams new people join as (chips, none for Members),
 * Create link, one notice, then the pending invites with Resend and
 * Revoke (confirmed), and the past ones. Changes go to the server at once
 * and the list is read again after each, on opening and every
 * [InviteSource.POLL_MS] while open (no event says an invite was accepted
 * or ran out).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CloudInvitesSheet(
    client: AgentClient,
    invites: InviteSource,
    team: Team?,
    permissions: ServerPermissions,
    onDismiss: () -> Unit,
    /** The server's account as analytics names it, read as each action begins. */
    analyticsAccount: () -> AnalyticsAccount = { AnalyticsAccount.None },
) {
    val state by invites.invites.collectAsStateWithLifecycle()
    OverlayShown(Screen.TeamInvites, analyticsAccount)
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    var email by rememberSaveable { mutableStateOf("") }
    var picked by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var busy by remember { mutableStateOf<InviteBusy?>(null) }
    var notice by remember { mutableStateOf<InviteNotice?>(null) }
    var revoking by remember { mutableStateOf<ServerInvite?>(null) }
    val teams = remember(team, permissions) { invitableTeams(team?.teams.orEmpty(), permissions) }
    // The clock, for expiries and Resend's minute; and a read now and every so often, for what no event says.
    val now by produceState(System.currentTimeMillis()) {
        while (true) {
            delay(CLOCK_MS)
            value = System.currentTimeMillis()
        }
    }
    LaunchedEffect(invites) {
        while (true) {
            invites.retry()
            delay(InviteSource.POLL_MS)
        }
    }
    // A revoke asked of an invite that has since stopped being pending goes back to the list.
    LaunchedEffect(state, revoking) {
        val asked = revoking ?: return@LaunchedEffect
        val listed = (state as? InviteSource.State.Loaded)?.invites ?: return@LaunchedEffect
        if (listed.none { it.id == asked.id && it.status == ServerInvite.Status.Pending }) revoking = null
    }

    fun act(what: InviteBusy, work: suspend () -> InviteNotice?) {
        if (busy != null) return
        busy = what
        notice = null
        scope.launch {
            notice = try {
                work()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                inviteRefusal(e)
            } finally {
                busy = null
                invites.retry()
            }
        }
    }

    val address = email.trim()
    val chosen = picked.filter { id -> teams.any { it.id == id } }
    TrackOverlay(true, onDismiss)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetMaxWidth = ContentTokens.sheetMaxWidth,
        containerColor = HappyTheme.colors.surface,
        modifier = Modifier.testTag(CloudInvitesTags.SHEET),
    ) {
        SheetStatusIcons()
        CloudInvitesPanel(
            invites = state,
            teams = teams,
            teamName = { id -> team?.teamName(id) ?: id },
            email = email,
            onEmail = { email = it.take(254); notice = null },
            picked = chosen,
            onPick = { id -> picked = if (id in chosen) chosen - id else chosen + id },
            busy = busy,
            notice = notice,
            onSend = {
                act(InviteBusy.Email) {
                    val account = analyticsAccount()
                    com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.InviteSendEmail)
                    val made = com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.InviteEmailSend) { TeamInvites.invite(client, address, chosen) }
                    AnalyticsReasons.inviteCreated(link = false, InviteSurface.Settings, account)
                    email = ""
                    if (made.emailFailed) InviteNotice.EmailFailed(address, made.id, System.currentTimeMillis()) else InviteNotice.Sent(address)
                }
            },
            onLink = {
                act(InviteBusy.Link) {
                    val account = analyticsAccount()
                    com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.InviteCreateLink)
                    val made = com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.InviteLinkCreate) { TeamInvites.invite(client, null, chosen) }
                    AnalyticsReasons.inviteCreated(link = true, InviteSurface.Settings, account)
                    made.link?.let { InviteNotice.Link(it) } ?: InviteNotice.Refused(R.string.cloud_failed)
                }
            },
            onCopy = { link -> scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(link, link))) } },
            onShare = { link -> shareInviteLink(context, link) },
            onResend = { id ->
                val to = (state as? InviteSource.State.Loaded)?.invites?.firstOrNull { it.id == id }?.email ?: (notice as? InviteNotice.EmailFailed)?.email
                act(InviteBusy.Invite(id)) {
                    val went = ServerInvites.resend(client, id)
                    to?.let { if (went) InviteNotice.Sent(it) else InviteNotice.EmailFailed(it, id, System.currentTimeMillis()) }
                }
            },
            onRevoke = { revoking = it },
            onRetry = invites::retry,
            now = now,
        )
    }
    revoking?.let { invite ->
        HappyAlert(
            Alert(
                title = stringResource(R.string.cloud_invites_revoke_title),
                message = invite.email?.let { stringResource(R.string.cloud_invites_revoke_message, it) }
                    ?: stringResource(R.string.cloud_invites_revoke_link_message),
                buttons = listOf(
                    AlertButton(stringResource(R.string.common_cancel)) { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Cancel) },
                    AlertButton(stringResource(R.string.cloud_invites_revoke), destructive = true) {
                        com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.InviteRevoke)
                        act(InviteBusy.Invite(invite.id)) { com.slopus.happy.analytics.configuring(com.slopus.happy.analytics.ConfigAction.InviteRevoke) { ServerInvites.revoke(client, invite.id) }; null }
                    },
                ),
            ),
            onDismiss = { revoking = null },
        )
    }
}

object CloudInvitesTags {
    const val SHEET = "cloud.invites.sheet"
    const val PENDING = "cloud.invites.pending"
    const val PAST = "cloud.invites.past"
    const val NONE = "cloud.invites.none"
}

/**
 * [CloudInvitesSheet]'s content: 24 in, 12 between its parts. The title
 * (20/26), the email field and its teams' chips, "New people join as …",
 * Send invite and Create link side by side (48 high), the [notice], then
 * Pending and Past, each a list of 56 rows (who, and what it gives and when
 * it runs out or how it ended), the pending ones with Resend (email only,
 * a minute after it last went) and Revoke.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CloudInvitesPanel(
    invites: InviteSource.State,
    teams: List<ServerTeam>,
    teamName: (String) -> String,
    email: String,
    onEmail: (String) -> Unit,
    picked: List<String>,
    onPick: (String) -> Unit,
    busy: InviteBusy?,
    notice: InviteNotice?,
    onSend: () -> Unit,
    onLink: () -> Unit,
    onCopy: (String) -> Unit,
    onShare: (String) -> Unit,
    onResend: (String) -> Unit,
    onRevoke: (ServerInvite) -> Unit,
    onRetry: () -> Unit,
    now: Long = System.currentTimeMillis(),
) {
    val colors = HappyTheme.colors
    val valid = EmailAddress.looksValid(email.trim())
    Column(
        Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = InvitesSpec.inset)
            .padding(bottom = InvitesSpec.inset),
        verticalArrangement = Arrangement.spacedBy(InvitesSpec.gap),
    ) {
        Text(stringResource(R.string.cloud_invites), style = InvitesSpec.title, color = colors.text, modifier = Modifier.semantics { heading() })
        OutlinedTextField(
            value = email,
            onValueChange = onEmail,
            label = { Text(stringResource(R.string.cloud_invites_email)) },
            placeholder = { Text(stringResource(R.string.cloud_onboarding_email_placeholder)) },
            singleLine = true,
            enabled = busy == null,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Send),
            keyboardActions = KeyboardActions(onSend = { if (valid) onSend() }),
            modifier = Modifier.fillMaxWidth().testTag(CloudTags.INVITE_EMAIL),
        )
        if (teams.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                teams.forEach { team ->
                    FilterChip(
                        selected = team.id in picked,
                        onClick = { onPick(team.id) },
                        label = { Text(team.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        enabled = busy == null,
                        modifier = Modifier.testTag(CloudTags.inviteTeam(team.id)),
                    )
                }
            }
        }
        val grant = if (picked.isEmpty()) stringResource(R.string.cloud_role_member) else picked.joinToString(", ", transform = teamName)
        Text(stringResource(R.string.cloud_invites_joins_as, grant), style = InvitesSpec.detail, color = colors.textSecondary)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = onSend,
                enabled = valid && busy == null,
                modifier = Modifier.weight(1f).heightIn(min = InvitesSpec.button).testTag(CloudTags.INVITE_SEND),
            ) {
                if (busy == InviteBusy.Email) PageProgressIndicator(Modifier.size(18.dp), color = LocalContentColor.current, strokeWidth = 2.dp) else Text(stringResource(R.string.cloud_onboarding_send_invite), maxLines = 1)
            }
            OutlinedButton(
                onClick = onLink,
                enabled = busy == null,
                modifier = Modifier.weight(1f).heightIn(min = InvitesSpec.button).testTag(CloudTags.INVITE_LINK),
            ) {
                if (busy == InviteBusy.Link) PageProgressIndicator(Modifier.size(18.dp), color = LocalContentColor.current, strokeWidth = 2.dp) else Text(stringResource(R.string.cloud_invites_create_link), maxLines = 1)
            }
        }
        if (notice != null) InviteNoticeView(notice, busy, now, onCopy, onShare, onResend)
        else Text(stringResource(R.string.cloud_invites_link_note), style = InvitesSpec.detail, color = colors.textSecondary, modifier = Modifier.testTag(CloudTags.INVITE_NOTICE))
        InviteLists(invites, teamName, busy, onResend, onRevoke, onRetry, now)
    }
}

@Composable
private fun InviteNoticeView(notice: InviteNotice, busy: InviteBusy?, now: Long, onCopy: (String) -> Unit, onShare: (String) -> Unit, onResend: (String) -> Unit) {
    val colors = HappyTheme.colors
    Column(Modifier.fillMaxWidth().testTag(CloudTags.INVITE_NOTICE)) {
        when (notice) {
            is InviteNotice.Link -> {
                OutlinedTextField(
                    value = notice.link,
                    onValueChange = {},
                    readOnly = true,
                    singleLine = true,
                    supportingText = { Text(stringResource(R.string.cloud_invites_link_made)) },
                    modifier = Modifier.fillMaxWidth().testTag(CloudTags.INVITE_MADE_LINK),
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    TextButton({ onCopy(notice.link) }) { Text(stringResource(R.string.cloud_invites_copy_link)) }
                    TextButton({ onShare(notice.link) }) { Text(stringResource(R.string.cloud_invites_share_link)) }
                }
            }
            is InviteNotice.Sent -> Text(stringResource(R.string.cloud_invites_sent, notice.email), style = InvitesSpec.detail, color = colors.text)
            is InviteNotice.EmailFailed -> Row(verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.cloud_invites_email_failed, notice.email), style = InvitesSpec.detail, color = colors.textDestructive, modifier = Modifier.weight(1f))
                TextButton({ onResend(notice.inviteId) }, enabled = busy == null && now - notice.at >= ServerInvite.RESEND_AFTER_MS) { Text(stringResource(R.string.cloud_invites_resend)) }
            }
            is InviteNotice.Refused -> Text(notice.said ?: stringResource(notice.words), style = InvitesSpec.detail, color = colors.textDestructive)
        }
    }
}

@Composable
private fun InviteLists(
    invites: InviteSource.State,
    teamName: (String) -> String,
    busy: InviteBusy?,
    onResend: (String) -> Unit,
    onRevoke: (ServerInvite) -> Unit,
    onRetry: () -> Unit,
    now: Long,
) {
    val colors = HappyTheme.colors
    when (invites) {
        InviteSource.State.Loading -> Row(Modifier.fillMaxWidth().heightIn(min = InvitesSpec.row), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.cloud_invites_reading), style = InvitesSpec.detail, color = colors.textSecondary)
        }
        InviteSource.State.Failed -> Row(Modifier.fillMaxWidth().heightIn(min = InvitesSpec.row), verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.cloud_failed), style = InvitesSpec.detail, color = colors.textSecondary, modifier = Modifier.weight(1f))
            TextButton(onRetry) { Text(stringResource(R.string.team_server_try_again)) }
        }
        is InviteSource.State.Loaded -> {
            val (pending, past) = invites.invites.partition { it.status == ServerInvite.Status.Pending }
            Section(stringResource(R.string.cloud_invites_pending), CloudInvitesTags.PENDING)
            if (pending.isEmpty()) {
                Text(stringResource(R.string.cloud_invites_none), style = InvitesSpec.detail, color = colors.textSecondary, modifier = Modifier.testTag(CloudInvitesTags.NONE))
            }
            pending.forEachIndexed { index, invite ->
                if (index > 0) HorizontalDivider(color = colors.divider)
                InviteRow(invite, inviteDetail(invite, teamName, now)) {
                    if (invite.email != null) {
                        TextButton({ onResend(invite.id) }, enabled = busy == null && invite.resendable(now)) { Text(stringResource(R.string.cloud_invites_resend)) }
                    }
                    TextButton({ onRevoke(invite) }, enabled = busy == null, modifier = Modifier.testTag(CloudTags.inviteRevoke(invite.id))) {
                        if (busy == InviteBusy.Invite(invite.id)) PageProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp) else Text(stringResource(R.string.cloud_invites_revoke), color = colors.textDestructive)
                    }
                }
            }
            if (past.isNotEmpty()) {
                Spacer(Modifier.height(4.dp))
                Section(stringResource(R.string.cloud_invites_past), CloudInvitesTags.PAST)
                past.forEachIndexed { index, invite ->
                    if (index > 0) HorizontalDivider(color = colors.divider)
                    InviteRow(invite, inviteDetail(invite, teamName, now)) {}
                }
            }
        }
    }
}

@Composable
private fun Section(title: String, tag: String) {
    Text(title, style = InvitesSpec.section, color = HappyTheme.colors.textSecondary, modifier = Modifier.padding(top = 8.dp).testTag(tag).semantics { heading() })
}

@Composable
private fun InviteRow(invite: ServerInvite, detail: String, actions: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    // A pending invite whose email didn't go out says so first, in red (desktop's).
    val failed = invite.status == ServerInvite.Status.Pending && invite.delivery == "failed"
    val line = if (!failed) AnnotatedString(detail) else buildAnnotatedString {
        withStyle(SpanStyle(color = colors.textDestructive)) { append(stringResource(R.string.cloud_invites_email_failed_short)) }
        append(" · ")
        append(detail)
    }
    Row(Modifier.fillMaxWidth().heightIn(min = InvitesSpec.row).testTag(CloudTags.invite(invite.id)), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
            Text(invite.email ?: stringResource(R.string.cloud_invites_link), style = InvitesSpec.name, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(line, style = InvitesSpec.detail, color = colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        actions()
    }
}

/** An invite's line, desktop's: what it gives, then when a pending one runs out or how a past one ended. */
@Composable
internal fun inviteDetail(invite: ServerInvite, teamName: (String) -> String, now: Long): String {
    val grant = when {
        invite.owner -> stringResource(R.string.cloud_role_owner)
        invite.teams.isEmpty() -> stringResource(R.string.cloud_role_member)
        else -> invite.teams.joinToString(", ", transform = teamName)
    }
    val state = when (invite.status) {
        ServerInvite.Status.Pending -> expiresText(invite.expiresAt, now)
        ServerInvite.Status.Accepted -> stringResource(R.string.cloud_invites_accepted)
        ServerInvite.Status.Expired -> stringResource(R.string.cloud_invites_expired)
        ServerInvite.Status.Revoked -> stringResource(R.string.cloud_invites_revoked)
        ServerInvite.Status.Exhausted -> stringResource(R.string.cloud_invites_used_up)
    }
    return listOfNotNull(grant, state).joinToString(" · ")
}

/** "Expires in 6 days", or hours within a day; null without a time. */
@Composable
private fun expiresText(expiresAt: Long, now: Long): String? {
    if (expiresAt <= 0) return null
    val left = (expiresAt - now).coerceAtLeast(0)
    val hours = ((left + HOUR - 1) / HOUR).toInt().coerceAtLeast(1)
    return if (hours < 24) pluralResource(R.plurals.cloud_invites_expires_hours, hours, hours)
    else ((left + DAY / 2) / DAY).toInt().let { pluralResource(R.plurals.cloud_invites_expires_days, it, it) }
}

private const val HOUR = 3_600_000L
/** How often the open sheet reads the clock: Resend's minute and expiries move with it. */
private const val CLOCK_MS = 5_000L
private const val DAY = 24 * HOUR

object InvitesSpec {
    val inset = 24.dp
    val gap = 12.dp
    val button = 48.dp
    val row = 56.dp
    val title = happyTextStyle(20, 26)
    val section = happyTextStyle(14, 20, weight = FontWeight.Medium)
    val name = happyTextStyle(16, 24)
    val detail = happyTextStyle(14, 20)
}

/** The share sheet with an invite's link. */
private fun shareInviteLink(context: Context, link: String) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
    try {
        context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: android.content.ActivityNotFoundException) {
    }
}
