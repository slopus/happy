package com.slopus.happy.ui.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.fillMaxHeight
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.config.NewTabStart
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.ui.chat.reserved
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.connection.RowTile
import com.slopus.happy.ui.connection.TileMark
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.messaging.MarkTile
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlin.math.roundToInt

object NewTabTags {
    const val PANEL = "newTab"
    /** Start's row of three. */
    const val START = "newTab.start"
    fun start(start: NewTabStart) = "newTab.start.${start.name}"
    /** Group 2's slot: Go to's cards, or a finder. */
    const val SLOT = "newTab.slot"
    fun goTo(key: String) = "newTab.goTo.$key"
    const val FIELD = "newTab.finder.field"
    const val NEW = "newTab.finder.new"
    const val CREATE = "newTab.finder.create"
    const val RECENT = "newTab.finder.recent"
    fun item(key: String) = "newTab.finder.item.$key"
    /** The In: or To: row over the composer. */
    const val TARGET = "newTab.target"
    const val TARGET_SEND = "newTab.target.send"
}

/**
 * The New Tab page's cards (Steve's spec, the same on desktop and iOS),
 * under new work's block between the bar and the composer: Start's three
 * cards (Thread, Channel, DM) in one row, and under them group 2's slot,
 * which keeps one height whichever is picked, so switching moves nothing.
 */
object NewTabSpec {
    /** A card, at least: its mark, its name, and two lines of what it is (Steve: on phones too); a larger font makes it taller, never cuts them. */
    val card = 112.dp
    val cardGap = 8.dp
    val cardRadius = 16.dp
    val cardMark = 32.dp
    val markToName = 6.dp
    /** Between Start's cards and the slot. */
    val groupGap = 12.dp
    /**
     * Go to's two rows of cards, at least: where a finder's room ends too, whichever is picked. A larger
     * font makes them taller ([NewTabRoom] measures them); a longer finder scrolls on past.
     */
    val slot = card * 2 + cardGap
    /** Between new work's block and Start's cards. */
    val blockToCards = 20.dp
    val field = 40.dp
    val row = 44.dp
    val rowMark = 26.dp
    /** The In: / To: row over the composer, kept whichever is picked so the composer never moves. */
    val target = 44.dp
    /** The composer at rest with its margins: the least the row leaves it under the bar before giving way. */
    val composerRoom = 64.dp
    /** How much of the keyboard's travel a part fades over as the room it needs comes or goes. */
    val fade = 60.dp
    /** What a part fading out shrinks to, when animations are on. */
    const val FADED_SCALE = 0.96f
    /** Under this a fading part is neither touched nor read out. */
    const val GONE_ALPHA = 0.1f

    /**
     * A part's opacity with [clear] room to spare this frame, of the [most] it has as the keyboard
     * rests at its lower end (the layout's): it fades over [fade] of the keyboard's travel, or over
     * all of the travel the part has when that is less, so it is never left half there at rest.
     */
    fun shown(clear: Int, most: Int, fade: Float): Float =
        if (most <= 0) 0f else (clear / minOf(fade, most.toFloat())).coerceIn(0f, 1f)
    const val DISABLED_ALPHA = 0.4f
    /**
     * Go to's cards stepping back while the composer is open: a critically damped spring (settled in
     * about 0.25 s, and turned from where it is by a change midway), shrinking to [GO_TO_SCALE] from
     * their top and sinking [goToDrift] as they fade. With animations off, a plain fade of [GO_TO_FADE_MILLIS].
     */
    const val GO_TO_STIFFNESS = 400f
    const val GO_TO_SCALE = 0.96f
    val goToDrift = 8.dp
    const val GO_TO_FADE_MILLIS = 150
    val name = happyTextStyle(fontSize = 13, lineHeight = 16, weight = FontWeight.SemiBold)
    val description = happyTextStyle(fontSize = 12, lineHeight = 15)
    val nameToDescription = 2.dp
    val text = happyTextStyle(fontSize = 15, lineHeight = 20)
    val heading = happyTextStyle(fontSize = 12, lineHeight = 16, weight = FontWeight.SemiBold)
}

