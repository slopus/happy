package com.slopus.happy.ui.shares

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyShareRole
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.agent.decode
import com.slopus.happy.messaging.MessagingException
import com.slopus.happy.shares.ShareItem
import com.slopus.happy.shares.ShareOutcome
import com.slopus.happy.shares.SharesClient
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.connection.AgentSearch
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.connection.PersonMark
import com.slopus.happy.ui.connection.shareLink
import com.slopus.happy.ui.home.copyToClipboard
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

/**
 * Something the share sheet shares: what [link] names on the open connection, under [title].
 * [role] says what an agent is (`?as=`); [item] is a Space or automaton, which Send to people
 * also shares on the server (`POST /v0/shares`), giving the people picked access.
 */
@Immutable
data class Shareable(val link: HappyLink, val title: String, val role: HappyShareRole? = null, val item: ShareItem? = null)

/**
 * The one share sheet of an account's stack ([LocalShareSheet]): every Share in the app opens it
 * with what it shares. It offers Copy link and the system's share sheet for the link that leaves
 * the app ([shareLink]: link.happy.page, or a Happy Cloud server's web app link; a settings page
 * is its `happy://settings/<page>` link, which has no share form), and Send to people: the
 * server's members, searchable and picked several at once, and an optional note, posted to the DM
 * with each person (Happy Messaging's `POST /dms`, then the message) as the note followed by
 * `[Title](link)`.
 */
@Stable
class ShareSheet internal constructor(private val graph: AppGraph, private val connectionId: String?) {
    internal var shown by mutableStateOf<Shareable?>(null)

    fun open(shareable: Shareable) {
        shown = shareable
    }

    /** What leaves the app for [shareable]: its share link, or a settings page's own Happy link; null where there is none. */
    fun linkOf(shareable: Shareable): String? = Companion.linkOf(graph, connectionId, shareable)

    internal val session: AgentSession? get() = connectionId?.let { graph.agentSessions.session(it) }

    companion object {
        fun linkOf(graph: AppGraph, connectionId: String?, shareable: Shareable): String? {
            val link = shareable.link
            if (link is HappyLink.Settings) return runCatching { HappyUrls.format(link) }.getOrNull()
            return connectionId?.let { shareLink(graph, it, link, shareable.role?.takeIf { link is HappyLink.Reference && link.kind == com.slopus.happy.agent.HappyReferenceKind.Agent }) }
        }

        /** What a link the app wrote ([shareLink]) shares, read back from it, under [title]; null for any other address. */
        fun shareableOf(link: String, title: String): Shareable? {
            val target = com.slopus.happy.references.HappyReferences.target(link) ?: return null
            return Shareable(target.link, title, com.slopus.happy.agent.HappyShareLinks.parse(link)?.role)
        }

        /** The message a person gets: the note, then the link under the item's title. */
        fun message(note: String, title: String, link: String): String {
            val label = title.lineSequence().firstOrNull().orEmpty().trim().take(80)
                .replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")
            val linked = "[$label]($link)"
            val said = note.trim()
            return if (said.isEmpty()) linked else "$said\n\n$linked"
        }
    }
}

/**
 * What the page on screen is, for its bar's Share (`StackHeader`, `PlaceScaffold`): a Surface, a
 * settings page. Null for a page with no link of its own, which shows no Share there.
 */
val LocalPageShare = staticCompositionLocalOf<Shareable?> { null }

/** [content] as a page whose bar shares [shareable]. */
@Composable
fun ProvidePageShare(shareable: Shareable?, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalPageShare provides shareable, content = content)
}

/** This stack's share sheet; null outside an account's stack, where nothing is shared. */
val LocalShareSheet = staticCompositionLocalOf<ShareSheet?> { null }

/** The stack's [ShareSheet] for [connectionId], and the sheet itself while it is up. */
@Composable
fun rememberShareSheet(graph: AppGraph, connectionId: String?): ShareSheet {
    val sheet = remember(graph, connectionId) { ShareSheet(graph, connectionId) }
    val shown = sheet.shown
    if (shown != null) {
        val session = remember(connectionId, shown) { sheet.session }
        ShareSheetHost(sheet, session, shown) { sheet.shown = null }
    }
    return sheet
}

object ShareSheetTags {
    const val SHEET = "shareSheet"
    const val COPY = "shareSheet.copy"
    const val SYSTEM = "shareSheet.system"
    const val SEARCH = "shareSheet.search"
    const val NOTE = "shareSheet.note"
    const val SEND = "shareSheet.send"
    const val ERROR = "shareSheet.error"
    fun person(userId: String) = "shareSheet.person.$userId"
}

/** Who Send to people reaches, and how: the DMs where the server has Happy Messaging, the share where the item is one. */
internal class ShareSender(private val session: AgentSession) {
    val canMessage: Boolean get() = session.messaging != null

