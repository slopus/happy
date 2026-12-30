package com.slopus.happy.ui.memory

import android.text.format.DateFormat
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.genui.Action
import com.slopus.happy.genui.GenUiMessage
import com.slopus.happy.memory.Memory
import com.slopus.happy.memory.MemoryAssertion
import com.slopus.happy.memory.MemoryClass
import com.slopus.happy.memory.MemoryEntity
import com.slopus.happy.memory.MemoryEntityPage
import com.slopus.happy.memory.MemoryField
import com.slopus.happy.memory.MemoryGraph
import com.slopus.happy.memory.MemoryLayout
import com.slopus.happy.memory.MemoryValueType
import com.slopus.happy.memory.literal
import com.slopus.happy.text.pluralResource
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.Segment
import com.slopus.happy.ui.components.SegmentedTabs
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.components.barInsetTop
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.connection.networkProblem
import com.slopus.happy.ui.genui.GenUiHost
import com.slopus.happy.ui.genui.GenUiState
import com.slopus.happy.ui.genui.GenUiView
import com.slopus.happy.ui.genui.rememberExpandedPlots
import com.slopus.happy.ui.knowledge.KnowledgeSource
import com.slopus.happy.ui.knowledge.Live
import com.slopus.happy.ui.knowledge.rememberLive
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Date
import java.util.Locale

object MemoryTags {
    const val PAGE = "memory.page"
    const val VIEWS = "memory.views"
    const val GRAPH_TAB = "memory.views.graph"
    const val TABLE_TAB = "memory.views.table"
    const val GRAPH = "memory.graph"
    const val LEGEND = "memory.legend"
    const val SELECTION = "memory.selection"
    const val OPEN = "memory.selection.open"
    const val FIT = "memory.fit"
    const val TABLE = "memory.table"
    const val CLASSES = "memory.table.classes"
    const val EMPTY = "memory.empty"
    const val ENTITY = "memory.entity"
    const val CARD = "memory.entity.card"
    const val LINKS = "memory.entity.links"
    const val HISTORY = "memory.entity.history"
    fun classChip(id: String) = "memory.class.$id"
    fun record(id: String) = "memory.table.record.$id"
    fun link(id: String) = "memory.link.$id"
}

/** Sizes of the Memory pages. */
object MemorySpec {
    val chipHeight = 30.dp
    /** The legend over the graph's top: its 4 above and a chip, with room under it. */
    val legendHeight = 4.dp + chipHeight + 10.dp
    val chipPaddingH = 12.dp
    val chipDot = 8.dp
    val nameColumn = 176.dp
    val column = 168.dp
    val updatedColumn = 112.dp
    val cellPaddingH = 12.dp
    val cellPaddingV = 10.dp
    val rowMin = 48.dp
    val tableRadius = 14.dp
    val linkChipHeight = 24.dp
    val selectionRadius = 18.dp
    val chip = happyTextStyle(fontSize = 13, lineHeight = 18, weight = FontWeight.Medium)
    val head = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold)
    val cell = happyTextStyle(fontSize = 14, lineHeight = 19)
    val cellName = happyTextStyle(fontSize = 14, lineHeight = 19, weight = FontWeight.Medium)
    val linkChip = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.Medium)
    val title = happyTextStyle(fontSize = 17, lineHeight = 22, weight = FontWeight.SemiBold)
    val detail = happyTextStyle(fontSize = 14, lineHeight = 19)
    val small = happyTextStyle(fontSize = 12, lineHeight = 16)
}

/** Which way the memory is shown. */
enum class MemoryView { Graph, Table }

/**
 * The team's memory, read-only and live: a graph of every entity
 * ([MemoryGraphView]) or a table of one class's records ([MemoryTable]),
 * picked at the top. Tapping an entity opens it ([onOpen]).
 */
