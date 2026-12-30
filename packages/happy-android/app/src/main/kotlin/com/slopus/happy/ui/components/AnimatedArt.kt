package com.slopus.happy.ui.components

import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.drawable.Animatable2
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import androidx.annotation.RawRes
import androidx.annotation.RequiresApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import com.slopus.happy.R

/**
 * The New Tab's and new work's pictures as animated WebP (Steve: Lottie was
 * slow to load and draw there): each state animation rendered once by iOS's
 * `scripts/render-scenes.sh`, with alpha, at 60 fps, played once, the same
 * bytes iOS ships (`app/src/main/scenes/PROVENANCE.md`). A card's 30 is 90 px, new
 * work's 128 is 384 px; a box takes the smallest render that is at least 3x
 * it, else the largest. A picture with no render here is drawn by Lottie
 * ([SceneAnimation]). Named here, not looked up by name, so resource
 * shrinking keeps them.
 */
object AnimatedArt {
    /** A Lottie file's renders, by their side in pixels. */
    private val renders: Map<Int, List<Pair<Int, Int>>> = mapOf(
        R.raw.state_robot to listOf(90 to R.raw.state_robot_anim_90, 384 to R.raw.state_robot_anim_384),
        R.raw.state_magic_wand to listOf(90 to R.raw.state_magic_wand_anim_90, 384 to R.raw.state_magic_wand_anim_384),
        R.raw.state_monkey_hear_no_evil to listOf(384 to R.raw.state_monkey_hear_no_evil_anim_384),
        R.raw.state_mirror_ball to listOf(90 to R.raw.state_mirror_ball_anim_90),
        R.raw.state_open_hands to listOf(90 to R.raw.state_open_hands_anim_90),
        R.raw.state_hatching_chick to listOf(90 to R.raw.state_hatching_chick_anim_90),
        R.raw.state_confetti_ball to listOf(90 to R.raw.state_confetti_ball_anim_90),
        R.raw.state_sparkles to listOf(90 to R.raw.state_sparkles_anim_90),
        R.raw.state_owl to listOf(90 to R.raw.state_owl_anim_90),
        R.raw.state_tickets to listOf(90 to R.raw.state_tickets_anim_90),
        R.raw.state_cloud_variation to listOf(90 to R.raw.state_cloud_variation_anim_90),
        R.raw.state_llama to listOf(90 to R.raw.state_llama_anim_90),
        R.raw.state_alien_monster to listOf(90 to R.raw.state_alien_monster_anim_90),
        R.raw.state_closed_lock to listOf(90 to R.raw.state_closed_lock_anim_90),
    )

    /** [lottie]'s render for a box of [size], or null where none ships. */
    fun webp(@RawRes lottie: Int, size: Dp): Int? {
        val sizes = renders[lottie] ?: return null
        val wanted = size.value * 3 - 6
        return (sizes.firstOrNull { it.first >= wanted } ?: sizes.last()).second
    }
}

/**
 * [lottie] as [SceneAnimation] plays it, from its rendered WebP where one
 * ships ([AnimatedArt]): the first frame is decoded as it is composed, so it
 * is there in the very first frame with no composition to load. It plays once
 * each time [requested] passes the plays it has finished, and only while the
 * screen is resumed; then it holds its last frame, or its first if
 * [restsOnFirstFrame]. A tap asks [onReplay] for one more; null, it can't be
 * tapped. With animations off, and below Android 9 (no animated decoder), it
 * is its first frame, still. The box is [size] whatever is drawn in it.
 */
@Composable
fun AnimatedArtImage(
    @RawRes lottie: Int,
    requested: Int,
    onReplay: ((played: Int) -> Unit)?,
    modifier: Modifier = Modifier,
    size: Dp = 128.dp,
    restsOnFirstFrame: Boolean = false,
) {
    val context = LocalContext.current
    val webp = remember(lottie, size) { AnimatedArt.webp(lottie, size) }
    if (webp == null) {
        SceneAnimation(lottie, requested, onReplay, modifier, size, restsOnFirstFrame, immediate = true)
        return
    }
    val reduceMotion = rememberReduceMotion()
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val active = lifecycle.isAtLeast(Lifecycle.State.RESUMED)
    // Plays finished; kept through recreation with [requested].
    var played by rememberSaveable(lottie) { mutableIntStateOf(0) }
    // A fresh decode is its first frame again: after a play that rests there.
    var rest by remember(lottie) { mutableIntStateOf(0) }
    // Bumped by the drawable as each frame comes due: what makes the box draw again.
    var tick by remember { mutableIntStateOf(0) }
    val drawable = remember(webp, rest) { decodeArt(context, webp) }
    val animated = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) drawable as? AnimatedImageDrawable else null
    DisposableEffect(drawable) {
        drawable.callback = object : Drawable.Callback {
            override fun invalidateDrawable(who: Drawable) { tick++ }
            override fun scheduleDrawable(who: Drawable, what: Runnable, `when`: Long) {}
            override fun unscheduleDrawable(who: Drawable, what: Runnable) {}
        }
        onDispose {
            drawable.callback = null
            if (animated != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) animated.stop()
        }
    }
    LaunchedEffect(animated, reduceMotion, active, requested) {
        if (animated == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return@LaunchedEffect
        if (reduceMotion || played >= requested) return@LaunchedEffect
        if (!active) {
            animated.stop()
            return@LaunchedEffect
        }
        play(animated) {
            played = requested
            if (restsOnFirstFrame) rest++
        }
    }
    val label = stringResource(R.string.state_animation_replay)
    Box(
        modifier = modifier
            .size(size)
            .testTag(StateAnimationTags.ANIMATION)
            .then(
                if (reduceMotion || onReplay == null || animated == null) Modifier else Modifier.clickable(
                    interactionSource = null,
                    indication = null,
                    role = Role.Button,
                    onClickLabel = label,
                ) { if (played >= requested) onReplay(played) }.semantics { contentDescription = label },
            )
            .drawBehind {
                if (tick < 0) return@drawBehind
                drawable.setBounds(0, 0, this.size.width.toInt(), this.size.height.toInt())
                drawIntoCanvas { drawable.draw(it.nativeCanvas) }
            },
    )
}

/** [webp] from its first frame, animated where the platform decodes it so, else that frame still. */
private fun decodeArt(context: Context, @RawRes webp: Int): Drawable =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        runCatching { ImageDecoder.decodeDrawable(ImageDecoder.createSource(context.resources, webp)) }.getOrNull()
            ?: BitmapDrawable(context.resources, BitmapFactory.decodeResource(context.resources, webp))
    } else {
        BitmapDrawable(context.resources, BitmapFactory.decodeResource(context.resources, webp))
    }

/** Plays [drawable] once from its first frame, then [ended]; a stop before the end tells nothing. */
@RequiresApi(Build.VERSION_CODES.P)
private suspend fun play(drawable: AnimatedImageDrawable, ended: () -> Unit) {
    kotlinx.coroutines.suspendCancellableCoroutine { done ->
        val callback = object : Animatable2.AnimationCallback() {
            override fun onAnimationEnd(d: Drawable?) {
                drawable.unregisterAnimationCallback(this)
                if (done.isActive) done.resumeWith(Result.success(Unit))
            }
        }
        drawable.repeatCount = 0
        drawable.registerAnimationCallback(callback)
        drawable.start()
        done.invokeOnCancellation {
            drawable.unregisterAnimationCallback(callback)
            drawable.stop()
        }
    }
    ended()
}
