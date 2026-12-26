package com.slopus.happy.ui.artifacts

import android.text.format.DateFormat
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.artifacts.ArtifactCover
import com.slopus.happy.feed.FeedCovers
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.slopus.happy.R
import com.slopus.happy.artifacts.ArtifactCatalog
import com.slopus.happy.artifacts.ArtifactCatalogFeed
import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.artifacts.CollaborativeType
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Prompt
import com.slopus.happy.ui.components.PromptModal
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import com.slopus.happy.artifacts.DateBucket
import com.slopus.happy.connection.LinkState
import com.slopus.happy.ui.cards.CardHeading
import com.slopus.happy.ui.chat.linkStatusWords
import com.slopus.happy.ui.cards.CardListSpec
import com.slopus.happy.ui.cards.CardNote
import com.slopus.happy.ui.cards.CardRow
import com.slopus.happy.ui.cards.cardPlaces
import com.slopus.happy.ui.components.HappyDropdownMenu
import com.slopus.happy.ui.components.HappyMenuItem
import com.slopus.happy.ui.components.HomeCardPlace
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.GlassSpec
import com.slopus.happy.ui.components.LocalBarInset
import com.slopus.happy.ui.components.MenuSpec
import com.slopus.happy.ui.components.StateAnimation
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.connection.AgentSearchField
import com.slopus.happy.ui.connection.AgentSearchTags
import com.slopus.happy.ui.connection.AgentPicture
import com.slopus.happy.ui.connection.AgentTopBar
import com.slopus.happy.ui.connection.BarIconButton
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.home.copyToClipboard
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.plugins.StoreChip
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

object ArtifactsTags {
    const val LIST = "artifacts.list"
    const val ROW = "artifacts.row"
    const val RECENT = "artifacts.recent"
    const val SPACES = "artifacts.spaces"
    const val SEARCH = "artifacts.search"
    const val SEARCH_BAR = "artifacts.searchBar"
    const val THUMBNAIL = "artifacts.thumbnail"
    const val COVER = "artifacts.cover"
    const val GLYPH = "artifacts.glyph"
    const val IMAGE = "artifacts.image"
    const val PREVIEW = "artifacts.preview"
    const val MENU_OPEN = "artifacts.menu.open"
    const val MENU_EDIT = "artifacts.menu.edit"
    const val MENU_COPY = "artifacts.menu.copy"
    const val MENU_LINK = "artifacts.menu.link"
    const val NOTE = "artifacts.note"
    const val NEW = "artifacts.new"
    fun newItem(type: String) = "artifacts.new.$type"
}

object ArtifactListSpec {
    /** A row's picture fades in over its tile (iOS's `ArtifactThumbnailView.show`). */
    const val THUMBNAIL_FADE_MS = 200

    /**
     * Every row's leading slot, 16:9 at the tile's 40 height (spec "Covers
     * in the artifact lists"): a wide cover fills it, a square one stands
     * whole in its middle, and anything else is the kind's glyph centred
     * on its tile colour. The row keeps its 60.
     */
    val slotWidth = 72.dp
}

/**
 * The words and date formats the list says things in, resolved once in
 * the person's language, so the derivation can run off the main thread
 * (iOS's `Strings.Artifacts.DateWords`).
 */
