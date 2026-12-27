package com.slopus.happy.ui.chat

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.MutableIntState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.error
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.conversation.NewWork
import com.slopus.happy.conversation.WorkChoice
import com.slopus.happy.conversation.WorkKind
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.StateAnimation
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.components.segmentThumb
import com.slopus.happy.ui.home.BotKindSpec
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle

object NewWorkTags {
    const val PANEL = "newWork"
    const val KIND = "newWork.kind"
    fun kind(kind: WorkKind) = "newWork.kind.${kind.name}"
    const val NAME = "newWork.name"
    /** The name's capsule. */
    const val NAME_FIELD = "newWork.nameField"
    const val NOTE = "newWork.note"
    const val MACHINE = "newWork.machine"
    const val MACHINE_STATUS = "newWork.machineStatus"
    const val FOLDER = "newWork.folder"
    const val HARNESS = "newWork.harness"
    /** The kind's picture over the block. */
    fun art(art: StateArt) = "newWork.art.${art.name}"
}

/** happy-ios NewWorkLayout's metrics and NewWorkPanel's type. */
object NewWorkSpec {
    val side = 24.dp
    val maxWidth = 320.dp
    val kindWidth = 220.dp
    val kindToRows = 16.dp
    val rowHeight = 44.dp
    val rowGap = 8.dp
    val rowsToNote = 10.dp
    /** A kind no computer makes yet. */
    const val DISABLED_ALPHA = 0.4f
    /** The least room kept over and under the block; with less it doesn't show. */
    val margin = 12.dp
    /** The name's and the rows' text, in from the capsule's ends. */
    val rowInset = 16.dp
    val rowIcon = 16.dp
    val rowIconGap = 8.dp
    /** Between a row's label column and its pick. */
    val columnGap = 16.dp
    const val FADE_MILLIS = 200
    val field = happyTextStyle(fontSize = 16)
    val note = happyTextStyle(fontSize = 13, lineHeight = 18)
    /**
     * The kind's picture over the block, an empty state's 128
     * ([StateAnimation]'s), 16 over the kind. Short of room it shrinks, down
     * to [artLeast], and then goes ([newWorkPlaces]).
     */
    val art = 128.dp
    val artLeast = 48.dp
    val artToKind = 16.dp

    /** The block's width in a room [width] wide: 24 in from either side, at most 320. */
    fun blockWidth(width: Dp): Dp = minOf(maxWidth, width - side * 2).coerceAtLeast(0.dp)

    /** A Happy account's block ([NewWorkGivingWay]), snugger (Kirill): at most 256. */
    val givingWayMaxWidth = 256.dp
    fun givingWayWidth(width: Dp): Dp = minOf(givingWayMaxWidth, width - side * 2).coerceAtLeast(0.dp)
    /** Its picture, 0.6 of [art] (Kirill). */
    val givingWayArt = 77.dp
}

/** Room kept for what another kind shows: laid out, but neither drawn nor read out. */
fun Modifier.reserved(): Modifier = alpha(0f).clearAndSetSemantics {}

/** The picture new work of this kind stands under: the robot for a bot, the magic wand for a task. */
val WorkKind.art: StateArt
    get() = when (this) {
        WorkKind.Bot -> StateArt.Ready
        WorkKind.Task -> StateArt.Action
    }

/** The picture this new work stands under: its kind's, or the hear-no-evil monkey for a private task. */
val WorkChoice.art: StateArt
    get() = if (privacy.private) StateArt.Private else kind.art

/**
 * [art] as new work wears it: still, at rest, as its kind is picked, and
 * played once only when tapped. The other kind's picture stays loaded under
 * it, unseen and out of reach, so switching shows the next at once rather
 * than a blank frame while it is read.
 */
@Composable
fun NewWorkArt(art: StateArt, modifier: Modifier = Modifier, size: Dp = NewWorkSpec.art) {
    Box(modifier) {
        for (each in listOf(StateArt.Action, StateArt.Ready).sortedBy { it == art }) {
            // The one shown is drawn last, over the other, and takes the taps.
            val shown = each == art
            key(each) {
                Box(if (shown) Modifier.testTag(NewWorkTags.art(each)) else Modifier.reserved()) {
                    NewWorkPicture(each, size, autoplay = false)
                }
            }
        }
        // Made private: the monkey in the wand's place, played once each time Private turns on.
        if (art == StateArt.Private) {
            key(StateArt.Private) {
                Box(Modifier.testTag(NewWorkTags.art(StateArt.Private))) {
                    NewWorkPicture(StateArt.Private, size, autoplay = true)
                }
            }
        }
    }
}

