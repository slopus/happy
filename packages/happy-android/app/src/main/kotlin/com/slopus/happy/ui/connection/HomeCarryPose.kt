package com.slopus.happy.ui.connection

import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import kotlin.math.abs
import kotlin.math.exp

/**
 * How the picture of what a finger carries over home's list stands (iOS's
 * SidebarCarryPose): one card that becomes a whole row, a short one, a small
 * icon or a large avatar without a cut between them. Its mark travels from one
 * form's place to the next, and what else each form shows comes and goes with
 * it. In dp, across from the list's start edge.
 */
@Immutable
data class HomeCarryPose(
    val center: Offset,
    val size: Size,
    val radius: Float,
    /** The mark's middle from the card's top and start, and its side. */
    val mark: Offset,
    val markSide: Float = AgentHomeSpec.mark.value,
    /** How much shows of it as it was lifted, of a short row's title, and of an avatar's name (0 to 1). The mark shows as the first goes. */
    val whole: Float = 0f,
    val title: Float = 0f,
    val name: Float = 0f,
) {
    val frame: Rect get() = Rect(center.x - size.width / 2, center.y - size.height / 2, center.x + size.width / 2, center.y + size.height / 2)

    /**
     * How much each is drawn with. The mark is there whole as soon as what was
     * lifted starts to go, and so are the words both have, so nothing pales
     * between them; a title and a name are never both there.
     */
    val markShown: Float get() = if (whole > 0.999f) 0f else 1f
    val titleShown: Float
        get() {
            val under = (whole * 10).coerceIn(0f, 1f)
            return ((title * 6).coerceIn(0f, 1f) * under + (title * 2 - 1).coerceIn(0f, 1f) * (1 - under)) * (1 - name * 2).coerceIn(0f, 1f)
        }
    val nameShown: Float get() = (name * 2 - 1).coerceIn(0f, 1f)

    /** The top of an avatar's name in the card: under the mark, as an avatars tile's. */
    val nameTop: Float get() = mark.y + HomeLayoutSpec.avatar.value / 2 + HomeLayoutSpec.avatarNameGap.value

    private inline fun with(other: HomeCarryPose, blend: (Float, Float) -> Float) = HomeCarryPose(
        Offset(blend(center.x, other.center.x), blend(center.y, other.center.y)),
        Size(blend(size.width, other.size.width), blend(size.height, other.size.height)),
        blend(radius, other.radius),
        Offset(blend(mark.x, other.mark.x), blend(mark.y, other.mark.y)),
        blend(markSide, other.markSide), blend(whole, other.whole), blend(title, other.title), blend(name, other.name),
    )

    internal operator fun plus(other: HomeCarryPose) = with(other) { a, b -> a + b }
    internal operator fun minus(other: HomeCarryPose) = with(other) { a, b -> a - b }
    internal operator fun times(by: Float) = with(this) { a, _ -> a * by }

    /**
     * What was lifted, and where the finger took it: [grab] from the [box]'s
     * top and start; [mark] the mark's middle in the box; [chip] how wide the
     * short row is that shows its whole title. [cut]: it has no title of its
     * own to shorten (a split's two halves), so the short row is itself, cut.
     * [tall]: how high a large avatar's tile stands at this font size.
     */
    @Immutable
    data class Lifted(val box: Rect, val grab: Offset, val radius: Float, val mark: Offset, val chip: Float, val cut: Boolean = false, val row: Float = 48f, val tall: Float = 90f)

    companion object {
        /** A short row at its widest, and the room the picture keeps to the list's sides and to the forms offered beside it. */
        const val CHIP_WIDEST = 240f
        const val MARGIN = 8f

        /** The picture's middle, up and down, with the finger at [finger]: what it aims with, wherever the picture itself is held. */
        fun middle(lifted: Lifted, finger: Float): Float = finger - lifted.grab.y + lifted.box.height / 2

        /** The picture as [shape] under [finger], in a list [width] wide; on a form of [offered], it stands in the form's place. */
        fun held(lifted: Lifted, shape: HomeLanding.Shape, finger: Offset, offered: HomeLanding.Offered? = null, width: Float): HomeCarryPose {
            val y = middle(lifted, finger.y)
            offered?.over?.let { over ->
                val form = offered.forms[over]
                return tile(form.frame.center, form.frame.size, form.shape == HomeLanding.Shape.Avatar, lifted.tall)
            }
            // Under the finger where it was taken, as far across.
            fun center(wide: Float, highest: Float): Offset {
                val x = finger.x - lifted.grab.x / maxOf(1f, lifted.box.width) * wide
                return Offset(maxOf(MARGIN, minOf(x, highest - wide)) + wide / 2, y)
            }
            return when (shape) {
                HomeLanding.Shape.Whole -> {
                    val x = (finger.x - lifted.grab.x).coerceIn(0f, maxOf(0f, width - lifted.box.width))
                    whole(lifted, Offset(x + lifted.box.width / 2, y))
                }
                HomeLanding.Shape.Chip -> {
                    val right = offered?.let { it.frame.left - MARGIN } ?: (width - MARGIN)
                    val wide = minOf(lifted.chip, CHIP_WIDEST, maxOf(0f, right - MARGIN))
                    row(center(wide, right), Size(wide, lifted.row), cut = lifted.mark.takeIf { lifted.cut })
                }
                HomeLanding.Shape.Icon -> HomeLayoutSpec.tileHeight.value.let { side -> tile(center(side, width - MARGIN), Size(side, side), avatar = false, lifted.tall) }
                HomeLanding.Shape.Avatar -> tile(center(lifted.tall, width - MARGIN), Size(lifted.tall, lifted.tall), avatar = true, lifted.tall)
            }
        }

        /** It as it was lifted, its middle at [center]. */
        fun whole(lifted: Lifted, center: Offset) = HomeCarryPose(center, lifted.box.size, lifted.radius, lifted.mark, whole = 1f)

        /** A row's card, its mark where a top-level row's stands. [cut]: it shows as it was lifted instead of a title, with this mark. */
        fun row(center: Offset, size: Size, mark: Offset? = null, cut: Offset? = null) = HomeCarryPose(
            center, size, minOf(AgentHomeSpec.cardRadius.value, size.height / 2),
            cut ?: mark ?: Offset(AgentHomeSpec.markInset.value + AgentHomeSpec.mark.value / 2, size.height / 2),
            whole = if (cut == null) 0f else 1f, title = if (cut == null) 1f else 0f,
        )

        /** A tile's card: a small mark in its middle, or a large one, over its name where the card is [tall] enough for one. */
        fun tile(center: Offset, size: Size, avatar: Boolean, tall: Float): HomeCarryPose {
            val named = avatar && size.height >= tall - 0.5f
            return HomeCarryPose(
                center, size, (if (named) HomeLayoutSpec.avatarTileRadius else HomeLayoutSpec.tileRadius).value,
                Offset(size.width / 2, if (named) HomeLayoutSpec.avatarTileTop.value + HomeLayoutSpec.avatar.value / 2 else size.height / 2),
                (if (avatar) HomeLayoutSpec.avatar else AgentHomeSpec.mark).value, name = if (named) 1f else 0f,
            )
        }
    }
}