    /** Shares [item] with [people] where it is one, then posts [text] to each one's DM; the people it couldn't reach, by ID. */
    suspend fun send(item: ShareItem?, people: List<String>, text: String, note: String?, mutationId: String): Result {
        if (item != null) {
            val client = SharesClient { method, path, body -> session.client.decode<JsonObject>(method, path, body) }
            when (val outcome = client.share(item, people, note, mutationId)) {
                is ShareOutcome.Refused -> return Result.Refused(refusalText(outcome.reason))
                is ShareOutcome.Shared -> Unit
            }
        }
        val messaging = session.messaging ?: return Result.Sent(emptyList())
        val failed = ArrayList<String>()
        for (person in people) {
            try {
                val dm = messaging.openDm(listOf(person))
                messaging.backend.send(dm.channel.id, AgentClient.newId(), text, emptyList(), AgentClient.newId())
            } catch (e: CancellationException) {
                throw e
            } catch (_: MessagingException) {
                failed += person
            } catch (_: Exception) {
                failed += person
            }
        }
        return Result.Sent(failed)
    }

    sealed interface Result {
        data class Sent(val failed: List<String>) : Result
        data class Refused(val words: Int) : Result
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ShareSheetHost(sheet: ShareSheet, session: AgentSession?, shown: Shareable, close: () -> Unit) {
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    val link = remember(shown) { sheet.linkOf(shown) }
    val sender = remember(session) { session?.let(::ShareSender) }
    val people by (session?.team?.users ?: remember { kotlinx.coroutines.flow.MutableStateFlow(emptyMap<String, TeamUser>()) }).collectAsStateWithLifecycle()
    val me = session?.catalog?.value?.userId
    // Send to people where there's a link to send and someone to send it through.
    val canSend = link != null && sender != null && (sender.canMessage || shown.item != null)
    val copied = stringResource(R.string.share_sheet_link_copied)
    val sentWords = stringResource(R.string.share_sheet_sent)
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    TrackOverlay(true, close)
    ModalBottomSheet(onDismissRequest = close, sheetState = sheetState, containerColor = HappyTheme.colors.surface, modifier = Modifier.testTag(ShareSheetTags.SHEET)) {
        SheetStatusIcons()
        CompositionLocalProvider(LocalAgentPictures provides session?.pictures) {
            ShareSheetContent(
                title = shown.title,
                link = link,
                people = if (canSend) people else emptyMap(),
                me = me,
                onCopy = {
                    if (link != null && copyToClipboard(context, link)) {
                        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                        android.widget.Toast.makeText(context, copied, android.widget.Toast.LENGTH_SHORT).show()
                        close()
                    }
                },
                onSystem = {
                    if (link != null) {
                        shareLinkSheet(context, link, shown.title)
                        close()
                    }
                },
                send = if (canSend && link != null && sender != null) { ids, note ->
                    val mutationId = AgentClient.newId()
                    when (val result = sender.send(shown.item, ids, ShareSheet.message(note, shown.title, link), note.ifBlank { null }, mutationId)) {
                        is ShareSender.Result.Refused -> context.getString(result.words)
                        is ShareSender.Result.Sent -> if (result.failed.isEmpty()) {
                            android.widget.Toast.makeText(context, sentWords, android.widget.Toast.LENGTH_SHORT).show()
                            close()
                            null
                        } else {
                            context.getString(R.string.share_sheet_failed, result.failed.joinToString { id -> people[id]?.name?.ifBlank { null } ?: id })
                        }
                    }
                } else null,
            )
        }
    }
}

/**
 * The sheet's page: the item's title, Copy link and Share via… side by side (each 56 high,
 * radius 14, the glyph over its words), then, where [send] is given, Send to people: a search
 * field, the members but the reader (48-minimum rows with their faces and a check, at most
 * 280 high, scrolling), a note and Send. [send] answers what went wrong, or null.
 */
@Composable
internal fun ShareSheetContent(
    title: String,
    link: String?,
    people: Map<String, TeamUser>,
    me: String?,
    onCopy: () -> Unit,
    onSystem: () -> Unit,
    send: (suspend (List<String>, String) -> String?)?,
) {
    val colors = HappyTheme.colors
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf(emptySet<String>()) }
    var busy by remember { mutableStateOf(false) }
    var problem by remember { mutableStateOf<String?>(null) }
    val users = remember(people, me) { people.values.filter { it.id != me }.sortedBy { it.name.ifBlank { it.id }.lowercase() } }
    val shown = remember(users, query, selected) {
        if (query.isBlank()) users
        else AgentSearch.ranked(users, query) { it.name.ifBlank { it.id } }.let { found -> found + users.filter { it.id in selected && it !in found } }
    }
    Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding().padding(horizontal = 16.dp).padding(bottom = 12.dp)) {
        Text(
            title.lineSequence().firstOrNull().orEmpty().ifBlank { stringResource(R.string.share_sheet_share) },
            style = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold),
            color = colors.text,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = 8.dp).padding(bottom = 12.dp),
        )
        if (link == null) {
            Text(stringResource(R.string.share_sheet_no_link), color = colors.textSecondary, modifier = Modifier.padding(8.dp))
            return@Column
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            ShareAction(Ionicon.CopyOutline, stringResource(R.string.share_sheet_copy_link), onCopy, Modifier.weight(1f).testTag(ShareSheetTags.COPY))
            ShareAction(Ionicon.ShareOutline, stringResource(R.string.share_sheet_share_via), onSystem, Modifier.weight(1f).testTag(ShareSheetTags.SYSTEM))
        }
        if (send == null) return@Column
        Spacer(Modifier.height(20.dp))
        Text(
            stringResource(R.string.share_sheet_send_to),
            style = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.SemiBold),
            color = colors.textSecondary,
            modifier = Modifier.padding(horizontal = 8.dp).padding(bottom = 8.dp),
        )
        if (users.isEmpty()) {
            Text(stringResource(R.string.shares_no_people), color = colors.textSecondary, modifier = Modifier.padding(8.dp))
            return@Column
        }
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            singleLine = true,
            shape = RoundedCornerShape(12.dp),
            leadingIcon = { Icon(Ionicon.SearchOutline, 20.dp, colors.textSecondary) },
            placeholder = { Text(stringResource(R.string.shares_search_people), maxLines = 1) },
            modifier = Modifier.fillMaxWidth().testTag(ShareSheetTags.SEARCH),
        )
        LazyColumn(Modifier.fillMaxWidth().heightIn(max = 280.dp)) {
            items(shown, key = { it.id }) { user ->
                val on = user.id in selected
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(RoundedCornerShape(10.dp)).testTag(ShareSheetTags.person(user.id))
                        .clickable(role = Role.Checkbox, enabled = !busy) {
                            selected = if (on) selected - user.id else if (selected.size < SharesClient.MAX_PEOPLE) selected + user.id else selected
                            problem = null
                        }
                        .padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    PersonMark(user.id, user.photo, 32.dp)
                    Text(user.name.ifBlank { user.id }, Modifier.weight(1f).padding(start = 12.dp), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Checkbox(on, null)
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        OutlinedTextField(
            value = note,
            onValueChange = { note = it.take(SharesClient.MAX_MESSAGE) },
            shape = RoundedCornerShape(12.dp),
            maxLines = 4,
            placeholder = { Text(stringResource(R.string.share_sheet_note)) },
            modifier = Modifier.fillMaxWidth().testTag(ShareSheetTags.NOTE),
        )
        problem?.let { Text(it, color = colors.textDestructive, modifier = Modifier.padding(top = 8.dp, start = 8.dp).testTag(ShareSheetTags.ERROR)) }
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.End) {
            TextButton(
                onClick = {
                    busy = true
                    problem = null
                    scope.launch {
                        try {
                            problem = send(selected.toList(), note)
                        } finally {
                            busy = false
                        }
                    }
                },
                enabled = selected.isNotEmpty() && !busy,
                modifier = Modifier.testTag(ShareSheetTags.SEND),
            ) { Text(stringResource(R.string.share_sheet_send)) }
        }
    }
}

