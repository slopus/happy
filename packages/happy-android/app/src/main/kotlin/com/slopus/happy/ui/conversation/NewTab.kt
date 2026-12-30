package com.slopus.happy.ui.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.Toast
import com.slopus.happy.ui.components.barInsetTop
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.connection.TileMark
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.messaging.MarkTile
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object NewTabTags {
    const val PANEL = "newTab"
    const val THREAD = "newTab.start.Thread"
    const val CHANNEL = "newTab.start.Channel"
    const val DM = "newTab.start.Dm"
    /** One that makes a task with content of [kind]. */
    fun make(kind: com.slopus.happy.content.ContentKind) = "newTab.start.${kind.name}"
    fun goTo(key: String) = "newTab.goTo.$key"
    /** A picker's rows, under its search field. */
    const val FINDER = "newTab.finder"
    const val FIELD = "newTab.finder.field"
    const val NEW = "newTab.finder.new"
    const val CREATE = "newTab.finder.create"
    const val RECENT = "newTab.finder.recent"
    const val PEOPLE = "newTab.finder.people"
    fun item(key: String) = "newTab.finder.item.$key"
    /** On the picker's row being opened or made. */
    const val WORKING = "newTab.finder.working"
}

/** The rows of the New Tab's list and of its pickers (Steve's spec, the same on iOS). */
object NewTabSpec {
    /** A row, at least: a larger font makes it taller, never cuts it. */
    val row = 56.dp
    /** A row's content, in from the list's edges; its separator's end too. */
    val inset = 16.dp
    val rowPadding = 8.dp
    /** A row's picture. */
    val mark = 32.dp
    val markToText = 12.dp
    /** Where a row's words start, and its separator with them. */
    val textStart = inset + mark + markToText
    val textToTrailing = 12.dp
    val separator = 0.5.dp
    val chevron = 16.dp
    /** Under the last row. */
    val foot = 12.dp
    val field = 40.dp
    val fieldPadding = 8.dp
    /** A picker's mark, centred where the list has its pictures. */
    val rowMark = 26.dp
    val spinner = 18.dp
    const val DISABLED_ALPHA = 0.4f
    val name = happyTextStyle(fontSize = 16, lineHeight = 21)
    val description = happyTextStyle(fontSize = 13, lineHeight = 18)
    /** The search field's. */
    val text = happyTextStyle(fontSize = 15, lineHeight = 20)
    val heading = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold)
}

/** One of the list's rows: something to start, or a section of the app. */
@Immutable
class NewTabPlace(
    val tag: String,
    val label: String,
    val description: String,
    /** Its picture ([NewTabAnimation]). */
    val animation: NewTabAnimation,
    /** The connection has it; else the row stays, dimmed, so nothing moves. */
    val enabled: Boolean,
    val onOpen: () -> Unit,
)

/**
 * The New Tab: a plain list that only picks what comes next, Thread, Channel,
 * DM and each kind of content the server makes, and then the
 * app's sections, each tap opening the next page. No field, no composer and no
 * keyboard. It rests at the header's foot, scrolls on under it, and holds to
 * the content column on a tablet.
 */
@Composable
fun NewTabScreen(places: List<NewTabPlace>, onBack: () -> Unit) {
    Screen(header = { StackHeader(stringResource(R.string.agent_search_new_task), onBack) }) {
        val top = barInsetTop()
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).testTag(NewTabTags.PANEL),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(top))
            Column(Modifier.contentMaxWidth(LocalWindowLayout.current)) {
                places.forEachIndexed { index, place -> NewTabPlaceRow(place, separated = index < places.lastIndex) }
            }
            Spacer(Modifier.height(NewTabSpec.foot))
        }
    }
}