@Immutable
class ArtifactListWords(
    val today: String,
    val yesterday: String,
    val previous7Days: String,
    val previous30Days: String,
    val untitled: String,
    /** Each type's name, as a row's subtitle says it; `""` names a type without one. */
    private val kinds: Map<String, String>,
    private val livePage: String,
    private val unknownKind: String,
    val notes: Notes,
    val locale: Locale,
    val zone: ZoneId,
    is24Hour: Boolean,
    /** The locale's own pattern for a skeleton (`DateFormat.getBestDateTimePattern`). */
    pattern: (Locale, String) -> String = DateFormat::getBestDateTimePattern,
) {
    @Immutable
    data class Notes(val loading: String, val empty: String, val noMatches: String, val unsupported: String, val unavailable: String)

    private val time = DateTimeFormatter.ofPattern(pattern(locale, if (is24Hour) "Hm" else "hm"), locale)
    private val weekday = DateTimeFormatter.ofPattern(pattern(locale, "EEEE"), locale)
    private val dayMonth = DateTimeFormatter.ofPattern(pattern(locale, "MMMd"), locale)
    private val fullDate = DateTimeFormatter.ofPattern(pattern(locale, "yMMMd"), locale)
    private val month = DateTimeFormatter.ofPattern(pattern(locale, "MMMM"), locale)
    private val monthYear = DateTimeFormatter.ofPattern(pattern(locale, "MMMMy"), locale)

    /** A kind's name; an unknown type as it came, its words capitalized. */
    fun kind(type: String, live: Boolean = false): String = when {
        live -> livePage
        type in kinds -> kinds.getValue(type)
        type.isEmpty() -> unknownKind
        else -> type.split('_').joinToString(" ") { word -> word.replaceFirstChar { it.titlecase(locale) } }
    }

    /** A row's subtitle: its kind, and how many files an image series holds. */
    fun subtitle(artifact: ArtifactSummary): String {
        val kind = kind(artifact.type, artifact.live)
        return if (artifact.type == "image_series" && artifact.fileCount > 1) "$kind · ${artifact.fileCount}" else kind
    }

    /** A date bucket's heading: an older month by its name, with its year once it isn't this one. */
    fun bucket(bucket: DateBucket, now: Long): String = when (bucket) {
        DateBucket.Today -> today
        DateBucket.Yesterday -> yesterday
        DateBucket.Previous7Days -> previous7Days
        DateBucket.Previous30Days -> previous30Days
        is DateBucket.Month -> {
            val thisYear = Instant.ofEpochMilli(now).atZone(zone).year
            (if (bucket.year == thisYear) month else monthYear).format(YearMonth.of(bucket.year, bucket.month))
        }
    }

    /**
     * When a row last changed, as short as its bucket allows: the time
     * today and yesterday, the weekday within the week, the day and month
     * this year, the whole date before.
     */
    fun time(millis: Long, now: Long): String {
        val date = Instant.ofEpochMilli(millis).atZone(zone)
        return when (DateBucket.of(millis, now, zone)) {
            DateBucket.Today, DateBucket.Yesterday -> time.format(date)
            DateBucket.Previous7Days -> weekday.format(date)
            else -> (if (date.year == Instant.ofEpochMilli(now).atZone(zone).year) dayMonth else fullDate).format(date)
        }
    }
}

/** The list's words in the person's language, their clock and time zone. */
@Composable
fun rememberArtifactListWords(): ArtifactListWords {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0]
    val today = stringResource(R.string.session_history_today)
    val yesterday = stringResource(R.string.session_history_yesterday)
    val previous7 = stringResource(R.string.artifact_list_previous_7_days)
    val previous30 = stringResource(R.string.artifact_list_previous_30_days)
    val untitled = stringResource(R.string.artifact_untitled)
    val kinds = mapOf(
        // Desktop's names (`happyAgentArtifactTypeLabel`): a document people write together is a Document, a Markdown file Markdown.
        "markdown" to stringResource(R.string.artifact_card_kind_markdown),
        "rich_document" to stringResource(R.string.agent_search_kind_document),
        "todo" to stringResource(R.string.agent_search_kind_todo),
        "calendar" to stringResource(R.string.agent_search_kind_calendar),
        "html" to stringResource(R.string.artifact_kind_html),
        "image" to stringResource(R.string.artifact_kind_image),
        "image_series" to stringResource(R.string.artifact_kind_image_series),
        "video" to stringResource(R.string.artifact_kind_video),
        "document" to stringResource(R.string.artifact_kind_document),
        "gen_ui" to stringResource(R.string.artifact_kind_gen_ui),
        "model" to stringResource(R.string.artifact_kind_model),
    )
    val live = stringResource(R.string.artifact_kind_live)
    val unknown = stringResource(R.string.artifact_kind_unknown)
    val notes = ArtifactListWords.Notes(
        loading = stringResource(R.string.artifacts_loading),
        empty = stringResource(R.string.artifact_list_empty),
        noMatches = stringResource(R.string.artifact_list_no_matches),
        unsupported = stringResource(R.string.artifact_list_unsupported),
        unavailable = stringResource(R.string.artifact_list_unavailable),
    )
    val is24Hour = DateFormat.is24HourFormat(context)
    return remember(locale, is24Hour, today, kinds, notes) {
        ArtifactListWords(today, yesterday, previous7, previous30, untitled, kinds, live, unknown, notes, locale, ZoneId.systemDefault(), is24Hour)
    }
}

