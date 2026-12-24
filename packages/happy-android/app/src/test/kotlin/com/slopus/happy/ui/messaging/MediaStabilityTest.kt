package com.slopus.happy.ui.messaging

import android.graphics.Bitmap
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.MessagingFile
import com.slopus.happy.messaging.MessagingFileKind
import com.slopus.happy.messaging.MessagingVariant
import com.slopus.happy.messaging.OutgoingMessage
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.components.ThumbHash
import com.slopus.happy.ui.conversation.ConversationMediaTags
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.CompletableDeferred
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import java.io.File
import kotlin.math.abs
import kotlin.math.max

/**
 * A channel's pictures and recordings never move anything: every tile's
 * box is what the message says of it (its size, else its thumbhash's
 * shape, else the fallback), before, while and after its bytes are read.
 * Here the bytes are held back, and every frame until they have all come
 * the bounds of each message's row and of each tile are read; the most any
 * of them moved, between any two frames, is 0. With HAPPY_SHOTS_DIR set
 * the table is written there (`media-jumps.txt`).
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MediaStabilityTest {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val log by lazy { dir?.let { it.mkdirs(); File(it, "media-jumps.txt").also { f -> if (!f.exists()) f.writeText("") } } }

    /** The file lane, each read held until [release]. */
    private class Lane(val view: ChannelView, val page: Int) {
        val gate = CompletableDeferred<Unit>()
        var reads = 0
        private val files = (view.messages.flatMap { it.attachments } + view.pending.flatMap { it.attachments }).associateBy { it.digest }
        val access = MessagingMediaAccess(view.channel?.id.orEmpty(), "test") { digest, _, _ ->
            gate.await()
            reads++
            val file = files.getValue(digest)
            TransportResponse(200, body = MessagingFixtures.picture(file.width ?: file.poster?.width ?: 320, file.height ?: file.poster?.height ?: 240))
        }
    }

    private val shown = mutableStateOf<Lane?>(null)

    private var pages = 0

    private fun start(view: ChannelView): Lane {
        val lane = Lane(view, ++pages)
        if (shown.value == null) {
            shown.value = lane
            rule.mainClock.autoAdvance = false
            rule.setHappyContent {
                CompositionLocalProvider(LocalNow provides { MessagingFixtures.NOW }) {
                    val current = shown.value!!
                    key(current.page) {
                        ChannelScreen(current.view, MessagingFixtures.ME, MessagingFixtures.people, ChannelScreenActions(), media = current.access)
                    }
                }
            }
        } else {
            rule.runOnUiThread { shown.value = lane }
        }
        return lane
    }

    /** The same conversation, moved on: [lane]'s reads and its page stay. */
    private fun change(lane: Lane, view: ChannelView): Lane {
        val next = Lane(view, lane.page).also { if (lane.gate.isCompleted) it.gate.complete(Unit) }
        rule.runOnUiThread { shown.value = next }
        return next
    }

    private fun frame() {
        rule.mainClock.advanceTimeByFrame()
        Thread.sleep(12)
        ShadowLooper.idleMainLooper()
        rule.waitForIdle()
    }

    /** Every row's and every tile's box on the screen, by message. */
    private fun boxes(view: ChannelView): Map<String, Rect> {
        val out = LinkedHashMap<String, Rect>()
        for (id in view.messages.map { it.id } + view.pending.map { it.id }) {
            rule.onAllNodes(hasTestTag(ChannelTags.message(id)), useUnmergedTree = true).fetchSemanticsNodes().firstOrNull()?.let { out["$id row"] = it.boundsInRoot }
            rule.onAllNodes(hasTestTag(ConversationMediaTags.TILE) and hasAnyAncestor(hasTestTag(ChannelTags.message(id))), useUnmergedTree = true)
                .fetchSemanticsNodes().forEachIndexed { i, node -> out["$id tile $i"] = node.boundsInRoot }
        }
        return out
    }

    private fun moved(a: Map<String, Rect>, b: Map<String, Rect>): Float {
        assertEquals("the same rows and tiles are on the screen", a.keys, b.keys)
        return a.keys.maxOfOrNull { k -> max(max(abs(a[k]!!.left - b[k]!!.left), abs(a[k]!!.top - b[k]!!.top)), max(abs(a[k]!!.right - b[k]!!.right), abs(a[k]!!.bottom - b[k]!!.bottom))) } ?: 0f
    }

    private fun shot(): Bitmap = rule.onRoot().captureToImage().asAndroidBitmap()

    /** A point of the tile clear of a recording's play circle and of its badges. */
    private fun centre(shot: Bitmap, box: Rect): Int = shot.getPixel((box.left + box.width * 0.72f).toInt(), (box.top + box.height * 0.3f).toInt())

    /** Frames until the page is still, then [before] more with nothing read, the reads let go, and frames until every tile shows its picture. The most anything moved. */
    private fun through(lane: Lane, what: String, tilesOf: String, before: Int = 8, loads: Boolean = true, act: (() -> Lane)? = null): Float {
        var current = lane
        var last = boxes(current.view)
        repeat(40) {
            frame()
            val now = boxes(current.view)
            if (now == last && it > 6) return@repeat
            last = now
        }
        val first = boxes(current.view)
        val tiles = first.filterKeys { it.startsWith("$tilesOf tile") }
        assertTrue("$what: its tiles are on the screen ($first)", tiles.isNotEmpty())
        val start = shot()
        val pixels = tiles.mapValues { centre(start, it.value) }
        dir?.let { File(it, "media-$what-before.png".replace(' ', '-')).outputStream().use { o -> start.compress(Bitmap.CompressFormat.PNG, 100, o) } }
        var most = 0f
        var frames = 0
        var previous = first
        fun step() {
            frame()
            frames++
            val now = boxes(current.view)
            most = max(most, moved(previous, now))
            previous = now
        }
        repeat(before) { step() }
        assertEquals("$what: nothing is read while the lane is held", 0, current.reads)
        if (act != null) {
            current = act()
            repeat(6) { step() }
        }
        current.gate.complete(Unit)
        lane.gate.complete(Unit)
        var loaded = false
        for (i in 0 until if (loads) 400 else 40) {
            step()
            if (i % 5 == 4) {
                val now = shot()
                loaded = tiles.all { (k, box) -> centre(now, box) != pixels[k] }
                if (loaded) break
            }
        }
        repeat(20) { step() }
        val end = shot()
        dir?.let { File(it, "media-$what-after.png".replace(' ', '-')).outputStream().use { o -> end.compress(Bitmap.CompressFormat.PNG, 100, o) } }
        assertEquals("$what: its pictures came", loads, loaded)
        val box = tiles.values.first()
        val d = rule.density.density
        log?.appendText("%-34s tiles %d  first %.1f x %.1f dp  frames %3d  most moved %.2f px\n".format(what, tiles.size, box.width / d, box.height / d, frames, most))
        assertEquals("$what: nothing moved between any two frames", 0f, most, 0f)
        return most
    }

    private val hash = "1QcSHQRnh493V4dIh4eXh1h4kJUI"

    private fun photo(id: String, width: Int?, height: Int?, thumbhash: String? = hash) =
        MessagingFile("sha256:$id", "$id.jpg", "image/jpeg", 120_000, MessagingFileKind.Photo, width = width, height = height, thumbhash = thumbhash)

    private fun video(id: String, width: Int?, height: Int?, poster: Boolean = true) = MessagingFile(
        "sha256:$id", "$id.mp4", "video/mp4", 4_000_000, MessagingFileKind.Video, width = width, height = height, durationMs = if (poster) 12_000 else null,
        poster = if (poster && width != null && height != null) MessagingVariant("sha256:$id-poster", "image/jpeg", width, height, 40_000, hash) else null,
    )

    private fun message(id: String, seq: Long, author: String, text: String, files: List<MessagingFile> = emptyList()) = ChannelMessage(
        id = id, channelId = "c-general", seq = seq, authorUserId = author, text = text, createdAt = MessagingFixtures.NOW - (400 - seq) * 60_000, version = "1", attachments = files,
    )

    private fun fill(from: Long, count: Int) = (0 until count).map { message("f${from + it}", from + it, if (it % 3 == 0) MessagingFixtures.ME else "u-grace", "Line ${from + it} of the history.") }

    private fun view(messages: List<ChannelMessage>, pending: List<OutgoingMessage> = emptyList(), older: Boolean = false) =
        MessagingFixtures.general.copy(messages = messages, pending = pending, dividerSeq = null, hasOlder = older)

    private val specimens: List<Pair<String, ChannelMessage>> = listOf(
        "a portrait photo" to message("portrait", 101, "u-grace", "", listOf(photo("portrait", 900, 1600))),
        "a landscape photo" to message("landscape", 102, MessagingFixtures.ME, "", listOf(photo("landscape", 1600, 900))),
        "a rotated phone video" to message("video", 103, "u-linus", "", listOf(video("video", 1080, 1920))),
        "three photos" to message("grid", 104, "u-grace", "Three of them:", listOf(photo("g1", 1200, 900), photo("g2", 900, 1200), photo("g3", 1600, 900))),
        "a legacy photo, no size or hash" to message("legacy", 105, "u-margaret", "", listOf(photo("legacy", null, null, thumbhash = null))),
        "a legacy video, no size or poster" to message("legacyvideo", 106, "u-margaret", "", listOf(video("legacyvideo", null, null, poster = false))),
    )

    @Test
    fun theThumbhashIsDrawnAndAVideoSaysItsLengthBeforeAnythingIsRead() {
        assertNotNull("the fixture's thumbhash is one", ThumbHash.decode(hash))
        val lane = start(view(fill(1, 3) + specimens[2].second))
        repeat(12) { frame() }
        assertEquals(0, lane.reads)
        // Its length is the message's own, said at once.
        rule.onAllNodes(hasTestTag(ConversationMediaTags.DURATION) and hasAnyAncestor(hasTestTag(ChannelTags.message("video"))), useUnmergedTree = true).fetchSemanticsNodes().let { assertEquals(1, it.size) }
        // The thumbhash, not the tile's plain ground, is in its box.
        val tile = boxes(lane.view).getValue("video tile 0")
        val picture = shot()
        val ground = picture.getPixel((tile.left + 6).toInt(), (tile.top + 6).toInt())
        val other = picture.getPixel((tile.right - 6).toInt(), (tile.bottom - 6).toInt())
        assertTrue("a thumbhash is a picture: its corners differ", ground != other)
        // 1080 by 1920 in 380 by 320: 240 wide (the least) and 320 high.
        val d = rule.density.density
        assertEquals(240f, tile.width / d, 0.5f)
        assertEquals(320f, tile.height / d, 0.5f)
    }

    @Test
    fun nothingMovesWhileEachKindLoadsAtTheNewestMessage() {
        log?.appendText("At the newest message\n")
        for ((what, specimen) in specimens) {
            val lane = start(view(fill(1, 6).map { it.copy(id = "${specimen.id}-${it.id}") } + specimen))
            // A recording with no poster has no picture to come: its tile stays as it is.
            through(lane, what, specimen.id, loads = specimen.id != "legacyvideo")
        }
    }

    @Test
    fun aLegacyRowTakesTheFallbackBox() {
        val lane = start(view(fill(1, 2) + specimens[4].second + specimens[5].second))
        repeat(12) { frame() }
        val d = rule.density.density
        val photo = boxes(lane.view).getValue("legacy tile 0")
        assertEquals("a photo that states nothing is 4:3", 4f / 3f, photo.width / photo.height, 0.01f)
        val video = boxes(lane.view).getValue("legacyvideo tile 0")
        assertEquals("a video that states nothing is the agent chat's 380 by 214, no wider than the room", 380f / 214f, video.width / video.height, 0.02f)
        assertTrue(video.width / d <= 380.5f)
    }

    @Test
    fun anOwnPendingUploadKeepsItsBoxWhenTheServersCopyReplacesIt() {
        log?.appendText("An own pending upload, then the server's copy\n")
        val file = photo("mine", 1200, 800)
        val base = fill(1, 6)
        val lane = start(view(base, pending = listOf(OutgoingMessage("sent1", "mu1", "", emptyList(), MessagingFixtures.NOW, attachments = listOf(file)))))
        through(lane, "an own pending upload", "sent1") {
            // The server's copy: the same id, the pending one gone.
            change(lane, view(base + message("sent1", 400, MessagingFixtures.ME, "", listOf(file))))
        }
    }

    @Test
    fun nothingMovesScrolledUpInHistoryWhileTheyLoadAndOlderMessagesComeIn() {
        log?.appendText("Scrolled up, mid-history\n")
        val middle = fill(20, 4) + specimens[1].second + specimens[3].second + fill(30, 14)
        val lane = start(view(middle, older = true))
        repeat(10) { frame() }
        rule.node(ChannelTags.TRANSCRIPT).performTouchInput { swipeDown(startY = centerY, endY = centerY + 330.dp.toPx(), durationMillis = 300) }
        through(lane, "mid-history, older messages prepended", "grid") {
            change(lane, view(fill(1, 12) + middle, older = false))
        }
        assertTrue("the landscape photo was on the screen too", boxes(shown.value!!.view).containsKey("landscape tile 0"))
    }
}
