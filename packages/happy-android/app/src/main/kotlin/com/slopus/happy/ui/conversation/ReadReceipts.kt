package com.slopus.happy.ui.conversation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.str
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.Delivery
import com.slopus.happy.conversation.MessageReads
import com.slopus.happy.conversation.ReceiptBoard
import com.slopus.happy.conversation.ReceiptsShown
import com.slopus.happy.conversation.ownCommitted
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.ui.chat.CopyMenuAction
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.LoadingIndicator
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import java.text.DateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

object ReceiptTags {
    const val INFO = "receipts.info"
    const val SHEET = "receipts.sheet"
    const val AGENT = "receipts.agent"
    const val PERSON = "receipts.person"
    const val MORE = "receipts.more"
    const val NONE = "receipts.none"
    const val OFF = "receipts.off"
}

/**
 * An agent conversation's receipts (§5), asked under `/v0/agents/{id}` and asked again on events
 * naming it; its switch is its root's, so `receipts.updated` naming any agent above it counts too.
 */
internal fun agentReceipts(session: com.slopus.happy.agent.AgentSession, agentId: String) = ReceiptBoard(
    "/v0/agents/${com.slopus.happy.conversation.ConversationApi.escape(agentId)}",
    { method, path, body -> session.client.decode<kotlinx.serialization.json.JsonObject>(method, path, body) },
    session.events,
    names = { it.data["agentId"].str == agentId },
    switches = { event -> event.data["agentId"].str?.let { it == agentId || it in above(session.catalog.value, agentId) } == true },
)

/** The agents [agentId] nests under, its parent first, as far as the catalog knows. */
internal fun above(catalog: com.slopus.happy.agent.AgentCatalog, agentId: String): List<String> {
    val chain = ArrayList<String>()
    var next = catalog.agent(agentId)?.parentAgentId
    while (next != null && next !in chain && next != agentId && chain.size < 64) {
        chain += next
        next = catalog.agent(next)?.parentAgentId
    }
    return chain
}

/** A channel's or DM's receipts, as [agentReceipts]. */
internal fun channelReceipts(session: com.slopus.happy.agent.AgentSession, channelId: String) = ReceiptBoard(
    com.slopus.happy.messaging.ClusterMessaging.channelPath(channelId),
    { method, path, body -> session.client.decode<kotlinx.serialization.json.JsonObject>(method, path, body) },
    session.events,
    names = { it.data["channelId"].str == channelId },
)

/**
 * Follows [board] while the server keeps receipts ([on]), asking again soon when one of the
 * reader's messages among [rows] leaves the queue for a run; what the transcript draws, null where
 * receipts aren't kept.
 */
@Composable
internal fun rememberReceipts(board: ReceiptBoard, on: Boolean, rows: List<ConversationRow>): ReceiptsShown? {
    if (!on) return null
    LaunchedEffect(board) { board.follow() }
    val queued = remember(rows) {
        rows.mapNotNullTo(HashSet()) { row -> (row as? ConversationRow.User)?.takeIf { it.delivery == Delivery.Pending && ownCommitted(it) }?.messageId }
    }
    val before = remember(board) { java.util.concurrent.atomic.AtomicReference(emptySet<String>()) }
    LaunchedEffect(board, queued) {
        if (before.getAndSet(queued).any { it !in queued }) board.nudge()
    }
    val states by board.states.collectAsStateWithLifecycle()
    val policy by board.policy.collectAsStateWithLifecycle()
    return remember(states, policy) { ReceiptsShown(states, policy?.enabled == true) }
}

/** The long-press menu's Info for the reader's own [messageId], where [board]'s receipts are on; opens who read it. */
@Composable
internal fun receiptsInfo(board: ReceiptBoard, messageId: String, own: Boolean, onOpen: (String) -> Unit): CopyMenuAction? {
    val policy by board.policy.collectAsStateWithLifecycle()
    if (!LocalConversationFeatures.current.readReceipts || policy?.enabled != true || !own) return null
    return CopyMenuAction(stringResource(R.string.receipts_info), Ionicon.InformationCircleOutline, ReceiptTags.INFO) { onOpen(messageId) }
}

