package com.slopus.happy.ui.conversation

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.rememberScrollableState
import androidx.compose.foundation.gestures.scrollable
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
import androidx.compose.foundation.layout.imeNestedScroll
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.draw.drawWithContent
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
     * The slot's least height, whichever is picked: Go to's two rows of cards. A larger font makes
     * those taller, and the slot with them ([NewTabRoom] measures them); a finder's list scrolls inside it.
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
    /** How far the cards' edges soften where more scrolls past them. */
    val scrollFade = 24.dp
    /** The least of a finder Start leaves showing under it before it gives way: its field and a row. */
    val scrollLeast = 96.dp
    /** The least of Go to's cards Start leaves showing under it before it scrolls too. */
    val scrollPeek = 48.dp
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
 * Channel · DM, one picked) and group 2's slot, as tall as Go to's two rows
 * whichever is picked (Go to's six under Thread, a channel's finder under
 * Channel, a person's under DM). Without Happy Messaging Channel and DM are
 * dimmed and can't be picked. Picking changes nothing's size or place, and
 * nothing animates; it puts the cards back at the top of their scroll.
 *
 * The keyboard is read each frame where things are placed and drawn, so the
 * room follows it frame by frame, a swipe's finger too. While it all fits
 * the page is centred, or rests 12 over the In: row; the block over the
 * cards fades over the last [NewTabSpec.fade] of the keyboard's travel
 * before it would reach the header. Start and the slot are never hidden:
 * short of room they scroll, natively, between the header and the In: row,
 * Start held at the top while it leaves the slot some room, the slot going
 * under it with a soft fade at whichever edge has more ([NewTabScroll]).
 * While a finder's field has the keyboard, the field stays and its list
 * scrolls, Start giving way first. A drag over the cards scrolls them first
 * and takes the keyboard down only from the top ([imeNestedScroll]).
 * [visible] false fades it out over 0.2 s, as new work's block does.
 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
fun NewTabRoom(
    shown: NewTabShown,
    keyboard: KeyboardLift,
    modifier: Modifier = Modifier,
    visible: Boolean = true,
    aboveFillsBlock: Boolean = true,
    headerBottom: () -> Int = { 0 },
    above: @Composable () -> Unit,
) {
    val reduceMotion = com.slopus.happy.ui.components.rememberReduceMotion()
    // Where this room starts in the window, so the header's measured foot can be told in its own terms.
    var rootTop by remember { mutableIntStateOf(0) }
    // The header's foot in this room, measured, not assumed: nothing above it is ever drawn.
    val ceiling = { height: Int -> (headerBottom() - rootTop).coerceIn(0, height) }
    val alpha by androidx.compose.animation.core.animateFloatAsState(
        if (visible) 1f else 0f,
        if (reduceMotion) androidx.compose.animation.core.snap() else androidx.compose.animation.core.tween(
            com.slopus.happy.ui.chat.NewWorkSpec.FADE_MILLIS, easing = androidx.compose.animation.core.FastOutSlowInEasing,
        ),
        label = "new tab",
    )
    if (!visible && alpha == 0f) return
    var finderFocused by remember { mutableStateOf(false) }
    // The block's opacity this frame, written as it is placed: what a touch on it asks.
    val blockFaded = remember { FloatArray(1) { 1f } }
    // Whether the block is gone, told back so TalkBack and tests don't find it either (a frame later, and only as it changes).
    var blockGone by remember { mutableStateOf(false) }
    // A new pick starts at the top, at once.
    val scroll = remember(shown.start) { NewTabScroll() }
    val start = remember { NewTabClip() }
    val slot = remember { NewTabClip() }
    val keepsFinder = finderFocused && shown.sendsElsewhere
    // With Channel or DM picked the block over the cards keeps its room unseen, so switching moves nothing.
    val blockShown = !shown.sendsElsewhere
    val edge = with(androidx.compose.ui.platform.LocalDensity.current) { NewTabSpec.scrollFade.toPx() }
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
            { Box(Modifier.clipped(start, edge)) { NewTabStartRow(shown) } },
            { Box(Modifier.clipped(slot, edge)) { NewTabSlot(shown, onFinderFocus = { finderFocused = it }) } },
            // Go to's cards, only measured: the slot is as tall as they are whichever is picked.
            { Box(Modifier.clearAndSetSemantics {}) { NewTabGoToGrid(shown.goTo, still = true) } },
        ),
        modifier = modifier.fillMaxSize().clipToBounds()
            .onGloballyPositioned { rootTop = it.positionInRoot().y.roundToInt() }
            .drawWithContent { clipRect(top = ceiling(size.height.toInt()).toFloat()) { this@drawWithContent.drawContent() } }
            // The cards scroll first; what is left of a drag takes the keyboard down with the finger (Android 11+).
            // Only down: a drag up over the cards never brings it.
            .imeNestedScroll()
            .nestedScroll(remember(keyboard) { NewTabKeepsKeyboardDown(keyboard) })
            .scrollable(scroll.state, Orientation.Vertical, reverseDirection = true)
            .testTag(NewTabTags.PANEL),
    ) { (aboveM, startM, slotM, gridM), constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        val cardsWidth = com.slopus.happy.ui.chat.NewWorkSpec.blockWidth(width.toDp()).roundToPx()
        val margin = com.slopus.happy.ui.chat.NewWorkSpec.margin.roundToPx()
        val toCards = NewTabSpec.blockToCards.roundToPx()
        val gap = NewTabSpec.groupGap.roundToPx()
        val fade = NewTabSpec.fade.roundToPx().toFloat()
        val least = NewTabSpec.scrollLeast.roundToPx()
        val peek = NewTabSpec.scrollPeek.roundToPx()
        val slotFull = maxOf(NewTabSpec.slot.roundToPx(), gridM.single().measure(Constraints.fixedWidth(cardsWidth)).height)
        val block = aboveM.single().measure(if (aboveFillsBlock) Constraints.fixedWidth(cardsWidth) else Constraints(maxWidth = width))
        val startP = startM.single().measure(Constraints.fixedWidth(cardsWidth))
        // A finder keeping the keyboard gives up its list's foot to the room the keyboard leaves, frame by frame,
        // under Start while Start leaves it a field and a row, else all of it.
        val slotHeight = if (!keepsFinder) slotFull else {
            val view = height - keyboard.lift - margin - ceiling(height)
            val under = view - startP.height - gap
            (if (under >= least) under else view).coerceIn(0, slotFull)
        }
        val slotP = slotM.single().measure(Constraints.fixed(cardsWidth, slotHeight))
        layout(width, height) {
            // The composer's top this frame: the keyboard on its way draws it higher than it was laid out.
            val room = height - keyboard.lift
            val foot = room - margin
            val top = ceiling(height)
            val cards = startP.height + gap + slotP.height
            val whole = block.height + toCards + cards
            val blockAlpha = NewTabSpec.shown(foot - top - margin - whole, height - margin - top - margin - whole, fade)
            val left = (width - cardsWidth) / 2
            blockFaded[0] = blockAlpha
            val bottom = minOf((top + room + whole) / 2, foot)
            block.placeWithLayer((width - block.width) / 2, bottom - cards - toCards - block.height) {
                this.alpha = alpha * blockAlpha
                if (!reduceMotion) {
                    val scale = NewTabSpec.FADED_SCALE + (1f - NewTabSpec.FADED_SCALE) * blockAlpha
                    scaleX = scale
                    scaleY = scale
                }
            }
            val viewTop = top
            val startY: Int
            val slotY: Int
            if (cards <= foot - top - margin) {
                // It all fits: centred, or 12 over the In: row, and nothing scrolls.
                scroll.max = 0f
                startY = bottom - cards
                slotY = bottom - slotP.height
                start.set((viewTop - startY).toFloat(), Float.MAX_VALUE, 0f, 0f)
                slot.set((viewTop - slotY).toFloat(), Float.MAX_VALUE, 0f, 0f)
            } else if (startP.height + gap + (if (keepsFinder) least else peek) <= foot - viewTop) {
                // Start held at the top; the slot scrolls under it.
                val under = viewTop + startP.height + gap
                scroll.max = (slotP.height - (foot - under)).coerceAtLeast(0).toFloat()
                val by = scroll.offset()
                startY = viewTop
                slotY = under - by.roundToInt()
                start.set((viewTop - startY).toFloat(), Float.MAX_VALUE, 0f, 0f)
                slot.set((under - slotY).toFloat(), (foot - slotY).toFloat(), by, scroll.max - by)
            } else if (keepsFinder) {
                // The finder alone, its field at the top: Start waits above it, out of the room.
                scroll.max = 0f
                slotY = viewTop
                startY = viewTop - gap - startP.height
                start.set((viewTop - startY).toFloat(), (viewTop - startY).toFloat(), 0f, 0f)
                slot.set(0f, (foot - slotY).toFloat(), 0f, 0f)
            } else {
                // Not even Start and a little of the slot: both scroll.
                scroll.max = (cards - (foot - viewTop)).coerceAtLeast(0).toFloat()
                val by = scroll.offset()
                startY = viewTop - by.roundToInt()
                slotY = startY + startP.height + gap
                start.set((viewTop - startY).toFloat(), (foot - startY).toFloat(), by, scroll.max - by)
                slot.set((viewTop - slotY).toFloat(), (foot - slotY).toFloat(), by - startP.height - gap, scroll.max - by)
            }
            // The slot goes under Start: placed first, so Start is drawn and touched over it.
            slotP.placeWithLayer(left, slotY) { this.alpha = alpha }
            startP.placeWithLayer(left, startY) { this.alpha = alpha }
            val gone = blockAlpha < NewTabSpec.GONE_ALPHA
            if (gone != blockGone) blockGone = gone
        }
    }
}

