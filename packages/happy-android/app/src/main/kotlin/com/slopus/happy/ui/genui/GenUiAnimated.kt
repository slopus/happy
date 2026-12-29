package com.slopus.happy.ui.genui

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.graphics.drawable.Animatable2
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import android.util.LruCache
import androidx.annotation.RequiresApi
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.onVisibilityChanged
import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import com.slopus.happy.genui.Animate
import com.slopus.happy.genui.LastFrame
import com.slopus.happy.ui.components.rememberReduceMotion
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.max
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

/** Which animated pictures have been shown since the app started, by their digest's key, and the frame each rests on. */
internal object AnimatedPictures {
    private val played = ConcurrentHashMap.newKeySet<String>()
    private val rests = object : LruCache<String, Bitmap>(16 * 1024) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.allocationByteCount / 1024
    }

    fun played(key: String): Boolean = key in played

    /** Marks [key] played; whether it hadn't been. */
    fun play(key: String): Boolean = played.add(key)

    private fun id(key: String, size: IntSize) = "$key@${size.width}x${size.height}"

    fun rest(key: String, size: IntSize): Bitmap? = rests[id(key, size)]

    fun rest(key: String, size: IntSize, frame: Bitmap) { rests.put(id(key, size), frame) }

    /** The pixels to decode [picture] at to fill [box], never more than it has. */
    fun target(picture: IntSize, box: IntSize): IntSize {
        val scale = max(box.width.toFloat() / picture.width, box.height.toFloat() / picture.height).coerceAtMost(1f)
        return IntSize((picture.width * scale).toInt().coerceAtLeast(1), (picture.height * scale).toInt().coerceAtLeast(1))
    }

    @RequiresApi(Build.VERSION_CODES.P)
    fun decode(bytes: ByteArray, box: IntSize): AnimatedImageDrawable? = runCatching {
        ImageDecoder.decodeDrawable(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, info, _ ->
            val size = target(IntSize(info.size.width, info.size.height), box)
            decoder.setTargetSize(size.width, size.height)
        } as? AnimatedImageDrawable
    }.getOrNull()
}

/**
 * The frames of an animated picture over its still, as [animate] says
 * (RENDER.md, Animated pictures), for the digest [key] names. It rests on its
 * first frame until it has played, then on its last. On touch, a touch down
 * plays it once; a pointer over it plays a hovering one until it leaves, and
 * the play it is in to its end. It is paused off screen and in the
 * background, and never plays with animations removed. [onShown] hears
 * whether these frames stand in the still's place: not on the first frame,
 * below Android 9, or for a file the system doesn't animate (an APNG).
 */