/** One slot of the list: a date's heading over its card, an artifact's row, or a note in place of them (under its [Note.art], if any). */
@Immutable
sealed interface ArtifactListItem {
    val key: String

    data class Heading(val bucket: DateBucket, val text: String, val afterCard: Boolean) : ArtifactListItem {
        override val key: String get() = "heading:$bucket"
    }

    data class Row(val artifact: ArtifactSummary, val place: HomeCardPlace, val title: String, val subtitle: String, val time: String) : ArtifactListItem {
        override val key: String get() = artifact.id
    }

    data class Note(val text: String, val art: StateArt? = null) : ArtifactListItem {
        override val key: String get() = "note"
    }
}

/**
 * The list's slots (iOS's `ArtifactListItems.items`): the artifacts that
 * match [query], grouped by when each last changed under a heading per
 * bucket, newest first; or one note in their place: this Happy Agent keeps
 * none, nothing matches, it couldn't be read, it is being read, or it is
 * empty. Empty, the note sits under the yellow ticket ([StateArt.Tickets]).
 */
fun artifactListItems(state: ArtifactCatalogFeed.State, query: String, words: ArtifactListWords, now: Long): List<ArtifactListItem> {
    val shown = ArtifactCatalog.matching(query, state.items) { words.kind(it.type, it.live) }
    if (shown.isEmpty()) {
        val notes = words.notes
        return listOf(
            when {
                state.unsupported -> ArtifactListItem.Note(notes.unsupported)
                state.items.isNotEmpty() -> ArtifactListItem.Note(notes.noMatches)
                state.error != null -> ArtifactListItem.Note(notes.unavailable)
                !state.loaded -> ArtifactListItem.Note(notes.loading)
                else -> ArtifactListItem.Note(notes.empty, StateArt.Tickets)
            },
        )
    }
    val items = ArrayList<ArtifactListItem>(shown.size + 8)
    DateBucket.group(shown, now, words.zone) { it.updatedAt }.forEachIndexed { index, (bucket, group) ->
        items += ArtifactListItem.Heading(bucket, words.bucket(bucket, now), afterCard = index > 0)
        group.zip(cardPlaces(group.size)).forEach { (artifact, place) ->
            items += ArtifactListItem.Row(artifact, place, artifact.title.ifEmpty { words.untitled }, words.subtitle(artifact), words.time(artifact.updatedAt, now))
        }
    }
    return items
}

/** The glyph and tint a kind's tile shows when the row has no picture (iOS's `ArtifactListItems.tile`). */
internal fun artifactTile(artifact: ArtifactSummary): Pair<Ionicon, RowTile> =
    if (artifact.live) Ionicon.GlobeOutline to RowTile.Teal else artifactTile(artifact.type)

/** A type's glyph and tint: the rows' tiles and the New menu's. */
internal fun artifactTile(type: String): Pair<Ionicon, RowTile> = when (type) {
    "markdown" -> Ionicon.DocumentTextOutline to RowTile.Purple
    "html" -> Ionicon.CodeSlashOutline to RowTile.Blue
    "image" -> Ionicon.ImageOutline to RowTile.Orange
    "image_series" -> Ionicon.AlbumsOutline to RowTile.Orange
    "video" -> Ionicon.FilmOutline to RowTile.Red
    "gen_ui" -> Ionicon.CodeWorkingOutline to RowTile.Teal
    "model" -> Ionicon.CubeOutline to RowTile.Indigo
    CollaborativeType.DOCUMENT -> Ionicon.DocumentTextOutline to RowTile.Blue
    CollaborativeType.TODO -> Ionicon.CheckboxOutline to RowTile.Green
    CollaborativeType.CALENDAR -> Ionicon.CalendarOutline to RowTile.Red
    else -> Ionicon.DocumentOutline to RowTile.Indigo
}