@Composable
fun MemoryScreen(
    graph: Live<MemoryGraph>,
    onBack: () -> Unit,
    onOpen: (MemoryEntity) -> Unit,
    initialView: MemoryView = MemoryView.Graph,
) {
    var view by rememberSaveable { mutableStateOf(initialView) }
    Screen(header = { StackHeader(stringResource(R.string.memory_title), onBack) }) {
        when (graph) {
            Live.Loading -> Loading()
            is Live.Failed -> StatePage(
                title = stringResource(if (graph.unavailable) R.string.memory_unavailable_title else R.string.memory_load_failed),
                body = if (graph.unavailable) stringResource(R.string.memory_unavailable_body) else networkProblem(R.string.memory_load_failed_body),
                icon = Ionicon.ShareSocialOutline,
                tag = MemoryTags.EMPTY,
            )
            is Live.Ready -> {
                val value = graph.value
                remember(value) { MemoryColors.learn(value) }
                if (value.entities.none { !it.isClass }) {
                    StatePage(
                        title = stringResource(R.string.memory_empty_title),
                        body = stringResource(R.string.memory_empty_body),
                        icon = Ionicon.ShareSocialOutline,
                        tag = MemoryTags.EMPTY,
                    )
                    return@Screen
                }
                // The views don't scroll under the bar: the screen holds them below it.
                Column(Modifier.fillMaxSize().testTag(MemoryTags.PAGE)) {
                    Box(Modifier.contentMaxWidth(LocalWindowLayout.current).padding(horizontal = 16.dp, vertical = 8.dp)) {
                        SegmentedTabs(
                            listOf(Segment(stringResource(R.string.memory_graph), MemoryTags.GRAPH_TAB), Segment(stringResource(R.string.memory_table), MemoryTags.TABLE_TAB)),
                            view.ordinal, onPick = { view = MemoryView.entries[it] },
                            modifier = Modifier.testTag(MemoryTags.VIEWS), equal = true,
                        )
                    }
                    if (value.truncated) {
                        Text(
                            stringResource(R.string.memory_truncated), style = MemorySpec.small, color = HappyTheme.colors.textSecondary,
                            modifier = Modifier.contentMaxWidth(LocalWindowLayout.current).padding(horizontal = 20.dp, vertical = 2.dp),
                        )
                    }
                    when (view) {
                        MemoryView.Graph -> MemoryGraphPane(value, onOpen)
                        MemoryView.Table -> MemoryTable(value, onOpen)
                    }
                }
            }
        }
    }
}

@Composable
private fun Loading() {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(Modifier.size(24.dp), color = HappyTheme.colors.textSecondary, strokeWidth = 2.dp)
    }
}

/** The graph with its legend of classes over it, the fit button, and the selected entity's card at its foot. */
@Composable
private fun MemoryGraphPane(graph: MemoryGraph, onOpen: (MemoryEntity) -> Unit) {
    val colors = HappyTheme.colors
    // Laid out to run the way the pane does: down a phone, across a tablet held sideways.
    val window = LocalWindowInfo.current.containerSize
    val tall = window.height >= window.width
    val layout by produceState<MemoryLayout?>(null, graph, tall) { value = withContext(Dispatchers.Default) { MemoryLayout.of(graph, tall = tall) } }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var highlight by rememberSaveable { mutableStateOf<String?>(null) }
    val viewport = remember { GraphViewport() }
    Box(Modifier.fillMaxSize()) {
        val shown = layout
        if (shown == null) Loading()
        else MemoryGraphView(graph, shown, viewport, selected?.takeIf { it in graph.byId }, highlight, onSelect = { selected = it; if (it != null) highlight = null }, clearTop = MemorySpec.legendHeight)
        // The classes, a chip each in its colour: a tap fades everything but its records.
        val classes = remember(graph) { graph.tableClasses.filter { it.second > 0 } }
        LazyRow(
            Modifier.fillMaxWidth().padding(top = 4.dp).testTag(MemoryTags.LEGEND),
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            items(classes, key = { it.first.id }) { (memoryClass, count) ->
                ClassChip(memoryClass, count, picked = highlight == memoryClass.id, floating = true) {
                    highlight = if (highlight == memoryClass.id) null else memoryClass.id
                    selected = null
                }
            }
        }
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().navigationBarsPadding().padding(16.dp), horizontalAlignment = Alignment.End) {
            Box(
                Modifier
                    .size(40.dp)
                    .shadow(4.dp, CircleShape)
                    .clip(CircleShape)
                    .background(colors.surface)
                    .clickable(role = Role.Button) { layout?.let { viewport.fitted = null } }
                    .testTag(MemoryTags.FIT),
                contentAlignment = Alignment.Center,
            ) { Icon(Ionicon.ContractOutline, 20.dp, colors.text, contentDescription = stringResource(R.string.memory_fit)) }
            val entity = selected?.let(graph.byId::get)
            if (entity != null) {
                Spacer(Modifier.size(12.dp))
                SelectionCard(graph, entity) { onOpen(entity) }
            }
        }
    }
}

