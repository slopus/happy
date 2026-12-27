package com.slopus.happy.ui.handbook

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.chat.markdown.parseMarkdownDocument
import com.slopus.happy.handbook.HandbookItem
import com.slopus.happy.handbook.HandbookSection
import com.slopus.happy.handbook.HandbookText
import com.slopus.happy.handbook.HandbookTree
import com.slopus.happy.ui.chat.LocalMarkdownHeadings
import com.slopus.happy.ui.chat.MarkdownSpec
import com.slopus.happy.ui.chat.MarkdownView
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.Screen
import com.slopus.happy.ui.components.StackHeader
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.components.avatar.PlaceholderAvatar
import com.slopus.happy.ui.components.barInsetTop
import com.slopus.happy.ui.components.hairline
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.messaging.PersonFace
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.connection.networkProblem
import com.slopus.happy.ui.knowledge.KnowledgeSource
import com.slopus.happy.ui.knowledge.Live
import com.slopus.happy.ui.knowledge.rememberLive
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

object HandbookTags {
    const val HOME = "handbook.home"
    const val SEARCH = "handbook.search"
    const val EMPTY = "handbook.empty"
    const val PAGE = "handbook.page"
    const val BODY = "handbook.page.body"
    const val DRAFT = "handbook.page.draft"
    fun section(key: String) = "handbook.section.$key"
    fun row(id: String) = "handbook.row.$id"
    fun pending(id: String) = "handbook.row.$id.pending"
    fun badge(id: String, kind: String) = "handbook.row.$id.badge.$kind"
}

/** Sizes of the Handbook's pages. */
object HandbookSpec {
    val searchHeight = 44.dp
    val searchRadius = 12.dp
    val searchGlyph = 18.dp
    val rowPaddingH = 16.dp
    val rowPaddingV = 12.dp
    val rowGap = 2.dp
    val badgeGap = 6.dp
    val badgeTop = 8.dp
    val badgePaddingH = 7.dp
    val badgePaddingV = 2.dp
    val face = 20.dp
    /** Faces overlap by this much. */
    val faceOverlap = 6.dp
    val dot = 8.dp
    val trailingGap = 12.dp
    val title = happyTextStyle(fontSize = 16, lineHeight = 22, weight = FontWeight.Medium)
    val description = happyTextStyle(fontSize = 14, lineHeight = 19)
    val badge = happyTextStyle(fontSize = 11, lineHeight = 14, weight = FontWeight.SemiBold)
    val search = happyTextStyle(fontSize = 16, lineHeight = 21)
    /** The most faces a row shows; the rest are a count. */
    const val FACES = 3
}

/** The handbook's colour for unapplied changes: iOS's systemOrange. */
private val Unapplied = Color(0xFFFF9500)

/**
 * The Handbook's home: the search, then its sections read down the screen
 * ([HandbookSection.of]): the pages in no folder, each category, the
 * reader's private folder last. Each section is a hairline-bordered card
 * of rows, a page's title over its description, its flags as small badges
 * (Always in context, Security document) and, where a draft holds changes
 * nobody applied yet, the faces of who made them and an orange dot. A row
 * opens its page.
 */