/**
 * Desktop's fixed Artifacts row, as iOS's `ArtifactsViewController` shows
 * it: every artifact of the agent connection in home's inset grouped cards
 * ([CardRow]), under a heading per date bucket (Today, Yesterday, the
 * previous seven and thirty days, then by month), newest change first. A
 * row is its 16:9 slot ([ArtifactSlot]: the cover, or the kind's glyph
 * or an older daemon's picture itself, [ArtifactThumbnail]), the
 * title on up to two lines, the kind under it and when it changed beside
 * it. A tap opens the artifact on its latest version; a hold offers Open,
 * Copy Title and, where the server has an instance id, Copy link to artifact. The bar's search filters by every word of the title or
 * kind. Where the Happy Agent keeps todo lists, documents and calendars
 * as artifacts, the bar's + ([onNew]) offers New document, New todo list
 * and New calendar (desktop 52d4dab55): a name, then the new one opens; a
 * refusal is said in an alert. There is no pull to refresh: the catalog keeps itself current
 * ([ArtifactCatalogFeed]). A note in place of the rows stands in the
 * middle of the screen rather than of the room under the bar: centred in
 * the list's room inside its padding, then lifted by half the bar's height
 * (status bar included), never above the room's top. With none yet, it
 * sits under the yellow ticket's 128 box, 24 above its text.
 *
 * The slots are derived off the main thread whenever the catalog, the
 * search or the day changes; the first frame derives them in place.
 */
@Composable
fun ArtifactsScreen(
    state: ArtifactCatalogFeed.State,
    onBack: () -> Unit,
    onOpen: (ArtifactSummary) -> Unit,
    thumbnails: ArtifactThumbnails? = null,
    clock: () -> Long = System::currentTimeMillis,
    /** Reads the rows' covers: the Feed's, so both keep one copy. */
    covers: FeedCovers? = null,
    /** The connection's link, debounced: its status stands in the title while it is on its way (iOS `watchHeader`). */
    link: LinkState = LinkState.Online,
    /** An artifact's share link, for its held row's Copy link to artifact; null where the server has no instance id, and then it isn't offered. */
    shareLink: (ArtifactSummary) -> String? = { null },
    /** Only on a connection offering Spaces. Shares this panel's search, back stack and chrome. */
    spaces: (@Composable (String) -> Unit)? = null,
    /** Makes a [CollaborativeType] artifact of that title and opens it; null where this Happy Agent makes none, and then there is no +. */
    onNew: (suspend (type: String, title: String) -> Unit)? = null,
    /** Opens on Spaces rather than Recent. */
    opensSpaces: Boolean = false,
    /** Recent or Spaces was picked in place: a page of its own each in the new sidebar (`nav:artifacts`, `nav:spaces`). */
    onPicked: (spaces: Boolean) -> Unit = {},
    /** A held row's Edit, its name and avatar (`capabilities.entityAvatarsEverywhere`); null offers none. */
    onEdit: ((ArtifactSummary) -> Unit)? = null,
    /** Whether the person may change an artifact: Edit is greyed where not, never hidden. */
    editable: (ArtifactSummary) -> Boolean = { true },
) {
    var spacesPicked by rememberSaveable { mutableStateOf(opensSpaces) }
    val showingSpaces = spacesPicked && spaces != null
    var searching by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    val focus = LocalFocusManager.current
    val closeSearch = {
        focus.clearFocus()
        searching = false
        query = ""
    }
    BackHandler(enabled = searching, onBack = closeSearch)
    val searchLabel = stringResource(if (showingSpaces) R.string.spaces_search else R.string.artifact_list_search)
    val locale = LocalConfiguration.current.locales[0]
    PlaceScaffold(
        title = linkStatusWords(link)?.replaceFirstChar { it.titlecase(locale) } ?: stringResource(R.string.artifacts_title),
        onBack = onBack,
        tag = ArtifactsTags.LIST,
        actions = {
            BarIconButton(Ionicon.SearchOutline, searchLabel, { searching = true }, Modifier.testTag(ArtifactsTags.SEARCH))
            if (!showingSpaces && onNew != null) ArtifactNewMenu(onNew)
        },
        bar = if (!searching) null else {
            {
                AgentTopBar(
                    tag = ArtifactsTags.SEARCH_BAR,
                    container = HappyTheme.colors.surface,
                    navigationIcon = { BarIconButton(Ionicon.ArrowBack, stringResource(R.string.common_back), closeSearch) },
                    title = { AgentSearchField(query, { query = if (showingSpaces) it.take(256) else it }, placeholder = searchLabel) },
                    actions = {
                        if (query.isNotEmpty()) {
                            BarIconButton(Ionicon.Close, stringResource(R.string.agent_search_clear), { query = "" }, Modifier.testTag(AgentSearchTags.CLEAR))
                        }
                    },
                )
            }
        },
    ) {
        Column(Modifier.fillMaxSize()) {
            if (spaces != null) {
                Row(
                    Modifier.contentMaxWidth(LocalWindowLayout.current)
                        .padding(start = CardListSpec.side, top = 8.dp, end = CardListSpec.side, bottom = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    StoreChip(stringResource(R.string.pins_recent), null, !showingSpaces, Modifier.testTag(ArtifactsTags.RECENT)) {
                        if (showingSpaces) { closeSearch(); spacesPicked = false; onPicked(false) }
                    }
                    StoreChip(stringResource(R.string.spaces_title), null, showingSpaces, Modifier.testTag(ArtifactsTags.SPACES)) {
                        if (!showingSpaces) { closeSearch(); spacesPicked = true; onPicked(true) }
                    }
                }
            }
            if (showingSpaces && spaces != null) {
                spaces(query)
            } else {
                val words = rememberArtifactListWords()
                // Today may be yesterday by the time the screen comes back.
                var day by remember { mutableIntStateOf(0) }
                LifecycleResumeEffect(Unit) {
                    day++
                    onPauseOrDispose { }
                }
                val seed = remember { artifactListItems(state, query, words, clock()) }
                val items by produceState(seed, state, query, words, day) {
                    value = withContext(Dispatchers.Default) { artifactListItems(state, query, words, clock()) }
                }
                val bottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
                // The bar's own height; read, not claimed, so the list stays held below the bar.
                val bar = LocalBarInset.current?.let { it.top - GlassSpec.feather } ?: 0.dp
                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(top = CardListSpec.contentTop, bottom = CardListSpec.contentBottom + bottom),
                ) {
                    items(items, key = { it.key }, contentType = { it::class }) { item ->
                        when (item) {
                            is ArtifactListItem.Heading -> CardHeading(item.text, item.afterCard)
                            is ArtifactListItem.Note -> ArtifactNote(item, bar, Modifier.fillParentMaxSize())
                            is ArtifactListItem.Row -> ArtifactRow(item, thumbnails, covers, onOpen, shareLink, onEdit, editable)
                        }
                    }
                }
            }
        }
    }
}

