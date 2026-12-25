package com.slopus.happy.ui.shares

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.shares.ShareOutcome
import com.slopus.happy.shares.SharesClient
import com.slopus.happy.ui.components.PageDialog
import com.slopus.happy.ui.messaging.FormField
import com.slopus.happy.ui.messaging.PeoplePickerScreen
import kotlinx.coroutines.launch

object SharePeopleTags {
    const val MESSAGE = "sharePeople.message"
}

/**
 * Share with people (`POST /v0/shares`): the server's members but the reader, searched and
 * picked (`PeoplePickerScreen`), an optional message, and Share in the bar. Shared, it closes;
 * refused, it stays up and says why in the refusal's own words ([refusalText]).
 */
@Composable
fun SharePeopleDialog(
    title: String,
    people: List<TeamUser>,
    me: String?,
    onShare: suspend (userIds: List<String>, message: String?) -> ShareOutcome,
    onDismiss: () -> Unit,
) {
    var message by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val resources = LocalResources.current
    val others = remember(people, me) { people.filter { it.id != me } }
    PageDialog(onDismiss, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        PeoplePickerScreen(
            title = stringResource(R.string.shares_title, title),
            people = others,
            action = stringResource(R.string.shares_send),
            busy = busy,
            notice = notice,
            onNoticeClosed = { notice = null },
            onDone = { picked ->
                if (busy) return@PeoplePickerScreen
                busy = true
                scope.launch {
                    val outcome = onShare(picked.take(SharesClient.MAX_PEOPLE), message.trim().ifEmpty { null })
                    busy = false
                    when (outcome) {
                        is ShareOutcome.Shared -> onDismiss()
                        is ShareOutcome.Refused -> notice = resources.getString(refusalText(outcome.reason))
                    }
                }
            },
            onBack = onDismiss,
            extra = {
                Spacer(Modifier.height(8.dp))
                FormField(message, { message = it.take(SharesClient.MAX_MESSAGE) }, stringResource(R.string.shares_message_hint), SharePeopleTags.MESSAGE, enabled = !busy, words = true, singleLine = false)
            },
        )
    }
}
