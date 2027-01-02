package com.slopus.happy.ui.autocomplete

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.isFinite
import kotlinx.coroutines.flow.collectLatest
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.autocomplete.AutocompleteServices
import com.slopus.happy.autocomplete.COMPOSER_PREFIXES
import com.slopus.happy.autocomplete.FileItem
import com.slopus.happy.autocomplete.SessionSuggestions
import com.slopus.happy.autocomplete.Suggestion
import com.slopus.happy.autocomplete.SuggestionList
import com.slopus.happy.autocomplete.SuggestionSource
import com.slopus.happy.autocomplete.TextSelection
import com.slopus.happy.autocomplete.applySuggestion
import com.slopus.happy.conversation.SlashCommand
import com.slopus.happy.model.SessionMetadata
import com.slopus.happy.ui.connection.AgentPicture
import com.slopus.happy.ui.connection.PersonMark
import com.slopus.happy.ui.chat.ChatTheme
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.glass
import com.slopus.happy.ui.files.FileIcon
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object AutocompleteTags {
    const val LIST = "autocomplete.list"
    const val ROW = "autocomplete.row"
    const val ICON = "autocomplete.icon"
    const val LABEL = "autocomplete.label"
}

/** AgentInputAutocomplete.tsx and AgentInputSuggestionView.tsx (Android phone). */
object AutocompleteSpec {
    val maxHeight = 320.dp
    val itemHeight = 48.dp
    val radius = 24.dp
    val shadow = 14.dp
    val marginBottom = 8.dp
    val paddingHorizontal = 8.dp

    /** AgentInput: no side inset when the screen is wider than 700. */
    val widePaddingHorizontal = 0.dp
    val wideScreen = 700.dp
    val rowPaddingHorizontal = 16.dp
    val rowPaddingVertical = 12.dp
    val command = happyTextStyle(fontSize = 14, weight = FontWeight.SemiBold)
    val commandGap = 12.dp
    val description = happyTextStyle(fontSize = 13)
    val iconCircle = 32.dp
    /** An agent command's artwork, a rounded square in the icon's place. */
    val artworkRadius = 8.dp
    val icon = 18.dp
    val iconGap = 12.dp
    val path = happyTextStyle(fontSize = 14)
    val label = happyTextStyle(fontSize = 12)
    val labelGap = 8.dp
    const val ENTER_MS = 190
    const val EXIT_MS = 140
}

/**
 * The composer's cursor, shared with the overlay: the composer reports
 * [selection] as it moves, applies [placement] once its text matches
 * (after a suggestion is inserted), and offers its hardware keys to
 * [onKey] before handling them itself.
 */
@Stable
class ComposerCursor {
    var selection by mutableStateOf(TextRange.Zero)
    var placement by mutableStateOf<Placement?>(null)

    /** True when the key was used; the text field then never sees it. */
    var onKey: (KeyEvent) -> Boolean = { false }

    data class Placement(val text: String, val selection: TextRange)
}

/** What the composers under it offer besides people ([com.slopus.happy.agent.AgentSession.mentionPlaces]); null offers nothing more. */
val LocalMentionPlaces = staticCompositionLocalOf<com.slopus.happy.autocomplete.MentionSource?> { null }

/** The open chat's suggestions; null (no list) outside a session. */
val LocalSuggestionSource = staticCompositionLocalOf<SuggestionSource?> { null }

/** SessionView's `getSuggestions(sessionId, query)`, against the live metadata for commands. */
@Composable
fun rememberSessionSuggestions(graph: AppGraph, sessionId: String, metadata: SessionMetadata?): SuggestionSource {
    val latest by rememberUpdatedState(metadata)
    val files = remember(graph) { AutocompleteServices.of(graph).files }
    val resources = LocalResources.current
    return remember(files, sessionId, resources) { SessionSuggestions(sessionId, { latest }, files, resources::getString) }
}

/** useActiveWord + useActiveSuggestions for one composer. */
@Stable
class ComposerAutocomplete internal constructor(val cursor: ComposerCursor) {
    internal var list by mutableStateOf(SuggestionList())
    internal var query by mutableStateOf<String?>(null)

    /** The query Escape hid; its list stays hidden until the active word changes. */
    internal var dismissed by mutableStateOf<String?>(null)
    internal var text = ""
    internal var onTextChange: (String) -> Unit = {}
    internal var onPicked: () -> Unit = {}
    internal var source: SuggestionSource? = null

