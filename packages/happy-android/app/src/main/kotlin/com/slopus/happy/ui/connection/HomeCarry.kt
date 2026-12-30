package com.slopus.happy.ui.connection

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.ui.components.HomeCardSpec
import com.slopus.happy.ui.components.Icon
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.messaging.MessagingHomeSpec
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.launch
import kotlin.math.ceil
import kotlin.math.roundToInt

/** Fills its parent and stands at [rect] in it, dp from its top and start, read as it is laid out: moving it composes nothing. */
private fun Modifier.at(rect: () -> Rect): Modifier = layout { measurable, constraints ->
    val box = rect()
    val left = box.left.dp.toPx().roundToInt()
    val top = box.top.dp.toPx().roundToInt()
    val width = (box.right.dp.toPx().roundToInt() - left).coerceAtLeast(0)
    val height = (box.bottom.dp.toPx().roundToInt() - top).coerceAtLeast(0)
    val placeable = measurable.measure(Constraints.fixed(width, height))
    layout(constraints.maxWidth, constraints.maxHeight) { placeable.placeRelative(left, top) }
}

/** The column the cards stand in, for what is drawn over the list in its dp. */
@Composable
private fun CarryColumn(layout: HomeLayout, content: @Composable BoxScope.() -> Unit) {
    Box(
        Modifier.fillMaxSize().layout { measurable, constraints ->
            val (left, width) = layout.column
            val placeable = measurable.measure(Constraints.fixed(width, constraints.maxHeight))
            layout(constraints.maxWidth, constraints.maxHeight) { placeable.place(left, 0) }
        },
        content = content,
    )
}

/** The cards whole behind their rows while those part and close around what is carried ([HomeLayout.grounds]). */
@Composable
internal fun Modifier.homeLayoutGround(layout: HomeLayout?): Modifier {
    if (layout == null) return this
    val color = HappyTheme.colors.surfaceHigh
    return drawBehind {
        for (box in layout.grounds) {
            if (box.height <= 0f) continue
            val left = layout.column.first + box.left.dp.toPx()
            drawRoundRect(color, Offset(left, layout.origin + box.top.dp.toPx()), Size(box.width.dp.toPx(), box.height.dp.toPx()), CornerRadius(minOf(HomeCardSpec.radius.toPx(), box.height.dp.toPx() / 2)))
        }
    }
}

/**
 * What says where a carried entry lands ([HomeLanding.Aimed]), over the list
 * and under the picture, in greys: a line between two rows or two tiles, an
 * outline on the folder or empty place that takes it, and the other forms it
 * can be pinned in, each a ghost of it, at the line's end. What is in sight
 * glides to where it says now; what isn't comes in there.
 */
@Composable
internal fun BoxScope.LandingMarks(layout: HomeLayout) {
    val carry = layout.carry ?: return
    val aimed = layout.aimed
    val ink = HappyTheme.colors.text
    val line = aimed?.line
    // They ride with the list as it scrolls.
    val ride = { layout.origin }
    CarryColumn(layout) {
        val target = aimed?.target
        val round = RoundedCornerShape(minOf(HomeCardSpec.radius, ((target?.height ?: 56f) / 2).dp))
        LandingMark(target, ride, HomeLayoutTags.LANDING_TARGET) {
            Box(Modifier.fillMaxSize().clip(round).background(ink.copy(alpha = 0.08f)).border(1.5.dp, ink.copy(alpha = 0.4f), round))
        }
        val bar = @Composable { Box(Modifier.fillMaxSize().clip(RoundedCornerShape(percent = 50)).background(ink.copy(alpha = 0.5f))) }
        LandingMark(line?.takeIf { it.width >= it.height }, ride, HomeLayoutTags.LANDING_LINE) { bar() }
        LandingMark(line?.takeIf { it.width < it.height }, ride, HomeLayoutTags.LANDING_LINE_TILES) { bar() }
        val offered = aimed?.offered
        // Kept while they go.
        val kept = remember(carry) { arrayOfNulls<HomeLanding.Offered>(1) }
        if (offered != null) kept[0] = offered
        LandingMark(offered?.frame, ride, HomeLayoutTags.LANDING_FORMS, raised = RoundedCornerShape(HomeLayoutSpec.tileRadius + HomeLanding.FORM_INSET.dp)) {
            Box(Modifier.fillMaxSize().background(HappyTheme.colors.surface)) {
                val shown = kept[0] ?: return@Box
                shown.forms.forEachIndexed { index, form ->
                    LandingForm(carry.row ?: return@Box, form, over = offered?.over == index, Modifier.at { form.frame.translate(-shown.frame.left, -shown.frame.top) })
                }
            }
        }
    }
}