/** What the In: or To: row holds: where the message goes. */
@Immutable
sealed interface NewTabTarget {
    val title: String

    /** A channel or a DM the person is in. */
    data class Existing(val channelId: String, override val title: String, val dm: Boolean) : NewTabTarget

    /** A channel made, under this name, as the message is sent. */
    data class NewChannel(val name: String) : NewTabTarget {
        override val title: String get() = "#$name"
    }

    /** A person, their DM opened (or made) as the message is sent. */
    data class Person(val userId: String, override val title: String) : NewTabTarget

    companion object {
        val saver: Saver<NewTabTarget?, List<String>> = Saver(
            save = { target ->
                when (target) {
                    null -> emptyList()
                    is Existing -> listOf("existing", target.channelId, target.title, target.dm.toString())
                    is NewChannel -> listOf("new", target.name)
                    is Person -> listOf("person", target.userId, target.title)
                }
            },
            restore = { saved ->
                when (saved.firstOrNull()) {
                    "existing" -> Existing(saved[1], saved[2], saved[3].toBoolean())
                    "new" -> NewChannel(saved[1])
                    "person" -> Person(saved[1], saved[2])
                    else -> null
                }
            },
        )
    }
}

/** One of a finder's rows: what picking it puts in the In: or To: row, and the words a search matches. */
@Immutable
class NewTabItem(
    val key: String,
    val title: String,
    val target: NewTabTarget,
    val mark: @Composable () -> Unit,
)

/**
 * A finder in group 2's slot: its field, a first row that makes something
 * new ([newLabel]), then [recent] under "Recent". Typing filters [all];
 * [create] turns a typed name no row has exactly into a new target.
 */
@Immutable
class NewTabFinder(
    val placeholder: String,
    val newLabel: String?,
    val onNew: (() -> Unit)?,
    val recent: List<NewTabItem>,
    val all: List<NewTabItem>,
    val create: ((String) -> NewTabTarget?)? = null,
)

/** One of Go to's cards: a section of the app, opened in the New Tab's place. */
@Immutable
class NewTabGoTo(
    val key: String,
    val label: String,
    val description: String,
    /** Its picture ([NewTabAnimation]). */
    val animation: NewTabAnimation,
    /** The connection has this section; else the card stays, dimmed, so nothing moves. */
    val enabled: Boolean,
    val onOpen: () -> Unit,
)

/** What the New Tab page shows over new work, and what it does. */
@Immutable
class NewTabShown(
    val start: NewTabStart,
    val onStart: (NewTabStart) -> Unit,
    /** The connection has Happy Messaging: Channel and DM can be picked. */
    val messaging: Boolean,
    val goTo: List<NewTabGoTo>,
    val channels: NewTabFinder,
    val dms: NewTabFinder,
    val target: NewTabTarget?,
    val onTarget: (NewTabTarget) -> Unit,
    /** A send or a make on its way: the row's button spins and nothing else goes. */
    val sending: Boolean,
    /** Why the last send didn't go, in the row's place until the next pick. */
    val notice: String?,
    /**
     * Sends the composer's words (and pictures) where the row says, then
     * opens it in the New Tab's place; false (the words kept) when it didn't go.
     */
    val onSend: suspend (String, List<AttachmentPreview>) -> Boolean,
) {
    /** Thread is the composer as it always was; Channel and DM send through [onSend]. */
    val sendsElsewhere: Boolean get() = start != NewTabStart.Thread
}

/** Laid out and kept in place, but neither seen, read out nor touched: another pick's room. */
fun Modifier.inert(): Modifier = reserved().untouched()

/** Neither read out nor touched, however it is drawn: a part faded all but out. */
fun Modifier.untouched(): Modifier = clearAndSetSemantics { hideFromAccessibility() }.pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach(::press)
    }
}