/** [art] as [StateAnimation] has it, from its rendered WebP ([com.slopus.happy.ui.components.AnimatedArtImage]). */
@Composable
private fun NewWorkPicture(art: StateArt, size: Dp, autoplay: Boolean) {
    var requested by androidx.compose.runtime.saveable.rememberSaveable(art) { androidx.compose.runtime.mutableIntStateOf(if (autoplay) 1 else 0) }
    com.slopus.happy.ui.components.AnimatedArtImage(art.raw, requested, { requested = it + 1 }, size = size, restsOnFirstFrame = art.restsOnFirstFrame)
}

/**
 * [art] at the foot of the room this fills, [NewWorkSpec.artToKind] over
 * what follows, always at [NewWorkSpec.art]: short of room it runs up out
 * of it rather than shrink.
 */
@Composable
fun NewWorkArtAbove(art: StateArt, modifier: Modifier = Modifier) {
    Layout({ NewWorkArt(art) }, modifier.fillMaxWidth()) { measurables, constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        val side = NewWorkSpec.art.roundToPx()
        val picture = measurables.single().measure(Constraints.fixed(side, side))
        layout(width, height) {
            picture.place((width - picture.width) / 2, height - NewWorkSpec.artToKind.roundToPx() - picture.height)
        }
    }
}

/**
 * How far down new work's block draws, in px, where it only keeps room under
 * that; 0 where all of it is drawn. What is only kept is given up first.
 */
private val LocalDrawnHeight = compositionLocalOf<MutableIntState?> { null }

/** Says this is all new work's block draws ([LocalDrawnHeight]), for as long as [drawn] and here. */
@Composable
private fun Modifier.allThatIsDrawn(drawn: Boolean): Modifier {
    val height = LocalDrawnHeight.current
    if (!drawn || height == null) return this
    DisposableEffect(height) { onDispose { height.intValue = 0 } }
    return layout { measurable, constraints ->
        val placeable = measurable.measure(constraints)
        height.intValue = placeable.height
        layout(placeable.width, placeable.height) { placeable.place(0, 0) }
    }
}

/** Where new work's picture and block stand ([newWorkPlaces]), in px; [art] is 0 where the picture has gone. */
@Immutable
data class NewWorkPlaces(val art: Int, val artTop: Int, val blockTop: Int, val blockShown: Boolean)

/**
 * New work in a room [height] px high: its block, [block] high of which
 * [drawn] is drawn and the rest only kept for what another choice shows,
 * under a picture [art] high at most (0: none).
 *
 * With room for all of it and [margin] over and under, it is centred. Short
 * of that, nothing runs under the bar or the composer: the room kept empty
 * is given up first, then the picture shrinks, and under [least] it goes, so
 * the words stay whole for as long as they can, [margin] over the composer.
 * A room too low even for a [row] shows none of it. Each step starts where
 * the last ended, so nothing jumps as the keyboard comes but the picture
 * going.
 */
fun newWorkPlaces(height: Int, block: Int, drawn: Int, art: Int, gap: Int, margin: Int, least: Int, row: Int): NewWorkPlaces {
    val whole = (if (art > 0) art + gap else 0) + block
    if (height >= whole + 2 * margin) {
        val top = (height - whole) / 2
        return NewWorkPlaces(art, top, top + whole - block, true)
    }
    val side = minOf(art, height - 2 * margin - gap - drawn)
    if (art > 0 && side >= least) return NewWorkPlaces(side, margin, margin + side + gap, true)
    return NewWorkPlaces(0, 0, (height - margin - drawn).coerceAtLeast(0), blockShown = height - margin >= row)
}

/**
 * New work's block, centred in the room between the bar and the composer
 * that this fills: [NewWorkSpec.blockWidth] wide, with at least 12 left over
 * and under it, under the kind's [art]. The composer rides the keyboard and
 * the room ends at it, so the block moves with it, in the same frame. Short
 * of room it never runs under the bar or the composer: the picture gives way
 * before the words do ([newWorkPlaces]), and words the room still can't hold
 * are cut at their end, so the first row (a private thread's timer) stays in
 * reach. Going ([shown] false) it fades out over 0.2 s, ease-out, and is gone.
 */