/**
 * The bar's +: a menu of what a person makes here ([CollaborativeType.all]),
 * then its name; it opens once the computer has made it, and a refusal is
 * said until dismissed. The + waits while one is being made.
 */
@Composable
private fun ArtifactNewMenu(onNew: suspend (type: String, title: String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var naming by rememberSaveable { mutableStateOf<String?>(null) }
    var making by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val colors = HappyTheme.colors
    Box {
        BarIconButton(Ionicon.Add, stringResource(R.string.artifact_new), { if (!making) open = true }, Modifier.testTag(ArtifactsTags.NEW))
        HappyDropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            for (type in CollaborativeType.all) {
                val (glyph, _) = artifactTile(type)
                HappyMenuItem(
                    stringResource(newLabel(type)),
                    onClick = { open = false; naming = type },
                    leading = { Icon(glyph, MenuSpec.icon, colors.text) },
                    modifier = Modifier.testTag(ArtifactsTags.newItem(type)),
                )
            }
        }
    }
    naming?.let { type ->
        PromptModal(
            Prompt(
                title = stringResource(newLabel(type)),
                placeholder = stringResource(R.string.artifact_name),
                confirmText = stringResource(R.string.common_create),
                allowBlank = false,
                onResult = { text ->
                    val title = text?.trim().orEmpty()
                    if (title.isNotEmpty()) {
                        making = true
                        scope.launch {
                            try {
                                onNew(type, title)
                            } catch (e: CancellationException) {
                                throw e
                            } catch (_: Exception) {
                                refused = true
                            } finally {
                                making = false
                            }
                        }
                    }
                },
            ),
            onDismiss = { naming = null },
        )
    }
    if (refused) {
        HappyAlert(Alert(stringResource(R.string.artifact_create_failed), null, listOf(AlertButton(stringResource(R.string.common_ok)))), onDismiss = { refused = false })
    }
}

