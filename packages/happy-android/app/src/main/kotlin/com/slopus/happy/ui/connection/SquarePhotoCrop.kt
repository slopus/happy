package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.exifinterface.media.ExifInterface
import com.slopus.happy.R
import com.slopus.happy.ui.components.PageDialog
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * A picture of the person's for a task, Space or channel, square as the server takes only
 * square ones (Steve): one already square goes up as it is, any other first through
 * [SquareCropScreen], where the person places the square. Either is sent as a JPEG of at
 * most [MAX_SIDE] a side.
 */
object SquarePhoto {
    const val MAX_SIDE = 1024
    /** The longest side a picture is decoded at for cropping: room to zoom in and still fill [MAX_SIDE]. */
    private const val SOURCE_MAX = 2048
    private const val QUALITY = 90

    /** [open] decoded upright, its long side at most 2048; [open] is called more than once. Throws [IOException] when it isn't an image. */
    fun decode(open: () -> InputStream): Bitmap {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        open().use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw IOException("Not an image")
        val orientation = try {
            open().use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
        } catch (_: IOException) {
            ExifInterface.ORIENTATION_NORMAL
        }
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= SOURCE_MAX) sample *= 2
        val decoded = open().use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample }) }
            ?: throw IOException("Not an image")
        val scale = min(1f, SOURCE_MAX.toFloat() / max(decoded.width, decoded.height))
        val matrix = Matrix().apply {
            postScale(scale, scale)
            when (orientation) {
                ExifInterface.ORIENTATION_ROTATE_90, ExifInterface.ORIENTATION_TRANSPOSE -> postRotate(90f)
                ExifInterface.ORIENTATION_ROTATE_180 -> postRotate(180f)
                ExifInterface.ORIENTATION_ROTATE_270, ExifInterface.ORIENTATION_TRANSVERSE -> postRotate(270f)
            }
            when (orientation) {
                ExifInterface.ORIENTATION_FLIP_HORIZONTAL, ExifInterface.ORIENTATION_TRANSPOSE -> postScale(-1f, 1f)
                ExifInterface.ORIENTATION_FLIP_VERTICAL, ExifInterface.ORIENTATION_TRANSVERSE -> postScale(1f, -1f)
            }
        }
        if (matrix.isIdentity) return decoded
        return Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true).also { if (it !== decoded) decoded.recycle() }
    }

    /** The square [crop] of [bitmap] (its whole, when square), at most [MAX_SIDE] a side, as a JPEG. */
    fun jpeg(bitmap: Bitmap, crop: android.graphics.Rect = android.graphics.Rect(0, 0, bitmap.width, bitmap.height)): ByteArray {
        val side = min(crop.width(), crop.height())
        val target = min(side, MAX_SIDE)
        val cut = Bitmap.createBitmap(bitmap, crop.left, crop.top, side, side)
        val out = if (target == side) cut else Bitmap.createScaledBitmap(cut, target, target, true)
        return ByteArrayOutputStream().use { stream ->
            if (!out.compress(Bitmap.CompressFormat.JPEG, QUALITY, stream)) throw IOException("JPEG encode failed")
            stream.toByteArray()
        }.also {
            if (out !== cut) out.recycle()
            if (cut !== bitmap) cut.recycle()
        }
    }
}

/**
 * Where a picture of [width] x [height] lies under the crop's square of side [frame] (all in
 * pixels): drawn at [scale], its top-left at [offset] from the square's. It always covers the
 * square, from just covering it ([fit]) to eight times that.
 */
@Immutable
data class SquareCropView(val width: Int, val height: Int, val frame: Float, val scale: Float, val offset: Offset) {
    /** The part of the picture inside the square, in its own pixels. */
    val source: android.graphics.Rect get() {
        val side = (frame / scale).roundToInt().coerceAtMost(min(width, height))
        val left = (-offset.x / scale).roundToInt().coerceIn(0, width - side)
        val top = (-offset.y / scale).roundToInt().coerceIn(0, height - side)
        return android.graphics.Rect(left, top, left + side, top + side)
    }

