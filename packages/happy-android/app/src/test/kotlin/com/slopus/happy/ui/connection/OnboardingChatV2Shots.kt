package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import coil3.request.crossfade
import androidx.activity.ComponentActivity
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.artifacts.Extent
import com.slopus.happy.artifacts.VideoProbe
import com.slopus.happy.connection.ChatAttachment
import com.slopus.happy.connection.ChatAvatar
import com.slopus.happy.connection.ChatImage
import com.slopus.happy.connection.ChatInput
import com.slopus.happy.connection.ChatItem
import com.slopus.happy.connection.ChatOption
import com.slopus.happy.connection.ChatRole
import com.slopus.happy.connection.ChatStatus
import com.slopus.happy.ui.node
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Onboarding chat v2 in the dark, as review screenshots: several options ticked, a picture and a recording with a link
 * under the agent's words, the Chief of Staff's faces as tiles, and the terms of use over Complete. Written only when HAPPY_SHOTS_DIR is set. Not for main: a review aid, with the debug fixtures'
 * media ([FixtureMedia]).
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
class OnboardingChatV2Shots {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun media(): ChatMedia {
        val files = FixtureMedia(rule.activity)
        val frame = BitmapFactory.decodeResource(rule.activity.resources, com.slopus.happy.R.drawable.chief_of_staff)
        return ChatMedia(
            load = { image -> image.media?.let(files::bytes) },
            fetch = { url -> if (isPdf(url)) TERMS_PDF.toByteArray(Charsets.ISO_8859_1) else null },
            // Robolectric reads no recording: the recording's own size (384 square) and length, its first frame the portrait it opens on.
            probe = { VideoProbe.Info(Extent(384.0, 384.0), 14.0, frame) },
        )
    }

    private val hello = ChatItem("a0", ChatRole.Agent, "Hi Kirill! I'm here to get your server ready. First, what should we call it?", null, "t")
    private val named = ChatItem("u0", ChatRole.User, "Let's call it acme", null, "t", replyTo = "a0")

