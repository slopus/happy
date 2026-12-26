package com.slopus.happy.ui.components

import android.content.Context
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import coil3.BitmapImage
import coil3.Image
import coil3.ImageLoader
import coil3.compose.AsyncImage
import coil3.compose.AsyncImagePainter
import coil3.decode.DataSource
import coil3.decode.Decoder
import coil3.disk.DiskCache
import coil3.disk.directory
import coil3.memory.MemoryCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.transitionFactory
import coil3.serviceLoaderEnabled
import coil3.transition.CrossfadeTransition
import coil3.transition.Transition
import com.slopus.happy.ui.attach.GalleryThumbFetcher
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/**
 * The app's one image loader (Coil 3), for every picture that isn't
 * bundled: profile pictures by URL, markdown images, decrypted
 * attachments. A memory cache (a fifth of the app's memory budget) and a
 * 128 MB disk cache for URLs, as expo-image keeps; downloads on its own
 * OkHttp client with no Happy headers, since these URLs are third-party.
 */
object HappyImageLoader {
    @Volatile private var instance: ImageLoader? = null

    fun get(context: Context): ImageLoader = instance ?: synchronized(this) {
        instance ?: build(context.applicationContext).also { instance = it }
    }

    private fun build(context: Context): ImageLoader {
        val client = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .build()
        return ImageLoader.Builder(context)
            // Only the components named here: coil-gif would otherwise animate every GIF and WebP,
            // where a Feed post asks for its animated decoder itself (RemoteImage's `decoder`).
            .serviceLoaderEnabled(false)
            .components {
                add(OkHttpNetworkFetcherFactory(callFactory = { client }))
                // The attachment sheet's grid: the system's thumbnails of the gallery.
                add(GalleryThumbFetcher.Factory())
                add(GalleryThumbFetcher.Key())
            }
            .memoryCache { MemoryCache.Builder().maxSizePercent(context, 0.2).build() }
            .diskCache { DiskCache.Builder().directory(imageCacheDir(context)).maxSizeBytes(128L * 1024 * 1024).build() }
            .transitionFactory(DownloadFade)
            .build()
    }

    /** Logout: both caches emptied, or the disk one's directory removed if no loader was built yet. */
    fun clear(context: Context) {
        val loader = synchronized(this) { instance }
        if (loader != null) {
            loader.memoryCache?.clear()
            // Through the cache itself: it keeps a journal in that directory.
            loader.diskCache?.clear()
        } else {
            imageCacheDir(context.applicationContext ?: context).deleteRecursively()
        }
    }

    private fun imageCacheDir(context: Context) = context.cacheDir.resolve("images")

    /** The picture dissolving in over its placeholder (iOS `ImageFade`, 5ebfc1c0b). */
    const val FADE_MS = 200
}

/** Whether a picture was already on this phone: decoded in memory, a file, or in the disk cache. */
private val DataSource.isHere: Boolean get() = this == DataSource.MEMORY_CACHE || this == DataSource.DISK

/** Dissolves a picture in once it has been downloaded; one already on this phone is there at once (iOS's `ImageFade.show(fade:)`). */
internal val DownloadFade: Transition.Factory = CrossfadeTransition.Factory(HappyImageLoader.FADE_MS).let { fade ->
    Transition.Factory { target, result ->
        (if (result is SuccessResult && result.dataSource.isHere) Transition.Factory.NONE else fade).create(target, result)
    }
}

/** Tests swap the loader (coil-test's fake engine); the app uses [HappyImageLoader]. */
val LocalImageLoader = staticCompositionLocalOf<ImageLoader?> { null }

@Composable
fun rememberImageLoader(): ImageLoader {
    val local = LocalImageLoader.current
    val context = LocalContext.current
    return local ?: remember(context) { HappyImageLoader.get(context) }
}

/** A remote picture's progress, for placeholders and error badges. */
enum class RemoteImageState { Loading, Success, Error }

object RemoteImageTags {
    const val IMAGE = "remote-image"
    const val PLACEHOLDER = "remote-image.placeholder"
}

/** http(s) URLs load through [RemoteImage]; `data:` URIs and files have their own paths. */
fun isRemoteImageUrl(url: String?): Boolean = url != null && (url.startsWith("https://", ignoreCase = true) || url.startsWith("http://", ignoreCase = true))

