package com.slopus.happy.ui.connection

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.ui.semantics.heading
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudMembership
import com.slopus.happy.connection.CloudServer
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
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
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.connection.CloudProfile
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.HappyMenuSection
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** The directory owns the reads. Only a tap starts the single-account connect flow. */
internal class ServerDirectory(
    val load: suspend (CloudProfile) -> CloudHome,
    val image: suspend (CloudProfile, String) -> ByteArray?,
    val here: Set<CloudMembership>,
    val open: (CloudProfile, CloudHome, CloudServer?) -> Unit,
    val scan: () -> Unit,
    val setup: () -> Unit,
)

private class DirectorySection {
    var retry by mutableIntStateOf(0)
    var state by mutableStateOf<Section>(Section.Loading)
}

private sealed interface Section {
    data object Loading : Section
    data class Loaded(val home: CloudHome) : Section
    data class Failed(val reason: CloudException.Reason) : Section
}

/**
 * The directory's measures. An account and its rows are one section: its heading [headingGap] over
 * them, [CloudServersSpec.rowGap] between rows and [sectionGap] before the next account. The heading's
 * words start on the rows' pictures' edge and its ⋮ is centred over their chevrons.
 */
internal object ServerDirectorySpec {
    val sectionGap = 24.dp
    val headingGap = 4.dp
    val control = 48.dp
    val controlIcon = 20.dp
    val addIcon = 22.dp
    /** Moves the ⋮'s glyph from the middle of its target to the rows' chevrons. */
    val menuShift = control / 2 - (CloudServersSpec.rowPadding + CloudServersSpec.rowTrailing / 2)
    val title = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.SemiBold)
    val detail = happyTextStyle(fontSize = 14, lineHeight = 20)
}

/**
 * Every saved account and its servers, iOS's (CloudGroupsViewController): the title and its line under
 * the bar whatever the state, the sections scrolling alone under them and Scan QR code held at the
 * bottom. Add account and Set up a server are in the bar, and only once there is a server to open. An
 * account's own actions are on its heading, and what its read is doing (loading, failed, signed out) is
 * one row in its servers' place. With every account confirmed empty that is said once, under the title,
 * and the line over Scan QR code says where the code is.
 *
 * Only a pending invite or server sign-in ([directory] null) asks to choose an account, without servers.
 */
