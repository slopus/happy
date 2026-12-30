package com.slopus.happy.ui.shares

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.shares.PeopleItem
import com.slopus.happy.shares.ShareOutcome
import com.slopus.happy.shares.SharePeople
import com.slopus.happy.shares.SharesClient
import com.slopus.happy.ui.call.SheetStatusIcons
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.messaging.FormField
import com.slopus.happy.ui.messaging.PersonFace
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

object SharePeopleTags {
    const val SHEET = "sharePeople"
    const val NOTICE = "sharePeople.notice"
    const val SEARCH = "sharePeople.search"
    const val READING = "sharePeople.reading"
    const val RETRY = "sharePeople.retry"
    const val SHARE = "sharePeople.share"
    /** Someone who has it, and what takes them out. */
    fun has(id: String) = "sharePeople.has.$id"
    fun remove(id: String) = "sharePeople.remove.$id"
    /** Someone to pick. */
    fun pick(id: String) = "sharePeople.pick.$id"
}

object SharePeopleSpec {
    val inset = 24.dp
    val face = 36.dp
    val faceGap = 12.dp
    val row = 56.dp
    val title = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    val detail = happyTextStyle(fontSize = 13, lineHeight = 18)
    val name = happyTextStyle(fontSize = 16, lineHeight = 22)
}

/**
 * "Share folder" and "Share document": people of the server are given the
 * thing itself (`POST /v0/shares`), so nothing here is a link, a chat or a
 * message (Steve, 2026-12-30: "not forwarding but turning folder into a
 * shared folder"). See [SharePeopleBody].
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SharePeopleSheet(
    item: PeopleItem,
    name: String,
    people: List<TeamUser>,
    me: String?,
    read: (suspend () -> SharePeople)?,
    onShare: suspend (userIds: List<String>) -> ShareOutcome,
    onRemove: suspend (userId: String) -> Unit,
    onDismiss: () -> Unit,
) {
    TrackOverlay(true, onDismiss)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = HappyTheme.colors.surface,
        modifier = Modifier.testTag(SharePeopleTags.SHEET),
    ) {
        SheetStatusIcons()
        SharePeopleBody(item, name, people, me, read, onShare, onRemove, onDismiss)
    }
}

/**
 * [SharePeopleSheet]'s content, apart from its sheet. Spec: "Share folder" or
 * "Share document" (17/22 semibold) over the [name] (13/18, secondary), 24 at
 * the sides; for a document, that whoever is added reads and edits it and
 * its whole conversation, and directs its agent, which acts for the owner; a search; then, in 56 rows with a 36 face, who has
 * it, its owner first, and under "Add people" everyone else, a check on those
 * picked; Share across the foot, over the keyboard.
 *
 * Who has it is read each time it opens, where the server says ([read],
 * null without `capabilities.sharePeople`); nobody is offered until then, so
 * no one who has it is picked again. A failed read says so, a tap asks
 * again, and people can be picked all the same. Where the server lets the
 * reader take someone out, their row has Remove. Shared, it closes; refused,
 * it stays up and says why.
 */