/**
 * The picture in motion (iOS's SidebarCarryMotion): it follows the finger
 * exactly, and glides from one form to the next while it does, whatever the
 * finger does meanwhile. What it still has to go closes as a spring without a
 * bounce, which starts and ends softly and keeps its speed when it is sent
 * elsewhere on the way.
 */
class HomeCarryMotion(pose: HomeCarryPose) {
    var pose: HomeCarryPose = pose
        private set
    private var lag: HomeCarryPose? = null
    private var speed: HomeCarryPose? = null

    /** The picture as it stands now. */
    val shown: HomeCarryPose get() = lag?.let { pose + it } ?: pose
    val gliding: Boolean get() = lag != null

    /** How wide the avatar's card is that it becomes, or was last: its name is cut to that at once, not anew on the way. */
    var nameWidth: Float = pose.size.width
        private set

    /** It belongs at [next]: there at once, or [glides] from where it stands. */
    fun go(next: HomeCarryPose, glides: Boolean) {
        if (glides) lag = shown - next
        if (next.name > 0f) nameWidth = next.size.width
        pose = next
    }

    /** [elapsed] seconds on. */
    fun step(elapsed: Float) {
        val held = lag ?: return
        val time = maxOf(0f, elapsed)
        val fades = exp(-RATE * time)
        val was = speed ?: held * 0f
        val push = was + held * RATE
        val left = (held + push * time) * fades
        val next = (was - push * (RATE * time)) * fades
        fun far(pose: HomeCarryPose) = maxOf(
            maxOf(abs(pose.center.x), abs(pose.center.y), abs(pose.size.width)),
            maxOf(abs(pose.size.height), abs(pose.whole) * 20, abs(pose.title) * 20), abs(pose.name) * 20,
        )
        // Under a third of a pixel: nobody sees it end.
        val there = far(left) < 0.1f && far(next) < 5f
        lag = left.takeUnless { there }
        speed = next.takeUnless { there }
    }

    companion object {
        /** The spring's rate: it is nearly there after about 0.2 s. */
        const val RATE = 28f
    }
}