    /** Moved by [pan] and zoomed by [zoom] about [centroid] (from the square's top-left), still covering the square. */
    fun moved(pan: Offset, zoom: Float, centroid: Offset): SquareCropView {
        val least = frame / min(width, height)
        val next = (scale * zoom).coerceIn(least, least * 8)
        val moved = centroid - (centroid - offset) * (next / scale) + pan
        return copy(scale = next, offset = clamp(moved, next))
    }

    private fun clamp(at: Offset, s: Float) = Offset(at.x.coerceIn(frame - width * s, 0f), at.y.coerceIn(frame - height * s, 0f))

    companion object {
        /** Just covering the square, centred. */
        fun fit(width: Int, height: Int, frame: Float): SquareCropView {
            val s = frame / min(width, height)
            return SquareCropView(width, height, frame, s, Offset((frame - width * s) / 2, (frame - height * s) / 2))
        }
    }
}

object SquareCropTags {
    const val SCREEN = "squareCrop"
    const val FRAME = "squareCrop.frame"
    const val CANCEL = "squareCrop.cancel"
    const val USE = "squareCrop.use"
}

/** The crop's measures: the square 24 in from the narrower side, the bar's buttons 48 high. */
object SquareCropSpec {
    val inset = 24.dp
    val button = 48.dp
    val border = 1.5.dp
    val title = happyTextStyle(17, 22, weight = FontWeight.SemiBold)
    val action = happyTextStyle(17, 22, weight = FontWeight.SemiBold)
}

/**
 * Steve's crop for a picture that isn't square: on black, the picture under a square frame the
 * person pans and pinch-zooms, dimmed outside it, the title above and Cancel and Use below.
 * Use hands on the part of [bitmap] inside the square, in its pixels.
 */
@Composable
fun SquareCropScreen(bitmap: Bitmap, onCancel: () -> Unit, onUse: (android.graphics.Rect) -> Unit) {
    val image: ImageBitmap = remember(bitmap) { bitmap.asImageBitmap() }
    Column(Modifier.fillMaxSize().background(Color.Black).windowInsetsPadding(WindowInsets.safeDrawing).testTag(SquareCropTags.SCREEN)) {
        Text(
            stringResource(R.string.entity_icon_crop_title), style = SquareCropSpec.title, color = Color.White,
            modifier = Modifier.align(Alignment.CenterHorizontally).padding(top = 16.dp, bottom = 8.dp),
        )
        var view by remember(bitmap) { mutableStateOf<SquareCropView?>(null) }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val box = Size(constraints.maxWidth.toFloat(), constraints.maxHeight.toFloat())
            val inset = with(androidx.compose.ui.platform.LocalDensity.current) { SquareCropSpec.inset.toPx() }
            val frame = min(box.width, box.height) - inset * 2
            val corner = Offset((box.width - frame) / 2, (box.height - frame) / 2)
            val shown = view?.takeIf { it.frame == frame } ?: SquareCropView.fit(bitmap.width, bitmap.height, frame).also { view = it }
            Canvas(
                Modifier.fillMaxSize().pointerInput(bitmap, frame) {
                    detectTransformGestures { centroid, pan, zoom, _ ->
                        view = (view ?: return@detectTransformGestures).moved(pan, zoom, centroid - corner)
                    }
                },
            ) {
                val at = corner + shown.offset
                drawImage(
                    image,
                    dstOffset = IntOffset(at.x.roundToInt(), at.y.roundToInt()),
                    dstSize = IntSize((bitmap.width * shown.scale).roundToInt(), (bitmap.height * shown.scale).roundToInt()),
                )
                val outside = Path().apply {
                    fillType = PathFillType.EvenOdd
                    addRect(androidx.compose.ui.geometry.Rect(Offset.Zero, size))
                    addRect(androidx.compose.ui.geometry.Rect(corner, Size(frame, frame)))
                }
                drawPath(outside, Color.Black.copy(alpha = 0.6f))
                drawRect(Color.White, corner, Size(frame, frame), style = Stroke(SquareCropSpec.border.toPx()))
            }
            // The square itself, for what measures it.
            val side = with(androidx.compose.ui.platform.LocalDensity.current) { frame.toDp() }
            Box(Modifier.offset { IntOffset(corner.x.roundToInt(), corner.y.roundToInt()) }.size(side).testTag(SquareCropTags.FRAME))
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            CropAction(stringResource(R.string.common_cancel), SquareCropTags.CANCEL, onCancel)
            CropAction(stringResource(R.string.entity_icon_crop_use), SquareCropTags.USE) { view?.let { onUse(it.source) } }
        }
    }
}