/** A picture kept on this phone (`file://`), which [RemoteImage] also loads: an agent connection's own picture. */
fun isFileImageUri(uri: String?): Boolean = uri != null && uri.startsWith("file://", ignoreCase = true)

/**
 * What the shared loader already holds in memory under [cacheKey] (a
 * thumbnail drawn in the chat), for a larger view of the same picture to
 * show from its first frame while its own reads; null when it holds nothing.
 */
@Composable
fun rememberMemoryImage(cacheKey: String): ImageBitmap? {
    val loader = rememberImageLoader()
    return remember(loader, cacheKey) { (loader.memoryCache?.get(MemoryCache.Key(cacheKey))?.image as? BitmapImage)?.bitmap?.asImageBitmap() }
}

/**
 * A picture loaded by the shared loader: [model] is a URL, or decrypted
 * bytes with a [cacheKey] (an attachment ref) so they are decoded once.
 * [background] shows until the picture lands and stays if it never does.
 * [placeholder] (a thumbhash) is drawn over it the same way, at
 * [contentScale] as expo-image draws a thumbhash, and the picture dissolves
 * in over it in 0.2 s (iOS `ImageFade`); a picture already on this phone (the
 * memory or disk cache, a file), or any under Reduce Motion, replaces it at
 * once. Bytes don't say where they came from: their caller does ([fades]).
 */
@Composable
fun RemoteImage(
    model: Any?,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    contentScale: ContentScale = ContentScale.Crop,
    alignment: Alignment = Alignment.Center,
    background: Color = Color.Transparent,
    cacheKey: String? = null,
    placeholder: ImageBitmap? = null,
    /** Decodes this one picture: an animated cover's frames. Others take the loader's still decoders. */
    decoder: Decoder.Factory? = null,
    onState: (RemoteImageState) -> Unit = {},
    /** What was decoded, once it shows: an animated cover's drawable, to pause. */
    onImage: (Image) -> Unit = {},
    /** False: the picture shows at once rather than dissolving in (a plugin's logo, bytes that were already on this phone). */
    fades: Boolean = true,
) {
    val context = LocalContext.current
    val loader = rememberImageLoader()
    val still = rememberReduceMotion() || !fades
    val request = remember(model, cacheKey, context, still, decoder) {
        ImageRequest.Builder(context)
            .data(model)
            .apply { if (cacheKey != null) memoryCacheKey(cacheKey) }
            .transitionFactory(if (still) Transition.Factory.NONE else DownloadFade)
            .apply { if (decoder != null) decoderFactory(decoder) }
            .build()
    }
    var state by remember(request) { mutableStateOf(RemoteImageState.Loading) }
    val placeholderAlpha = remember(request) { Animatable(1f) }
    var wasHere by remember(request) { mutableStateOf(false) }
    Box(modifier.background(if (state == RemoteImageState.Success) Color.Transparent else background)) {
        if (placeholder != null && placeholderAlpha.value > 0f) {
            Image(
                bitmap = placeholder,
                contentDescription = null,
                contentScale = contentScale,
                alignment = alignment,
                modifier = Modifier
                    .matchParentSize()
                    .graphicsLayer { alpha = placeholderAlpha.value }
                    .testTag(RemoteImageTags.PLACEHOLDER),
            )
        }
        AsyncImage(
            model = request,
            contentDescription = contentDescription,
            imageLoader = loader,
            contentScale = contentScale,
            alignment = alignment,
            modifier = Modifier.matchParentSize().testTag(RemoteImageTags.IMAGE),
            onState = { painterState ->
                val next = when (painterState) {
                    is AsyncImagePainter.State.Success -> RemoteImageState.Success
                    is AsyncImagePainter.State.Error -> RemoteImageState.Error
                    else -> RemoteImageState.Loading
                }
                if (next != state) {
                    state = next
                    onState(next)
                }
                if (painterState is AsyncImagePainter.State.Success) {
                    wasHere = painterState.result.dataSource.isHere
                    onImage(painterState.result.image)
                }
            },
        )
    }
    LaunchedEffect(state) {
        if (state == RemoteImageState.Success) {
            if (wasHere || still) placeholderAlpha.snapTo(0f) else placeholderAlpha.animateTo(0f, tween(HappyImageLoader.FADE_MS))
        } else {
            placeholderAlpha.snapTo(1f)
        }
    }
}