/** One mark at [rect] of the list's content, or none for null. A [raised] one is a card of that shape, whose shadow comes and goes with it. */
@Composable
private fun LandingMark(rect: Rect?, origin: () -> Float, tag: String, raised: Shape? = null, content: @Composable () -> Unit) {
    val at = remember { Animatable(rect ?: Rect.Zero, Rect.VectorConverter) }
    val alpha = remember { Animatable(0f) }
    LaunchedEffect(rect) {
        if (rect == null) {
            alpha.animateTo(0f, MARK)
            return@LaunchedEffect
        }
        if (alpha.value == 0f) at.snapTo(rect) else launch { at.animateTo(rect, tween(MARK_MS, easing = LinearOutSlowInEasing)) }
        alpha.animateTo(1f, MARK)
    }
    if (rect == null && alpha.value == 0f) return
    val density = LocalDensity.current.density
    Box(
        Modifier
            .at { at.value.translate(0f, origin() / density) }
            .graphicsLayer {
                this.alpha = alpha.value
                // The fading layer's own shadow: one inside it would be cut off at its edges.
                if (raised != null) {
                    shape = raised
                    clip = true
                    shadowElevation = 10.dp.toPx()
                }
            }
            .clearAndSetSemantics { testTag = tag },
    ) { content() }
}

private const val MARK_MS = 160
private val MARK = tween<Float>(MARK_MS, easing = LinearOutSlowInEasing)

/** One form offered: a ghost of the entry as it would be pinned, darker with the finger on it. One that starts a widget of its own wears a "+". */
@Composable
private fun LandingForm(row: AgentFeedRow, form: HomeLanding.Form, over: Boolean, modifier: Modifier) {
    val ink = HappyTheme.colors.text
    val fill by animateFloatAsState(if (over) 0.18f else 0.06f, tween(120), label = "form")
    val side = if (form.shape == HomeLanding.Shape.Avatar) HomeLayoutSpec.avatar * 0.9f else AgentHomeSpec.mark
    Box(modifier.clip(RoundedCornerShape(HomeLayoutSpec.tileRadius)).drawBehind { drawRect(ink.copy(alpha = fill)) }) {
        Box(Modifier.align(Alignment.Center).graphicsLayer { alpha = 0.55f }) { ScaledMark(side, AgentHomeSpec.mark) { EntryMark(row.asTile()) } }
        if (form.apart) Box(Modifier.align(Alignment.TopEnd).padding(3.dp)) { Icon(Ionicon.Add, 14.dp, ink) }
    }
}

/**
 * What a finger carries over home's list, which this box fills, drawn as
 * [HomeCarryPose] says: one card that is a row, a short row, a small icon or a
 * large avatar, and everything between them. It as it was lifted, a short
 * row's title and an avatar's name come and go over the card; the mark is one
 * that travels. Let go, what the list draws where it lands comes in over it,
 * so that handing over changes nothing. [render] draws a row on a card of its
 * own.
 */
@Composable
internal fun BoxScope.CarriedEntry(layout: HomeLayout, selected: String?, render: @Composable (AgentHomeItem.Row, Boolean) -> Unit) {
    // Held still, it is drawn already, unseen on the very same thing.
    val carry = layout.carry ?: layout.ready ?: return
    val lifts = layout.carry != null
    val colors = HappyTheme.colors
    fun pose() = layout.pose ?: carry.motion.shown
    CompositionLocalProvider(LocalHomeLayout provides null) {
        CarryColumn(layout) {
            Box(
                Modifier
                    .at { pose().frame }
                    .graphicsLayer {
                        val lift = layout.lifted.value
                        scaleX = 1f + LIFT * lift
                        scaleY = scaleX
                        alpha = if (lifts) layout.shows.value else 1f / 255
                        shape = RoundedCornerShape(pose().radius.dp)
                        clip = false
                        // A whole widget's rows stand on the ground, not on a card of their own.
                        shadowElevation = if (carry.widget == null) 10.dp.toPx() * lift else 0f
                    }
                    .clearAndSetSemantics { if (lifts) testTag = HomeLayoutTags.CARRY },
            ) {
                Box(
                    Modifier
                        .fillMaxSize()
                        .graphicsLayer {
                            shape = RoundedCornerShape(minOf(pose().radius, pose().size.height / 2).dp)
                            clip = true
                        }
                        .then(if (carry.widget == null) Modifier.background(colors.surfaceHigh) else Modifier)
                        // It comes up with the light the hold gave it, which goes as it rises.
                        .drawWithContent {
                            drawContent()
                            if (carry.widget == null && carry.landing == null && !layout.reduced) drawRect(colors.text.copy(alpha = HELD * (1f - layout.lifted.value)))
                        },
                ) {
                    // As it was lifted, its mark where the picture's is.
                    val grip = carry.grip
                    Box(Modifier.at { Rect(pose().mark - grip.mark, grip.box.size) }.graphicsLayer { alpha = pose().whole }) { Lifted(carry, selected, render) }
                    val row = carry.row?.asTile() ?: return@Box
                    CarryTitle(carry, row, ::pose)
                    CarryName(row, { carry.motion.nameWidth }, ::pose)
                    Box(
                        Modifier.at { pose().let { Rect(it.mark - Offset(BASE, BASE) / 2f, Size(BASE, BASE)) } }.graphicsLayer {
                            alpha = pose().markShown
                            scaleX = pose().markSide / BASE
                            scaleY = scaleX
                        },
                        contentAlignment = Alignment.Center,
                    ) { EntryMark(row) }
                    layout.landed?.let { face ->
                        val alpha = remember(face.item == null, face.large) { Animatable(0f) }
                        LaunchedEffect(alpha) { alpha.animateTo(1f, tween(120)) }
                        Box(Modifier.at { Rect(pose().mark - face.mark, face.size) }.graphicsLayer { this.alpha = alpha.value }) {
                            if (face.item != null) render(face.item, selected != null && face.item.row.panelKey() == selected)
                            else TilePicture(row, face.large, selected)
                        }
                    }
                }
            }
        }
    }
}