/** Takes a press from what is under it, but not a drag: a swipe over it still takes the keyboard down. */
private fun press(change: androidx.compose.ui.input.pointer.PointerInputChange) {
    if (change.pressed != change.previousPressed) change.consume()
}

/**
 * The New Tab's room, between the header's measured foot (Back and the
 * Shared | Private pill included) and the In: / To: row over the composer:
 * what stands over the cards ([above]: new work's block under its picture,
 * or the home cards' greeting and stack), then Start's cards (Thread ·
 * Channel · DM, one picked) and group 2's slot, at least as tall as Go to's
 * two rows whichever is picked (Go to's six under Thread, a channel's finder
 * under Channel, a person's under DM). Without Happy Messaging Channel and DM
 * are dimmed and can't be picked. Picking changes nothing's size or place, and
 * nothing animates; it puts the cards back at the top of their scroll.
 *
 * Start and the slot are one plain scroll, never hidden: while they fit they
 * stand over the In: row (centred with the block when there is room) and
 * don't scroll; short of room Start rests under the header's foot and they
 * scroll together, on up under the clear header to the top of the screen. The keyboard is read each frame as the room is measured,
 * so the room follows it frame by frame, a swipe's finger too; the block over
 * the cards fades over the last [NewTabSpec.fade] of the keyboard's travel
 * before it would reach the header. A drag scrolls the cards first; what is
 * left of one down past the top takes the keyboard down.
 * [visible] false fades it out over 0.2 s, as new work's block does.
 * While [composing], Go to's cards fade back and come again as the composer
 * closes, keeping their room ([NewTabSlot]).
 */