@Composable
internal fun AnimatedPicture(key: String, bytes: ByteArray, animate: Animate, modifier: Modifier, onShown: (Boolean) -> Unit) {
    val still = rememberReduceMotion()
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    var onScreen by remember { mutableStateOf(false) }
    val visible = onScreen && lifecycle.isAtLeast(Lifecycle.State.STARTED)
    var size by remember { mutableStateOf(IntSize.Zero) }
    var hovered by remember { mutableStateOf(false) }
    var touches by remember { mutableIntStateOf(0) }
    val greets = animate == Animate.Once || animate == Animate.OnceHover
    val hovers = animate == Animate.Hover || animate == Animate.OnceHover

    // It played before this place showed it, or never will: its last frame from the start.
    var ended by remember(key) { mutableStateOf(animate != Animate.Always && (AnimatedPictures.played(key) || still && greets)) }
    val rest by produceState<Bitmap?>(null, size, ended) {
        if (!ended || size == IntSize.Zero) return@produceState
        value = AnimatedPictures.rest(key, size) ?: withContext(Dispatchers.Default) {
            LastFrame.of(bytes, size)?.also { AnimatedPictures.rest(key, size, it) }
        }
    }

    val drawable by produceState<Drawable?>(null, size, still) {
        value = null
        if (still || size == IntSize.Zero || Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return@produceState
        value = withContext(Dispatchers.Default) { AnimatedPictures.decode(bytes, size) }
    }
    // Bumped as each frame comes due: what makes the box draw again.
    var tick by remember { mutableIntStateOf(0) }
    var started by remember(drawable) { mutableStateOf(false) }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) (drawable as? AnimatedImageDrawable)?.let { moving ->
        DisposableEffect(moving) {
            moving.callback = object : Drawable.Callback {
                override fun invalidateDrawable(who: Drawable) { tick++ }
                override fun scheduleDrawable(who: Drawable, what: Runnable, `when`: Long) {}
                override fun unscheduleDrawable(who: Drawable, what: Runnable) {}
            }
            onDispose { moving.callback = null; moving.stop() }
        }
        val playing = remember(moving) { booleanArrayOf(false) }
        LaunchedEffect(moving, visible) {
            if (!visible) return@LaunchedEffect
            if (animate == Animate.Always) {
                moving.repeatCount = AnimatedImageDrawable.REPEAT_INFINITE
                started = true
                moving.start()
                try { awaitCancellation() } finally { moving.stop() }
            }
            suspend fun once() {
                playing[0] = true
                started = true
                moving.playOnce()
                playing[0] = false
                AnimatedPictures.play(key)
            }
            // One that left the screen in its play goes on with it.
            if (playing[0] || greets && AnimatedPictures.play(key)) once() else if (greets) ended = true
            while (true) {
                val seen = touches
                snapshotFlow { hovers && hovered || touches != seen }.first { it }
                once()
            }
        }
    }
    val shown = started || rest != null
    LaunchedEffect(shown) { onShown(shown) }
    DisposableEffect(Unit) { onDispose { onShown(false) } }

    Box(
        modifier
            .onSizeChanged { size = it }
            .onVisibilityChanged(minFractionVisible = 0f) { onScreen = it }
            .pointerInput(Unit) {
                // Seen on the way down, never taken: a tap still opens the viewer.
                awaitPointerEventScope {
                    while (true) {
                        val event = awaitPointerEvent(PointerEventPass.Initial)
                        val mouse = event.changes.any { it.type == PointerType.Mouse }
                        when (event.type) {
                            PointerEventType.Enter -> if (mouse) hovered = true
                            PointerEventType.Exit -> hovered = false
                            PointerEventType.Press -> if (!mouse) touches++
                        }
                    }
                }
            }
            .drawBehind {
                if (tick < 0) return@drawBehind
                val picture = drawable.takeIf { started }
                val frame = rest
                val (width, height) = when {
                    picture != null -> picture.intrinsicWidth to picture.intrinsicHeight
                    frame != null -> frame.width to frame.height
                    else -> return@drawBehind
                }
                // Cropped and centred, as the still is.
                val scale = max(this.size.width / width, this.size.height / height)
                val left = ((this.size.width - width * scale) / 2).toInt()
                val top = ((this.size.height - height * scale) / 2).toInt()
                val bounds = android.graphics.Rect(left, top, left + (width * scale).toInt() + 1, top + (height * scale).toInt() + 1)
                drawIntoCanvas {
                    if (picture != null) {
                        picture.bounds = bounds
                        picture.draw(it.nativeCanvas)
                    } else if (frame != null) {
                        it.nativeCanvas.drawBitmap(frame, null, bounds, null)
                    }
                }
            },
    )
}

/** Plays it one time from its first frame, or from where it was stopped; stopped where it is when cancelled. */
@RequiresApi(Build.VERSION_CODES.P)
private suspend fun AnimatedImageDrawable.playOnce() = suspendCancellableCoroutine<Unit> { done ->
    val callback = object : Animatable2.AnimationCallback() {
        override fun onAnimationEnd(drawable: Drawable?) {
            unregisterAnimationCallback(this)
            if (done.isActive) done.resumeWith(Result.success(Unit))
        }
    }
    // Once, whatever the file says.
    repeatCount = 0
    registerAnimationCallback(callback)
    start()
    done.invokeOnCancellation {
        unregisterAnimationCallback(callback)
        stop()
    }
}