@Composable
fun NewWorkRoom(shown: Boolean, modifier: Modifier = Modifier, art: StateArt? = null, content: @Composable () -> Unit) {
    val reduceMotion = rememberReduceMotion()
    val alpha by animateFloatAsState(
        if (shown) 1f else 0f,
        if (reduceMotion) snap() else tween(NewWorkSpec.FADE_MILLIS, easing = FastOutSlowInEasing),
        label = "new work",
    )
    if (!shown && alpha == 0f) return
    val drawnHeight = remember { mutableIntStateOf(0) }
    Layout({
        Box { CompositionLocalProvider(LocalDrawnHeight provides drawnHeight, content) }
        if (art != null) NewWorkArt(art)
    }, modifier.fillMaxSize()) { measurables, constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        val blockWidth = NewWorkSpec.blockWidth(width.toDp()).roundToPx()
        val margin = NewWorkSpec.margin.roundToPx()
        val row = NewWorkSpec.rowHeight.roundToPx()
        val block = measurables[0].measure(Constraints(minWidth = blockWidth, maxWidth = blockWidth, maxHeight = (height - margin).coerceAtLeast(row)))
        val drawn = drawnHeight.intValue.let { if (it == 0) block.height else minOf(it, block.height) }
        val places = newWorkPlaces(
            height, block.height, drawn,
            art = if (measurables.size > 1) NewWorkSpec.art.roundToPx() else 0,
            gap = NewWorkSpec.artToKind.roundToPx(), margin = margin, least = NewWorkSpec.artLeast.roundToPx(), row = row,
        )
        // Measured even when it has gone: it is loaded for when the keyboard goes again.
        val picture = if (measurables.size > 1) measurables[1].measure(Constraints.fixed(places.art, places.art)) else null
        layout(width, height) {
            if (places.art > 0) picture?.placeWithLayer((width - picture.width) / 2, places.artTop) { this.alpha = alpha }
            if (places.blockShown) block.placeWithLayer((width - blockWidth) / 2, places.blockTop) { this.alpha = alpha }
        }
    }
}

/**
 * Happy Agent's new work (happy-ios NewWorkPanel `.work`): Task or Bot, a
 * segmented control 220 wide (Home's Session | Bot look: 32 high, 2 in,
 * radius 9; the picked segment surfaceHighest, radius 7; 13 semibold). A
 * task asks nothing more: it goes with a blank name, and 16 under the
 * kind says what a task is (13/18 secondary, centred, wrapping). A bot
 * asks, 16 under it, its name, a 44 capsule on the input ground with its
 * 16 text centred, "Name (optional)" until typed, and 10 under that says
 * what a bot is, alike. A task keeps a bot's room, so switching moves nothing.
 * Every change goes to [onChange] as it is made, a kind change with a tick.
 * Return in the name goes on to the composer ([onReturn]). Fixed once its
 * first message is in. Where people make no bots ([NewWork.bots], Happy
 * Cloud) there is no choice: only a task's note.
 */