/**
 * Who read [messageId], asked each time it opens and again when its state changes: "Read by
 * agent", each person "Read by Alex · 2:14 PM" (no time where read times aren't kept), "+N more"
 * past those listed; "Not read yet", or that receipts are off here.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ReadBySheet(board: ReceiptBoard, messageId: String, nameOf: (String) -> String, onDismiss: () -> Unit) {
    val colors = HappyTheme.colors
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val locale = LocalConfiguration.current.locales[0]
    val states by board.states.collectAsStateWithLifecycle()
    val epoch by board.epoch.collectAsStateWithLifecycle()
    var reads by remember(messageId) { mutableStateOf<MessageReads?>(null) }
    var failed by remember(messageId) { mutableStateOf(false) }
    var attempt by remember(messageId) { mutableIntStateOf(0) }
    var said by remember(messageId) { mutableStateOf(epoch) }
    LaunchedEffect(messageId, epoch, states[messageId], attempt) {
        // A switch, a reset or a reconnect may take readers or times away: nothing said before stays.
        if (said != epoch) {
            reads = null
            said = epoch
        }
        try {
            // Null where another change came meanwhile, which asks again.
            board.reads(messageId)?.let {
                reads = it
                failed = false
            }
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            failed = reads == null
        }
    }
    TrackOverlay(true, onDismiss)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheet, containerColor = colors.surface, modifier = Modifier.testTag(ReceiptTags.SHEET)) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 8.dp)) {
            Text(
                stringResource(R.string.receipts_info),
                style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold),
                color = colors.text,
                modifier = Modifier.padding(horizontal = 24.dp).padding(bottom = 8.dp),
            )
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState())) {
                val shown = reads
                when {
                    shown != null -> ReadByLines(shown, nameOf) { at -> readTime(at, locale) }
                    failed -> Column(Modifier.fillMaxWidth().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(stringResource(R.string.receipts_failed), style = happyTextStyle(fontSize = 15, lineHeight = 20), color = colors.textSecondary)
                        TextButton(onClick = { attempt++ }) { Text(stringResource(R.string.common_retry)) }
                    }
                    else -> Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) { LoadingIndicator() }
                }
            }
        }
    }
}

/** The sheet's lines for [reads], each time as [time] says it. */
@Composable
internal fun ReadByLines(reads: MessageReads, nameOf: (String) -> String, time: (Long) -> String) {
    if (reads.policy?.enabled == false) {
        ReadByLine(stringResource(R.string.receipts_off), ReceiptTags.OFF, secondary = true)
        return
    }
    if (reads.agent) {
        val at = reads.agentAt
        ReadByLine(if (at == null) stringResource(R.string.receipts_read_by_agent) else stringResource(R.string.receipts_read_by_agent_at, time(at)), ReceiptTags.AGENT)
    }
    reads.people.forEach { person ->
        val name = nameOf(person.userId)
        val at = person.at
        ReadByLine(if (at == null) stringResource(R.string.receipts_read_by, name) else stringResource(R.string.receipts_read_by_at, name, time(at)), ReceiptTags.PERSON)
    }
    if (reads.unlisted > 0) ReadByLine(pluralStringResource(R.plurals.receipts_more, reads.unlisted, reads.unlisted), ReceiptTags.MORE, secondary = true)
    if (!reads.agent && reads.people.isEmpty() && reads.unlisted == 0) ReadByLine(stringResource(R.string.receipts_none), ReceiptTags.NONE, secondary = true)
}

@Composable
private fun ReadByLine(text: String, tag: String, secondary: Boolean = false) {
    val colors = HappyTheme.colors
    Box(Modifier.fillMaxWidth().heightIn(min = 44.dp).padding(horizontal = 24.dp, vertical = 10.dp), contentAlignment = Alignment.CenterStart) {
        Text(text, style = if (secondary) CardListSpec.subtitle else CardListSpec.title, color = if (secondary) colors.textSecondary else colors.text, modifier = Modifier.testTag(tag))
    }
}

/** A read's time: the clock alone today, with the date otherwise. */
internal fun readTime(at: Long, locale: Locale, now: Long = System.currentTimeMillis()): String {
    val day = Calendar.getInstance().apply { timeInMillis = at }
    val today = Calendar.getInstance().apply { timeInMillis = now }
    val sameDay = day.get(Calendar.YEAR) == today.get(Calendar.YEAR) && day.get(Calendar.DAY_OF_YEAR) == today.get(Calendar.DAY_OF_YEAR)
    val format = if (sameDay) DateFormat.getTimeInstance(DateFormat.SHORT, locale) else DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, locale)
    return format.format(Date(at))
}