/** A place's row: its animation, played as the page shows and again on each tap, its name, one line of what it is, and a quiet chevron. */
@Composable
private fun NewTabPlaceRow(place: NewTabPlace, separated: Boolean) {
    // Plays asked for: one as the page shows, one more per tap.
    var plays by rememberSaveable(place.animation) { mutableIntStateOf(1) }
    NewTabRow(
        title = place.label,
        description = place.description,
        tag = place.tag,
        enabled = place.enabled,
        separated = separated,
        onClick = {
            plays++
            place.onOpen()
        },
        mark = { NewTabAnimated(place.animation, plays, NewTabSpec.mark) },
        trailing = { Icon(Ionicon.ChevronForward, NewTabSpec.chevron, HappyTheme.colors.textSecondary.copy(alpha = 0.6f)) },
    )
}

/**
 * A row, edge to edge and at least [NewTabSpec.row] high: a 32 box for its
 * [mark] 16 in, 12 on its [title] and under it its [description], one line
 * each, and what stands at its end ([trailing]). A hairline at its foot
 * starts where the words do.
 */
@Composable
private fun NewTabRow(
    title: String,
    tag: String,
    onClick: () -> Unit,
    mark: @Composable () -> Unit,
    description: String? = null,
    enabled: Boolean = true,
    separated: Boolean = true,
    trailing: (@Composable () -> Unit)? = null,
) {
    val colors = HappyTheme.colors
    Box(Modifier.testTag(tag).fillMaxWidth().clickable(enabled = enabled, role = Role.Button, onClick = onClick)) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = NewTabSpec.row)
                .alpha(if (enabled) 1f else NewTabSpec.DISABLED_ALPHA)
                .padding(horizontal = NewTabSpec.inset, vertical = NewTabSpec.rowPadding),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(NewTabSpec.mark), contentAlignment = Alignment.Center) { mark() }
            Spacer(Modifier.width(NewTabSpec.markToText))
            Column(Modifier.weight(1f)) {
                Text(title, style = NewTabSpec.name, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (description != null) Text(description, style = NewTabSpec.description, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (trailing != null) {
                Spacer(Modifier.width(NewTabSpec.textToTrailing))
                trailing()
            }
        }
        if (separated) Box(
            Modifier.align(Alignment.BottomStart).fillMaxWidth()
                .padding(start = NewTabSpec.textStart, end = NewTabSpec.inset).height(NewTabSpec.separator).background(colors.divider),
        )
    }
}

/** One of a picker's rows, opened by a tap; a search matches its title. */
@Immutable
class NewTabItem(val key: String, val title: String, val onPick: () -> Unit, val mark: @Composable () -> Unit)

/**
 * What a picker finds: a first row that makes something new ([newLabel]),
 * [recent] and then [people], each under its heading. Typing filters both;
 * [create] makes a row of a typed name nothing has yet.
 */
@Immutable
class NewTabFinder(
    val placeholder: String,
    val newLabel: String?,
    val onNew: () -> Unit,
    val recent: List<NewTabItem>,
    val people: List<NewTabItem> = emptyList(),
    val create: (String) -> NewTabItem? = { null },
)

/**
 * The page Channel or DM opens: [finder]'s search field over its rows, which
 * scroll between it and the keyboard. The row tapped opens its chat;
 * [working] is the key of the one being opened or made, which spins while the
 * others wait, and [notice] why the last couldn't be.
 */
@Composable
fun NewTabFinderScreen(title: String, finder: NewTabFinder, working: String?, notice: String?, onNoticeClosed: () -> Unit, onBack: () -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    val words = query.trim()
    Screen(header = { StackHeader(title, onBack) }, avoidKeyboard = true) {
        Column(Modifier.align(Alignment.TopCenter).contentMaxWidth(LocalWindowLayout.current)) {
            FinderField(query, { query = it }, finder.placeholder)
            LazyColumn(Modifier.weight(1f).fillMaxWidth().testTag(NewTabTags.FINDER)) {
                if (words.isEmpty()) {
                    if (finder.newLabel != null) item(key = NewTabTags.NEW) {
                        FinderRow(finder.newLabel, NewTabTags.NEW, finder.onNew, enabled = working == null, separated = false, mark = { AddMark() })
                    }
                    section(R.string.pins_recent, NewTabTags.RECENT, finder.recent, working)
                    section(R.string.messaging_people, NewTabTags.PEOPLE, finder.people, working)
                } else {
                    val name = words.removePrefix("#")
                    finder.create(words)?.let { made ->
                        item(key = NewTabTags.CREATE) {
                            FinderRow(made.title, NewTabTags.CREATE, made.onPick, enabled = working == null, working = working == made.key, separated = false, mark = made.mark)
                        }
                    }
                    rows((finder.recent + finder.people).filter { it.title.contains(name, ignoreCase = true) }, working)
                }
                item(key = "foot") { Spacer(Modifier.height(NewTabSpec.foot)) }
            }
        }
        Toast(notice, onNoticeClosed)
    }
}