@Composable
fun HandbookScreen(
    tree: Live<HandbookTree>,
    people: Map<String, TeamUser>,
    onBack: () -> Unit,
    onOpen: (HandbookItem) -> Unit,
) {
    var query by rememberSaveable { mutableStateOf("") }
    Screen(header = { StackHeader(stringResource(R.string.handbook_title), onBack) }) {
        when (tree) {
            Live.Loading -> HandbookLoading()
            is Live.Failed -> StatePage(
                title = stringResource(if (tree.unavailable) R.string.handbook_unavailable_title else R.string.handbook_load_failed),
                body = if (tree.unavailable) stringResource(R.string.handbook_unavailable_body) else networkProblem(R.string.handbook_load_failed_body),
                icon = Ionicon.BookOutline,
                tag = HandbookTags.EMPTY,
            )
            is Live.Ready -> {
                val sections = remember(tree.value, query) { HandbookSection.of(tree.value, query) }
                val top = barInsetTop()
                LazyColumn(
                    Modifier.fillMaxSize().testTag(HandbookTags.HOME),
                    contentPadding = PaddingValues(top = top, bottom = 32.dp),
                ) {
                    item(key = "search") { HandbookSearch(query) { query = it } }
                    if (sections.isEmpty()) {
                        item(key = "empty") {
                            if (query.isBlank()) {
                                StatePage(
                                    title = stringResource(R.string.handbook_empty_title),
                                    body = stringResource(R.string.handbook_empty_body),
                                    icon = Ionicon.BookOutline,
                                    tag = HandbookTags.EMPTY,
                                )
                            } else {
                                Text(
                                    stringResource(R.string.handbook_no_results, query.trim()),
                                    style = HandbookSpec.description, color = HappyTheme.colors.textSecondary,
                                    modifier = Modifier.contentMaxWidth(LocalWindowLayout.current).padding(horizontal = 28.dp, vertical = 24.dp).testTag(HandbookTags.EMPTY),
                                )
                            }
                        }
                    }
                    items(sections, key = { it.key }) { section ->
                        ItemGroup(
                            modifier = Modifier.testTag(HandbookTags.section(section.key)),
                            title = when (section.kind) {
                                HandbookSection.Kind.Loose -> null
                                HandbookSection.Kind.Category -> section.title.ifBlank { stringResource(R.string.handbook_untitled_folder) }
                                HandbookSection.Kind.Private -> stringResource(R.string.handbook_private)
                            },
                            noTitleSpacer = 12.dp,
                        ) {
                            section.items.forEachIndexed { index, item ->
                                if (index > 0) HorizontalDivider(Modifier.padding(start = HandbookSpec.rowPaddingH), thickness = hairline(), color = HappyTheme.colors.divider)
                                HandbookRow(item, people) { onOpen(item) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HandbookLoading() {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        androidx.compose.material3.CircularProgressIndicator(Modifier.size(24.dp), color = HappyTheme.colors.textSecondary, strokeWidth = 2.dp)
    }
}

/** The search over the pages' titles and descriptions: a 44 field drawn as the sections' cards are, on their 16 inset. */
@Composable
private fun HandbookSearch(query: String, onChange: (String) -> Unit) {
    val colors = HappyTheme.colors
    val style = HandbookSpec.search.copy(color = colors.input.text)
    Box(Modifier.contentMaxWidth(LocalWindowLayout.current).padding(horizontal = 16.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = HandbookSpec.searchHeight)
                .clip(RoundedCornerShape(HandbookSpec.searchRadius))
                .background(colors.surfaceHigh)
                .border(hairline(), colors.divider, RoundedCornerShape(HandbookSpec.searchRadius))
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ionicon.SearchOutline, HandbookSpec.searchGlyph, colors.input.placeholder)
            Spacer(Modifier.width(8.dp))
            BasicTextField(
                value = query,
                onValueChange = onChange,
                singleLine = true,
                textStyle = style,
                cursorBrush = SolidColor(colors.text),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                modifier = Modifier.weight(1f).testTag(HandbookTags.SEARCH),
                decorationBox = { inner ->
                    Box(contentAlignment = Alignment.CenterStart) {
                        if (query.isEmpty()) Text(stringResource(R.string.handbook_search), style = style.copy(color = colors.input.placeholder), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        inner()
                    }
                },
            )
            if (query.isNotEmpty()) {
                Box(
                    Modifier.size(32.dp).clip(CircleShape).clickable(role = Role.Button) { onChange("") },
                    contentAlignment = Alignment.Center,
                ) { Icon(Ionicon.CloseCircle, HandbookSpec.searchGlyph, colors.input.placeholder, contentDescription = stringResource(R.string.handbook_search_clear)) }
            }
        }
    }
}

/** One page's row: its title, its description, its badges; on the end, who left changes unapplied and the orange dot. */
@Composable
private fun HandbookRow(item: HandbookItem, people: Map<String, TeamUser>, onClick: () -> Unit) {
    val colors = HappyTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(indication = ripple(color = colors.text), interactionSource = null, role = Role.Button, onClick = onClick)
            .padding(horizontal = HandbookSpec.rowPaddingH, vertical = HandbookSpec.rowPaddingV)
            .testTag(HandbookTags.row(item.id)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(HandbookSpec.rowGap)) {
            Text(item.title.ifBlank { stringResource(R.string.handbook_untitled) }, style = HandbookSpec.title, color = colors.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (item.description.isNotBlank()) {
                Text(item.description, style = HandbookSpec.description, color = colors.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            HandbookBadges(item, Modifier.padding(top = HandbookSpec.badgeTop - HandbookSpec.rowGap))
        }
        if (item.pending) {
            Spacer(Modifier.width(HandbookSpec.trailingGap))
            PendingMark(item, people)
        }
    }
}

/** Always in context and Security document, as small pills; nothing where neither is set. */
@Composable
internal fun HandbookBadges(item: HandbookItem, modifier: Modifier = Modifier) {
    if (!item.alwaysInContext && !item.security) return
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(HandbookSpec.badgeGap), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (item.alwaysInContext) Badge(stringResource(R.string.handbook_always_in_context), RowTile.Blue, HandbookTags.badge(item.id, "context"))
        if (item.security) Badge(stringResource(R.string.handbook_security), RowTile.Red, HandbookTags.badge(item.id, "security"), Ionicon.LockClosed)
    }
}

@Composable
private fun Badge(text: String, tone: RowTile, tag: String, glyph: Ionicon? = null) {
    val dark = HappyTheme.colors.dark
    Row(
        Modifier
            .clip(RoundedCornerShape(50))
            .background(tone.fill(dark))
            .padding(horizontal = HandbookSpec.badgePaddingH, vertical = HandbookSpec.badgePaddingV)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (glyph != null) {
            Icon(glyph, 10.dp, tone.ink(dark))
            Spacer(Modifier.width(3.dp))
        }
        Text(text, style = HandbookSpec.badge, color = tone.ink(dark), maxLines = 1)
    }
}

/** Who made the changes nobody applied (people, then agents; [HandbookSpec.FACES] at most) and the orange dot. */
@Composable
private fun PendingMark(item: HandbookItem, people: Map<String, TeamUser>) {
    val description = stringResource(R.string.handbook_unapplied)
    Row(
        Modifier.semantics { contentDescription = description }.testTag(HandbookTags.pending(item.id)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Faces(item.pendingUserIds, item.pendingAgentIds, people, HandbookSpec.face)
        Spacer(Modifier.width(8.dp))
        Box(Modifier.size(HandbookSpec.dot).clip(CircleShape).background(Unapplied))
    }
}

/** Overlapping faces, each ringed in the card's colour, then "+N" for the rest. */
@Composable
private fun Faces(users: List<String>, agents: List<String>, people: Map<String, TeamUser>, size: Dp) {
    val colors = HappyTheme.colors
    val all = users.map { it to true } + agents.map { it to false }
    if (all.isEmpty()) return
    val shown = all.take(HandbookSpec.FACES)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(-HandbookSpec.faceOverlap)) {
        shown.forEach { (id, person) ->
            Box(
                Modifier
                    .size(size + 3.dp)
                    .clip(CircleShape)
                    .background(colors.surfaceHigh),
                contentAlignment = Alignment.Center,
            ) {
                if (person) PersonFace(people[id], id, size) else PlaceholderAvatar(id, size, shape = CircleShape)
            }
        }
        if (all.size > shown.size) {
            Text(
                "+${all.size - shown.size}", // i18n-ignore: a count
                style = HandbookSpec.badge, color = colors.textSecondary,
                modifier = Modifier.padding(start = HandbookSpec.faceOverlap + 4.dp),
            )
        }
    }
}

/**
 * One page of the handbook: its description and badges over its Markdown
 * as a document. A page with changes nobody applied says so with their
 * faces; one never applied shows its draft, saying it is one.
 */
@Composable
fun HandbookPageScreen(
    title: String,
    page: Live<HandbookText>,
    people: Map<String, TeamUser>,
    onBack: () -> Unit,
) {
    val colors = HappyTheme.colors
    val shownTitle = page.value?.item?.title?.ifBlank { null } ?: title.ifBlank { stringResource(R.string.handbook_title) }
    Screen(header = { StackHeader(shownTitle, onBack) }) {
        when (page) {
            Live.Loading -> HandbookLoading()
            is Live.Failed -> StatePage(
                title = stringResource(if (page.unavailable) R.string.handbook_page_gone else R.string.handbook_load_failed),
                body = if (page.unavailable) null else networkProblem(R.string.handbook_load_failed_body),
                icon = Ionicon.BookOutline,
                tag = HandbookTags.EMPTY,
            )
            is Live.Ready -> {
                val text = page.value
                val blocks by produceState(emptyList<com.slopus.happy.chat.markdown.MarkdownBlock>(), text.markdown) {
                    value = withContext(Dispatchers.Default) { parseMarkdownDocument(text.markdown) }
                }
                val top = barInsetTop()
                Column(
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .padding(top = top)
                        .contentMaxWidth(LocalWindowLayout.current)
                        .padding(horizontal = 16.dp, vertical = 12.dp)
                        .testTag(HandbookTags.PAGE),
                ) {
                    if (text.item.description.isNotBlank()) {
                        Text(text.item.description, style = happyTextStyle(fontSize = 15, lineHeight = 21), color = colors.textSecondary)
                    }
                    HandbookBadges(text.item, Modifier.padding(top = 10.dp))
                    if (text.draft || text.item.pending) {
                        Row(
                            Modifier
                                .padding(top = 12.dp)
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(Unapplied.copy(alpha = if (colors.dark) 0.18f else 0.1f))
                                .padding(horizontal = 12.dp, vertical = 10.dp)
                                .testTag(HandbookTags.DRAFT),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(Modifier.size(HandbookSpec.dot).clip(CircleShape).background(Unapplied))
                            Spacer(Modifier.width(10.dp))
                            Text(
                                stringResource(if (text.draft) R.string.handbook_draft_only else R.string.handbook_unapplied_note),
                                style = HandbookSpec.description, color = colors.text, modifier = Modifier.weight(1f),
                            )
                            Spacer(Modifier.width(8.dp))
                            Faces(text.item.pendingUserIds, text.item.pendingAgentIds, people, HandbookSpec.face)
                        }
                    }
                    Spacer(Modifier.size(8.dp))
                    CompositionLocalProvider(LocalMarkdownHeadings provides MarkdownSpec.documentHeaders) {
                        MarkdownView(blocks, Modifier.testTag(HandbookTags.BODY))
                    }
                    Spacer(Modifier.size(24.dp))
                }
            }
        }
    }
}

/** The Handbook's home over [source], live. */
@Composable
fun HandbookHome(source: KnowledgeSource, onBack: () -> Unit, onOpen: (HandbookItem) -> Unit) {
    val tree by rememberLive(source, HandbookTree.PATH, KEPT, changes = { HandbookTree.changes(it.type) }, parse = HandbookTree::parse)
    val people by source.people.collectAsStateWithLifecycle()
    CompositionLocalProvider(LocalAgentPictures provides source.pictures) {
        HandbookScreen(tree, people, onBack, onOpen)
    }
}

/**
 * One page over [source], live: as applied, or its draft where it was
 * never applied (`?seq=` its draft's head).
 */
@Composable
fun HandbookItemPage(source: KnowledgeSource, itemId: String, title: String, onBack: () -> Unit) {
    val path = HandbookTree.itemPath(itemId)
    val reading = remember(source, path) {
        KnowledgeSource(
            get = { _ ->
                val applied = source.get(path)
                val markdown = applied["markdown"] as? JsonPrimitive
                val seq = (applied["item"] as? JsonObject)?.get("draftSeq") as? JsonPrimitive
                if ((markdown == null || !markdown.isString) && seq != null) {
                    JsonObject(source.get("$path?seq=${seq.content}") + ("draft" to JsonPrimitive(true)))
                } else {
                    applied
                }
            },
            events = source.events, people = source.people, pictures = source.pictures,
        )
    }
    val page by rememberLive(
        reading, path, keepAs = null,
        changes = { event -> HandbookTree.changes(event.type) && (event.data["itemId"] as? JsonPrimitive)?.content.let { it == null || it == itemId } },
        parse = { json -> HandbookText.parse(json, draft = (json["draft"] as? JsonPrimitive)?.content == "true") },
    )
    val people by source.people.collectAsStateWithLifecycle()
    CompositionLocalProvider(LocalAgentPictures provides source.pictures) {
        HandbookPageScreen(title, page, people, onBack)
    }
}

/** What the phone keeps of the handbook's list, for offline use. */
private const val KEPT = "handbook"