@Composable
private fun ShareAction(icon: Ionicon, label: String, onClick: () -> Unit, modifier: Modifier) {
    val colors = HappyTheme.colors
    Column(
        modifier
            .heightIn(min = 72.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(colors.surfaceHigh)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 12.dp, horizontal = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(Modifier.size(28.dp).clip(CircleShape), contentAlignment = Alignment.Center) { Icon(icon, 22.dp, colors.text) }
        Text(label, style = happyTextStyle(fontSize = 13, lineHeight = 18), color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

object ShareButtonTags {
    const val BUTTON = "share.button"
}

/** The bar's Share (the share glyph): opens the stack's share sheet on [shareable]; nothing outside an account's stack. */
@Composable
fun ShareButton(shareable: Shareable, modifier: Modifier = Modifier) {
    val sheet = LocalShareSheet.current ?: return
    androidx.compose.material3.IconButton(onClick = { sheet.open(shareable) }, modifier = modifier.testTag(ShareButtonTags.BUTTON)) {
        Icon(Ionicon.ShareOutline, 24.dp, androidx.compose.material3.LocalContentColor.current, contentDescription = stringResource(R.string.share_sheet_share))
    }
}

/** [content] as settings page [page] (`happy://settings/<page>`), whose bar's Share sends that link; null for none. */
@Composable
fun SettingsPageShare(page: String?, content: @Composable () -> Unit) {
    val title = stringResource(R.string.share_kind_settings)
    val shareable = remember(page, title) { page?.let { Shareable(HappyLink.Settings(it), title) } }
    ProvidePageShare(shareable, content)
}