private fun LazyListScope.section(title: Int, tag: String, items: List<NewTabItem>, working: String?) {
    if (items.isEmpty()) return
    item(key = tag) {
        Text(
            stringResource(title),
            style = NewTabSpec.heading,
            color = HappyTheme.colors.textSecondary,
            modifier = Modifier.fillMaxWidth().padding(start = NewTabSpec.inset, end = NewTabSpec.inset, top = 12.dp, bottom = 4.dp).semantics { heading() }.testTag(tag),
        )
    }
    rows(items, working)
}

private fun LazyListScope.rows(items: List<NewTabItem>, working: String?) = itemsIndexed(items, key = { _, item -> item.key }) { index, item ->
    FinderRow(item.title, NewTabTags.item(item.key), item.onPick, enabled = working == null, working = working == item.key, separated = index < items.lastIndex, mark = item.mark)
}

@Composable
private fun FinderField(query: String, onQuery: (String) -> Unit, placeholder: String) {
    val colors = HappyTheme.colors
    Row(
        Modifier.fillMaxWidth().padding(horizontal = NewTabSpec.inset, vertical = NewTabSpec.fieldPadding)
            .heightIn(min = NewTabSpec.field).clip(CircleShape).background(colors.input.background).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Ionicon.SearchOutline, 16.dp, colors.textSecondary)
        Spacer(Modifier.width(8.dp))
        Box(Modifier.weight(1f)) {
            if (query.isEmpty()) {
                Text(placeholder, style = NewTabSpec.text, color = colors.input.placeholder, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            BasicTextField(
                value = query,
                onValueChange = onQuery,
                singleLine = true,
                textStyle = NewTabSpec.text.copy(color = colors.input.text),
                cursorBrush = SolidColor(colors.text),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                modifier = Modifier.fillMaxWidth().testTag(NewTabTags.FIELD),
            )
        }
    }
}

/** A picker's row: its mark, its name, and a spinner while it is the one on its way. A tap on another waits for it undimmed. */
@Composable
private fun FinderRow(title: String, tag: String, onClick: () -> Unit, enabled: Boolean, separated: Boolean, working: Boolean = false, mark: @Composable () -> Unit) =
    NewTabRow(
        title = title, tag = tag, onClick = { if (enabled) onClick() }, mark = mark, separated = separated,
        trailing = if (working) ({ CircularProgressIndicator(Modifier.size(NewTabSpec.spinner).testTag(NewTabTags.WORKING), color = HappyTheme.colors.textSecondary, strokeWidth = 2.dp) }) else null,
    )

@Composable
internal fun AddMark() = TileMark(Ionicon.Add, RowTile.Gray, NewTabSpec.rowMark)

/** A picker's mark for a channel: its `#` on its tile, or a lock, as home's channel rows wear it. */
@Composable
internal fun NewTabChannelMark(private: Boolean) = MarkTile(size = NewTabSpec.rowMark) { ink ->
    if (private) Icon(Ionicon.LockClosedOutline, NewTabSpec.rowMark * 0.5f, ink)
    else Text("#", style = happyTextStyle(fontSize = 15, lineHeight = 18, weight = FontWeight.SemiBold), color = ink, textAlign = TextAlign.Center)
}
