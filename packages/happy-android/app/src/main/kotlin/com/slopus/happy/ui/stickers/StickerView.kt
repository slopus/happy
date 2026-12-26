package com.slopus.happy.ui.stickers

import android.graphics.Bitmap
import android.graphics.drawable.Animatable2
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.Drawable
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.withResumed
import com.slopus.happy.conversation.MediaItem
import com.slopus.happy.stickers.Sticker
import com.slopus.happy.stickers.StickerArt
import com.slopus.happy.stickers.stickerSize
import com.slopus.happy.media.PicturePlace
import com.slopus.happy.ui.components.onSeen
import com.slopus.happy.ui.components.picturePlace
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.components.rememberThumbHash
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

object StickerTags {
    /** A sticker drawn, wherever it stands. */
    const val STICKER = "sticker"
    /** One held in a grid, shown large. */
    const val PREVIEW = "sticker.preview"
    const val MESSAGE = "sticker.message"
    const val TIME = "sticker.message.time"
    const val NAME = "sticker.message.name"
    const val MENU_VIEW_PACK = "sticker.menu.viewPack"
}

/** A sticker to draw: what its picture is kept under, its shape before the bytes come, and where they come from. */
@Stable
class StickerPicture(
    /** Its digest, or, where none is known, what names the item alone. */
    val key: String,
    val width: Double?,
    val height: Double?,
    val thumbhash: String?,
    val animated: Boolean,
    val read: suspend (StickerArt) -> ByteArray,
) {
    /** The box it stands in, its longest side [longest]. */
    fun size(longest: Float): DpSize = stickerSize(width, height, longest).let { (w, h) -> DpSize(w.dp, h.dp) }

    companion object {
        fun of(sticker: Sticker) = StickerPicture(
            sticker.image.digest, sticker.image.width.toDouble(), sticker.image.height.toDouble(), sticker.image.thumbhash, sticker.image.animated,
        ) { art -> art.images.read(sticker.image.digest, sticker.image.url) }

        /**
         * One a message carries: the server's sticker under its digest,
         * once for every chat, else the message's own file ([load]), which
         * may be a still preview, so it is kept nowhere.
         */
        fun of(item: MediaItem, itemKey: String, load: suspend () -> ByteArray) = StickerPicture(
            item.digest ?: itemKey, item.width, item.height, item.thumbhash, item.animated,
        ) { art ->
            val digest = item.digest
            if (digest == null) load() else try {
                art.images.read(digest)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                load()
            }
        }
    }
}

/** What a sticker's play asks for and how far it is; [play] once more. */
@Stable
class StickerPlay {
    internal var asks by mutableIntStateOf(0)

    fun play() {
        asks++
    }
}

/**
 * One sticker in a box of [size], which its picture fills: laid out from
 * its stated shape, its ThumbHash (alpha kept) until the bytes are here.
 *
 * - **Outline and shadow** ([outlined]): a 1.5 white outline at 85% and a
 *   shadow (0 1, blur 3, black 18%) that follow the picture's alpha, never
 *   its box, the same in light and dark
 *   ([com.slopus.happy.stickers.StickerOutlineSpec]). They reach past the
 *   box, are drawn once per picture off the main thread and kept. They are
 *   only ever those of the frame drawn: the first frame's until it plays,
 *   neither while it moves (outlining each frame would drop some), and
 *   those of the last frame once it is held, faded in.
 * - **Plays** once when half of it is first on screen ([place] names this
 *   showing, so scrolling back plays nothing), holds its last frame, and
 *   once more each time [play] asks; never loops. With animations removed
 *   it is still until asked. Below Android 9 it is its first frame.
 * - A picture that couldn't be read is asked for again when [play] is.
 */
@Composable
fun StickerView(
    picture: StickerPicture,
    art: StickerArt,
    size: DpSize,
    modifier: Modifier = Modifier,
    outlined: Boolean = true,
    /** Names this showing of it: it plays by itself once here. Null never plays by itself. */
    place: String? = null,
    play: StickerPlay? = null,
) {
    val density = LocalDensity.current
    val pixels = with(density) { IntSize(size.width.toPx().roundToInt().coerceAtLeast(1), size.height.toPx().roundToInt().coerceAtLeast(1)) }
    val key = picture.key
    val last = place != null && art.played(place) && art.still(key, pixels.width, pixels.height, last = true) != null
    val shown = remember(key, pixels, density.density) { Shown(key, pixels, art, density.density, last) }
    val reduceMotion = rememberReduceMotion()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(shown, outlined) { shown.settle(picture, outlined) }
    var seen by remember(shown) { mutableStateOf(false) }
    // Asks made before this showing was made aren't its own.
    val asked = remember(shown) { play?.asks ?: 0 }
    if (picture.animated && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        LaunchedEffect(shown, reduceMotion, outlined) {
            snapshotFlow { (play?.asks ?: 0) to (seen && !reduceMotion) }.collectLatest { (asks, ready) ->
                val itself = ready && place != null && !art.played(place)
                if (asks == shown.answered + asked && !itself) return@collectLatest
                shown.answered = asks - asked
                lifecycle.withResumed { }
                if (place != null) art.markPlayed(place)
                shown.play(picture, outlined)
            }
        }
    } else if (play != null) {
        LaunchedEffect(shown, outlined) { snapshotFlow { play.asks }.collectLatest { if (it != asked && shown.still == null) shown.settle(picture, outlined) } }
    }
    val placeholder = if (shown.still == null) rememberThumbHash(picture.thumbhash) else null
    Box(
        modifier
            .size(size)
            .testTag(StickerTags.STICKER)
            .then(if (shown.still == null) Modifier.picturePlace(shown.place) else Modifier)
            .then(if (picture.animated && place != null) Modifier.onSeen(place) { seen = true } else Modifier)
            .drawBehind { with(shown) { draw(placeholder) } },
    )
}