    /** The rows on show: none without an active word. */
    val suggestions: List<Suggestion> get() = if (query == null || query == dismissed) emptyList() else list.suggestions
    val selected: Int get() = if (query == null || query == dismissed) -1 else list.selected

    fun moveUp() {
        list = list.movedUp()
    }

    fun moveDown() {
        list = list.movedDown()
    }

    /** AgentInput `handleSuggestionSelect`: swap the active word for the pick and a space, the cursor after it. */
    fun select(index: Int) {
        val suggestion = suggestions.getOrNull(index) ?: return
        // Run as it is (an agent's command): the draft that chose it goes.
        if (source?.pick(suggestion) == true) {
            cursor.placement = ComposerCursor.Placement("", TextRange.Zero)
            onTextChange("")
            onPicked()
            return
        }
        source?.draft(suggestion)?.let { draft ->
            cursor.placement = ComposerCursor.Placement(draft, TextRange(draft.length))
            onTextChange(draft)
            onPicked()
            return
        }
        val result = applySuggestion(text, cursor.selection.toTextSelection(text), suggestion.text, COMPOSER_PREFIXES, addSpace = true)
        cursor.placement = ComposerCursor.Placement(result.text, TextRange(result.cursorPosition))
        onTextChange(result.text)
        onPicked()
    }

    /**
     * AgentInput `handleKeyPress` while suggestions show: up and down move
     * the selection (wrapping), Enter or Tab (not Shift+Tab) picks the
     * selected row (the first if none), Escape hides the list. Anything
     * else, or any key with no list, goes to the text field.
     */
    fun onKey(event: KeyEvent): Boolean {
        if (suggestions.isEmpty()) return false
        val handled = when (event.key) {
            Key.DirectionUp, Key.DirectionDown, Key.Enter, Key.NumPadEnter, Key.Escape -> true
            Key.Tab -> !event.isShiftPressed
            else -> false
        }
        // The key-up of a key we took is swallowed too, so the field never sees half a press.
        if (!handled || event.type != KeyEventType.KeyDown) return handled
        when (event.key) {
            Key.DirectionUp -> moveUp()
            Key.DirectionDown -> moveDown()
            Key.Escape -> dismissed = query
            else -> select(maxOf(selected, 0))
        }
        return true
    }
}

private fun TextRange.toTextSelection(text: String) = TextSelection(start.coerceIn(0, text.length), end.coerceIn(0, text.length))

/**
 * Suggestions for the composer's [text]: the `@` or `/` word at the cursor
 * is looked up in [LocalSuggestionSource]; later results replace earlier
 * ones, and an abandoned query's results never land.
 */
@Composable
fun rememberComposerAutocomplete(
    text: String,
    source: SuggestionSource? = LocalSuggestionSource.current,
    onTextChange: (String) -> Unit,
): ComposerAutocomplete {
    val haptics = LocalHapticFeedback.current
    val state = remember { ComposerAutocomplete(ComposerCursor()) }
    state.text = text
    state.onTextChange = onTextChange
    state.onPicked = { haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove) }
    state.cursor.onKey = state::onKey
    state.source = source
    val query = source?.query(text, state.cursor.selection.toTextSelection(text))
    state.query = query
    if (state.dismissed != null && state.dismissed != query) state.dismissed = null
    LaunchedEffect(source, query) {
        if (source == null || query == null) return@LaunchedEffect
        // What loads while the list shows (the reader's tasks, artifacts, Spaces, channels) comes into it.
        val updates = source.updates
        if (updates == null) state.list = state.list.replaced(source.suggestions(query))
        else updates.collectLatest { state.list = state.list.replaced(source.suggestions(query)) }
    }
    return state
}

private val enterEasing = CubicBezierEasing(0.33f, 1f, 0.68f, 1f)
private val exitEasing = CubicBezierEasing(0.32f, 0f, 0.67f, 0f)

/**
 * AgentInputAutocomplete.tsx on Android: over the chat, 8 above the
 * composer and 8 in from its edges (flush on screens wider than 700),
 * within the composer's width (held to the content max width on
 * tablets), a radius 24 card on
 * glass.backgroundStrong with a hairline glass border and elevation 14,
 * at most 320 high and scrolling. Rows are 48 high, the selected one on
 * surfaceSelected, a pressed one on surfacePressed. It fades in over 190 ms
 * from 0.96 scale and 8 lower, and fades out over 140 ms.
 */