private val BASE = AgentHomeSpec.mark.value
/** How much larger the picture is while it is held. */
private const val LIFT = 0.03f
/** How much ink a held row's light is. */
private const val HELD = 0.08f

/** What was lifted, as it stood in the list: a tile, a row, or the top of a widget's card or of a whole widget. */
@Composable
private fun Lifted(carry: HomeLayout.Carry, selected: String?, render: @Composable (AgentHomeItem.Row, Boolean) -> Unit) {
    val row = carry.row
    if (carry.kind == HomeLayout.Kind.Tile && row != null) return TilePicture(row.asTile(), carry.large, selected)
    val drawn = carry.drawn.firstOrNull()
    if (carry.kind == HomeLayout.Kind.Row && drawn is AgentHomeItem.Row) return render(drawn.copy(first = true, last = true), selected != null && drawn.row.panelKey() == selected)
    // Its top, however tall it is.
    Column(Modifier.layout { measurable, constraints ->
        val placeable = measurable.measure(constraints.copy(minHeight = 0, maxHeight = Constraints.Infinity))
        layout(constraints.maxWidth, constraints.maxHeight) { placeable.place(0, 0) }
    }) {
        for (item in carry.drawn) when (item) {
            is AgentHomeItem.Row -> render(item, false)
            // Its page runs on in the list, under this, so that neither lifting it nor letting it go shows it leave.
            is AgentHomeItem.Card -> CompositionLocalProvider(com.slopus.happy.ui.widgets.LocalPageStills provides true) {
                com.slopus.happy.ui.widgets.WidgetCard(item.row.widget, Modifier, place = com.slopus.happy.widgets.Widget.Place.Sidebar)
            }
            is AgentHomeItem.Tiles -> TilesPicture(item)
            is AgentHomeItem.LayoutEmpty -> Box(Modifier.height(HomeLayoutSpec.emptyHeight)) { LayoutEmptyFace(item.kind) }
            is AgentHomeItem.LayoutGap -> Box(Modifier.height(gapHeight(item.first, item.tight)))
            is AgentHomeItem.Gap -> HomeSectionTitle(item.section, null)
        }
    }
}

/** A tile on its own ground. */
@Composable
private fun TilePicture(row: AgentFeedRow, large: Boolean, selected: String?) {
    val colors = HappyTheme.colors
    Box(Modifier.fillMaxSize().background(if (selected != null && row.panelKey() == selected) colors.surfaceSelected else colors.surfaceHigh), contentAlignment = Alignment.Center) {
        if (large) AvatarTileFace(row, tileLabel(row)) else TileFace(row)
    }
}

@Composable
private fun TilesPicture(item: AgentHomeItem.Tiles) {
    val density = LocalDensity.current
    androidx.compose.ui.layout.Layout({
        for (row in item.rows) Box(Modifier.clip(RoundedCornerShape(if (item.large) HomeLayoutSpec.avatarTileRadius else HomeLayoutSpec.tileRadius))) { TilePicture(row.asTile(), item.large, null) }
    }) { measurables, constraints ->
        val frames = HomeTiles.frames(measurables.size, constraints.maxWidth, item.large, density)
        val placeables = measurables.mapIndexed { index, measurable -> measurable.measure(Constraints.fixed(frames[index].width, frames[index].height)) }
        layout(constraints.maxWidth, HomeTiles.height(frames)) { placeables.forEachIndexed { index, placeable -> placeable.placeRelative(frames[index].topLeft) } }
    }
}

