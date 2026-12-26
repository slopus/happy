package com.slopus.happy.ui.components

import android.graphics.drawable.Drawable
import android.provider.Settings
import android.view.View
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import coil3.ImageLoader
import coil3.decode.DataSource
import coil3.intercept.Interceptor
import coil3.request.ErrorResult
import coil3.request.ImageRequest
import coil3.request.ImageResult
import coil3.request.SuccessResult
import coil3.request.transitionFactory
import coil3.test.FakeImage
import coil3.test.FakeImageLoaderEngine
import coil3.transition.CrossfadeTransition
import coil3.transition.Transition
import coil3.transition.TransitionTarget
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.KeptMedia
import com.slopus.happy.conversation.MediaItem
import com.slopus.happy.conversation.MediaRef
import com.slopus.happy.media.MediaAutoDownload
import com.slopus.happy.media.MediaLibrary
import com.slopus.happy.media.PicturePlace
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.AgentPicture
import com.slopus.happy.ui.connection.EntityIconMark
import com.slopus.happy.ui.connection.LocalAgentPictures
import com.slopus.happy.ui.conversation.MediaBytes
import com.slopus.happy.ui.conversation.rememberMediaBytes
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList

/** A picture dissolves in when it has just been downloaded; one that was on this phone already is there at once. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class PictureFadeTest {
    @get:Rule val rule = createComposeRule()
    @get:Rule val folder = TemporaryFolder()

    private val context = ApplicationProvider.getApplicationContext<android.content.Context>()
    /** Each picture drawn: its bytes' first, and whether it was asked to dissolve in. */
    private val drawn = CopyOnWriteArrayList<Pair<Byte, Boolean>>()
    private val loader = ImageLoader.Builder(context).components {
        add(
            FakeImageLoaderEngine.Builder()
                // The request as the app makes it: the engine's own takes every transition away.
                .requestTransformer { it }
                .addInterceptor(object : FakeImageLoaderEngine.OptionalInterceptor {
                    override suspend fun intercept(chain: Interceptor.Chain): ImageResult? {
                        (chain.request.data as? ByteArray)?.let { drawn += it[0] to (chain.request.transitionFactory !== Transition.Factory.NONE) }
                        return null
                    }
                })
                .default(FakeImage(width = 8, height = 8))
                .build(),
        )
    }.build()

    /** Tests run with animations removed, where nothing dissolves. */
    @Before fun animations() = motion(1f)
    @After fun stills() = motion(0f)
    private fun motion(scale: Float) {
        Settings.Global.putFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, scale)
    }

    private fun draw(pictures: AgentPictures? = null, content: @Composable () -> Unit) = rule.setHappyContent {
        CompositionLocalProvider(LocalImageLoader provides loader, LocalAgentPictures provides pictures) { content() }
    }

    @Test fun onlyWhatCameOverTheNetworkDissolvesIn() {
        val target = object : TransitionTarget {
            override val view = View(context)
            override val drawable: Drawable? = null
        }
        val request = ImageRequest.Builder(context).data("https://example.com/a.png").build()
        fun fades(source: DataSource) = DownloadFade.create(target, SuccessResult(FakeImage(), request, source)) is CrossfadeTransition
        assertTrue(fades(DataSource.NETWORK))
        // A file, or a URL in the disk cache; the memory cache.
        assertFalse(fades(DataSource.DISK))
        assertFalse(fades(DataSource.MEMORY_CACHE))
        // Bytes are their caller's to say.
        assertTrue(fades(DataSource.MEMORY))
        assertFalse(DownloadFade.create(target, ErrorResult(null, request, IOException())) is CrossfadeTransition)
    }

    @Test fun aFaceKeptOnDiskIsThereAtOnceAndADownloadedOneDissolvesIn() {
        val directory = folder.newFolder("pictures")
        runBlocking { AgentPictures("c1", directory) { byteArrayOf(1) }.read("/v0/bots/kept/avatar", "h") }
        // The next start: nothing in memory.
        val pictures = AgentPictures("c1", directory) { byteArrayOf(2) }
        draw(pictures) {
            Row {
                AgentPicture("/v0/bots/kept/avatar", "h", 40.dp)
                AgentPicture("/v0/bots/new/avatar", "h", 40.dp)
            }
        }
        rule.waitUntil(5_000) { drawn.map { it.first }.toSet().size == 2 }
        assertEquals(setOf<Pair<Byte, Boolean>>(1.toByte() to false, 2.toByte() to true), drawn.toSet())
    }

    /** Every wearer of a built-in icon draws one copy, read once, whatever ThumbHash each carries. */
    @Test fun wearersOfOneIconShareOneRead() {
        val asked = CopyOnWriteArrayList<String>()
        fun icon(path: String, hash: String) = EntityIcon.of(path, buildJsonObject { put("kind", "icon"); put("source", "catalog"); put("name", "rocket"); put("color", "#1a73e8"); put("thumbhash", hash) })!!
        draw(AgentPictures("c1") { path -> asked += path; byteArrayOf(3) }) {
            Row {
                EntityIconMark(icon(EntityIcon.taskPath("t1"), "a"), 40.dp)
                EntityIconMark(icon(EntityIcon.channelPath("c1"), "b"), 40.dp)
            }
        }
        rule.waitUntil(5_000) { drawn.size >= 2 }
        assertEquals(1, asked.size)
        assertTrue(asked[0], asked[0].startsWith("/v0/entity-icons/rocket.png?color=%231a73e8&size="))
    }

    @Test fun aChatPictureSaysWhetherItWasDownloaded() {
        val directory = folder.newFolder("media")
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val ref = MediaRef("t1", 0, MediaItem("image", "photo.png", "image/png"))
        fun kept(library: MediaLibrary, online: Boolean) = KeptMedia(
            library, "a1",
            range = { _, _ -> if (online) TransportResponse(206, mapOf("Content-Range" to "bytes 0-2/3"), byteArrayOf(4, 0, 0)) else throw IOException("offline") },
            rules = MutableStateFlow(MediaAutoDownload()), scope = scope,
        )
        val first = MediaLibrary(directory)
        val online = kept(first, online = true)
        var shown by mutableStateOf(online)
        var read: Result<MediaBytes>? = null
        draw {
            androidx.compose.runtime.key(shown) {
                // As a tile does: read again once its download is whole, which is still a download.
                read = rememberMediaBytes(ref, shown::picture, androidx.compose.runtime.remember { PicturePlace() }, here = shown.phase(ref)?.isComplete == true, kept = shown)
            }
            androidx.compose.foundation.layout.Box(Modifier.size(1.dp))
        }
        rule.waitUntil(5_000) { read?.isSuccess == true }
        rule.waitForIdle()
        assertTrue(read!!.getOrThrow().downloaded)
        // The next start, with no network.
        runBlocking { first.stop() }
        val again = MediaLibrary(directory)
        val offline = kept(again, online = false)
        rule.runOnIdle { read = null; shown = offline }
        rule.waitForIdle()
        rule.waitUntil(5_000) { read != null }
        assertFalse(read!!.getOrThrow().downloaded)
        runBlocking { again.stop() }
        scope.cancel()
    }
}
