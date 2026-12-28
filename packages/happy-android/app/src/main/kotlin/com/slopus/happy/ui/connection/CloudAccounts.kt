package com.slopus.happy.ui.connection

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.connection.CloudProfile
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.HappyMenuSection
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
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

/** Cloud’s scroll column. A 64 dp header, 48 dp actions and 76 dp server rows. Only a pending invite or
 * server sign-in asks to choose an account without showing servers. */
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
    val colors = HappyTheme.colors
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
    val scan = directory?.let { CloudAction(stringResource(R.string.onboarding_scan_button), it.scan, enabled = enabled) }
    CloudFrame(
        title = stringResource(if (directory == null) R.string.cloud_accounts else R.string.cloud_servers_title),
        onBack = onBack,
        primary = if (scanOnly) scan else CloudAction(stringResource(R.string.account_unlock_failed_add), onAdd, enabled = enabled),
        secondary = scan.takeUnless { scanOnly },
        tertiary = directory?.takeUnless { scanOnly }?.let { CloudAction(stringResource(R.string.onboarding_set_up_server), it.setup, enabled = enabled) },
        pinActions = directory != null,
        notice = if (error) CloudNotice(stringResource(R.string.errors_try_again), { error = false }) else null,
    ) {
        profiles.forEach { profile -> key(profile.deployment, profile.me.id, profile.revision) {
            val description = stringResource(R.string.start_more)
            val title = label(profile)
            val chooses = directory == null || !profile.signedIn
            val section = sections.getValue(profile)
            val loaded = (section.state as? Section.Loaded)?.home
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(
                    Modifier.weight(1f).heightIn(min = 64.dp)
                        .then(if (chooses) Modifier.clip(RoundedCornerShape(18.dp)).background(colors.surface.copy(alpha = 0.78f))
                            .clickable(enabled = enabled, role = Role.Button) { error = false; onChoose(profile) }
                            else Modifier.semantics { heading() })
                        .testTag("cloud.account.${profile.me.id}").padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
                ) {
                    Text(title, color = colors.text, style = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.SemiBold))
                    val detail = if (!profile.signedIn) stringResource(R.string.team_server_sign_in_again) else profile.me.email?.takeUnless { it == title }
                    if (detail != null) Text(detail, color = colors.text.copy(alpha = 0.7f), style = happyTextStyle(fontSize = 14, lineHeight = 20))
                }
                if (directory != null && loaded != null && loaded.servers.isNotEmpty()) {
                    val create = stringResource(R.string.cloud_create_server)
                    Box(
                        Modifier.size(48.dp).clickable(enabled = enabled, role = Role.Button) { directory.open(profile, loaded, null) }
                            .semantics { contentDescription = "$create, $title" }.testTag("cloud.create.${profile.me.id}"),
                        contentAlignment = Alignment.Center,
                    ) { Icon(Ionicon.Add, 22.dp, colors.text) }
                }
                Box {
                    var open by remember { mutableStateOf(false) }
                    Box(
                        Modifier.size(48.dp).clickable(enabled = enabled, role = Role.Button) { open = true }
                            .semantics { contentDescription = "$description, $title" }.testTag("cloud.account.menu.${profile.me.id}"),
                        contentAlignment = Alignment.Center,
                    ) { Icon(Ionicon.EllipsisVertical, 20.dp, colors.text) }
                    HappyDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                        HappyMenuSection(title)
                        HappyMenuItem(
                            label = stringResource(R.string.cloud_account_sign_out),
                            onClick = { open = false; confirm = profile },
                        )
                    }
                }
            }
            if (directory != null && profile.signedIn) when (val result = section.state) {
                Section.Loading -> Spinner()
                is Section.Failed -> {
                    Text(cloudFailureMessage(result.reason), color = colors.text, style = happyTextStyle(fontSize = 14, lineHeight = 20))
                    TextButton(onClick = { section.state = Section.Loading; section.retry++ }, enabled = enabled, modifier = Modifier.testTag("cloud.retry.${profile.me.id}")) {
                        Text(stringResource(R.string.common_retry))
                    }
                }
                is Section.Loaded -> {
                    val home = result.home
                    if (home.servers.isEmpty()) {
                        Text(
                            stringResource(R.string.cloud_no_servers_yet), color = colors.text.copy(alpha = 0.7f),
                            style = happyTextStyle(fontSize = 15, lineHeight = 22),
                            modifier = Modifier.fillMaxWidth().testTag("cloud.empty.${profile.me.id}").padding(horizontal = 12.dp, vertical = 4.dp),
                        )
                    }
                    val rows = remember(home, directory.here) {
                        home.servers.sortedWith(compareBy({ !it.onboardingChatOpen }, { !it.isPrivate }, { profile.membership(it.id) !in directory.here }))
                    }
                    rows.forEach { server -> key(profile.membership(server.id)) {
                        Box(Modifier.padding(bottom = CloudServersSpec.rowGap).testTag("cloud.row.${profile.me.id}.${server.id}")) {
                            ServerRow(server, opening = false, enabled, image = { directory.image(profile, it) }, ink = colors.text) {
                                directory.open(profile, home, server)
                            }
                        }
                    } }
                }
            }
        } }
        if (!enabled) Spinner()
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