@Composable
fun NewTabRoom(
    shown: NewTabShown,
    keyboard: KeyboardLift,
    modifier: Modifier = Modifier,
    visible: Boolean = true,
    aboveFillsBlock: Boolean = true,
    headerBottom: () -> Int = { 0 },
    /** The composer is open (focused, or holding words or pictures): Go to's cards step back ([NewTabSlot]). */
    composing: Boolean = false,
    above: @Composable () -> Unit,
) {
    val reduceMotion = com.slopus.happy.ui.components.rememberReduceMotion()
    // Where this room starts in the window, so the header's measured foot can be told in its own terms.
    var rootTop by remember { mutableIntStateOf(0) }
    // The header's foot in this room, measured, not assumed: the cards rest under it, and only scroll above it.
    val ceiling = { height: Int -> (headerBottom() - rootTop).coerceIn(0, height) }
    val alpha by androidx.compose.animation.core.animateFloatAsState(
        if (visible) 1f else 0f,
        if (reduceMotion) androidx.compose.animation.core.snap() else androidx.compose.animation.core.tween(
            com.slopus.happy.ui.chat.NewWorkSpec.FADE_MILLIS, easing = androidx.compose.animation.core.FastOutSlowInEasing,
        ),
        label = "new tab",
    )
    if (!visible && alpha == 0f) return
    // The block's opacity this frame, written as it is placed: what a touch on it asks.
    val blockFaded = remember { FloatArray(1) { 1f } }
    // Whether the block is gone, told back so TalkBack and tests don't find it either (a frame later, and only as it changes).
    var blockGone by remember { mutableStateOf(false) }
    // A new pick starts at the top, at once.
    val scroll = remember(shown.start) { ScrollState(0) }
    // With Channel or DM picked the block over the cards keeps its room unseen, so switching moves nothing.
    val blockShown = !shown.sendsElsewhere
    Layout(
        contents = listOf(
            {
                Box(
                    (if (blockGone) Modifier.clearAndSetSemantics { hideFromAccessibility() } else Modifier)
                        .pointerInput(Unit) {
                            awaitPointerEventScope {
                                while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach { if (blockFaded[0] < NewTabSpec.GONE_ALPHA) press(it) }
                            }
                        }
                        .then(if (blockShown) Modifier else Modifier.inert()),
                ) { above() }
            },
            {
                // It starts at the room's top, under the clear header: Start rests under the header's foot, and
                // what scrolls passes under the header to the top of the screen. A drag scrolls the cards first;
                // only what is left of one down past the top takes the keyboard down (not imeNestedScroll, which
                // takes a downward drag before the scroll, and swallows it where it can't move the keyboard).
                val ime = androidx.compose.ui.platform.LocalSoftwareKeyboardController.current
                val hides = remember(ime) { NewTabHidesKeyboard { ime?.hide() } }
                Column(Modifier.nestedScroll(hides).verticalScroll(scroll)) {
                    Spacer(Modifier.height(with(androidx.compose.ui.platform.LocalDensity.current) { (headerBottom() - rootTop).coerceAtLeast(0).toDp() }))
                    NewTabStartRow(shown)
                    Spacer(Modifier.height(NewTabSpec.groupGap))
                    NewTabSlot(shown, composing = composing)
                }
            },
            // Start and Go to's cards, only measured: where the cards stand whichever is picked.
            {
                Column(Modifier.clearAndSetSemantics {}) {
                    NewTabStartRow(shown, still = true)
                    Spacer(Modifier.height(NewTabSpec.groupGap))
                    NewTabGoToGrid(shown.goTo, still = true)
                }
            },
        ),
        modifier = modifier.fillMaxSize()
            .onGloballyPositioned { rootTop = it.positionInRoot().y.roundToInt() }
            .testTag(NewTabTags.PANEL),
    ) { (aboveM, cardsM, stillM), constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        val cardsWidth = com.slopus.happy.ui.chat.NewWorkSpec.blockWidth(width.toDp()).roundToPx()
        val margin = com.slopus.happy.ui.chat.NewWorkSpec.margin.roundToPx()
        val toCards = NewTabSpec.blockToCards.roundToPx()
        val fade = NewTabSpec.fade.roundToPx().toFloat()
        val top = ceiling(height)
        // The In: / To: row's room at the foot, under Thread empty, which only the scroll runs on over.
        val row = NewTabSpec.target.roundToPx()
        // The row's top this frame: the keyboard on its way draws it higher than it was laid out.
        val room = height - keyboard.lift - row
        val foot = room - margin
        val block = aboveM.single().measure(if (aboveFillsBlock) Constraints.fixedWidth(cardsWidth) else Constraints(maxWidth = width))
        // Start and Go to's cards stand the same whichever is picked: a finder fills from Start down, scrolling past.
        val still = stillM.single().measure(Constraints.fixedWidth(cardsWidth)).height
        val whole = block.height + toCards + still
        // Centred while there is room, else 12 over the In: row.
        val bottom = minOf((top + room + whole) / 2, foot)
        val cardsTop = maxOf(bottom - still, top)
        // The scroll's own top room is the header's: it is placed that much higher, from the room's top when short of room.
        val head = (headerBottom() - rootTop).coerceAtLeast(0)
        // Short of room under Thread, the scroll runs on over the In: row's empty room too: what it shows
        // first (Start at the top) stays where it is whichever is picked.
        val spare = if (shown.sendsElsewhere || still <= foot - cardsTop) 0 else row
        val cards = cardsM.single().measure(Constraints(cardsWidth, cardsWidth, 0, (foot - cardsTop + head + spare).coerceAtLeast(0)))
        layout(width, height) {
            val blockAlpha = NewTabSpec.shown(foot - top - margin - whole, height - row - margin - top - margin - whole, fade)
            blockFaded[0] = blockAlpha
            block.placeWithLayer((width - block.width) / 2, cardsTop - toCards - block.height) {
                this.alpha = alpha * blockAlpha
                if (!reduceMotion) {
                    val scale = NewTabSpec.FADED_SCALE + (1f - NewTabSpec.FADED_SCALE) * blockAlpha
                    scaleX = scale
                    scaleY = scale
                }
            }
            cards.placeWithLayer((width - cardsWidth) / 2, cardsTop - head) { this.alpha = alpha }
            val gone = blockAlpha < NewTabSpec.GONE_ALPHA
            if (gone != blockGone) blockGone = gone
        }
    }
}