@Composable
fun ComposerSuggestions(
    state: ComposerAutocomplete,
    modifier: Modifier = Modifier,
    /** What the card is frosted glass over, as the composer under it is; null keeps its strong glass tint alone. */
    backdrop: com.slopus.happy.ui.components.GlassSource? = null,
) {
    val suggestions = state.suggestions
    var shown by remember { mutableStateOf(suggestions) }
    if (suggestions.isNotEmpty()) shown = suggestions
    val density = LocalDensity.current
    AnimatedVisibility(
        visible = suggestions.isNotEmpty(),
        modifier = modifier,
        enter = fadeIn(tween(AutocompleteSpec.ENTER_MS, easing = enterEasing)) +
            scaleIn(tween(AutocompleteSpec.ENTER_MS, easing = enterEasing), initialScale = 0.96f) +
            slideInVertically(tween(AutocompleteSpec.ENTER_MS, easing = enterEasing)) { with(density) { 8.dp.roundToPx() } },
        exit = fadeOut(tween(AutocompleteSpec.EXIT_MS, easing = exitEasing)),
    ) {
        SuggestionCard(shown, state.selected, onSelect = state::select, backdrop = backdrop)
    }
}

@Composable
private fun SuggestionCard(suggestions: List<Suggestion>, selected: Int, onSelect: (Int) -> Unit, backdrop: com.slopus.happy.ui.components.GlassSource? = null) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(AutocompleteSpec.radius)
    val hairline = with(LocalDensity.current) { 1f.toDp() }
    val width = LocalWindowLayout.current.width
    val wide = width.isFinite && width > AutocompleteSpec.wideScreen
    val listState = rememberLazyListState()
    val blurs = com.slopus.happy.ui.components.rememberGlassBlur()
    // Keyboard selection keeps the selected row in view, scrolling no further than needed.
    LaunchedEffect(selected) {
        if (selected < 0) return@LaunchedEffect
        val visible = listState.layoutInfo.visibleItemsInfo
        val item = visible.firstOrNull { it.index == selected }
        val viewport = listState.layoutInfo.viewportEndOffset
        when {
            item == null && selected < (visible.firstOrNull()?.index ?: 0) -> listState.scrollToItem(selected)
            item == null -> {
                // Below the window: bring it in, then down to the bottom edge (scrollToItem may have clamped).
                listState.scrollToItem(selected)
                val info = listState.layoutInfo
                info.visibleItemsInfo.firstOrNull { it.index == selected }?.let { listState.scrollBy((it.offset + it.size - info.viewportEndOffset).toFloat()) }
            }
            item.offset < 0 -> listState.scrollToItem(selected)
            item.offset + item.size > viewport -> listState.scrollBy((item.offset + item.size - viewport).toFloat())
        }
    }
    LazyColumn(
        state = listState,
        modifier = Modifier
            .padding(horizontal = if (wide) AutocompleteSpec.widePaddingHorizontal else AutocompleteSpec.paddingHorizontal)
            .padding(bottom = AutocompleteSpec.marginBottom)
            .testTag(AutocompleteTags.LIST)
            .fillMaxWidth()
            .heightIn(max = AutocompleteSpec.maxHeight)
            .shadow(AutocompleteSpec.shadow, shape)
            .then(
                if (backdrop != null) {
                    Modifier.glass(backdrop, shape, com.slopus.happy.ui.components.GlassColors.of(colors), blurs).clip(shape)
                } else {
                    Modifier.clip(shape).background(colors.glass.backgroundStrong).border(hairline, ChatTheme.colors.glassBorder, shape)
                },
            ),
    ) {
        itemsIndexed(suggestions, key = { _, it -> it.key }) { index, suggestion ->
            SuggestionRow(selected = index == selected, onClick = { onSelect(index) }) {
                when (suggestion) {
                    is Suggestion.Command -> CommandSuggestion(suggestion)
                    is Suggestion.AgentCommand -> AgentCommandSuggestion(suggestion)
                    is Suggestion.FileMention -> FileMentionSuggestion(suggestion)
                    is Suggestion.Person -> PersonSuggestion(suggestion)
                    Suggestion.Happy -> HappySuggestion()
                    Suggestion.Channel -> ChannelSuggestion()
                    is Suggestion.VaultPlace -> VaultSuggestion(suggestion.vault.name)
                    is Suggestion.ComputerPlace -> ComputerSuggestion(suggestion.computer)
                    is Suggestion.RepositoryPlace -> RepositorySuggestion(suggestion.repository)
                    is Suggestion.SurfacePlace -> SurfaceSuggestion(suggestion.surface)
                    is Suggestion.AgentPlace -> AgentSuggestion(suggestion.agent)
                    is Suggestion.ArtifactPlace -> ArtifactSuggestion(suggestion.artifact)
                    is Suggestion.SpacePlace -> SpaceSuggestion(suggestion.space)
                    is Suggestion.ChannelReference -> ChannelReferenceSuggestion(suggestion.channel)
                }
            }
        }
    }
}