@Composable
fun NewWorkChoicePanel(work: NewWork, onChange: (WorkChoice) -> Unit, onReturn: () -> Unit) {
    val colors = HappyTheme.colors
    val enabled = !work.locked
    // Typed here and handed on, so the field never waits on the chat to echo it.
    var name by rememberSaveable { mutableStateOf(work.choice.name) }
    if (!work.bots) {
        // Nothing to choose: a task, said as its note, or made private, said so with its timer.
        Column(Modifier.fillMaxWidth().testTag(NewWorkTags.PANEL), horizontalAlignment = Alignment.CenterHorizontally) {
            TaskNote(work, onChange)
        }
        return
    }
    Column(Modifier.fillMaxWidth().testTag(NewWorkTags.PANEL), horizontalAlignment = Alignment.CenterHorizontally) {
        NewWorkSegments(
            labels = listOf(stringResource(R.string.new_work_task), stringResource(R.string.new_work_bot)),
            selected = if (work.choice.kind == WorkKind.Bot) 1 else 0,
            enabled = enabled,
            tag = { NewWorkTags.kind(if (it == 1) WorkKind.Bot else WorkKind.Task) },
            // A task is never named here: it goes as a blank name does.
            onPick = { onChange(if (it == 1) WorkChoice(WorkKind.Bot, name) else WorkChoice(WorkKind.Task, "")) },
        )
        // A task asks no name, but keeps a bot's room, so Task | Bot moves nothing.
        val bot = work.choice.kind == WorkKind.Bot
        Spacer(Modifier.height(NewWorkSpec.kindToRows))
        val note: @Composable (Int, Modifier) -> Unit = { text, modifier ->
            Text(
                stringResource(text),
                style = NewWorkSpec.note,
                color = colors.textSecondary,
                textAlign = TextAlign.Center,
                overflow = TextOverflow.Ellipsis,
                modifier = modifier.fillMaxWidth(),
            )
        }
        if (bot) {
            NewWorkNameField(
                value = name,
                onValueChange = {
                    name = it
                    onChange(WorkChoice(work.choice.kind, it))
                },
                placeholder = stringResource(R.string.new_work_name),
                enabled = enabled,
                onReturn = onReturn,
                capitalization = KeyboardCapitalization.Sentences,
            )
            Spacer(Modifier.height(NewWorkSpec.rowsToNote))
            note(R.string.new_work_bot_note, Modifier.testTag(NewWorkTags.NOTE))
        } else {
            // A task's note stands in the name's place, over a bot's room.
            Box {
                Column(Modifier.reserved()) {
                    Spacer(Modifier.height(NewWorkSpec.rowHeight + NewWorkSpec.rowsToNote))
                    note(R.string.new_work_bot_note, Modifier)
                }
                TaskNote(work, onChange)
            }
        }
    }
}

/**
 * What a task is (13/18 secondary, centred), or, made private, its
 * self-destruct timer in the name's place ([NewWorkMenuRow], its timers a
 * menu) over "Create a private thread" (15 semibold) and what that means:
 * the private room is kept either way, so Private moves nothing.
 */
@Composable
private fun TaskNote(work: NewWork, onChange: (WorkChoice) -> Unit) {
    val colors = HappyTheme.colors
    val secret = work.choice.privacy.private
    val privateWords: @Composable (Modifier) -> Unit = { modifier ->
        Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                stringResource(R.string.private_task_title),
                style = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.SemiBold),
                color = colors.text,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(4.dp))
            Text(stringResource(R.string.private_task_lede), style = NewWorkSpec.note, color = colors.textSecondary, textAlign = TextAlign.Center, overflow = TextOverflow.Ellipsis)
        }
    }
    Box(Modifier.fillMaxWidth()) {
        if (work.privateTasks) {
            Column(Modifier.reserved()) {
                Spacer(Modifier.height(NewWorkSpec.rowHeight + NewWorkSpec.rowsToNote))
                privateWords(Modifier)
            }
        }
        if (!secret) {
            Text(
                stringResource(R.string.new_work_task_note),
                style = NewWorkSpec.note,
                color = colors.textSecondary,
                textAlign = TextAlign.Center,
                overflow = TextOverflow.Ellipsis,
                // The private room under it is given up where there is no room to spare. Beside Task | Bot it is kept: that
                // control is in the block, and must not move under the finger.
                modifier = Modifier.fillMaxWidth().allThatIsDrawn(!work.bots).testTag(NewWorkTags.NOTE),
            )
        } else {
            var menu by rememberSaveable { mutableStateOf(false) }
            val timer = com.slopus.happy.ui.conversation.SelfDestructTimer.of(work.choice.selfDestructAfterMs)
            Column(Modifier.fillMaxWidth()) {
                NewWorkMenuRow(
                    icon = Ionicon.TimerOutline,
                    title = stringResource(timer.label),
                    enabled = !work.locked,
                    onClick = { menu = true },
                    labelWidth = NewWorkSpec.rowIcon + NewWorkSpec.rowIconGap + 112.dp,
                    label = stringResource(R.string.private_task_self_destruct),
                    modifier = Modifier.testTag(com.slopus.happy.ui.conversation.PrivateTaskTags.TIMER),
                ) {
                    com.slopus.happy.ui.components.HappyDropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        com.slopus.happy.ui.conversation.SelfDestructTimer.entries.forEach { each ->
                            com.slopus.happy.ui.components.HappyMenuItem(stringResource(each.label), onClick = {
                                menu = false
                                onChange(work.choice.copy(selfDestructAfterMs = each.afterMs))
                            })
                        }
                    }
                }
                Spacer(Modifier.height(NewWorkSpec.rowsToNote))
                privateWords(Modifier.testTag(com.slopus.happy.ui.conversation.PrivateTaskTags.NOTE))
            }
        }
    }
}