    private fun shot(name: String, state: OnboardingChatState, then: (ChatMedia) -> Unit = {}) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val media = media()
        // The pictures read before the page: only their decoding is left to the page.
        kotlinx.coroutines.runBlocking {
            state.items.flatMap { it.attachments }.forEach { (it as? ChatAttachment.Image)?.let { image -> media.bytes(image.image) } }
            (state.input as? ChatInput.Options)?.options?.forEach { option -> option.image?.let { media.bytes(it) } }
        }
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        rule.setContent {
            // No crossfade: Robolectric's clock never finishes Coil's, and the pictures would stay half drawn.
            val loader = androidx.compose.runtime.remember { coil3.ImageLoader.Builder(rule.activity).crossfade(false).build() }
            androidx.compose.runtime.CompositionLocalProvider(com.slopus.happy.ui.components.LocalImageLoader provides loader) {
                HappyTheme(preference = ThemePreference.Dark) {
                    OnboardingChatScreen(state, onSend = {}, onPick = {}, onComplete = {}, onRetry = {}, onBack = {}, media = media)
                }
            }
        }
        rule.runOnUiThread {
            val density = rule.activity.resources.displayMetrics.density
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, (24 * density).toInt(), 0, 0))
                .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, (24 * density).toInt()))
                .build()
            ViewCompat.dispatchApplyWindowInsets(rule.activity.window.decorView, insets)
        }
        settle()
        then(media)
        settle()
        val page = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    /** Pictures decode off the main thread: the clock and the threads both get their time. */
    private fun settle() {
        repeat(12) {
            rule.waitForIdle()
            rule.mainClock.advanceTimeBy(1_000)
            Thread.sleep(300)
        }
        rule.waitForIdle()
    }

    @Test fun multiSelect() = shot(
        "1-multi-select",
        OnboardingChatState(
            items = listOf(hello, named, ChatItem("a1", ChatRole.Agent, "Nice. What will you mostly use Happy for? Pick any that fit.", null, "t")),
            status = ChatStatus.Waiting,
            input = ChatInput.Options(
                listOf(
                    ChatOption("code", "Building software"), ChatOption("research", "Research"), ChatOption("ops", "Operations"),
                    ChatOption("writing", "Writing and docs"), ChatOption("support", "Customer support"),
                ),
                placeholder = "Or say it in your own words",
                multiple = true,
            ),
            awaiting = "a1", steady = true, textOpen = true, avatar = ChatAvatar.Happy,
        ),
        then = {
            rule.node(ChatMediaTags.option("code")).performClick()
            rule.node(ChatMediaTags.option("research")).performClick()
        },
    )

    private val tour = ChatItem(
        "a1", ChatRole.Agent, "Here's what a day with Happy looks like: agents working in the cloud, and your Chief of Staff keeping track of it all.", null, "t",
        attachments = listOf(
            ChatAttachment.Image(ChatImage(null, FixtureMedia.SHOT, "image/jpeg", 1280, 704)),
            ChatAttachment.Video(ChatImage(null, FixtureMedia.VIDEO, "video/mp4"), "Meet your Chief of Staff"),
            ChatAttachment.Link("https://happy.engineering/docs", "How Happy works"),
        ),
    )

    @Test fun imageAndVideo() = shot(
        "2-image-and-video",
        OnboardingChatState(items = listOf(hello, named, tour), status = ChatStatus.Waiting, input = ChatInput.Text("Ask me anything"), awaiting = "a1", steady = true, textOpen = true, avatar = ChatAvatar.Happy),
    )

    @Test fun videoOnly() = shot(
        "2c-video-only",
        OnboardingChatState(
            items = listOf(
                hello, named,
                ChatItem(
                    "a1", ChatRole.Agent, "Here's your Chief of Staff saying hello.", null, "t",
                    attachments = listOf(ChatAttachment.Video(ChatImage(null, FixtureMedia.VIDEO, "video/mp4"), "Meet your Chief of Staff")),
                ),
            ),
            status = ChatStatus.Waiting, input = ChatInput.Text("Ask me anything"), awaiting = "a1", steady = true, textOpen = true, avatar = ChatAvatar.Happy,
        ),
    )

    @Test fun avatarTiles() = shot(
        "3-avatar-tiles",
        OnboardingChatState(
            items = listOf(
                hello, named,
                ChatItem("a1", ChatRole.Agent, "What would you like to call your Chief of Staff?", null, "t"),
                ChatItem("u1", ChatRole.User, "Call it Ada", null, "t", replyTo = "a1"),
                ChatItem("a2", ChatRole.Agent, "**Ada** it is. I made a few faces for Ada. Pick the one you like, or I can try again.", null, "t"),
            ),
            status = ChatStatus.Waiting,
            input = ChatInput.Options(
                listOf(
                    ChatOption("calm", "Calm", ChatImage(null, FixtureMedia.CALM, "image/png", 512, 512)),
                    ChatOption("bright", "Bright", ChatImage(null, FixtureMedia.BRIGHT, "image/png", 512, 512)),
                    ChatOption("bold", "Bold", ChatImage(null, FixtureMedia.BOLD, "image/png", 512, 512)),
                    ChatOption("again", "Try again"),
                    ChatOption("skip", "Skip"),
                ),
            ),
            awaiting = "a2", steady = true, avatar = ChatAvatar.Happy,
        ),
    )

    private val terms = OnboardingChatState(
        items = listOf(
            hello, named,
            ChatItem(
                "a1", ChatRole.Agent, "You're all set, Kirill. **Ada** will be waiting in your server.\n\nBy tapping **Complete** you agree to Happy's terms of use.", null, "t",
                attachments = listOf(
                    ChatAttachment.Link("https://happy.engineering/terms", "Terms of use"),
                    ChatAttachment.Link("https://happy.engineering/terms.pdf", "Terms of use (PDF)", file = true),
                ),
            ),
        ),
        status = ChatStatus.Completable, steady = true, avatar = ChatAvatar.Happy,
    )

    @Test fun termsOverComplete() = shot("4-terms-complete", terms)

    private companion object {
        /** A one-page terms of use, as a PDF by hand: Robolectric has no PdfDocument to make one. */
        val TERMS_PDF: String = run {
            val text = listOf(
                "BT /F1 22 Tf 56 760 Td (Happy Terms of Use) Tj ET",
                "BT /F1 12 Tf 56 720 Td (1. These terms cover your use of Happy and Happy Cloud.) Tj ET",
                "BT /F1 12 Tf 56 696 Td (2. You keep ownership of everything you and your agents create.) Tj ET",
                "BT /F1 12 Tf 56 672 Td (3. Use Happy lawfully and respect other people's rights.) Tj ET",
            ).joinToString("\n")
            val objects = listOf(
                "<< /Type /Catalog /Pages 2 0 R >>",
                "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
                "<< /Length ${text.length} >>\nstream\n$text\nendstream",
                "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            )
            val out = StringBuilder("%PDF-1.4\n")
            val offsets = objects.mapIndexed { index, body ->
                out.length.also { out.append("${index + 1} 0 obj\n$body\nendobj\n") }
            }
            val xref = out.length
            out.append("xref\n0 ${objects.size + 1}\n0000000000 65535 f \n")
            offsets.forEach { out.append("%010d 00000 n \n".format(it)) }
            out.append("trailer\n<< /Size ${objects.size + 1} /Root 1 0 R >>\nstartxref\n$xref\n%%EOF\n")
            out.toString()
        }
    }
}