@Composable
private fun SuggestionRow(selected: Boolean, onClick: () -> Unit, content: @Composable RowScope.() -> Unit) {
    val colors = HappyTheme.colors
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val background = when {
        pressed -> colors.surfacePressed
        selected -> colors.surfaceSelected
        else -> Color.Transparent
    }
    Row(
        modifier = Modifier
            .testTag(AutocompleteTags.ROW)
            .semantics { this.selected = selected }
            .fillMaxWidth()
            .height(AutocompleteSpec.itemHeight)
            .background(background)
            // Like keyboardShouldPersistTaps: a tap picks without taking focus from the composer.
            .focusProperties { canFocus = false }
            .clickable(interactionSource = interaction, indication = null, onClick = onClick)
            .padding(horizontal = AutocompleteSpec.rowPaddingHorizontal, vertical = AutocompleteSpec.rowPaddingVertical),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        content()
    }
}

/** `CommandSuggestion`: "/command" 14 semibold, then the description 13 secondary on one line, 12 apart. */
@Composable
private fun RowScope.CommandSuggestion(suggestion: Suggestion.Command) {
    val colors = HappyTheme.colors
    Text(
        suggestion.text,
        style = AutocompleteSpec.command,
        color = colors.text,
        modifier = Modifier.padding(end = if (suggestion.description != null) AutocompleteSpec.commandGap else 0.dp),
    )
    suggestion.description?.let { description ->
        Text(
            description,
            style = AutocompleteSpec.description,
            color = colors.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
    }
}

/**
 * `FileMentionSuggestion`: a 32 surfaceHigh circle with the icon (18) 12
 * before the path and name (14 secondary, one line), then FILE or FOLDER
 * 12 secondary, 8 after. Folders keep Ionicons folder; files show the
 * file-type icon (happy-app: document-text).
 */
@Composable
private fun RowScope.FileMentionSuggestion(suggestion: Suggestion.FileMention) {
    val colors = HappyTheme.colors
    val folder = suggestion.fileType == FileItem.FileType.Folder
    Box(
        modifier = Modifier
            .padding(end = AutocompleteSpec.iconGap)
            .testTag(AutocompleteTags.ICON)
            // 32 in a row whose padding leaves 24: it overflows evenly, as in RN.
            .requiredSize(AutocompleteSpec.iconCircle)
            .clip(CircleShape)
            .background(colors.surfaceHigh),
        contentAlignment = Alignment.Center,
    ) {
        if (folder) {
            Icon(Ionicon.Folder, AutocompleteSpec.icon, colors.textSecondary)
        } else {
            FileIcon(suggestion.fileName, AutocompleteSpec.icon)
        }
    }
    Text(
        suggestion.filePath + suggestion.fileName,
        style = AutocompleteSpec.path,
        color = colors.textSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.weight(1f),
    )
    Text(
        stringResource(if (folder) R.string.agent_input_suggestion_folder_label else R.string.agent_input_suggestion_file_label),
        style = AutocompleteSpec.label,
        color = colors.textSecondary,
        modifier = Modifier.padding(start = AutocompleteSpec.labelGap).testTag(AutocompleteTags.LABEL),
    )
}

/**
 * Someone on the team, as desktop's mention list offers them: their face
 * (picture over its ThumbHash, else their placeholder) in the 32 circle,
 * 12 before the name (14 semibold, one line), then what they do (13
 * secondary, one line), 12 after.
 */
@Composable
private fun RowScope.PersonSuggestion(suggestion: Suggestion.Person) {
    val colors = HappyTheme.colors
    val user = suggestion.user
    Box(
        modifier = Modifier
            .padding(end = AutocompleteSpec.iconGap)
            .testTag(AutocompleteTags.ICON)
            .requiredSize(AutocompleteSpec.iconCircle)
            .clip(CircleShape)
            .background(colors.surfaceHigh),
        contentAlignment = Alignment.Center,
    ) {
        PersonMark(user.id, user.photo, AutocompleteSpec.iconCircle)
    }
    Text(
        user.name,
        style = AutocompleteSpec.command,
        color = colors.text,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.padding(end = if (user.role != null) AutocompleteSpec.commandGap else 0.dp).weight(1f, fill = user.role == null),
    )
    user.role?.let { role ->
        Text(
            role,
            style = AutocompleteSpec.description,
            color = colors.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f).testTag(AutocompleteTags.LABEL),
        )
    }
}