/** One sticker's drawing where it stands: the still it shows, the outline round it, and the play going on. */
@Stable
private class Shown(private val key: String, private val pixels: IntSize, private val art: StickerArt, private val density: Float, private var last: Boolean) {
    /** Where it stands, for reading its picture in its turn. */
    val place = PicturePlace()
    var still by mutableStateOf(art.still(key, pixels.width, pixels.height, last)?.asImageBitmap())
        private set
    private var outline by mutableStateOf(art.outline(key, pixels.width, pixels.height, last)?.asImageBitmap())
    private var moving by mutableStateOf<Drawable?>(null)
    /** Bumped by the drawable as each frame comes due: what makes the box draw again. */
    private var tick by mutableIntStateOf(0)
    private val outlineAlpha = Animatable(1f)
    private val margin = StickerArt.margin(density)
    /** How many of the asks to play were taken. */
    var answered = 0
    private var bytes: ByteArray? = null

    private suspend fun bytes(picture: StickerPicture): ByteArray? = bytes ?: try {
        withContext(place) { picture.read(art) }.also { bytes = it }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    /** Reads, decodes and outlines what isn't kept already. */
    suspend fun settle(picture: StickerPicture, outlined: Boolean) {
        if (still == null) {
            val read = bytes(picture) ?: return
            still = art.decode(key, read, pixels.width, pixels.height)?.asImageBitmap()
        }
        if (!outlined || outline != null) return
        val of = last
        val around = art.outlined(key, pixels.width, pixels.height, density, of)?.asImageBitmap()
        // Played to its end meanwhile: this would be the first frame's outline round the last.
        if (of == last) outline = around
    }

    /** Plays it once from its first frame and holds the last. */
    @RequiresApi(Build.VERSION_CODES.P)
    suspend fun play(picture: StickerPicture, outlined: Boolean) {
        val read = bytes(picture) ?: return
        val drawable = art.animation(read, pixels.width, pixels.height) ?: return
        drawable.callback = object : Drawable.Callback {
            override fun invalidateDrawable(who: Drawable) { tick++ }
            override fun scheduleDrawable(who: Drawable, what: Runnable, `when`: Long) {}
            override fun unscheduleDrawable(who: Drawable, what: Runnable) {}
        }
        drawable.setBounds(0, 0, pixels.width, pixels.height)
        moving = drawable
        var ended = false
        try {
            drawable.playOnce()
            ended = true
            val frame = Bitmap.createBitmap(pixels.width, pixels.height, Bitmap.Config.ARGB_8888)
            drawable.draw(android.graphics.Canvas(frame))
            art.keepLast(key, frame)
            last = true
            outline = null
            still = frame.asImageBitmap()
            moving = null
            if (outlined) {
                val around = art.outlined(key, pixels.width, pixels.height, density, last = true)?.asImageBitmap()
                outlineAlpha.snapTo(0f)
                outline = around
                outlineAlpha.animateTo(1f, tween(FADE_MS))
            }
        } finally {
            drawable.callback = null
            if (!ended) {
                // Asked again, or gone from the screen: the next play starts from what is kept.
                drawable.stop()
                moving = null
            }
        }
    }

    fun DrawScope.draw(placeholder: ImageBitmap?) {
        val drawn = still
        if (drawn == null) {
            placeholder?.let { drawImage(it, dstSize = IntSize(size.width.roundToInt(), size.height.roundToInt())) }
            return
        }
        val playing = moving
        if (playing == null) outline?.let { drawImage(it, topLeft = Offset(-margin.toFloat(), -margin.toFloat()), alpha = outlineAlpha.value) }
        if (playing != null && tick >= 0) drawIntoCanvas { playing.draw(it.nativeCanvas) } else drawImage(drawn)
    }

    private companion object {
        const val FADE_MS = 120
    }
}

/** Plays this once from its first frame; returns as it ends. */
@RequiresApi(Build.VERSION_CODES.P)
private suspend fun AnimatedImageDrawable.playOnce() = kotlinx.coroutines.suspendCancellableCoroutine<Unit> { done ->
    repeatCount = 0
    val callback = object : Animatable2.AnimationCallback() {
        override fun onAnimationEnd(drawable: Drawable?) {
            unregisterAnimationCallback(this)
            if (done.isActive) done.resumeWith(Result.success(Unit))
        }
    }
    registerAnimationCallback(callback)
    start()
    done.invokeOnCancellation {
        unregisterAnimationCallback(callback)
        stop()
    }
}
