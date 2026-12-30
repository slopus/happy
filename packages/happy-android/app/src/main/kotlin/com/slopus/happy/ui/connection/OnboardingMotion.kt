package com.slopus.happy.ui.connection

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.layout

/**
 * How everything in onboarding moves, the chat and the steps around it: one duration and curve for each kind of
 * change, the same on iOS and Desktop. Nothing overshoots. Size, position and scroll of one event start together.
 * With the system's animations off ([androidx.compose.ui.MotionDurationScale] 0) each lands at once.
 */
internal object OnboardingMotion {
    /** What moves or changes size. */
    val move = CubicBezierEasing(0.2f, 0f, 0f, 1f)
    /** What only fades. */
    val fade = CubicBezierEasing(0f, 0f, 0.58f, 1f)
    /** Room opening or closing, the dots growing into a message, a bubble or a card arriving. */
    const val MOVE = 280
    /** The transcript's way to a batch. */
    const val SCROLL = 420
    /** Options, the field, Complete and the face appearing, [MOVE] after the words they come with began. */
    const val APPEAR = 200
    /** Anything leaving, where it stands. */
    const val LEAVE = 140
    /** A card's state, the theme and its ring: one face over the other. */
    const val SWAP = 200
    /** An arriving bubble's or card's size at first, from its sender's bottom corner. */
    const val ARRIVES_AT = 0.92f

    fun <T> moving(delay: Int = 0): FiniteAnimationSpec<T> = tween(MOVE, delay, move)
    fun <T> scrolling(): FiniteAnimationSpec<T> = tween(SCROLL, 0, move)
    fun <T> appearing(delay: Int = 0): FiniteAnimationSpec<T> = tween(APPEAR, delay, fade)
    fun <T> leaving(): FiniteAnimationSpec<T> = tween(LEAVE, 0, fade)
    fun <T> swapping(): FiniteAnimationSpec<T> = tween(SWAP, 0, fade)
}

/** Whose side a row is on: its bubble arrives from that bottom corner, and joins its neighbours there. */
internal enum class ChatSide { Agent, Person }

/** A bubble or a card arriving, when [entering] as it first shows: in from its sender's bottom corner, [after] ms on (unseen until then). */
@Composable
internal fun Modifier.arriving(entering: Boolean, side: ChatSide = ChatSide.Agent, after: Int = 0): Modifier {
    val shown = remember { Animatable(if (entering) 0f else 1f) }
    LaunchedEffect(Unit) { shown.animateTo(1f, OnboardingMotion.moving(after)) }
    return graphicsLayer {
        val scale = OnboardingMotion.ARRIVES_AT + (1f - OnboardingMotion.ARRIVES_AT) * shown.value
        alpha = shown.value
        scaleX = scale
        scaleY = scale
        transformOrigin = TransformOrigin(if (side == ChatSide.Person) 1f else 0f, 1f)
    }
}

/** What is offered or said beside the words, when [entering] as it first shows: fades in where it stands, [after] ms on. */
@Composable
internal fun Modifier.appearing(entering: Boolean, after: Int = OnboardingMotion.MOVE): Modifier {
    val shown = remember { Animatable(if (entering) 0f else 1f) }
    LaunchedEffect(Unit) { shown.animateTo(1f, OnboardingMotion.appearing(after)) }
    return graphicsLayer { alpha = shown.value }
}

/**
 * Its size moves to what it holds ([OnboardingMotion.MOVE]). [onRest] is told, as it is laid out, how much taller it
 * will be at rest than it is now, so what depends on its height (the transcript's scroll) sets out for the end at once.
 */
@Composable
internal fun Modifier.growing(onRest: (Int) -> Unit): Modifier {
    val rest = remember { IntArray(1) }
    return layout { measurable, constraints ->
        val now = measurable.measure(constraints)
        onRest(rest[0] - now.height)
        layout(now.width, now.height) { now.place(0, 0) }
    }
        .animateContentSize(OnboardingMotion.moving())
        .layout { measurable, constraints ->
            val whole = measurable.measure(constraints)
            rest[0] = whole.height
            layout(whole.width, whole.height) { whole.place(0, 0) }
        }
}

/** Which of a row's corners join a neighbour of its own run. */
internal data class ChatJoin(val above: Boolean = false, val below: Boolean = false)

/**
 * The one shape of the chat's bubbles, cards and attachments: [OnboardingChatSpec.radius], and
 * [OnboardingChatSpec.joined] on the sender's side where a neighbour of the same run is.
 */
@Composable
internal fun chatShape(join: ChatJoin = ChatJoin(), side: ChatSide = ChatSide.Agent): Shape {
    val whole = OnboardingChatSpec.radius
    val above by animateDpAsState(if (join.above) OnboardingChatSpec.joined else whole, OnboardingMotion.moving(), label = "above")
    val below by animateDpAsState(if (join.below) OnboardingChatSpec.joined else whole, OnboardingMotion.moving(), label = "below")
    return if (side == ChatSide.Agent) RoundedCornerShape(topStart = above, topEnd = whole, bottomEnd = whole, bottomStart = below)
    else RoundedCornerShape(topStart = whole, topEnd = above, bottomEnd = below, bottomStart = whole)
}