/**
 * The reader's own @happy agent, first in a channel's mention list (docs/channel-agents.md §7):
 * the Chief of Staff's face in the 32 circle, 12 before its name (14 semibold), then "Your agent" (13 secondary), 12 after.
 */
@Composable
private fun RowScope.HappySuggestion() {
    val colors = HappyTheme.colors
    Box(
        modifier = Modifier
            .padding(end = AutocompleteSpec.iconGap)
            .testTag(AutocompleteTags.ICON)
            .requiredSize(AutocompleteSpec.iconCircle)
            .clip(CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        com.slopus.happy.ui.messaging.ChannelAgentFace(AutocompleteSpec.iconCircle)
    }
    Text(
        com.slopus.happy.ui.messaging.LocalChannelAgent.current.name,
        style = AutocompleteSpec.command,
        color = colors.text,
        maxLines = 1,
        modifier = Modifier.padding(end = AutocompleteSpec.commandGap),
    )
    Text(
        stringResource(R.string.messaging_your_agent),
        style = AutocompleteSpec.description,
        color = colors.textSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.weight(1f).testTag(AutocompleteTags.LABEL),
    )
}

/**
 * `@channel`, after Happy in a channel's mention list: the people glyph (18)
 * in the 32 surfaceHigh circle, 12 before "@channel" (14 semibold), then
 * "Notify everyone in this channel" (13 secondary), 12 after.
 */
@Composable
private fun RowScope.ChannelSuggestion() {
    val colors = HappyTheme.colors
    Box(
        modifier = Modifier
            .padding(end = AutocompleteSpec.iconGap)
            .testTag(AutocompleteTags.ICON)
            .requiredSize(AutocompleteSpec.iconCircle)
            .clip(CircleShape)
            .background(colors.surfaceHigh),
        contentAlignment = Alignment.Center,
    ) {
        Icon(Ionicon.PeopleOutline, AutocompleteSpec.icon, colors.textSecondary)
    }
    Text(
        com.slopus.happy.messaging.ChannelMention.TOKEN,
        style = AutocompleteSpec.command,
        color = colors.text,
        maxLines = 1,
        modifier = Modifier.padding(end = AutocompleteSpec.commandGap),
    )
    Text(
        stringResource(R.string.messaging_mention_channel),
        style = AutocompleteSpec.description,
        color = colors.textSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.weight(1f).testTag(AutocompleteTags.LABEL),
    )
}

/** The 32 circle a place's row opens with, 12 before its name, on surfaceHigh. */
@Composable
private fun PlaceMark(content: @Composable () -> Unit) {
    Box(
        modifier = Modifier
            .padding(end = AutocompleteSpec.iconGap)
            .testTag(AutocompleteTags.ICON)
            .requiredSize(AutocompleteSpec.iconCircle)
            .clip(CircleShape)
            .background(HappyTheme.colors.surfaceHigh),
        contentAlignment = Alignment.Center,
    ) {
        content()
    }
}

/** A place's name (14 semibold, one line), then what it is (12 secondary), 8 after, where it says. */
@Composable
private fun RowScope.PlaceWords(name: String, detail: String?) {
    val colors = HappyTheme.colors
    Text(
        name,
        style = AutocompleteSpec.command,
        color = colors.text,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.weight(1f),
    )
    detail?.let {
        Text(
            it,
            style = AutocompleteSpec.label,
            color = colors.textSecondary,
            maxLines = 1,
            modifier = Modifier.padding(start = AutocompleteSpec.labelGap).testTag(AutocompleteTags.LABEL),
        )
    }
}

/** A vault, as `@` offers it (desktop's mention list): a folder, 18 in the circle; its name, and "Vault". */
@Composable
private fun RowScope.VaultSuggestion(name: String) {
    PlaceMark { Icon(Ionicon.FolderOutline, AutocompleteSpec.icon, HappyTheme.colors.textSecondary) }
    PlaceWords(name, stringResource(R.string.vaults_kind))
}

/** A computer, as `@` offers it: a screen, 18 in the circle; its name, then its system and where it stands ("macOS · Online"). */
@Composable
private fun RowScope.ComputerSuggestion(computer: com.slopus.happy.autocomplete.MentionComputer) {
    PlaceMark { Icon(Ionicon.DesktopOutline, AutocompleteSpec.icon, HappyTheme.colors.textSecondary) }
    val status = computer.status?.let { stringResource(com.slopus.happy.ui.connection.statusWord(it)) }
    PlaceWords(computer.name, listOfNotNull(computer.os?.let { com.slopus.happy.ui.connection.systemName(it) }, status).joinToString(" · ").ifEmpty { null })
}

/** A repository, as `@` offers it: a branch, 18 in the circle; its name whole, then its host and path in what is left of the line. */
@Composable
private fun RowScope.RepositorySuggestion(repository: com.slopus.happy.autocomplete.MentionRepository) {
    val colors = HappyTheme.colors
    PlaceMark { Icon(Ionicon.GitBranchOutline, AutocompleteSpec.icon, colors.textSecondary) }
    Text(repository.name, style = AutocompleteSpec.command, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Text(
        repository.place.orEmpty(),
        style = AutocompleteSpec.label,
        color = colors.textSecondary,
        textAlign = androidx.compose.ui.text.style.TextAlign.End,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.weight(1f).padding(start = AutocompleteSpec.labelGap).testTag(AutocompleteTags.LABEL),
    )
}

/** One of the reader's Surfaces on a local daemon, as `@` offers it: a vault as [VaultSuggestion], else layers and its name. */
@Composable
private fun RowScope.SurfaceSuggestion(surface: com.slopus.happy.autocomplete.MentionSurface) {
    if (surface.type == com.slopus.happy.agent.SurfaceType.VAULT) return VaultSuggestion(surface.name)
    PlaceMark { Icon(Ionicon.LayersOutline, AutocompleteSpec.icon, HappyTheme.colors.textSecondary) }
    PlaceWords(surface.name, null)
}

/**
 * One of the reader's bots, tasks or project chats, as `@` offers it: its
 * picture where it has one, else its kind's glyph in the circle; its name,
 * then its project for a project chat, else "Bot" or "Task".
 */
@Composable
private fun RowScope.AgentSuggestion(agent: com.slopus.happy.autocomplete.MentionAgent) {
    val colors = HappyTheme.colors
    PlaceMark {
        when {
            agent.picture != null -> AgentPicture(agent.picture, agent.thumbhash, AutocompleteSpec.iconCircle, AutocompleteSpec.iconCircle / 2)
            agent.happy -> com.slopus.happy.ui.connection.ChiefOfStaffMark(AutocompleteSpec.iconCircle, AutocompleteSpec.iconCircle / 2)
            else -> Icon(
                when (agent.kind) {
                    com.slopus.happy.agent.ConversationKind.Bot -> Ionicon.SparklesOutline
                    com.slopus.happy.agent.ConversationKind.Task -> Ionicon.CheckboxOutline
                    else -> Ionicon.ChatbubblesOutline
                },
                AutocompleteSpec.icon,
                colors.textSecondary,
            )
        }
    }
    PlaceWords(
        agent.name,
        agent.detail ?: if (agent.automaton) stringResource(R.string.search_kind_automaton) else when (agent.kind) {
            com.slopus.happy.agent.ConversationKind.Bot -> stringResource(R.string.new_work_bot)
            com.slopus.happy.agent.ConversationKind.Task -> stringResource(R.string.new_work_task)
            else -> stringResource(R.string.home_dock_picker_project)
        },
    )
}

/** One of the reader's artifacts, as `@` offers it: its kind's glyph in the circle, its title, then "Artifact". */
@Composable
private fun RowScope.ArtifactSuggestion(artifact: com.slopus.happy.autocomplete.MentionArtifact) {
    PlaceMark {
        Icon(
            when (artifact.type) {
                "image", "image_series" -> Ionicon.ImageOutline
                "video" -> Ionicon.FilmOutline
                "html", "gen_ui" -> Ionicon.BrowsersOutline
                "model" -> Ionicon.CubeOutline
                else -> Ionicon.DocumentTextOutline
            },
            AutocompleteSpec.icon,
            HappyTheme.colors.textSecondary,
        )
    }
    PlaceWords(artifact.title, stringResource(R.string.agent_search_kind_artifact))
}

/** One of the reader's Spaces, as `@` offers it: its own picture where it has one, else the apps glyph; its title, then "Space". */
@Composable
private fun RowScope.SpaceSuggestion(space: com.slopus.happy.autocomplete.MentionSpace) {
    PlaceMark {
        val icon = space.icon
        if (icon != null) AgentPicture(icon.path, icon.thumbhash, AutocompleteSpec.iconCircle, AutocompleteSpec.iconCircle / 2)
        else Icon(Ionicon.AppsOutline, AutocompleteSpec.icon, HappyTheme.colors.textSecondary)
    }
    PlaceWords(space.title, stringResource(R.string.spaces_space))
}

/** A channel, as `#` offers it: "#" (a lock for a private one) in the circle, then "#name"; "Private" for a private one. */
@Composable
private fun RowScope.ChannelReferenceSuggestion(channel: com.slopus.happy.autocomplete.MentionChannel) {
    val colors = HappyTheme.colors
    PlaceMark {
        if (channel.private) Icon(Ionicon.LockClosedOutline, AutocompleteSpec.icon, colors.textSecondary)
        else Text("#", style = AutocompleteSpec.command, color = colors.textSecondary) // i18n-ignore: the channel sign
    }
    PlaceWords("#${channel.name.removePrefix("#")}", if (channel.private) stringResource(R.string.messaging_private) else null)
}

/**
 * An agent's own command, as desktop's palette lists it (CommandPicker,
 * fd553cc3) in this list's rows: its artwork (the ThumbHash until the
 * bytes come) in a radius 8 square, else its kind's glyph (18) in a 32
 * surfaceHigh circle, 12 before "/name" 14 semibold; then what it does, 13
 * secondary on one line, 12 after; its kind 12 secondary, 8 after that.
 */
@Composable
private fun RowScope.AgentCommandSuggestion(suggestion: Suggestion.AgentCommand) {
    val colors = HappyTheme.colors
    val command = suggestion.command
    val artworkAgent = suggestion.agentId?.takeIf { command.image }
    Box(
        modifier = Modifier
            .padding(end = AutocompleteSpec.iconGap)
            .testTag(AutocompleteTags.ICON)
            .requiredSize(AutocompleteSpec.iconCircle)
            .clip(if (artworkAgent != null) RoundedCornerShape(AutocompleteSpec.artworkRadius) else CircleShape)
            .background(colors.surfaceHigh),
        contentAlignment = Alignment.Center,
    ) {
        if (artworkAgent != null) {
            AgentPicture(SlashCommand.imagePath(artworkAgent, command.name), command.thumbhash, AutocompleteSpec.iconCircle, AutocompleteSpec.artworkRadius)
        } else {
            Icon(
                when (command.kind) {
                    SlashCommand.COMPACTION -> Ionicon.ContractOutline
                    SlashCommand.SKILL -> Ionicon.ExtensionPuzzleOutline
                    else -> Ionicon.FlashOutline
                },
                AutocompleteSpec.icon,
                colors.textSecondary,
            )
        }
    }
    Text(
        suggestion.text,
        style = AutocompleteSpec.command,
        color = colors.text,
        maxLines = 1,
        modifier = Modifier.padding(end = AutocompleteSpec.commandGap),
    )
    Text(
        command.description,
        style = AutocompleteSpec.description,
        color = colors.textSecondary,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = Modifier.weight(1f),
    )
    command.kind?.let { kind ->
        Text(
            when (kind) {
                SlashCommand.SKILL -> stringResource(R.string.conversation_command_kind_skill)
                SlashCommand.COMPACTION -> stringResource(R.string.conversation_command_kind_compaction)
                else -> kind
            },
            style = AutocompleteSpec.label,
            color = colors.textSecondary,
            maxLines = 1,
            modifier = Modifier.padding(start = AutocompleteSpec.labelGap).testTag(AutocompleteTags.LABEL),
        )
    }
}