/**
 * One of a Happy account's rows (happy-ios NewWorkMenuRow): a 44 capsule on
 * the input ground, 16 in, opening [menu] under it, in two columns from its
 * start lined up across the rows: a 16 glyph 8 before what it picks
 * ([label], 16 secondary), in a column [labelWidth] wide (the glyph and the
 * widest label), then 16 on what is chosen (16, cut as [overflow] says: a
 * path from its start, so its folder shows). Dimmed while fixed. The
 * computer's row wears its [status] as a chip on its top-right corner.
 */
@Composable
fun NewWorkMenuRow(
    icon: Ionicon,
    title: String,
    enabled: Boolean,
    onClick: () -> Unit,
    labelWidth: Dp,
    modifier: Modifier = Modifier,
    label: String? = null,
    status: NewWorkStatus? = null,
    overflow: TextOverflow = TextOverflow.Ellipsis,
    menu: @Composable () -> Unit = {},
) {
    val colors = HappyTheme.colors
    Box(modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = NewWorkSpec.rowHeight)
                .clip(CircleShape)
                .background(colors.input.background)
                .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
                .alpha(if (enabled) 1f else 0.5f)
                .padding(horizontal = NewWorkSpec.rowInset),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                modifier = Modifier.width(labelWidth),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(NewWorkSpec.rowIconGap),
            ) {
                Icon(icon, NewWorkSpec.rowIcon, colors.input.text)
                label?.let { Text(it, style = NewWorkSpec.field, color = colors.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
            Spacer(Modifier.width(NewWorkSpec.columnGap))
            Text(title, style = NewWorkSpec.field, color = colors.input.text, maxLines = 1, overflow = overflow, modifier = Modifier.weight(1f))
        }
        status?.let {
            NewWorkStatusChip(
                it,
                Modifier
                    .align(Alignment.TopEnd)
                    .offset(x = -NewWorkStatusSpec.trailing, y = -NewWorkStatusSpec.overhang),
            )
        }
        menu()
    }
}

/**
 * New work's kind control: Home's Session | Bot look (32 high, 2 in,
 * radius 9; the picked segment [segmentThumb], radius 7; 13 semibold),
 * [NewWorkSpec.kindWidth] wide. A pick other than [selected] ticks and goes
 * to [onPick]; a segment off in [segmentEnabled] shows dimmed and takes no
 * press. [enabled] false fixes the whole control.
 */
@Composable
fun NewWorkSegments(
    labels: List<String>,
    selected: Int,
    enabled: Boolean,
    tag: (Int) -> String,
    onPick: (Int) -> Unit,
    modifier: Modifier = Modifier,
    segmentEnabled: (Int) -> Boolean = { true },
) {
    val colors = HappyTheme.colors
    val haptics = LocalHapticFeedback.current
    Row(
        modifier = modifier
            .testTag(NewWorkTags.KIND)
            .width(NewWorkSpec.kindWidth)
            .heightIn(min = BotKindSpec.segmentHeight)
            .clip(RoundedCornerShape(BotKindSpec.segmentRadius))
            .background(colors.glass.backgroundSubtle)
            .padding(BotKindSpec.segmentPadding),
    ) {
        labels.forEachIndexed { index, label ->
            val picked = index == selected
            val pickable = enabled && segmentEnabled(index)
            Box(
                modifier = Modifier
                    .testTag(tag(index))
                    .weight(1f)
                    .heightIn(min = BotKindSpec.segmentHeight - BotKindSpec.segmentPadding * 2)
                    .clip(RoundedCornerShape(BotKindSpec.segmentItemRadius))
                    .background(if (picked) colors.segmentThumb() else Color.Transparent)
                    .clickable(enabled = pickable, role = Role.RadioButton) {
                        if (!picked) {
                            haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                            onPick(index)
                        }
                    }
                    .semantics { this.selected = picked },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    style = BotKindSpec.segmentLabel,
                    color = when {
                        picked -> colors.text
                        pickable || !enabled -> colors.textSecondary
                        else -> colors.textSecondary.copy(alpha = NewWorkSpec.DISABLED_ALPHA)
                    },
                    maxLines = 1,
                )
            }
        }
    }
}