/** What is left of a drag or fling up over the cards with the keyboard down goes nowhere, so it never brings the keyboard. */
private class NewTabKeepsKeyboardDown(private val keyboard: KeyboardLift) : androidx.compose.ui.input.nestedscroll.NestedScrollConnection {
    override fun onPostScroll(consumed: androidx.compose.ui.geometry.Offset, available: androidx.compose.ui.geometry.Offset, source: androidx.compose.ui.input.nestedscroll.NestedScrollSource) =
        if (keyboard.now == 0 && available.y < 0f) available else androidx.compose.ui.geometry.Offset.Zero

    override suspend fun onPostFling(consumed: androidx.compose.ui.unit.Velocity, available: androidx.compose.ui.unit.Velocity) =
        if (keyboard.now == 0 && available.y < 0f) available else androidx.compose.ui.unit.Velocity.Zero
}

/**
 * The cards' scroll: how far, and how far it may go, which is told as each
 * frame places them (the room follows the keyboard). Read as they are placed.
 */
@androidx.compose.runtime.Stable
class NewTabScroll {
    private var by by androidx.compose.runtime.mutableFloatStateOf(0f)
    var max = 0f

    /** How far, within what it may go now: the keyboard going gives room back from the bottom. */
    fun offset(): Float = by.coerceIn(0f, max)