@Composable
private fun CropAction(label: String, tag: String, onClick: () -> Unit) = Text(
    label, style = SquareCropSpec.action, color = Color.White,
    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button, onClick = onClick)
        .heightIn(min = SquareCropSpec.button).padding(horizontal = 16.dp, vertical = 13.dp).testTag(tag),
)

/**
 * The photo picker for a task's, Space's or channel's picture ([SquarePhoto]): it opens for a
 * target, and hands [onPicked] the square JPEG once the person has one, through
 * [SquareCropScreen] when the picture isn't square. Cancel there sends nothing.
 */
@Composable
internal fun rememberSquarePhotoPicker(onPicked: (target: String, ByteArray) -> Unit, onFailed: (Exception) -> Unit): (target: String) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val picked by rememberUpdatedState(onPicked)
    val failed by rememberUpdatedState(onFailed)
    var target by rememberSaveable { mutableStateOf<String?>(null) }
    var cropping by remember { mutableStateOf<Pair<String, Bitmap>?>(null) }
    fun attempt(block: suspend () -> Unit) = scope.launch {
        try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            failed(e)
        }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        val forTarget = target
        target = null
        if (uri == null || forTarget == null) return@rememberLauncherForActivityResult
        attempt {
            val bitmap = withContext(Dispatchers.IO) { SquarePhoto.decode { context.contentResolver.openInputStream(uri) ?: throw IOException("Unreadable") } }
            if (bitmap.width == bitmap.height) picked(forTarget, withContext(Dispatchers.Default) { SquarePhoto.jpeg(bitmap) })
            else cropping = forTarget to bitmap
        }
    }
    cropping?.let { (forTarget, bitmap) ->
        PageDialog({ cropping = null }, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
            SquareCropScreen(bitmap, onCancel = { cropping = null }) { crop ->
                cropping = null
                attempt { picked(forTarget, withContext(Dispatchers.Default) { SquarePhoto.jpeg(bitmap, crop) }) }
            }
        }
    }
    return { forTarget ->
        target = forTarget
        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }
}

/**
 * The photo picker for a custom icon's artwork: it opens for a target and the colour chosen in
 * the icon picker, and hands [onPicked] the artwork as [com.slopus.happy.agent.EntityIconArtwork]
 * prepares it. No crop: the server trims artwork to its ink.
 */
@Composable
internal fun rememberArtworkPicker(onPicked: (target: String, color: String, png: ByteArray) -> Unit, onFailed: (Exception) -> Unit): (target: String, color: String) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val picked by rememberUpdatedState(onPicked)
    val failed by rememberUpdatedState(onFailed)
    var asked by rememberSaveable { mutableStateOf<List<String>?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        val (forTarget, color) = asked ?: return@rememberLauncherForActivityResult
        asked = null
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val png = try {
                withContext(Dispatchers.IO) { com.slopus.happy.agent.EntityIconArtwork.prepare { context.contentResolver.openInputStream(uri) ?: throw IOException("Unreadable") } }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failed(e)
                return@launch
            }
            picked(forTarget, color, png)
        }
    }
    return { forTarget, color ->
        asked = listOf(forTarget, color)
        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
    }
}