private fun newLabel(type: String): Int = when (type) {
    CollaborativeType.TODO -> R.string.artifact_new_todo
    CollaborativeType.CALENDAR -> R.string.artifact_new_calendar
    else -> R.string.artifact_new_document
}

/** [item] in its [modifier]'s room, centred and then lifted by half of [bar], never above the room's top. */
@Composable
private fun ArtifactNote(item: ArtifactListItem.Note, bar: Dp, modifier: Modifier) {
    Column(
        modifier
            .testTag(ArtifactsTags.NOTE)
            .layout { measurable, constraints ->
                val placeable = measurable.measure(constraints.copy(minHeight = 0))
                val height = if (constraints.hasBoundedHeight) constraints.maxHeight else placeable.height
                val slack = (height - placeable.height).coerceAtLeast(0)
                layout(placeable.width, height) { placeable.place(0, (slack - bar.roundToPx()).coerceAtLeast(0) / 2) }
            }
            .fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (item.art != null) StateAnimation(item.art)
        CardNote(item.text)
    }
}

@Composable
private fun ArtifactRow(
    item: ArtifactListItem.Row,
    thumbnails: ArtifactThumbnails?,
    covers: FeedCovers?,
    onOpen: (ArtifactSummary) -> Unit,
    shareLink: (ArtifactSummary) -> String?,
    onEdit: ((ArtifactSummary) -> Unit)? = null,
    editable: (ArtifactSummary) -> Boolean = { true },
) {
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    val colors = HappyTheme.colors
    var menu by remember { mutableStateOf(false) }
    CardRow(
        place = item.place,
        title = item.title,
        subtitle = item.subtitle,
        trailing = item.time,
        leadingWidth = ArtifactListSpec.slotWidth,
        leading = { ArtifactSlot(item.artifact, thumbnails, covers) },
        onClick = { onOpen(item.artifact) },
        onLongClick = {
            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
            menu = true
        },
        tag = ArtifactsTags.ROW,
        overlay = {
            HappyDropdownMenu(expanded = menu, onDismissRequest = { menu = false }, offset = MenuSpec.offset) {
                HappyMenuItem(
                    stringResource(R.string.artifact_list_open),
                    onClick = {
                        menu = false
                        onOpen(item.artifact)
                    },
                    leading = { Icon(Ionicon.ChevronForward, MenuSpec.icon, colors.text) },
                    modifier = Modifier.testTag(ArtifactsTags.MENU_OPEN),
                )
                if (onEdit != null) {
                    val enabled = editable(item.artifact)
                    HappyMenuItem(
                        stringResource(R.string.entity_icon_edit),
                        onClick = {
                            menu = false
                            onEdit(item.artifact)
                        },
                        leading = { Icon(Ionicon.CreateOutline, MenuSpec.icon, if (enabled) colors.text else colors.textSecondary) },
                        enabled = enabled,
                        modifier = Modifier.testTag(ArtifactsTags.MENU_EDIT),
                    )
                }
                HappyMenuItem(
                    stringResource(R.string.artifact_list_copy_title),
                    onClick = {
                        menu = false
                        copyToClipboard(context, item.title)
                    },
                    leading = { Icon(Ionicon.CopyOutline, MenuSpec.icon, colors.text) },
                    modifier = Modifier.testTag(ArtifactsTags.MENU_COPY),
                )
                shareLink(item.artifact)?.let { link ->
                    // Share puts up the share sheet (Copy link is in it); outside an account's stack, Copy link alone.
                    val sheet = com.slopus.happy.ui.shares.LocalShareSheet.current
                    val shareable = com.slopus.happy.ui.shares.ShareSheet.shareableOf(link, item.title)?.takeIf { sheet != null }
                    if (sheet != null && shareable != null) {
                        HappyMenuItem(
                            stringResource(R.string.media_export_share),
                            onClick = { menu = false; sheet.open(shareable) },
                            leading = { Icon(Ionicon.Share, MenuSpec.icon, colors.text) },
                        )
                    } else {
                        HappyMenuItem(
                            stringResource(R.string.share_link_copy_artifact),
                            onClick = {
                                menu = false
                                if (copyToClipboard(context, link)) haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                            },
                            leading = { Icon(Ionicon.LinkOutline, MenuSpec.icon, colors.text) },
                            modifier = Modifier.testTag(ArtifactsTags.MENU_LINK),
                        )
                    }
                }
            }
        },
    )
}