/** The selected entity at the graph's foot: its colour, name and classes, how many links it has, and Open. */
@Composable
private fun SelectionCard(graph: MemoryGraph, entity: MemoryEntity, onOpen: () -> Unit) {
    val colors = HappyTheme.colors
    // A record's link to its class isn't counted; a class's are its records.
    val links = remember(graph, entity) { graph.links.count { (it.subjectId == entity.id || it.objectId == entity.id) && (entity.isClass || it.predicateId != Memory.CLASS) } }
    Row(
        Modifier
            .contentMaxWidth(LocalWindowLayout.current)
            .shadow(8.dp, RoundedCornerShape(MemorySpec.selectionRadius))
            .clip(RoundedCornerShape(MemorySpec.selectionRadius))
            .background(colors.surface)
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(horizontal = 16.dp, vertical = 14.dp)
            .testTag(MemoryTags.SELECTION),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(12.dp).clip(CircleShape).background(MemoryColors.ink(if (entity.isClass) entity.id else entity.primaryClass, colors.dark)))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(entity.label, style = MemorySpec.title, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val kind = if (entity.isClass) stringResource(R.string.memory_class) else entity.types.joinToString(", ")
            val count = pluralResource(R.plurals.memory_links, links, links)
            Text(listOf(kind, count).filter { it.isNotBlank() }.joinToString(" · "), style = MemorySpec.detail, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.memory_open), style = MemorySpec.chip, color = colors.textLink, modifier = Modifier.testTag(MemoryTags.OPEN))
        Icon(Ionicon.ChevronForward, 18.dp, colors.textLink)
    }
}

/** A class as a chip: its colour's dot, its name and how many records it has; [picked] filled. */
@Composable
private fun ClassChip(memoryClass: MemoryClass, count: Int, picked: Boolean, floating: Boolean = false, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val tone = MemoryColors.tone(memoryClass.id)
    val shape = RoundedCornerShape(50)
    Row(
        Modifier
            .heightIn(min = MemorySpec.chipHeight)
            .then(if (floating) Modifier.shadow(2.dp, shape) else Modifier)
            .clip(shape)
            .background(if (picked) tone.fill(colors.dark).compositeOver(colors.surface) else colors.surface)
            .border(hairline(), if (picked) tone.ink(colors.dark) else colors.divider, shape)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = MemorySpec.chipPaddingH)
            .testTag(MemoryTags.classChip(memoryClass.id)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(MemorySpec.chipDot).clip(CircleShape).background(tone.ink(colors.dark)))
        Spacer(Modifier.width(6.dp))
        Text(memoryClass.name, style = MemorySpec.chip, color = colors.text, maxLines = 1)
        Spacer(Modifier.width(5.dp))
        Text(count.toString(), style = MemorySpec.chip, color = colors.textSecondary) // i18n-ignore: a count
    }
}