/** What the computer row's chip says, and in which colour. */
@Immutable
data class NewWorkStatus(val text: String, val color: Color)

/**
 * The computer row's status (happy-ios NewWorkStatusLayout): a chip pinned to
 * the row's top-right corner, straddling its top edge like a badge, as wide
 * as what it says. It is drawn over the row and takes no part in its layout,
 * so the icon and the name stay centred and the chip changing moves nothing.
 */
object NewWorkStatusSpec {
    val text = happyTextStyle(fontSize = 11, weight = FontWeight.Medium)
    val height = 18.dp
    val padding = 7.dp
    /** From the row's end to the chip's, as the icon is from the start. */
    val trailing = 16.dp
    val maxWidth = 150.dp
    /** How far the chip rises over the row's top. */
    val overhang = height / 2
}

@Composable
private fun NewWorkStatusChip(status: NewWorkStatus, modifier: Modifier = Modifier) {
    val colors = HappyTheme.colors
    Box(
        modifier = modifier
            .testTag(NewWorkTags.MACHINE_STATUS)
            .widthIn(max = NewWorkStatusSpec.maxWidth)
            .height(NewWorkStatusSpec.height)
            .clip(CircleShape)
            .background(colors.surface)
            .border(1.dp, colors.divider, CircleShape)
            .padding(horizontal = NewWorkStatusSpec.padding),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            status.text,
            style = NewWorkStatusSpec.text,
            color = status.color,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.wrapContentHeight(unbounded = true),
        )
    }
}

/**
 * A field-high capsule for a name (the Happy account's bot name): 16 text
 * centred on the input ground, [placeholder] until typed. With a [problem]
 * the capsule takes a 1 px red edge and the problem, in red, stands in the
 * placeholder's place (happy-ios 7f6007fe0): nothing is added around it, so
 * nothing moves. Return goes on to the composer ([onReturn]).
 */