@Composable
internal fun SharePeopleBody(
    item: PeopleItem,
    name: String,
    people: List<TeamUser>,
    me: String?,
    read: (suspend () -> SharePeople)?,
    onShare: suspend (userIds: List<String>) -> ShareOutcome,
    onRemove: suspend (userId: String) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = HappyTheme.colors
    val resources = LocalResources.current
    val scope = rememberCoroutineScope()
    var query by rememberSaveable { mutableStateOf("") }
    var picked by rememberSaveable { mutableStateOf(emptyList<String>()) }
    var held by remember { mutableStateOf<SharePeople?>(null) }
    var failed by remember { mutableStateOf(false) }
    var asks by remember { mutableIntStateOf(0) }
    var sharing by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    if (read != null) LaunchedEffect(item, asks) {
        failed = false
        try {
            held = read()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            failed = true
        }
    }
    val someone = stringResource(R.string.messaging_someone)
    val you = stringResource(R.string.messaging_you)
    val byId = remember(people) { people.associateBy { it.id } }
    fun nameOf(id: String) = byId[id]?.name?.ifBlank { null } ?: someone
    fun found(id: String) = query.isBlank() || nameOf(id).contains(query.trim(), ignoreCase = true)
    val everyone = held?.everyone.orEmpty()
    val has = everyone.filter { found(it) }
    val reading = read != null && held == null && !failed
    val mayShare = held?.canShare != false
    val others = if (reading || !mayShare) emptyList() else people.filter { it.id != me && it.id !in everyone }
    val offered = others.filter { found(it.id) }.sortedBy { nameOf(it.id).lowercase() }
    // Someone given it elsewhere meanwhile isn't given it again.
    val chosen = picked.filter { it !in everyone }
    val busy = sharing || removing != null

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().navigationBarsPadding().imePadding()) {
            Text(
                stringResource(if (item is PeopleItem.Document) R.string.share_people_document else R.string.share_people_folder),
                style = SharePeopleSpec.title,
                color = colors.text,
                modifier = Modifier.padding(horizontal = SharePeopleSpec.inset).semantics { heading() },
            )
            if (name.isNotBlank()) Text(
                name,
                style = SharePeopleSpec.detail,
                color = colors.textSecondary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = SharePeopleSpec.inset),
            )
            if (item is PeopleItem.Document) Row(
                Modifier.padding(horizontal = SharePeopleSpec.inset).padding(top = 12.dp).testTag(SharePeopleTags.NOTICE),
            ) {
                Icon(Ionicon.InformationCircleOutline, 18.dp, colors.textSecondary)
                Text(stringResource(R.string.share_people_conversation), style = SharePeopleSpec.detail, color = colors.text, modifier = Modifier.padding(start = 8.dp))
            }
            Box(Modifier.padding(top = 12.dp)) {
                FormField(query, { query = it }, stringResource(R.string.messaging_search_people), SharePeopleTags.SEARCH, words = true)
            }
            LazyColumn(Modifier.fillMaxWidth().weight(1f), contentPadding = PaddingValues(bottom = 12.dp)) {
                if (reading) item("reading") {
                    Box(Modifier.fillMaxWidth().padding(24.dp).testTag(SharePeopleTags.READING), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(Modifier.size(24.dp), color = colors.textSecondary, strokeWidth = 2.dp)
                    }
                }
                if (failed) item("failed") {
                    TextButton({ asks++ }, Modifier.padding(horizontal = SharePeopleSpec.inset - 12.dp).testTag(SharePeopleTags.RETRY)) {
                        Text(stringResource(R.string.share_people_unread) + " " + stringResource(R.string.messaging_tap_to_retry), style = SharePeopleSpec.detail, color = colors.textSecondary)
                    }
                }
                if (has.isNotEmpty()) {
                    item("has") { Heading(stringResource(R.string.share_people_has)) }
                    items(has, key = { "has-$it" }) { id ->
                        val owner = id == held?.owner
                        PersonRow(byId[id], id, if (id == me) you else nameOf(id), if (owner) stringResource(R.string.cloud_role_owner) else byId[id]?.role, Modifier.testTag(SharePeopleTags.has(id))) {
                            if (removing == id) CircularProgressIndicator(Modifier.size(20.dp), color = colors.textSecondary, strokeWidth = 2.dp)
                            else if (held?.canRemove == true && !owner) TextButton(
                                onClick = {
                                    removing = id
                                    scope.launch {
                                        try {
                                            onRemove(id)
                                            held = held?.without(id)
                                        } catch (e: CancellationException) {
                                            throw e
                                        } catch (_: Exception) {
                                            notice = resources.getString(R.string.messaging_error_failed)
                                        } finally {
                                            removing = null
                                        }
                                    }
                                },
                                enabled = !busy,
                                modifier = Modifier.testTag(SharePeopleTags.remove(id)),
                            ) { Text(stringResource(R.string.compute_remove), color = colors.textDestructive) }
                        }
                    }
                }
                if (offered.isNotEmpty()) {
                    item("add") { Heading(stringResource(R.string.messaging_add_people)) }
                    items(offered, key = { "add-${it.id}" }) { user ->
                        val checked = user.id in chosen
                        val open = !busy && (checked || chosen.size < SharesClient.MAX_PEOPLE)
                        PersonRow(
                            user, user.id, nameOf(user.id), user.role,
                            Modifier
                                .toggleable(checked, enabled = open, role = Role.Checkbox) { picked = if (checked) chosen - user.id else chosen + user.id }
                                .alpha(if (open || busy) 1f else 0.5f)
                                .testTag(SharePeopleTags.pick(user.id)),
                        ) {
                            if (checked) Icon(Ionicon.CheckmarkCircle, 24.dp, colors.textLink) else Icon(Ionicon.EllipseOutline, 24.dp, colors.textSecondary)
                        }
                    }
                } else if (!reading && mayShare && (has.isEmpty() || query.isBlank())) item("none") {
                    Text(
                        stringResource(if (query.isBlank()) (if (everyone.size > 1) R.string.share_people_everyone else R.string.shares_no_people) else R.string.messaging_no_people),
                        style = SharePeopleSpec.detail,
                        color = colors.textSecondary,
                        modifier = Modifier.padding(horizontal = SharePeopleSpec.inset, vertical = 16.dp),
                    )
                }
            }
            if (mayShare) RoundButton(
                stringResource(R.string.shares_send),
                onClick = {
                    if (sharing) return@RoundButton
                    sharing = true
                    scope.launch {
                        val outcome = onShare(chosen)
                        sharing = false
                        when (outcome) {
                            is ShareOutcome.Shared -> onDismiss()
                            is ShareOutcome.Refused -> notice = resources.getString(refusalText(outcome.reason))
                        }
                    }
                },
                enabled = chosen.isNotEmpty() && !busy,
                loading = sharing,
                modifier = Modifier.fillMaxWidth().padding(horizontal = SharePeopleSpec.inset, vertical = 12.dp).testTag(SharePeopleTags.SHARE),
            )
        }
        Toast(notice, { notice = null })
    }
}

@Composable
private fun Heading(words: String) = Text(
    words,
    style = SharePeopleSpec.detail,
    color = HappyTheme.colors.textSecondary,
    modifier = Modifier.padding(horizontal = SharePeopleSpec.inset).padding(top = 16.dp, bottom = 4.dp).semantics { heading() },
)

@Composable
private fun PersonRow(user: TeamUser?, id: String, name: String, detail: String?, modifier: Modifier, end: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    Row(modifier.fillMaxWidth().heightIn(min = SharePeopleSpec.row).padding(horizontal = SharePeopleSpec.inset), verticalAlignment = Alignment.CenterVertically) {
        PersonFace(user, id, SharePeopleSpec.face)
        Column(Modifier.padding(horizontal = SharePeopleSpec.faceGap).weight(1f)) {
            Text(name, style = SharePeopleSpec.name, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!detail.isNullOrBlank()) Text(detail, style = SharePeopleSpec.detail, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        end()
    }
}

/** Beside a folder's or a private document's name: other people have it too. */
@Composable
internal fun SharedGlyph(modifier: Modifier = Modifier) =
    Icon(Ionicon.PeopleOutline, 16.dp, HappyTheme.colors.textSecondary, modifier, contentDescription = stringResource(R.string.private_task_shared))