/** What [row]'s own row calls it: as its tile is called, but for a channel, whose `#` is its mark. */
@Composable
private fun rowTitle(row: AgentFeedRow): String = when (row) {
    is AgentFeedRow.Channel -> row.name
    is AgentFeedRow.Link -> row.title
    is AgentFeedRow.Vault -> row.name.ifBlank { stringResource(R.string.vaults_files_untitled) }
    is AgentFeedRow.ServerProject -> row.name.ifBlank { stringResource(R.string.server_project_untitled) }
    else -> tileLabel(row)
}

/** [row]'s title is bold in its own row: something in it is unread, or it was just shared. */
private fun boldTitle(row: AgentFeedRow): Boolean = when (row) {
    is AgentFeedRow.Channel -> row.unread > 0 || row.marked
    is AgentFeedRow.DirectMessage -> row.unread > 0 || row.marked
    is AgentFeedRow.Feed -> row.unread > 0
    is AgentFeedRow.Inbox -> row.unread > 0
    is AgentFeedRow.Shared -> row.new
    is AgentFeedRow.TabFolder -> row.new
    else -> false
}

/** A short row's title, as its own row writes it, from its mark on, fading out where the card is too short for it. */
@Composable
private fun CarryTitle(carry: HomeLayout.Carry, row: AgentFeedRow, pose: () -> HomeCarryPose) {
    val density = LocalDensity.current
    val start = AgentHomeSpec.mark / 2 + AgentHomeSpec.markGap
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val bold = boldTitle(row)
    val placeholder = (row as? AgentFeedRow.Conversation)?.untitledDraft == true
    // A channel or person with nothing unread is quieter.
    val quiet = !bold && (row is AgentFeedRow.Channel || row is AgentFeedRow.DirectMessage)
    // How much of it there is room for.
    fun room() = pose().let { it.size.width - it.mark.x } - start.value - TITLE_END
    Text(
        rowTitle(row),
        style = (if (bold) AgentHomeSpec.title.copy(fontWeight = FontWeight.SemiBold) else AgentHomeSpec.title).placeholder(placeholder),
        color = placeholderColor(placeholder, HappyTheme.colors.text.let { if (quiet) it.copy(alpha = MessagingHomeSpec.READ) else it }),
        maxLines = 1,
        softWrap = false,
        overflow = TextOverflow.Clip,
        modifier = Modifier
            .layout { measurable, constraints ->
                val placeable = measurable.measure(Constraints(maxWidth = (HomeCarryPose.CHIP_WIDEST * 2).dp.roundToPx()))
                layout(constraints.maxWidth, constraints.maxHeight) {
                    val mark = pose().mark
                    placeable.placeRelative((mark.x.dp + start).roundToPx(), (mark.y.dp.toPx() - placeable.height / 2f).roundToInt())
                }
            }
            .onSizeChanged {
                val text = ceil(it.width / density.density)
                carry.chip = AgentHomeSpec.markInset.value + AgentHomeSpec.mark.value + AgentHomeSpec.markGap.value + text + AgentHomeSpec.markInset.value
            }
            .graphicsLayer {
                alpha = pose().titleShown
                compositingStrategy = CompositingStrategy.Offscreen
            }
            .drawWithContent {
                drawContent()
                val end = room().dp.toPx()
                if (end >= size.width - 1) return@drawWithContent
                val from = end - TITLE_FADE.dp.toPx()
                val brush = if (rtl) Brush.horizontalGradient(listOf(Color.Transparent, Color.Black), size.width - end, size.width - from) else Brush.horizontalGradient(listOf(Color.Black, Color.Transparent), from, end)
                drawRect(brush, blendMode = BlendMode.DstIn)
            },
    )
}

private const val TITLE_END = 10f
private const val TITLE_FADE = 20f

/** An avatar's name under its mark, as a large tile has it: cut to a card [wide], and carried by the mark. */
@Composable
private fun CarryName(row: AgentFeedRow, wide: () -> Float, pose: () -> HomeCarryPose) {
    Text(
        tileLabel(row),
        style = HomeLayoutSpec.avatarName,
        color = HappyTheme.colors.text,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        textAlign = TextAlign.Center,
        modifier = Modifier
            .layout { measurable, constraints ->
                val shown = pose()
                val side = HomeLayoutSpec.avatarTileSide.roundToPx()
                val placeable = measurable.measure(Constraints.fixedWidth((wide().dp.roundToPx() - 2 * side).coerceAtLeast(0)))
                layout(constraints.maxWidth, constraints.maxHeight) { placeable.placeRelative((shown.mark.x.dp.toPx() - placeable.width / 2f).roundToInt(), shown.nameTop.dp.roundToPx()) }
            }
            .graphicsLayer { alpha = pose().nameShown },
    )
}