@Composable
fun NewWorkNameField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    enabled: Boolean,
    onReturn: () -> Unit,
    modifier: Modifier = Modifier,
    problem: String? = null,
    capitalization: KeyboardCapitalization = KeyboardCapitalization.Words,
) {
    val colors = HappyTheme.colors
    Box(
        modifier = modifier
            .testTag(NewWorkTags.NAME_FIELD)
            .fillMaxWidth()
            .heightIn(min = NewWorkSpec.rowHeight)
            .clip(CircleShape)
            .background(colors.input.background)
            .then(if (problem != null) Modifier.border(1.dp, colors.textDestructive, CircleShape) else Modifier)
            .padding(horizontal = NewWorkSpec.rowInset),
        contentAlignment = Alignment.Center,
    ) {
        BasicTextField(
            value = value,
            onValueChange = onValueChange,
            enabled = enabled,
            singleLine = true,
            textStyle = NewWorkSpec.field.copy(color = colors.input.text, textAlign = TextAlign.Center),
            cursorBrush = SolidColor(colors.input.text),
            keyboardOptions = KeyboardOptions(capitalization = capitalization, imeAction = ImeAction.Next),
            keyboardActions = KeyboardActions(onNext = { onReturn() }),
            decorationBox = { inner ->
                Box(contentAlignment = Alignment.Center) {
                    if (value.isEmpty()) {
                        Text(
                            problem ?: placeholder,
                            style = NewWorkSpec.field,
                            color = if (problem != null) colors.textDestructive else colors.input.placeholder,
                            textAlign = TextAlign.Center,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    inner()
                }
            },
            modifier = Modifier
                .fillMaxWidth()
                .testTag(NewWorkTags.NAME)
                .semantics { if (problem != null) error(problem) },
        )
    }
}

/**
 * A Happy account's new work, centred between the bar and the composer
 * (happy-ios NewWorkLayout(givingWay:)), at most 256 wide
 * ([NewWorkSpec.givingWayWidth]), top to bottom: the kind's optional
 * [art] (at [NewWorkSpec.givingWayArt]), the optional [kind] control, an optional [note] saying what the
 * kind is, then field-high [rows]. The kind control holds still as the kind
 * changes (Kirill): the block is laid out at its tallest, the picture's
 * room kept with [reserveArt] and [reserveRows] rows' room, so a kind with
 * no picture or fewer rows leaves that room empty rather than moving what
 * stands above it. Unlike Happy Agent's new work ([NewWorkRoom]) it never
 * shrinks or drops anything: short of room (the keyboard up, the composer
 * grown) it stands 12 over the composer and runs up under the bar, picture
 * first. Going ([shown] false) it fades out over 0.2 s, ease-out.
 */
@Composable
fun NewWorkGivingWay(
    shown: Boolean,
    kind: (@Composable () -> Unit)?,
    rows: List<@Composable () -> Unit>,
    note: (@Composable () -> Unit)?,
    modifier: Modifier = Modifier,
    art: StateArt? = null,
    reserveArt: Boolean = false,
    reserveRows: Int = 0,
) {
    val reduceMotion = rememberReduceMotion()
    val alpha by animateFloatAsState(
        if (shown) 1f else 0f,
        if (reduceMotion) snap() else tween(NewWorkSpec.FADE_MILLIS, easing = FastOutSlowInEasing),
        label = "new work",
    )
    if (!shown && alpha == 0f) return
    val slots = listOfNotNull(kind) + rows + listOfNotNull(note)
    Layout({
        slots.forEach { slot -> Box { slot() } }
        if (art != null) NewWorkArt(art, size = NewWorkSpec.givingWayArt)
    }, modifier.fillMaxSize().testTag(NewWorkTags.PANEL)) { measurables, constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        val blockWidth = NewWorkSpec.givingWayWidth(width.toDp()).roundToPx()
        val kindWidth = minOf(NewWorkSpec.kindWidth.roundToPx(), blockWidth)
        var index = 0
        val kindPlaceable = kind?.let { measurables[index++].measure(Constraints(maxWidth = kindWidth)) }
        val rowPlaceables = rows.map { measurables[index++].measure(Constraints(minWidth = blockWidth, maxWidth = blockWidth)) }
        val notePlaceable = note?.let { measurables[index].measure(Constraints(minWidth = blockWidth, maxWidth = blockWidth)) }
        val gap = NewWorkSpec.kindToRows.roundToPx()
        val rowGap = NewWorkSpec.rowGap.roundToPx()
        val margin = NewWorkSpec.margin.roundToPx()
        val artGap = NewWorkSpec.artToKind.roundToPx()
        val side = if (art != null || reserveArt) NewWorkSpec.givingWayArt.roundToPx() else null
        // Rows not asked keep a field's room.
        val rowCount = maxOf(rows.size, reserveRows)
        val rowsHeight = rowPlaceables.sumOf { it.height } + (reserveRows - rows.size).coerceAtLeast(0) * NewWorkSpec.rowHeight.roundToPx()
        var total = side?.let { it + artGap } ?: 0
        kindPlaceable?.let { total += it.height + gap }
        notePlaceable?.let { total += it.height + gap }
        total += rowsHeight + (rowCount - 1).coerceAtLeast(0) * rowGap
        val picture = art?.let { measurables.last().measure(Constraints.fixed(side!!, side)) }
        val fits = height >= total + 2 * margin
        val left = (width - blockWidth) / 2
        layout(width, height) {
            // Short of room it stands on the composer and runs up under the bar.
            var y = if (fits) (height - total) / 2 else height - margin - total
            picture?.placeWithLayer(left + (blockWidth - picture.width) / 2, y) { this.alpha = alpha }
            if (side != null) y += side + artGap
            kindPlaceable?.let {
                it.placeWithLayer(left + (blockWidth - it.width) / 2, y) { this.alpha = alpha }
                y += it.height + gap
            }
            notePlaceable?.let {
                it.placeWithLayer(left, y) { this.alpha = alpha }
                y += it.height + gap
            }
            rowPlaceables.forEachIndexed { i, row ->
                if (i > 0) y += rowGap
                row.placeWithLayer(left, y) { this.alpha = alpha }
                y += row.height
            }
        }
    }
}