/** What is left of a drag or fling down past the top of the cards [hide]s the keyboard. */
private class NewTabHidesKeyboard(private val hide: () -> Unit) : androidx.compose.ui.input.nestedscroll.NestedScrollConnection {
    override fun onPostScroll(consumed: androidx.compose.ui.geometry.Offset, available: androidx.compose.ui.geometry.Offset, source: androidx.compose.ui.input.nestedscroll.NestedScrollSource): androidx.compose.ui.geometry.Offset {
        if (available.y > 0f && source == androidx.compose.ui.input.nestedscroll.NestedScrollSource.UserInput) hide()
        return androidx.compose.ui.geometry.Offset.Zero
    }
}

/** Start's three cards in one row: Thread, Channel, DM, the one picked lit. */
@Composable
fun NewTabStartRow(shown: NewTabShown, modifier: Modifier = Modifier, still: Boolean = false) {
    // As tall as the tallest card: a larger font gives a description a third line on all three alike.
    Row(modifier.fillMaxWidth().height(IntrinsicSize.Min).then(if (still) Modifier else Modifier.testTag(NewTabTags.START)), horizontalArrangement = Arrangement.spacedBy(NewTabSpec.cardGap)) {
        for (start in NewTabStart.entries) {
            val enabled = start == NewTabStart.Thread || shown.messaging
            NewTabCard(
                label = stringResource(start.label),
                description = stringResource(start.description),
                animation = start.animation,
                selected = shown.start == start,
                enabled = enabled,
                onClick = { shown.onStart(start) },
                tag = if (still) "" else NewTabTags.start(start),
                modifier = Modifier.weight(1f),
                still = still,
            )
        }
    }
}

/**
 * Group 2's slot: Go to's cards, or a finder. The cards stand where Go to's
 * would whichever is picked ([NewTabRoom]), so switching moves nothing; a
 * finder longer than Go to's cards scrolls on with the page. While
 * [composing] Go to's cards step back ([NewTabGoToFade]).
 */
@Composable
fun NewTabSlot(shown: NewTabShown, modifier: Modifier = Modifier, composing: Boolean = false) {
    Box(modifier.fillMaxWidth().testTag(NewTabTags.SLOT)) {
        when (shown.start) {
            NewTabStart.Thread -> NewTabGoToFade(hidden = composing) { NewTabGoToGrid(shown.goTo) }
            NewTabStart.Channel -> NewTabFinderView(shown.channels, shown.target, shown.onTarget, key = "channel")
            NewTabStart.Dm -> NewTabFinderView(shown.dms, shown.target, shown.onTarget, key = "dm")
        }
    }
}

/**
 * Go to's cards while the composer is open (Steve): they fade out, shrinking
 * a little from their top and sinking a little, and come back the same way
 * as it closes and empties. It is drawn, never laid out: their room stays, so
 * Start, the block and the composer don't move. One spring
 * ([NewTabSpec.GO_TO_STIFFNESS]) carries it both ways, so a tap away midway
 * turns it back from where it is. [hidden] they are neither touched nor read
 * out at once. With animations off, only a short fade.
 */