@Composable
internal fun CloudAccounts(
    profiles: List<CloudProfile>,
    busy: Boolean,
    failed: Boolean,
    onChoose: (CloudProfile) -> Unit,
    onAdd: () -> Unit,
    onRemove: suspend (id: String) -> Unit,
    onBack: (() -> Unit)?,
    directory: ServerDirectory? = null,
) {
    val scope = rememberCoroutineScope()
    var saving by remember { mutableStateOf(false) }
    var error by remember(failed) { mutableStateOf(failed) }
    var confirm by remember { mutableStateOf<CloudProfile?>(null) }
    val enabled = !busy && !saving
    fun label(profile: CloudProfile): String = with(profile.me) {
        val label = username?.let { "@$it" } ?: email ?: name
        val suffix = id.takeLast(8)
        when {
            label == null -> id
            profiles.count { it.me.name == name } > 1 && username == null && email == null -> "$label · $suffix"
            else -> label
        }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val sections = profiles.associateWith { profile -> key(profile.deployment, profile.me.id, profile.revision) {
        val section = remember { DirectorySection() }
        if (directory != null && profile.signedIn) {
            LaunchedEffect(lifecycle, section.retry) {
                lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                    section.state = try {
                        Section.Loaded(directory.load(profile))
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: CloudException) {
                        Section.Failed(e.reason)
                    } catch (_: Exception) {
                        Section.Failed(CloudException.Reason.Failed)
                    }
                }
            }
        }
        section
    } }
    // Until at least one server is available, scanning Desktop is the only setup action. An unread or
    // expired sibling still has its own retry or sign-in, and a failed load never masquerades as empty.
    val scanOnly = directory != null && profiles.any { it.signedIn } && sections.values.none {
        (it.state as? Section.Loaded)?.home?.servers?.isNotEmpty() == true
    }
    // An expired account is never read, so its section stays Loading: it neither counts as empty nor holds the guidance back.
    fun empty(profile: CloudProfile) = profile.signedIn && (sections.getValue(profile).state as? Section.Loaded)?.home?.servers?.isEmpty() == true
    val allEmpty = scanOnly && profiles.all(::empty)
    val reading = profiles.any { it.signedIn && sections.getValue(it).state == Section.Loading }
    val guide = scanOnly && !reading && profiles.any(::empty)
    val add = stringResource(R.string.account_unlock_failed_add)
    CloudFrame(
        title = stringResource(if (directory == null) R.string.cloud_accounts else R.string.cloud_servers_title),
        body = if (directory == null) null else stringResource(if (allEmpty) R.string.cloud_no_servers_yet else R.string.cloud_servers_detail),
        bodyMinLines = 1,
        onBack = onBack,
        lead = if (guide) stringResource(R.string.cloud_scan_desktop) else null,
        primary = if (directory == null) CloudAction(add, onAdd, enabled = enabled, loading = !enabled)
            else CloudAction(stringResource(R.string.onboarding_scan_button), directory.scan, enabled = enabled, loading = !enabled),
        barEnd = directory?.takeUnless { scanOnly }?.let {
            { ink ->
                // Add account in words too, as iOS's menu has it.
                val named = CloudAction(add, { if (enabled) onAdd() }, icon = Ionicon.PersonAddOutline)
                val setup = CloudAction(stringResource(R.string.onboarding_set_up_server), { if (enabled) it.setup() }, icon = Ionicon.ServerOutline)
                BarControl(Ionicon.PersonAddOutline, add, ink, onClick = onAdd, enabled = enabled, modifier = Modifier.testTag(CloudTags.ADD_ACCOUNT))
                GetHelpMenu(ink, beforeHelp = listOf(named, setup))
            }
        },
        pinActions = true,
        raised = true,
        yieldsHeader = true,
        notice = if (error) CloudNotice(stringResource(R.string.errors_try_again), { error = false }) else null,
    ) {
        Column(
            Modifier.fillMaxWidth().padding(top = ServerDirectorySpec.sectionGap - CloudSpec.gap),
            verticalArrangement = Arrangement.spacedBy(if (directory == null) CloudServersSpec.rowGap else ServerDirectorySpec.sectionGap),
        ) {
            profiles.forEach { profile -> key(profile.deployment, profile.me.id, profile.revision) {
                val title = label(profile)
                val section = sections.getValue(profile)
                val home = (section.state as? Section.Loaded)?.home
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(ServerDirectorySpec.headingGap)) {
                    AccountHeading(
                        profile, title, enabled,
                        onChoose = if (directory == null) ({ error = false; onChoose(profile) }) else null,
                        onCreate = if (directory != null && home != null && home.servers.isNotEmpty()) ({ directory.open(profile, home, null) }) else null,
                        onSignOut = { confirm = profile },
                    )
                    if (directory != null) when (val state = section.state.takeIf { profile.signedIn }) {
                        null -> SectionRow(
                            stringResource(R.string.team_server_sign_in_again), enabled = enabled, chevron = true,
                            modifier = Modifier.testTag("cloud.signIn.${profile.me.id}"),
                        ) { error = false; onChoose(profile) }
                        Section.Loading -> Box(Modifier.fillMaxWidth().heightIn(min = CloudServersSpec.rowHeight), contentAlignment = Alignment.Center) { Spinner() }
                        is Section.Failed -> SectionRow(
                            stringResource(R.string.common_retry), message = cloudFailureMessage(state.reason), enabled = enabled,
                            modifier = Modifier.testTag("cloud.retry.${profile.me.id}"),
                        ) { section.state = Section.Loading; section.retry++ }
                        is Section.Loaded -> if (state.home.servers.isEmpty()) {
                            // Said once under the title when it is true of every account.
                            if (!allEmpty) Text(
                                stringResource(R.string.cloud_no_servers_yet), color = cloudInk().copy(alpha = StartSpec.SECONDARY_ALPHA), style = CloudServersSpec.handle,
                                modifier = Modifier.fillMaxWidth().testTag("cloud.empty.${profile.me.id}").padding(horizontal = CloudServersSpec.rowPadding),
                            )
                        } else ServerRows(profile, title, state.home, directory, enabled)
                    }
                }
            } }
        }
    }
    confirm?.takeIf { it in profiles }?.let { profile ->
        AccountConfirmation(
            title = label(profile),
            message = stringResource(R.string.cloud_account_sign_out_warning),
            action = stringResource(R.string.cloud_account_sign_out),
            dismiss = { confirm = null },
            accept = {
                confirm = null
                saving = true
                scope.launch {
                    try {
                        onRemove(profile.me.id)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: Exception) {
                        error = true
                    } finally {
                        saving = false
                    }
                }
            },
        )
    }
}

/** The gradient's ink, the frame's title's. */
@Composable
private fun cloudInk() = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText

/** An account, whole however long (it says whose servers these are), over its servers, or with [onChoose] a card that picks it. Its + and ⋮ are quieter than the rows under them. */
@Composable
private fun AccountHeading(profile: CloudProfile, title: String, enabled: Boolean, onChoose: (() -> Unit)?, onCreate: (() -> Unit)?, onSignOut: () -> Unit) {
    val ink = cloudInk()
    val quiet = ink.copy(alpha = StartSpec.SECONDARY_ALPHA)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(
            Modifier.weight(1f).heightIn(min = if (onChoose != null) 64.dp else ServerDirectorySpec.control)
                .then(
                    if (onChoose != null) Modifier.clip(RoundedCornerShape(CloudServersSpec.rowRadius))
                        .background(HappyTheme.colors.surface.copy(alpha = CloudServersSpec.ROW_ALPHA))
                        .clickable(enabled = enabled, role = Role.Button, onClick = onChoose)
                    else Modifier.semantics(mergeDescendants = true) { heading() },
                )
                .testTag("cloud.account.${profile.me.id}")
                .padding(horizontal = CloudServersSpec.rowPadding, vertical = if (onChoose != null) 10.dp else 0.dp),
            verticalArrangement = Arrangement.Center,
        ) {
            Text(title, color = ink, style = ServerDirectorySpec.title)
            val detail = if (onChoose != null && !profile.signedIn) stringResource(R.string.team_server_sign_in_again) else profile.me.email?.takeUnless { it == title }
            if (detail != null) Text(detail, color = quiet, style = ServerDirectorySpec.detail)
        }
        if (onCreate != null) {
            HeadingControl(Ionicon.Add, ServerDirectorySpec.addIcon, "${stringResource(R.string.cloud_create_server)}, $title", quiet, enabled, Modifier.testTag("cloud.create.${profile.me.id}"), onCreate)
        }
        Box(Modifier.offset(x = ServerDirectorySpec.menuShift)) {
            var open by remember { mutableStateOf(false) }
            HeadingControl(Ionicon.EllipsisVertical, ServerDirectorySpec.controlIcon, "${stringResource(R.string.start_more)}, $title", quiet, enabled, Modifier.testTag("cloud.account.menu.${profile.me.id}")) { open = true }
            HappyDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                HappyMenuSection(title)
                HappyMenuItem(label = stringResource(R.string.cloud_account_sign_out), onClick = { open = false; onSignOut() })
            }
        }
    }
}

@Composable
private fun HeadingControl(icon: Ionicon, size: Dp, description: String, tint: Color, enabled: Boolean, modifier: Modifier, onClick: () -> Unit) {
    Box(
        modifier.size(ServerDirectorySpec.control).clip(CircleShape).clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description },
        contentAlignment = Alignment.Center,
    ) { Icon(icon, size, tint) }
}

/** What stands in an account's servers' place: a server row's card, the whole of it one tap that does [action]. */
@Composable
private fun SectionRow(action: String, enabled: Boolean, modifier: Modifier, message: String? = null, chevron: Boolean = false, onClick: () -> Unit) {
    val ink = cloudInk()
    Row(
        modifier.fillMaxWidth().heightIn(min = if (message == null) 56.dp else CloudServersSpec.rowHeight)
            .clip(RoundedCornerShape(CloudServersSpec.rowRadius))
            .background(HappyTheme.colors.surface.copy(alpha = CloudServersSpec.ROW_ALPHA))
            .clickable(enabled = enabled, role = Role.Button, onClickLabel = action, onClick = onClick)
            .padding(CloudServersSpec.rowPadding),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(CloudServersSpec.rowTextGap),
    ) {
        Column(Modifier.weight(1f)) {
            if (message != null) Text(message, color = ink.copy(alpha = StartSpec.SECONDARY_ALPHA), style = CloudServersSpec.handle)
            Text(action, color = ink, style = CloudServersSpec.name)
        }
        if (chevron) Box(Modifier.width(CloudServersSpec.rowTrailing), contentAlignment = Alignment.Center) {
            Icon(Ionicon.ChevronForward, CloudServersSpec.rowChevron, ink.copy(alpha = CloudServersSpec.CHEVRON_ALPHA))
        }
    }
}

/** An account's servers, each opened as that account and read by TalkBack with it. */
@Composable
private fun ServerRows(profile: CloudProfile, owner: String, home: CloudHome, directory: ServerDirectory, enabled: Boolean) {
    val rows = remember(home, directory.here) {
        home.servers.sortedWith(compareBy({ !it.onboardingChatOpen }, { !it.isPrivate }, { profile.membership(it.id) !in directory.here }))
    }
    Column(verticalArrangement = Arrangement.spacedBy(CloudServersSpec.rowGap)) {
        rows.forEach { server -> key(profile.membership(server.id)) {
            Box(Modifier.testTag("cloud.row.${profile.me.id}.${server.id}")) {
                ServerRow(server, opening = false, enabled, image = { directory.image(profile, it) }, ink = cloudInk(), owner = owner, wraps = true) {
                    directory.open(profile, home, server)
                }
            }
        } }
    }
}

/** Native Material confirmation. Destructive actions are always named and require an explicit tap. */
@Composable
private fun AccountConfirmation(title: String, message: String, action: String, dismiss: () -> Unit, accept: () -> Unit) {
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(title) },
        text = { Text(message) },
        confirmButton = { TextButton(onClick = accept) { Text(action) } },
        dismissButton = { TextButton(onClick = dismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}
