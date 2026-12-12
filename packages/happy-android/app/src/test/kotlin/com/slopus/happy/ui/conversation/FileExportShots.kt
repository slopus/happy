package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import coil3.ImageLoader
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.artifacts.ArtifactClient
import com.slopus.happy.artifacts.ArtifactFile
import com.slopus.happy.artifacts.ArtifactRef
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.AgentInfo
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.ConversationState
import com.slopus.happy.conversation.MediaItem
import com.slopus.happy.conversation.Message
import com.slopus.happy.conversation.Mode
import com.slopus.happy.conversation.Presentation
import com.slopus.happy.ui.artifacts.ArtifactActions
import com.slopus.happy.ui.artifacts.ArtifactLoader
import com.slopus.happy.ui.artifacts.ArtifactScreen
import com.slopus.happy.ui.artifacts.ArtifactTags
import com.slopus.happy.ui.artifacts.ArtifactUi
import com.slopus.happy.ui.components.LocalImageLoader
import com.slopus.happy.ui.files.FileLoad
import com.slopus.happy.ui.files.FileScreen
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.vaults.MoreMenu
import com.slopus.happy.ui.vaults.VaultFileTags
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Every file screen's Share and save menu (`MediaExportButton`), closed and
 * open, over sample data: the viewer, a computer's text and binary file, a
 * vault file, an artifact's Markdown and a file it can't show, a text file
 * opened from a chat's card, the card and a held picture tile. Written only
 * when HAPPY_SHOTS_DIR is set, as `<screen>-closed.png` and `<screen>-open.png`.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FileExportShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val context get() = ApplicationProvider.getApplicationContext<android.content.Context>()

    @After fun tearDown() = scope.cancel()

    /** Pictures decode off the main thread; a shot of them waits for them to land. */
    private fun settle() = repeat(15) {
        Thread.sleep(100)
        rule.waitForIdle()
    }

    /**
     * The page with every window over it (a dialog, the menu's popup) drawn
     * where it sits, in the order they opened; a dialog dims what is under it.
     * Each window's own view is drawn: a capture of another window's root
     * reads the activity's pixels under Robolectric.
     */
    private fun shot(name: String) {
        settle()
        val main = rule.onAllNodes(isRoot()).fetchSemanticsNodes()[0].size
        val page = Bitmap.createBitmap(main.width, main.height, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(page)
        val menu = rule.onAllNodes(androidx.compose.ui.test.hasTestTag(MediaExportTags.MENU)).fetchSemanticsNodes().firstOrNull()
        val views = windows()
        for (view in views) {
            val params = view.layoutParams as? android.view.WindowManager.LayoutParams
            if (params != null && params.flags and android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND != 0) {
                canvas.drawColor(android.graphics.Color.argb((params.dimAmount * 255).toInt(), 0, 0, 0))
            }
            // A software draw has no elevation: the menu's shadow (MenuSpec's 8 dp) drawn under its card.
            if (menu != null && view === views.last()) {
                val at = menu.positionOnScreen
                val density = context.resources.displayMetrics.density
                val shadow = Paint().apply {
                    color = android.graphics.Color.WHITE
                    setShadowLayer(8 * density, 0f, 3 * density, android.graphics.Color.argb(70, 0, 0, 0))
                }
                canvas.drawRoundRect(at.x, at.y, at.x + menu.size.width, at.y + menu.size.height, 16 * density, 16 * density, shadow)
            }
            val at = IntArray(2).also(view::getLocationOnScreen)
            canvas.save()
            canvas.translate(at[0].toFloat(), at[1].toFloat())
            view.draw(canvas)
            canvas.restore()
        }
        File(dir!!.apply { mkdirs() }, "$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    /** Every window's root view, bottom first. */
    @Suppress("UNCHECKED_CAST")
    private fun windows(): List<android.view.View> {
        val global = Class.forName("android.view.WindowManagerGlobal")
        val instance = global.getMethod("getInstance").invoke(null)
        val views = global.getDeclaredField("mViews").apply { isAccessible = true }.get(instance) as List<android.view.View>
        return views.filter { it.isShown && it.width > 0 }
    }

    /** [content] shot as it opens, then again once [open] has opened its menu. */
    private fun pair(name: String, open: () -> Unit, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        rule.setHappyContent { content() }
        pairShown(name, open)
    }

    private fun pairShown(name: String, open: () -> Unit) {
        shot("$name-closed")
        open()
        shot("$name-open")
    }

    private fun tapShare(tag: String = MediaExportTags.BUTTON) = rule.node(tag).performClick()

    /** A made-up chart: bars rising over a pale field. */
    private val chart: ByteArray by lazy {
        val bitmap = Bitmap.createBitmap(1200, 800, Bitmap.Config.ARGB_8888)
        Canvas(bitmap).apply {
            drawColor(0xFFEAF2FB.toInt())
            val bar = Paint().apply { color = 0xFF3D7CC9.toInt() }
            listOf(0.3f, 0.45f, 0.4f, 0.6f, 0.72f, 0.9f).forEachIndexed { i, h ->
                val left = 120f + i * 170f
                drawRect(left, 760f - 640f * h, left + 110f, 760f, bar)
            }
        }
        ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    private val notes = """
        # Release notes

        Everything that shipped this week.

        - Share, save and copy from every file screen
        - Faster sync on a cold start
        - **Fixed:** the login redirect loop

        ```kotlin
        val ok = true
        ```
    """.trimIndent()

    private val code = """
        import { setSession } from "./session";

        export async function callback(req: Request) {
          const token = await exchange(req);
          // Write the cookie before redirecting, or the page loops.
          await setSession(token);
          return redirect(next(req));
        }
    """.trimIndent()

    // ---- The chat: a card and a tile, and what each opens ----

    private val agent = AgentInfo("a1", "w1", null, "Weekly release", "idle", null, null, 1_755_300_000_000, 1_755_400_000_000, 0, 2)
    private val mode = Mode("claude", "anthropic/opus-5", "high", null, "auto")
    private val rows = listOf(
        Message("m1", "user", 1, listOf(Block.Text("Write up this week's release notes, with the usage chart."))),
        Message("m2", "agent", 2, listOf(Block.Text("Here they are, with the chart from the dashboard."))),
        Message(
            "m3", "agent", 3,
            listOf(Block.ToolCall("c3", "show_media", "completed", Presentation.Media(listOf(MediaItem("image", "usage.png", "image/png", 1200.0, 800.0))))),
        ),
        Message(
            "m4", "agent", 4,
            listOf(Block.ToolCall("c4", "show_media", "completed", Presentation.Media(listOf(MediaItem("file", "release-notes.md", "text/markdown"))))),
        ),
    ).flatMap { ConversationRowBuilder.build(it, "a1", null, false) }.asReversed()

    private fun chat() {
        assumeTrue(dir != null)
        rule.setHappyContent {
            ConversationScreen(
                ConversationState(created = true, loaded = true, rows = rows, agent = agent, mode = mode),
                ConversationScreenActions(loadMedia = { ref -> if (ref.item.name == "usage.png") chart else notes.toByteArray() }),
            )
        }
    }

    @Test fun chatFileCard() {
        chat()
        pairShown("chat-file-card") { rule.node(ConversationRowTags.MEDIA_FILE_ACTIONS).performClick() }
    }

    @Test fun chatPictureTile() {
        chat()
        settle()
        pairShown("chat-picture-tile") { rule.node(ConversationMediaTags.TILE).performTouchInput { longClick() } }
    }

    @Test fun chatTextFile() {
        chat()
        rule.node(ConversationRowTags.MEDIA_FILE).performClick()
        rule.waitUntil(5_000) { rule.onAllNodes(androidx.compose.ui.test.hasTestTag(MediaPreviewTags.PREVIEW)).fetchSemanticsNodes().isNotEmpty() }
        pairShown("chat-text-file") { tapShare() }
    }

    @Test fun viewer() {
        chat()
        settle()
        rule.node(ConversationMediaTags.TILE).performClick()
        rule.mainClock.advanceTimeBy(1_000)
        pairShown("viewer-picture") { tapShare(PictureViewerTags.SHARE) }
    }

    // ---- A joined computer's file ----

    @Test fun computerText() = pair("computer-file-text", { tapShare() }) {
        FileScreen(
            FileLoad.Loaded(code, null), "src/auth/callback.ts", onBack = {},
            export = FileExport.ofBytes(LocalContext.current, "callback", "callback.ts") { code.toByteArray() },
        )
    }

    @Test fun computerBinary() = pair("computer-file-binary", { tapShare() }) {
        FileScreen(
            FileLoad.Binary, "build/app-release.aab", onBack = {},
            export = FileExport.ofBytes(LocalContext.current, "aab", "app-release.aab") { ByteArray(16) },
        )
    }

    // ---- A vault's file: VaultFileScreen's bar for a text file, over its FileScreen ----

    @Test fun vaultFile() = pair("vault-file", { tapShare(VaultFileTags.SHARE) }) {
        val export = FileExport.ofBytes(LocalContext.current, "vault-notes", "Release notes.md") { notes.toByteArray() }
        FileScreen(FileLoad.Loaded(notes, null), "Release notes.md", onBack = {}, title = "Release notes") {
            MediaExportButton(export, tag = VaultFileTags.SHARE)
            MoreMenu { }
        }
    }

    // ---- An artifact ----

    private fun loaded(version: String, bodies: Map<String, ByteArray>): ArtifactLoader {
        val client = ArtifactClient(
            AgentClient(
                object : Transport {
                    override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
                        if ("/files/" !in path) return TransportResponse(200, body = """{"version":$version}""".toByteArray())
                        return bodies[path.substringAfter("/files/")]?.let { TransportResponse(200, body = it) } ?: TransportResponse(404, body = "{}".toByteArray())
                    }

                    override suspend fun close() {}
                },
                "t",
            ),
        )
        val loader = ArtifactLoader(client, null, scope, ArtifactRef("a1", 1, "", "", followsLatest = true), sizeWait = 5_000).also(ArtifactLoader::load)
        runBlocking { withTimeout(10_000) { loader.state.first { it != ArtifactUi.Loading } } }
        return loader
    }

    @Test fun artifactMarkdown() {
        val loader = loaded(
            """{"artifactId":"a1","number":3,"title":"Release notes","entry":{"path":"README.md"},"files":[{"path":"README.md","mimeType":"text/markdown","size":1}]}""",
            mapOf("README.md" to notes.toByteArray()),
        )
        val pictures = ImageLoader.Builder(context).build()
        pair("artifact-markdown", { tapShare(ArtifactTags.EXPORT) }) {
            val title by loader.title.collectAsState()
            val state by loader.state.collectAsState()
            CompositionLocalProvider(LocalImageLoader provides pictures) {
                ArtifactScreen(title, state, loader.media, "Studio", ArtifactActions(onBack = {}, link = loader::link))
            }
        }
    }

    @Test fun artifactPdf() = pair("artifact-pdf", { tapShare(ArtifactTags.EXPORT) }) {
        ArtifactScreen(
            "Quarterly report", ArtifactUi.Openable(ArtifactFile("report.pdf", "application/pdf", 482_000)), null, "Studio",
            ArtifactActions(onBack = {}, fileReader = { _, _ -> ByteArray(16) }),
        )
    }
}