    val state = androidx.compose.foundation.gestures.ScrollableState { delta ->
        val was = offset()
        val now = (was + delta).coerceIn(0f, max)
        by = now
        now - was
    }
}

/**
 * Where a part of the cards is seen, in its own terms: from [top] to [bottom],
 * soft over [NewTabSpec.scrollFade] at an edge with more past it ([above],
 * [below]: how much). Written as it is placed, read as it draws and is touched.
 */
@androidx.compose.runtime.Stable
class NewTabClip {
    var top by androidx.compose.runtime.mutableFloatStateOf(Float.MIN_VALUE)
    var bottom by androidx.compose.runtime.mutableFloatStateOf(Float.MAX_VALUE)
    var above by androidx.compose.runtime.mutableFloatStateOf(0f)
    var below by androidx.compose.runtime.mutableFloatStateOf(0f)

    fun set(top: Float, bottom: Float, above: Float, below: Float) {
        this.top = top
        this.bottom = bottom
        this.above = above
        this.below = below
    }
}

/** Drawn and touched only where [clip] says, its edges soft over [edge] where more scrolls past them. */
private fun Modifier.clipped(clip: NewTabClip, edge: Float): Modifier = this
    .pointerInput(clip) {
        awaitPointerEventScope {
            while (true) awaitPointerEvent(PointerEventPass.Initial).changes.forEach {
                if (it.position.y < clip.top || it.position.y > clip.bottom) press(it)
            }
        }
    }
    .graphicsLayer { compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.Offscreen }
    .drawWithContent {
        val top = clip.top.coerceAtLeast(0f)
        val bottom = clip.bottom.coerceAtMost(size.height)
        if (bottom <= top) return@drawWithContent
        clipRect(top = top, bottom = bottom) {
            this@drawWithContent.drawContent()
            val fadeTop = minOf(edge, clip.above.coerceAtLeast(0f))
            if (fadeTop > 0f) drawRect(
                androidx.compose.ui.graphics.Brush.verticalGradient(listOf(androidx.compose.ui.graphics.Color.Transparent, androidx.compose.ui.graphics.Color.Black), startY = top, endY = top + fadeTop),
                topLeft = androidx.compose.ui.geometry.Offset(0f, top), size = androidx.compose.ui.geometry.Size(size.width, fadeTop),
                blendMode = androidx.compose.ui.graphics.BlendMode.DstIn,
            )
            val fadeBottom = minOf(edge, clip.below.coerceAtLeast(0f))
            if (fadeBottom > 0f) drawRect(
                androidx.compose.ui.graphics.Brush.verticalGradient(listOf(androidx.compose.ui.graphics.Color.Black, androidx.compose.ui.graphics.Color.Transparent), startY = bottom - fadeBottom, endY = bottom),
                topLeft = androidx.compose.ui.geometry.Offset(0f, bottom - fadeBottom), size = androidx.compose.ui.geometry.Size(size.width, fadeBottom),
                blendMode = androidx.compose.ui.graphics.BlendMode.DstIn,
            )
        }
    }