@Composable
private fun NewTabGoToFade(hidden: Boolean, content: @Composable () -> Unit) {
    val reduceMotion = com.slopus.happy.ui.components.rememberReduceMotion()
    val shown = androidx.compose.animation.core.animateFloatAsState(
        if (hidden) 0f else 1f,
        if (reduceMotion) androidx.compose.animation.core.tween(NewTabSpec.GO_TO_FADE_MILLIS)
        else androidx.compose.animation.core.spring(dampingRatio = 1f, stiffness = NewTabSpec.GO_TO_STIFFNESS),
        label = "go to",
    )
    val drift = with(androidx.compose.ui.platform.LocalDensity.current) { NewTabSpec.goToDrift.toPx() }
    Box(
        Modifier
            .graphicsLayer {
                val t = shown.value
                alpha = t
                if (!reduceMotion) {
                    val scale = NewTabSpec.GO_TO_SCALE + (1f - NewTabSpec.GO_TO_SCALE) * t
                    scaleX = scale
                    scaleY = scale
                    translationY = drift * (1f - t)
                    transformOrigin = androidx.compose.ui.graphics.TransformOrigin(0.5f, 0f)
                }
            }
            .then(if (hidden) Modifier.untouched() else Modifier),
    ) { content() }
}

/** Go to's cards in rows of three, each row as tall as its tallest card. [still] only measures them. */
@Composable
private fun NewTabGoToGrid(goTo: List<NewTabGoTo>, still: Boolean = false) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NewTabSpec.cardGap)) {
        for (row in goTo.chunked(GO_TO_ROW)) {
            Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(NewTabSpec.cardGap)) {
                for (place in row) {
                    NewTabCard(
                        label = place.label,
                        description = place.description,
                        animation = place.animation,
                        selected = false,
                        enabled = place.enabled,
                        onClick = place.onOpen,
                        tag = if (still) "" else NewTabTags.goTo(place.key),
                        modifier = Modifier.weight(1f),
                        role = Role.Button,
                        still = still,
                    )
                }
                repeat(GO_TO_ROW - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

private const val GO_TO_ROW = 3

private val NewTabStart.label: Int
    get() = when (this) {
        NewTabStart.Thread -> R.string.new_tab_thread
        NewTabStart.Channel -> R.string.new_tab_channel
        NewTabStart.Dm -> R.string.new_tab_dm
    }

private val NewTabStart.description: Int
    get() = when (this) {
        NewTabStart.Thread -> R.string.new_tab_thread_description
        NewTabStart.Channel -> R.string.new_tab_channel_description
        NewTabStart.Dm -> R.string.new_tab_dm_description
    }

private val NewTabStart.animation: NewTabAnimation
    get() = when (this) {
        NewTabStart.Thread -> NewTabAnimation.Thread
        NewTabStart.Channel -> NewTabAnimation.Channel
        NewTabStart.Dm -> NewTabAnimation.Dm
    }

/** A channel's `#` on its tile, as home's channel rows wear it. */
@Composable
private fun ChannelGlyph(size: Dp, private: Boolean = false) {
    MarkTile(size = size) { ink ->
        if (private) Icon(Ionicon.LockClosedOutline, size * 0.5f, ink)
        else Text("#", style = happyTextStyle(fontSize = 15, lineHeight = 18, weight = FontWeight.SemiBold), color = ink, textAlign = TextAlign.Center)
    }
}

/**
 * One card, [NewTabSpec.card] high whatever it holds: its [animation] in
 * the mark's box, its one-line name
 * and two lines of [description] in the secondary colour, centred, on the
 * raised ground with a hairline edge; picked, the edge is the text colour.
 * Dimmed while it can't be used. The animation plays once as the page
 * shows and again on each tap; its size never depends on being picked.
 */
@Composable
private fun NewTabCard(
    label: String,
    description: String,
    animation: NewTabAnimation,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
    tag: String,
    modifier: Modifier = Modifier,
    role: Role = Role.Tab,
    /** Only measured, never shown: no picture to play. */
    still: Boolean = false,
) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(NewTabSpec.cardRadius)
    // Plays asked for: one as the page shows, one more per tap.
    var plays by rememberSaveable(animation) { mutableIntStateOf(1) }
    Column(
        modifier
            .testTag(tag)
            .heightIn(min = NewTabSpec.card)
            .fillMaxHeight()
            .clip(shape)
            .background(if (selected) colors.surfaceSelected else colors.surfaceHigh)
            .border(if (selected) 1.5.dp else 1.dp, if (selected) colors.text else colors.divider, shape)
            .selectable(selected = selected, enabled = enabled, role = role) {
                plays++
                onClick()
            }
            .alpha(if (enabled) 1f else NewTabSpec.DISABLED_ALPHA)
            .padding(horizontal = 6.dp, vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        if (still) Spacer(Modifier.size(NewTabSpec.cardMark)) else NewTabAnimated(animation, plays, NewTabSpec.cardMark)
        Spacer(Modifier.height(NewTabSpec.markToName))
        Text(label, style = NewTabSpec.name, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
        Spacer(Modifier.height(NewTabSpec.nameToDescription))
        Text(
            description, style = NewTabSpec.description, color = colors.textSecondary,
            minLines = 2, maxLines = 3, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center,
        )
    }
}

/**
 * A finder in the slot: its field ([NewTabSpec.field]), then its rows, part
 * of the page's one scroll. Empty, it is the new row and "Recent"; typed, the
 * rows whose name holds the words, led by "Create #name" where
 * [NewTabFinder.create] makes one of a name no row has exactly. A row picked
 * is what the In: or To: row holds, marked with a check.
 */
@Composable
private fun NewTabFinderView(finder: NewTabFinder, target: NewTabTarget?, onPick: (NewTabTarget) -> Unit, key: String) {
    val colors = HappyTheme.colors
    var query by rememberSaveable(key) { mutableStateOf("") }
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().height(NewTabSpec.field).clip(CircleShape).background(colors.input.background).padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Ionicon.SearchOutline, 16.dp, colors.textSecondary)
            Spacer(Modifier.width(8.dp))
            Box(Modifier.weight(1f)) {
                if (query.isEmpty()) {
                    Text(finder.placeholder, style = NewTabSpec.text, color = colors.input.placeholder, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                BasicTextField(
                    value = query,
                    onValueChange = { query = it },
                    singleLine = true,
                    textStyle = NewTabSpec.text.copy(color = colors.input.text),
                    cursorBrush = SolidColor(colors.text),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    modifier = Modifier.fillMaxWidth().testTag(NewTabTags.FIELD),
                )
            }
        }
        Spacer(Modifier.height(4.dp))
        val words = query.trim()
        val matches = remember(finder, words) {
            if (words.isEmpty()) emptyList() else finder.all.filter { it.title.contains(words.removePrefix("#"), ignoreCase = true) }
        }
        val made = remember(finder, words, matches) {
            if (words.isEmpty()) null
            else finder.create?.invoke(words)?.takeIf { new -> matches.none { it.title.equals(new.title, ignoreCase = true) } }
        }
        if (words.isEmpty()) {
            if (finder.newLabel != null && finder.onNew != null) {
                FinderRow(finder.newLabel, picked = false, tag = NewTabTags.NEW, onClick = finder.onNew) {
                    TileMark(Ionicon.Add, RowTile.Gray, NewTabSpec.rowMark)
                }
            }
            if (finder.recent.isNotEmpty()) {
                Text(
                    stringResource(R.string.pins_recent),
                    style = NewTabSpec.heading,
                    color = colors.textSecondary,
                    modifier = Modifier.fillMaxWidth().padding(start = 4.dp, top = 8.dp, bottom = 4.dp).semantics { heading() }.testTag(NewTabTags.RECENT),
                )
            }
            for (item in finder.recent) key(item.key) {
                FinderRow(item.title, picked = item.target == target, tag = NewTabTags.item(item.key), onClick = { onPick(item.target) }, mark = item.mark)
            }
        } else {
            if (made != null) {
                FinderRow(stringResource(R.string.new_tab_create_channel, (made as? NewTabTarget.NewChannel)?.name ?: made.title), picked = made == target, tag = NewTabTags.CREATE, onClick = { onPick(made) }) {
                    TileMark(Ionicon.Add, RowTile.Gray, NewTabSpec.rowMark)
                }
            }
            for (item in matches) key(item.key) {
                FinderRow(item.title, picked = item.target == target, tag = NewTabTags.item(item.key), onClick = { onPick(item.target) }, mark = item.mark)
            }
        }
    }
}

/** A finder's row: a 26 mark, its name on one line, a check once it is the one picked. */
@Composable
private fun FinderRow(title: String, picked: Boolean, tag: String, onClick: () -> Unit, mark: @Composable () -> Unit) {
    val colors = HappyTheme.colors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = NewTabSpec.row)
            .clip(RoundedCornerShape(10.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 4.dp)
            .testTag(tag),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(NewTabSpec.rowMark), contentAlignment = Alignment.Center) { mark() }
        Spacer(Modifier.width(10.dp))
        Text(title, style = NewTabSpec.text, color = colors.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        if (picked) Icon(Ionicon.Checkmark, 18.dp, colors.text)
    }
}

/** A finder row's mark for a channel or a group of people. */
@Composable
internal fun NewTabChannelMark(private: Boolean) = ChannelGlyph(NewTabSpec.rowMark, private)

/**
 * The In: (Channel) or To: (DM) row over the composer, [NewTabSpec.target]
 * high; with Thread picked the same room stays, empty, so the composer
 * never moves. It says where the message goes, or asks for one, or why
 * the last send didn't go; its button sends the composer's words there:
 * "Create & send" for a channel made as it goes, "Send" otherwise.
 */
@Composable
fun NewTabTargetRow(shown: NewTabShown, onSend: () -> Unit, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    Box(modifier.fillMaxWidth().height(NewTabSpec.target)) {
        if (!shown.sendsElsewhere) return@Box
        Row(
            Modifier
                .align(Alignment.Center)
                .contentMaxWidth(LocalWindowLayout.current)
                .padding(horizontal = ConversationComposerSpec.inset + 4.dp)
                .testTag(NewTabTags.TARGET),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                stringResource(if (shown.start == NewTabStart.Channel) R.string.new_tab_in else R.string.new_tab_to),
                style = NewTabSpec.text.copy(fontWeight = FontWeight.SemiBold),
                color = colors.textSecondary,
            )
            Spacer(Modifier.width(8.dp))
            val notice = shown.notice
            val target = shown.target
            Text(
                when {
                    notice != null -> notice
                    target != null -> target.title
                    shown.start == NewTabStart.Channel -> stringResource(R.string.new_tab_pick_channel)
                    else -> stringResource(R.string.new_tab_pick_person)
                },
                style = NewTabSpec.text,
                color = when {
                    notice != null -> colors.textDestructive
                    target != null -> colors.text
                    else -> colors.textSecondary
                },
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(8.dp))
            val enabled = target != null && !shown.sending
            Box(
                Modifier
                    .heightIn(min = 32.dp)
                    .clip(CircleShape)
                    .background(if (enabled) colors.text else colors.textSecondary.copy(alpha = 0.45f))
                    .clickable(enabled = enabled, role = Role.Button, onClick = onSend)
                    .padding(horizontal = 14.dp)
                    .testTag(NewTabTags.TARGET_SEND),
                contentAlignment = Alignment.Center,
            ) {
                // The spinner stands over the words, which keep the button's width.
                Text(
                    stringResource(if (target is NewTabTarget.NewChannel) R.string.new_tab_create_and_send else R.string.messaging_send),
                    style = NewTabSpec.name,
                    color = colors.surface,
                    modifier = if (shown.sending) Modifier.alpha(0f) else Modifier,
                )
                if (shown.sending) CircularProgressIndicator(Modifier.size(14.dp), color = colors.surface, strokeWidth = 2.dp)
            }
        }
    }
}