/**
 * One class's records as a table (picked from the chips over it): its
 * name, then a column per field the class declares, then when it last
 * changed. Links are chips of the entities they name, a tap opening that
 * one; a row opens its record. The columns scroll sideways together.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
fun MemoryTable(graph: MemoryGraph, onOpen: (MemoryEntity) -> Unit, initialClass: String? = null) {
    val colors = HappyTheme.colors
    val classes = remember(graph) { graph.tableClasses }
    var picked by rememberSaveable { mutableStateOf(initialClass) }
    val memoryClass = classes.firstOrNull { it.first.id == picked }?.first ?: classes.firstOrNull()?.first
    if (memoryClass == null) return
    val fields = remember(memoryClass) { memoryClass.fields.filter { it.predicateId != Memory.NAME && it.predicateId != Memory.CLASS } }
    val records = remember(graph, memoryClass) { graph.records(memoryClass.id) }
    val sideways = rememberScrollState()
    Column(Modifier.fillMaxSize().testTag(MemoryTags.TABLE)) {
        LazyRow(
            Modifier.fillMaxWidth().testTag(MemoryTags.CLASSES),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            items(classes, key = { it.first.id }) { (c, count) -> ClassChip(c, count, picked = c.id == memoryClass.id) { picked = c.id } }
        }
        if (memoryClass.description.isNotBlank()) {
            Text(
                memoryClass.description, style = MemorySpec.detail, color = colors.textSecondary, maxLines = 3, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.contentMaxWidth(LocalWindowLayout.current).padding(horizontal = 20.dp, vertical = 6.dp),
            )
        }
        val border = hairline()
        LazyColumn(
            Modifier
                .weight(1f)
                .padding(horizontal = 12.dp)
                .padding(top = 6.dp),
            contentPadding = PaddingValues(bottom = 32.dp),
        ) {
            stickyHeader(key = "head") {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(topStart = MemorySpec.tableRadius, topEnd = MemorySpec.tableRadius))
                        .background(colors.surfaceHigh)
                        .horizontalScroll(sideways),
                ) {
                    HeadCell(stringResource(R.string.memory_name), MemorySpec.nameColumn)
                    fields.forEach { HeadCell(graph.label(it), MemorySpec.column) }
                    HeadCell(stringResource(R.string.memory_updated), MemorySpec.updatedColumn)
                }
            }
            if (records.isEmpty()) {
                item(key = "none") {
                    Text(
                        stringResource(R.string.memory_no_records), style = MemorySpec.detail, color = colors.textSecondary,
                        modifier = Modifier.fillMaxWidth().background(colors.surface).padding(16.dp),
                    )
                }
            }
            items(records, key = { it.id }) { record ->
                HorizontalDivider(thickness = border, color = colors.divider)
                RecordRow(graph, record, fields, sideways, onOpen)
            }
            item(key = "foot") {
                Box(Modifier.fillMaxWidth().size(MemorySpec.tableRadius).clip(RoundedCornerShape(bottomStart = MemorySpec.tableRadius, bottomEnd = MemorySpec.tableRadius)).background(colors.surface))
            }
        }
    }
}

@Composable
private fun HeadCell(text: String, width: Dp) {
    Text(
        text.uppercase(Locale.getDefault()), style = MemorySpec.head, color = HappyTheme.colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
        modifier = Modifier.width(width).padding(horizontal = MemorySpec.cellPaddingH, vertical = MemorySpec.cellPaddingV),
    )
}

@Composable
private fun RecordRow(graph: MemoryGraph, record: MemoryEntity, fields: List<MemoryField>, sideways: ScrollState, onOpen: (MemoryEntity) -> Unit) {
    val colors = HappyTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .background(colors.surface)
            .clickable(indication = ripple(color = colors.text), interactionSource = null, role = Role.Button) { onOpen(record) }
            .heightIn(min = MemorySpec.rowMin)
            .horizontalScroll(sideways)
            .testTag(MemoryTags.record(record.id)),
        verticalAlignment = Alignment.Top,
    ) {
        Row(Modifier.width(MemorySpec.nameColumn).padding(horizontal = MemorySpec.cellPaddingH, vertical = MemorySpec.cellPaddingV), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(MemorySpec.chipDot).clip(CircleShape).background(MemoryColors.ink(record.primaryClass, colors.dark)))
            Spacer(Modifier.width(8.dp))
            Text(
                record.label, style = MemorySpec.cellName, maxLines = 2, overflow = TextOverflow.Ellipsis,
                color = if (record.disabled) colors.textSecondary else colors.text,
                textDecoration = if (record.disabled) TextDecoration.LineThrough else null,
            )
        }
        for (field in fields) {
            Box(Modifier.width(MemorySpec.column).padding(horizontal = MemorySpec.cellPaddingH, vertical = MemorySpec.cellPaddingV)) {
                FieldValues(graph, graph.values(record.id, field.predicateId), field.valueType, onOpen)
            }
        }
        Text(
            shortDate(record.updatedAt), style = MemorySpec.cell, color = colors.textSecondary, maxLines = 1,
            modifier = Modifier.width(MemorySpec.updatedColumn).padding(horizontal = MemorySpec.cellPaddingH, vertical = MemorySpec.cellPaddingV),
        )
    }
}

/** A cell's values: links as chips of what they name, the rest as text. */
@Composable
private fun FieldValues(graph: MemoryGraph, values: List<MemoryAssertion>, type: MemoryValueType, onOpen: (MemoryEntity) -> Unit) {
    if (values.isEmpty()) return
    val links = values.filter { it.objectId != null }
    if (links.isNotEmpty()) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for (link in links.take(4)) {
                val target = graph.byId[link.objectId]
                LinkChip(target?.label ?: link.objectId.orEmpty(), target?.primaryClass ?: target?.id?.takeIf { target.isClass }) { target?.let(onOpen) }
            }
            if (links.size > 4) Text("+${links.size - 4}", style = MemorySpec.linkChip, color = HappyTheme.colors.textSecondary) // i18n-ignore: a count
        }
    } else {
        val yes = stringResource(R.string.common_yes)
        val no = stringResource(R.string.common_no)
        Text(values.joinToString(", ") { valueText(it, type, yes, no) }, style = MemorySpec.cell, color = HappyTheme.colors.text, maxLines = 3, overflow = TextOverflow.Ellipsis)
    }
}

