package com.slopus.happy.ui.shares

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.agent.decode
import com.slopus.happy.shares.ShareItem
import com.slopus.happy.shares.ShareOutcome
import com.slopus.happy.shares.ShareRefusal
import com.slopus.happy.shares.SharesClient
import com.slopus.happy.ui.connection.AgentSearch
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.connection.PersonMark
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

/** What "Share…" shares: a Space or an automaton, under the [title] the dialog names it by. */
@Immutable
data class ShareTarget(val item: ShareItem, val title: String)

/** Opens the share dialog of the screen that remembered it ([rememberShareLauncher]). */
class ShareLauncher internal constructor() {
    internal var target by mutableStateOf<ShareTarget?>(null)

    fun open(target: ShareTarget) {
        this.target = target
    }
}

/**
 * The people picker behind "Share…" on [session]'s server: while open it posts to `POST /v0/shares`,
 * says "Shared" and closes, or keeps open saying why not.
 */
@Composable
fun rememberShareLauncher(session: AgentSession): ShareLauncher {
    val launcher = remember(session) { ShareLauncher() }
    val target = launcher.target ?: return launcher
    val people by session.team.users.collectAsStateWithLifecycle()
    val client = remember(session) { SharesClient { method, path, body -> session.client.decode<JsonObject>(method, path, body) } }
    // One mutation per dialog: a Share tried again after a lost answer is the same share.
    val mutationId = remember(target) { AgentClient.newId() }
    val context = LocalContext.current
    val done = stringResource(R.string.shares_done)
    androidx.compose.runtime.CompositionLocalProvider(LocalAgentPictures provides session.pictures) {
        ShareDialog(
            title = target.title,
            people = people,
            me = session.catalog.value.userId,
            share = { ids, message -> client.share(target.item, ids, message, mutationId) },
            onShared = {
                launcher.target = null
                android.widget.Toast.makeText(context, done, android.widget.Toast.LENGTH_SHORT).show()
            },
            close = { launcher.target = null },
        )
    }
    return launcher
}

/** Hands [link] to the Android sharesheet. */
fun shareLinkSheet(context: Context, link: String) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
    try {
        context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: android.content.ActivityNotFoundException) {
    }
}

object ShareDialogTags {
    const val DIALOG = "share.dialog"
    const val SEARCH = "share.search"
    const val MESSAGE = "share.message"
    const val SEND = "share.send"
    const val ERROR = "share.error"
    fun person(userId: String) = "share.person.$userId"
}

/**
 * Share…'s picker: the server's members but the reader, by name, searchable (as search ranks, best
 * first), more than one at once (up to [SharesClient.MAX_PEOPLE]), with an optional message of up to
 * [SharesClient.MAX_MESSAGE]. 48-minimum rows with their faces, in a scrollable dialog.
 */
@Composable
internal fun ShareDialog(
    title: String,
    people: Map<String, TeamUser>,
    me: String?,
    share: suspend (List<String>, String?) -> ShareOutcome,
    onShared: (ShareOutcome.Shared) -> Unit,
    close: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var message by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf(emptySet<String>()) }
    var busy by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<ShareRefusal?>(null) }
    val users = remember(people, me) { people.values.filter { it.id != me }.sortedBy { it.name.ifBlank { it.id }.lowercase() } }
    val shown = remember(users, query) { if (query.isBlank()) users else AgentSearch.ranked(users, query) { it.name.ifBlank { it.id } } }
    val colors = HappyTheme.colors
    AlertDialog(
        onDismissRequest = { if (!busy) close() },
        modifier = Modifier.testTag(ShareDialogTags.DIALOG),
        title = { Text(stringResource(R.string.shares_title, title.lineSequence().firstOrNull().orEmpty().take(64)), maxLines = 2, overflow = TextOverflow.Ellipsis) },
        text = {
            Column {
                if (users.isEmpty()) {
                    Text(stringResource(R.string.shares_no_people), color = colors.textSecondary)
                    return@Column
                }
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    placeholder = { Text(stringResource(R.string.shares_search_people), maxLines = 1) },
                    modifier = Modifier.fillMaxWidth().testTag(ShareDialogTags.SEARCH),
                )
                LazyColumn(Modifier.fillMaxWidth().heightIn(max = 280.dp)) {
                    items(shown, key = { it.id }) { user ->
                        val on = user.id in selected
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag(ShareDialogTags.person(user.id))
                                .clickable(role = Role.Checkbox, enabled = !busy) {
                                    selected = if (on) selected - user.id else if (selected.size < SharesClient.MAX_PEOPLE) selected + user.id else selected
                                    refusal = null
                                },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            PersonMark(user.id, user.photo, 28.dp)
                            Text(user.name.ifBlank { user.id }, Modifier.weight(1f).padding(start = 12.dp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Checkbox(on, null)
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = message,
                    onValueChange = { message = it.take(SharesClient.MAX_MESSAGE) },
                    shape = RoundedCornerShape(12.dp),
                    maxLines = 4,
                    placeholder = { Text(stringResource(R.string.shares_message_hint)) },
                    modifier = Modifier.fillMaxWidth().testTag(ShareDialogTags.MESSAGE),
                )
                refusal?.let {
                    Text(
                        stringResource(refusalText(it)),
                        color = colors.textDestructive,
                        modifier = Modifier.padding(top = 8.dp).testTag(ShareDialogTags.ERROR),
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    busy = true
                    refusal = null
                    scope.launch {
                        when (val outcome = share(selected.toList(), message.ifBlank { null })) {
                            is ShareOutcome.Shared -> onShared(outcome)
                            is ShareOutcome.Refused -> refusal = outcome.reason
                        }
                        busy = false
                    }
                },
                enabled = selected.isNotEmpty() && !busy,
                modifier = Modifier.testTag(ShareDialogTags.SEND),
            ) { Text(stringResource(R.string.shares_send)) }
        },
        dismissButton = { TextButton(close, enabled = !busy) { Text(stringResource(R.string.common_cancel)) } },
    )
}

internal fun refusalText(reason: ShareRefusal): Int = when (reason) {
    ShareRefusal.Forbidden -> R.string.shares_error_forbidden
    ShareRefusal.NotVisible -> R.string.shares_error_not_visible
    ShareRefusal.BadUsers -> R.string.shares_error_bad_users
    ShareRefusal.TooMany -> R.string.shares_error_too_many
    ShareRefusal.Failed -> R.string.shares_error_failed
}
