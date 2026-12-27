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
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Cloud's scrolling column, one 64 dp minimum row per login and a separate 48 dp menu target. */
@Composable
internal fun CloudAccounts(
    profiles: List<CloudProfile>,
    busy: Boolean,
    failed: Boolean,
    onChoose: (CloudProfile) -> Unit,
    onAdd: () -> Unit,
    onRemove: suspend (id: String, deleteKey: Boolean) -> Unit,
    onBack: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var saving by remember { mutableStateOf(false) }
    var error by remember(failed) { mutableStateOf(failed) }
    var confirm by remember { mutableStateOf<Pair<CloudProfile, Boolean>?>(null) }
    val enabled = !busy && !saving
    val colors = HappyTheme.colors
    val anonymous = stringResource(R.string.cloud_anonymous)
    fun label(profile: CloudProfile): String = with(profile.me) {
        username?.let { "@$it" } ?: email ?: name ?: if (profile.hasKey) anonymous else id
    }
    CloudFrame(
        title = stringResource(R.string.cloud_accounts),
        onBack = onBack,
        primary = CloudAction(stringResource(R.string.account_unlock_failed_add), onAdd, enabled = enabled),
        notice = if (error) CloudNotice(stringResource(R.string.errors_try_again), { error = false }) else null,
    ) {
        profiles.forEach { profile -> key(profile.me.id) {
            val description = stringResource(R.string.start_more)
            val title = label(profile)
            val detail = if (!profile.signedIn) stringResource(R.string.team_server_sign_in_again)
                else profile.me.email?.takeUnless { it == title } ?: profile.me.id.takeLast(8)
            Row(
                Modifier.padding(vertical = 4.dp).fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(colors.surface.copy(alpha = 0.78f)),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(
                    Modifier.weight(1f).heightIn(min = 64.dp).clickable(enabled = enabled, role = Role.Button) { error = false; onChoose(profile) }
                        .testTag("cloud.account.${profile.me.id}").padding(horizontal = 16.dp, vertical = 10.dp),
                ) {
                    Text(title, color = colors.text, style = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.SemiBold))
                    Text(detail, color = colors.text.copy(alpha = 0.7f), style = happyTextStyle(fontSize = 14, lineHeight = 20))
                }
                Box {
                    var open by remember { mutableStateOf(false) }
                    Box(
                        Modifier.size(48.dp).clickable(enabled = enabled, role = Role.Button) { open = true }
                            .semantics { contentDescription = "$description, $title" }.testTag("cloud.account.menu.${profile.me.id}"),
                        contentAlignment = Alignment.Center,
                    ) { Icon(Ionicon.EllipsisVertical, 20.dp, colors.text) }
                    HappyDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                        if (profile.signedIn || !profile.hasKey) HappyMenuItem(
                            label = stringResource(R.string.cloud_account_sign_out),
                            onClick = { open = false; confirm = profile to false },
                        )
                        if (profile.hasKey) HappyMenuItem(
                            label = stringResource(R.string.cloud_anonymous_remove),
                            onClick = { open = false; confirm = profile to true },
                        )
                    }
                }
            }
        } }
        if (!enabled) Spinner()
    }
    confirm?.let { (profile, delete) ->
        AccountConfirmation(
            title = label(profile),
            message = stringResource(if (delete) R.string.cloud_anonymous_delete_warning else R.string.cloud_account_sign_out_warning),
            action = stringResource(if (delete) R.string.cloud_anonymous_remove else R.string.cloud_account_sign_out),
            dismiss = { confirm = null },
            accept = {
                confirm = null
                saving = true
                scope.launch {
                    try {
                        onRemove(profile.me.id, delete)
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
internal fun AccountConfirmation(title: String, message: String, action: String, dismiss: () -> Unit, accept: () -> Unit) {
    AlertDialog(
        onDismissRequest = dismiss,
        title = { Text(title) },
        text = { Text(message) },
        confirmButton = { TextButton(onClick = accept) { Text(action) } },
        dismissButton = { TextButton(onClick = dismiss) { Text(stringResource(R.string.common_cancel)) } },
    )
}