/** An entity named in a link: a small chip in its class's colour that opens it. */
@Composable
private fun LinkChip(name: String, classId: String?, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    val tone = MemoryColors.tone(classId)
    Row(
        Modifier
            .heightIn(min = MemorySpec.linkChipHeight)
            .widthIn(max = 200.dp)
            .clip(RoundedCornerShape(50))
            .background(tone.fill(colors.dark))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(name, style = MemorySpec.linkChip, color = tone.ink(colors.dark), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** A literal as people read it: a date in their locale, yes or no, a number or the words as written. */
private fun valueText(assertion: MemoryAssertion, type: MemoryValueType, yes: String, no: String): String = when (type) {
    MemoryValueType.Timestamp -> (assertion.value as? kotlinx.serialization.json.JsonPrimitive)?.content?.toDoubleOrNull()?.let { shortDate(it.toLong()) } ?: assertion.literal()
    MemoryValueType.Boolean -> when (assertion.literal()) {
        "true" -> yes
        "false" -> no
        else -> assertion.literal()
    }
    else -> assertion.literal()
}

/** A date in the person's locale, with the year when it isn't this one. */
private fun shortDate(at: Long): String {
    if (at <= 0L) return ""
    val locale = Locale.getDefault()
    val thisYear = java.util.Calendar.getInstance().get(java.util.Calendar.YEAR)
    val year = java.util.Calendar.getInstance().apply { timeInMillis = at }.get(java.util.Calendar.YEAR)
    val pattern = DateFormat.getBestDateTimePattern(locale, if (year == thisYear) "MMMd" else "yMMMd")
    return java.text.SimpleDateFormat(pattern, locale).format(Date(at))
}

/** A date and time in the person's locale, for history. */
private fun dateTime(at: Long): String {
    val locale = Locale.getDefault()
    val pattern = DateFormat.getBestDateTimePattern(locale, "yMMMdjmm")
    return java.text.SimpleDateFormat(pattern, locale).format(Date(at))
}

/**
 * One entity of the memory: its classes, its card (the server's Gen UI
 * document of its fields, drawn by the app's renderer), what it links to
 * and what links to it (each opening that entity), and its history, newest
 * first, a retracted statement struck through.
 */
@Composable
fun MemoryEntityScreen(
    name: String,
    page: Live<MemoryEntityPage>,
    onBack: () -> Unit,
    onOpen: (MemoryEntity) -> Unit,
) {
    val colors = HappyTheme.colors
    val title = page.value?.entity?.label ?: name.ifBlank { stringResource(R.string.memory_title) }
    Screen(header = { StackHeader(title, onBack) }) {
        when (page) {
            Live.Loading -> Loading()
            is Live.Failed -> StatePage(
                title = stringResource(if (page.unavailable) R.string.memory_entity_gone else R.string.memory_load_failed),
                body = if (page.unavailable) null else networkProblem(R.string.memory_load_failed_body),
                icon = Ionicon.ShareSocialOutline,
                tag = MemoryTags.EMPTY,
            )
            is Live.Ready -> {
                val entity = page.value
                val top = barInsetTop()
                val uri = LocalUriHandler.current
                val document = remember(entity.ui) { entity.ui?.let { GenUiMessage.document(it) } }
                val host = remember(uri) {
                    GenUiHost(
                        supports = { it is Action.Open && GenUiMessage.safeHttps(it.url) },
                        onAction = { _, action -> if (action is Action.Open && GenUiMessage.safeHttps(action.url)) uri.openUri(action.url) },
                    )
                }
                Column(
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .padding(top = top)
                        .testTag(MemoryTags.ENTITY),
                ) {
                    FlowRow(
                        Modifier.contentMaxWidth(LocalWindowLayout.current).padding(horizontal = 16.dp, vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (entity.entity.isClass) {
                            LinkChip(stringResource(R.string.memory_class), entity.entity.id) {}
                        }
                        entity.entity.classes.forEachIndexed { index, id ->
                            val related = entity.related[id]
                            LinkChip(entity.entity.types.getOrNull(index) ?: related?.label ?: id, id) { related?.let(onOpen) }
                        }
                        if (entity.entity.disabled) LinkChip(stringResource(R.string.memory_disabled), null) {}
                    }
                    if (document != null && document.root != null) {
                        Box(Modifier.contentMaxWidth(LocalWindowLayout.current).padding(top = 4.dp).testTag(MemoryTags.CARD)) {
                            val expanded = rememberExpandedPlots(entity.entity.id)
                            GenUiView(document, host = host, state = remember(document, expanded) { GenUiState(expanded) }, inset = 16.dp, framed = true)
                        }
                    }
                    val outgoing = entity.outgoingLinks
                    val incoming = entity.incomingLinks
                    if (outgoing.isNotEmpty() || incoming.isNotEmpty()) {
                        ItemGroup(Modifier.testTag(MemoryTags.LINKS), title = stringResource(R.string.memory_links)) {
                            val rows = outgoing.map { it to it.objectId!! } + incoming.map { it to it.subjectId }
                            rows.forEachIndexed { index, (link, otherId) ->
                                if (index > 0) HorizontalDivider(Modifier.padding(start = 16.dp), thickness = hairline(), color = colors.divider)
                                val other = entity.related[otherId]
                                LinkRow(
                                    predicate = entity.predicateLabel(link.predicateId),
                                    incoming = link.subjectId != entity.entity.id,
                                    other = other?.label ?: otherId,
                                    classId = other?.primaryClass ?: other?.id?.takeIf { other.isClass },
                                    tag = MemoryTags.link(link.id),
                                ) { other?.let(onOpen) }
                            }
                        }
                    }
                    val history = entity.history.take(HISTORY)
                    if (history.isNotEmpty()) {
                        ItemGroup(Modifier.testTag(MemoryTags.HISTORY), title = stringResource(R.string.memory_history)) {
                            history.forEachIndexed { index, assertion ->
                                if (index > 0) HorizontalDivider(Modifier.padding(start = 16.dp), thickness = hairline(), color = colors.divider)
                                HistoryRow(entity, assertion)
                            }
                        }
                    }
                    Spacer(Modifier.size(32.dp))
                }
            }
        }
    }
}

@Composable
private fun LinkRow(predicate: String, incoming: Boolean, other: String, classId: String?, tag: String, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(indication = ripple(color = colors.text), interactionSource = null, role = Role.Button, onClick = onClick)
            .heightIn(min = 48.dp)
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(if (incoming) Ionicon.ArrowBack else Ionicon.ArrowForward, 14.dp, colors.textSecondary)
        Spacer(Modifier.width(8.dp))
        Text(predicate, style = MemorySpec.detail, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        Spacer(Modifier.width(10.dp))
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterEnd) { LinkChip(other, classId, onClick) }
    }
}

@Composable
private fun HistoryRow(page: MemoryEntityPage, assertion: MemoryAssertion) {
    val colors = HappyTheme.colors
    val retracted = !assertion.live
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(page.predicateLabel(assertion.predicateId), style = MemorySpec.small.copy(fontWeight = FontWeight.SemiBold), color = colors.textSecondary, modifier = Modifier.weight(1f))
            Text(dateTime(assertion.retractedAt ?: assertion.assertedAt), style = MemorySpec.small, color = colors.textSecondary)
        }
        val value = assertion.objectId?.let { page.related[it]?.label ?: it } ?: assertion.literal()
        Text(
            value, style = MemorySpec.cell, maxLines = 4, overflow = TextOverflow.Ellipsis,
            color = if (retracted) colors.textSecondary else colors.text,
            textDecoration = if (retracted) TextDecoration.LineThrough else null,
        )
        if (retracted) Text(stringResource(R.string.memory_retracted), style = MemorySpec.small, color = colors.textSecondary)
        assertion.evidence?.takeIf { it.isNotBlank() }?.let {
            Text(stringResource(R.string.memory_evidence, it), style = MemorySpec.small, color = colors.textSecondary, maxLines = 3, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** The most statements the history lists. */
private const val HISTORY = 60

/** What the phone keeps of the graph, for offline use. */
private const val KEPT = "memory-graph"

/** The Memory page over [source], live: read again on `memory.changed`. */
@Composable
fun MemoryPage(source: KnowledgeSource, onBack: () -> Unit, onOpen: (MemoryEntity) -> Unit, initialView: MemoryView = MemoryView.Graph) {
    val graph by rememberLive(source, Memory.GRAPH, KEPT, changes = { it.type == Memory.CHANGED }, parse = MemoryGraph::parse, feature = Memory.FEATURE)
    MemoryScreen(graph, onBack, onOpen, initialView)
}

/** One entity over [source], live: read again when `memory.changed` names it or one it links to. */
@Composable
fun MemoryEntityRoutePage(source: KnowledgeSource, entityId: String, name: String, onBack: () -> Unit, onOpen: (MemoryEntity) -> Unit) {
    val page by rememberLive(
        source, Memory.entityPath(entityId), keepAs = null,
        changes = { event ->
            event.type == Memory.CHANGED && (event.data["entityIds"] as? kotlinx.serialization.json.JsonArray)
                ?.any { (it as? kotlinx.serialization.json.JsonPrimitive)?.content == entityId } != false
        },
        parse = MemoryEntityPage::parse,
        feature = Memory.FEATURE,
    )
    MemoryEntityScreen(name, page, onBack, onOpen)
}