/**
 * A row's 16:9 slot, rounded as the tile is, never moving: a wide cover
 * filling it, a square one whole at its height in the middle, both on the
 * artifact's background or the neutral fill; else a picture's or a
 * recording's still filling it. Each is the computer's preview where it
 * keeps one (a cover without one is read whole), over its ThumbHash, and
 * fades in. Without either, the kind's glyph centred on its tile colour,
 * and an older daemon's picture or recording read here over it as before.
 * A chat's artifact card draws the same across its top, in its own
 * [shape] with a larger [picture] and [glyph].
 */
@Composable
internal fun ArtifactSlot(
    artifact: ArtifactSummary,
    thumbnails: ArtifactThumbnails?,
    covers: FeedCovers?,
    shape: Shape = RoundedCornerShape(CardListSpec.tileRadius),
    picture: Dp = CardListSpec.tile,
    glyph: Dp = CardListSpec.tileGlyph,
) {
    val colors = HappyTheme.colors
    val cover = artifact.drawnCover
    if (cover != null) {
        val previewed = artifact.cover?.preview == true
        Box(Modifier.fillMaxSize().clip(shape).background(cover.background?.let(::cssColor) ?: colors.surfaceHighest).testTag(ArtifactsTags.COVER)) {
            ArtifactPicture(
                key = if (previewed) FeedCovers.previewKey(artifact.id, artifact.latestVersion, cover.path) else cover.key,
                thumbhash = cover.thumbhash,
                covers = covers,
                scale = if (cover.aspect == ArtifactCover.Aspect.Wide) ContentScale.Crop else ContentScale.Fit,
                use = "thumbnail",
                here = { !previewed && it.isHere(cover) },
            ) { if (previewed) it.preview(artifact.id, artifact.latestVersion, cover.path) else it.read(cover) }
        }
        return
    }
    // Its own icon, art or emoji on its tile (`capabilities.entityAvatarsEverywhere`), on the slot's ground.
    val face = artifact.avatar?.takeIf { it.look != null }
    if (face != null) {
        Box(Modifier.fillMaxSize().clip(shape).background(colors.surfaceHighest).testTag(ArtifactsTags.IMAGE), contentAlignment = Alignment.Center) {
            com.slopus.happy.ui.connection.EntityIconMark(face, picture, CardListSpec.tileRadius)
        }
        return
    }
    // Its own picture names it where it has no cover (desktop 52d4dab55), on the slot's ground.
    val own = artifact.imagePath
    if (own != null) {
        Box(Modifier.fillMaxSize().clip(shape).background(colors.surfaceHighest).testTag(ArtifactsTags.IMAGE), contentAlignment = Alignment.Center) {
            AgentPicture(own, artifact.image?.ifEmpty { null }, picture, CardListSpec.tileRadius)
        }
        return
    }
    val media = artifact.entry?.takeIf { !artifact.live && it.isVisual && it.preview }
    if (media != null) {
        Box(Modifier.fillMaxSize().clip(shape).background(colors.surfaceHighest).testTag(ArtifactsTags.PREVIEW)) {
            ArtifactPicture(FeedCovers.previewKey(artifact.id, artifact.latestVersion, media.path), media.thumbhash, covers, ContentScale.Crop, use = "thumbnail") {
                it.preview(artifact.id, artifact.latestVersion, media.path)
            }
        }
        return
    }
    val (kind, tint) = artifactTile(artifact)
    Box(Modifier.fillMaxSize().clip(shape).background(tint.fill(colors.dark)).testTag(ArtifactsTags.GLYPH), contentAlignment = Alignment.Center) {
        Icon(kind, glyph, tint.ink(colors.dark))
    }
    // The picture lands over its kind's tile, which stays while it loads.
    if (thumbnails != null && artifact.showsPicture) ArtifactThumbnail(artifact, thumbnails)
}