/** Start's three cards in one row: Thread, Channel, DM, the one picked lit. */
@Composable
fun NewTabStartRow(shown: NewTabShown, modifier: Modifier = Modifier) {
    // As tall as the tallest card: a larger font gives a description a third line on all three alike.
    Row(modifier.fillMaxWidth().height(IntrinsicSize.Min).testTag(NewTabTags.START), horizontalArrangement = Arrangement.spacedBy(NewTabSpec.cardGap)) {
        for (start in NewTabStart.entries) {
            val enabled = start == NewTabStart.Thread || shown.messaging
            NewTabCard(
                label = stringResource(start.label),
                description = stringResource(start.description),
                animation = start.animation,
                selected = shown.start == start,
                enabled = enabled,
                onClick = { shown.onStart(start) },
                tag = NewTabTags.start(start),
                modifier = Modifier.weight(1f),
            )
        }
    }
}

/** Group 2's slot, filling what it is given: Go to's cards, or a finder whose list scrolls inside it. */
@Composable
fun NewTabSlot(shown: NewTabShown, modifier: Modifier = Modifier, onFinderFocus: (Boolean) -> Unit = {}) {
    Box(modifier.fillMaxSize().testTag(NewTabTags.SLOT)) {
        when (shown.start) {
            NewTabStart.Thread -> NewTabGoToGrid(shown.goTo)
            NewTabStart.Channel -> NewTabFinderView(shown.channels, shown.target, shown.onTarget, key = "channel", onFocus = onFinderFocus)
            NewTabStart.Dm -> NewTabFinderView(shown.dms, shown.target, shown.onTarget, key = "dm", onFocus = onFinderFocus)
        }
    }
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
 * A finder filling the slot: its field ([NewTabSpec.field]), then a list
 * that scrolls inside the slot. Empty, it is the new row and "Recent";
 * typed, the rows whose name holds the words, led by "Create #name" where
 * [NewTabFinder.create] makes one of a name no row has exactly. A row
 * picked is what the In: or To: row holds, marked with a check.
 */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun NewTabFinderView(finder: NewTabFinder, target: NewTabTarget?, onPick: (NewTabTarget) -> Unit, key: String, onFocus: (Boolean) -> Unit) {
    val colors = HappyTheme.colors
    val focus by androidx.compose.runtime.rememberUpdatedState(onFocus)
    androidx.compose.runtime.DisposableEffect(key) { onDispose { focus(false) } }
    var query by rememberSaveable(key) { mutableStateOf("") }
    var focused by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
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
                    modifier = Modifier.fillMaxWidth().onFocusChanged {
                        focused = it.isFocused
                        onFocus(it.isFocused)
                    }.testTag(NewTabTags.FIELD),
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
        // Dragged down from its top, the list takes the keyboard down with the finger (Android 11+).
        // Only while its field has the keyboard: dragged up, it never brings one.
        LazyColumn(Modifier.fillMaxWidth().weight(1f).then(if (focused) Modifier.imeNestedScroll() else Modifier)) {
            if (words.isEmpty()) {
                if (finder.newLabel != null && finder.onNew != null) item(key = "new") {
                    FinderRow(finder.newLabel, picked = false, tag = NewTabTags.NEW, onClick = finder.onNew) {
                        TileMark(Ionicon.Add, RowTile.Gray, NewTabSpec.rowMark)
                    }
                }
                if (finder.recent.isNotEmpty()) item(key = "recent") {
                    Text(
                        stringResource(R.string.pins_recent),
                        style = NewTabSpec.heading,
                        color = colors.textSecondary,
                        modifier = Modifier.fillMaxWidth().padding(start = 4.dp, top = 8.dp, bottom = 4.dp).semantics { heading() }.testTag(NewTabTags.RECENT),
                    )
                }
                items(finder.recent, key = { it.key }) { item ->
                    FinderRow(item.title, picked = item.target == target, tag = NewTabTags.item(item.key), onClick = { onPick(item.target) }, mark = item.mark)
                }
            } else {
                if (made != null) item(key = "create") {
                    FinderRow(stringResource(R.string.new_tab_create_channel, (made as? NewTabTarget.NewChannel)?.name ?: made.title), picked = made == target, tag = NewTabTags.CREATE, onClick = { onPick(made) }) {
                        TileMark(Ionicon.Add, RowTile.Gray, NewTabSpec.rowMark)
                    }
                }
                items(matches, key = { it.key }) { item ->
                    FinderRow(item.title, picked = item.target == target, tag = NewTabTags.item(item.key), onClick = { onPick(item.target) }, mark = item.mark)
                }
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
