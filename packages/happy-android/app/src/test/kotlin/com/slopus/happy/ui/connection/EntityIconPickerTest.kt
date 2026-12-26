package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import androidx.compose.foundation.background
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.agent.EntityIconCatalog
import com.slopus.happy.agent.EntityIconLook
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * The icon picker ([EntityIconPickerForm]) against [EntityIconPickerSpec]: its tiles and swatches,
 * the colour chosen, and what Save hands on.
 * With HAPPY_SHOTS_DIR set it also writes `entity-icon-picker-{light,dark}.png`.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@org.junit.FixMethodOrder(org.junit.runners.MethodSorters.NAME_ASCENDING)
class EntityIconPickerTest {
    @get:Rule val rule = createComposeRule()

    private val catalog = EntityIconCatalog(
        listOf("rocket", "star", "heart", "bolt", "flame", "house", "briefcase", "folder", "book", "bulb", "chat", "mail", "bell", "megaphone", "phone", "code", "terminal", "bug", "gear", "wrench"),
        listOf("#5f6368", "#d93025", "#e8710a", "#f9ab00", "#188038", "#12858a", "#1a73e8", "#9334e6", "#d01884"),
        darkColors = listOf("#bdc1c6", "#f28b82", "#fcad70", "#fdd663", "#81c995", "#78d9ec", "#8ab4f8", "#c58af9", "#ff8bcb"),
        art = listOf("sunset", "ocean", "forest", "berry", "citrus", "aurora", "dune", "lagoon", "ember", "meadow", "dusk", "glacier").map { com.slopus.happy.agent.EntityArt(it) },
        emoji = listOf(
            com.slopus.happy.agent.EntityEmoji("😀", "grinning face", "smileys", listOf("happy", "smile")),
            com.slopus.happy.agent.EntityEmoji("😂", "face with tears of joy", "smileys", listOf("laugh")),
            com.slopus.happy.agent.EntityEmoji("😍", "smiling face with heart-eyes", "smileys", listOf("love")),
            com.slopus.happy.agent.EntityEmoji("🤔", "thinking face", "smileys", listOf("hmm")),
            com.slopus.happy.agent.EntityEmoji("👍", "thumbs up", "people", listOf("yes", "ok")),
            com.slopus.happy.agent.EntityEmoji("👋", "waving hand", "people", listOf("hello")),
            com.slopus.happy.agent.EntityEmoji("🐶", "dog face", "animals", listOf("pet")),
            com.slopus.happy.agent.EntityEmoji("🦊", "fox", "animals", listOf()),
            com.slopus.happy.agent.EntityEmoji("🍕", "pizza", "food", listOf("cheese")),
            com.slopus.happy.agent.EntityEmoji("🚀", "rocket", "travel", listOf("launch", "space")),
            com.slopus.happy.agent.EntityEmoji("⚽", "soccer ball", "activities", listOf("football")),
            com.slopus.happy.agent.EntityEmoji("💡", "light bulb", "objects", listOf("idea")),
        ),
    )
    private var icons = ArrayList<EntityIconLook>()
    private var names = ArrayList<String>()

    private val requested = java.util.Collections.synchronizedList(ArrayList<String>())
    private val pictures = AgentPictures("c1") { path -> requested += path; drawn(path) }

    private fun show(icon: EntityIcon?, dark: Boolean = false, builtIn: Boolean = true, title: String = "Launch plan", tabs: Boolean = false, wears: Boolean = false) {
        // Every tile read before the first frame, so each is in from it.
        kotlinx.coroutines.runBlocking {
            val color = (icon?.look as? EntityIconLook.Tinted)?.color ?: catalog.colors.first()
            for (name in catalog.icons) pictures.read(EntityIcon.themed(EntityIcon.sized(EntityIconLook.Catalog(name, color).path, 156), dark), null)
            for (art in catalog.art) pictures.read(EntityIcon.sized(EntityIconLook.Art(art.name).path, 156), null)
        }
        rule.setHappyContent(dark) {
            CompositionLocalProvider(LocalAgentPictures provides pictures) {
                androidx.compose.foundation.layout.Box(androidx.compose.ui.Modifier.background(com.slopus.happy.ui.theme.HappyTheme.colors.surface)) { EntityIconPickerForm(
                    EntityIconTarget("t1", title, icon, wears = if (wears) ({ size, radius ->
                        ConversationMark(com.slopus.happy.agent.AgentFeedRow.Conversation("t1", title, com.slopus.happy.agent.ConversationKind.Task, 0, seed = "t1"), size, radius)
                    }) else null), { catalog },
                    onRename = { names += it }, onIcon = if (builtIn) ({ icons += it }) else null, onUpload = {}, onRemove = {}, onDismiss = {},
                    art = tabs, emoji = tabs,
                ) }
            }
        }
        rule.waitForIdle()
    }

    @Test fun measures() {
        show(null)
        assertDp("preview", EntityIconPickerSpec.preview, rule.node(EntityIconPickerTags.PREVIEW).bounds.let { it.right - it.left })
        val first = rule.node(EntityIconPickerTags.icon("rocket")).bounds
        val second = rule.node(EntityIconPickerTags.icon("star")).bounds
        assertDp("tile", EntityIconPickerSpec.tile, first.right - first.left)
        // Six to a row on the phone, spread to both 24 insets.
        // Six to a row on the phone, spread to both 24 insets (the gap in whole pixels, so within one).
        val gap = (PHONE_WIDTH.dp - EntityIconPickerSpec.inset * 2 - EntityIconPickerSpec.tile * 6) / 5
        // The lazy grid shares the row's spare pixels among its cells, so a gap is within a pixel of even.
        assertTrue("tile gap", (second.left - first.right - gap).value in -0.34f..0.34f)
        assertTrue("row end", rule.node(EntityIconPickerTags.icon("house")).bounds.right.value in 385f..387f)
        assertDp("inset", EntityIconPickerSpec.inset, first.left)
        val swatch = rule.node(EntityIconPickerTags.color(0)).bounds
        assertDp("swatch", EntityIconPickerSpec.swatch + EntityIconPickerSpec.ring * 3, swatch.right - swatch.left)
        // Title row, then Upload image across the column, the colours, the icons.
        val upload = rule.node(EntityIconPickerTags.UPLOAD).bounds
        assertDp("upload left", EntityIconPickerSpec.inset, upload.left)
        assertDp("upload right", PHONE_WIDTH.dp - EntityIconPickerSpec.inset, upload.right)
        assertTrue("upload under the title", upload.top >= rule.node(EntityIconPickerTags.PREVIEW).bounds.bottom)
        assertTrue("colours under upload", swatch.top > upload.bottom)
        assertTrue("icons under the colours", first.top > swatch.bottom)
        rule.node(EntityIconPickerTags.REMOVE).assertDoesNotExist()
    }

    @Test fun savesTheChosenIconAndColour() {
        show(null)
        rule.node(EntityIconPickerTags.color(0)).assertIsSelected()
        rule.node(EntityIconPickerTags.color(6)).performClick()
        rule.node(EntityIconPickerTags.color(6)).assertIsSelected()
        rule.node(EntityIconPickerTags.color(0)).assertIsNotSelected()
        rule.node(EntityIconPickerTags.icon("bolt")).performClick()
        rule.node(EntityIconPickerTags.SAVE).performClick()
        assertEquals(listOf(EntityIconLook.Catalog("bolt", "#1a73e8")), icons)
        assertEquals(emptyList<String>(), names)
    }

    @Test fun currentIconPreselected() {
        show(EntityIcon("/v0/tasks/t1/avatar", null, EntityIconLook.Catalog("gear", "#188038")))
        rule.node(EntityIconPickerTags.icon("gear")).assertIsSelected()
        rule.node(EntityIconPickerTags.color(4)).assertIsSelected()
        rule.node(EntityIconPickerTags.REMOVE).assertExists()
        // Nothing changed: Save hands on nothing.
        rule.node(EntityIconPickerTags.SAVE).performClick()
        assertEquals(emptyList<EntityIconLook>(), icons)
        assertNull(names.firstOrNull())
    }

    // Dark first: a picture the image loader hasn't decoded yet in this JVM doesn't land under Robolectric's held clock.
    /** A custom icon: no catalog icon picked, its colour is; a new colour retints it, sent without a name. */
    @Test fun customIconRetinted() {
        show(EntityIcon("/v0/tasks/t1/avatar", null, EntityIconLook.Custom("#188038")))
        rule.node(EntityIconPickerTags.icon("gear")).assertIsNotSelected()
        rule.node(EntityIconPickerTags.color(4)).assertIsSelected()
        rule.node(EntityIconPickerTags.color(6)).performClick()
        rule.node(EntityIconPickerTags.SAVE).performClick()
        assertEquals(listOf<EntityIconLook>(EntityIconLook.Custom("#1a73e8")), icons)
    }

    /** Where the server takes pictures alone (a bot's avatar, or no `capabilities.entityIcons`): the name, Upload image and Remove icon, no colours or icons. */
    @Test fun picturesOnly() {
        show(EntityIcon("/v0/bots/b1/avatar", null), builtIn = false)
        rule.node(EntityIconPickerTags.UPLOAD).assertExists()
        rule.node(EntityIconPickerTags.REMOVE).assertExists()
        rule.node(EntityIconPickerTags.color(0)).assertDoesNotExist()
        rule.node(EntityIconPickerTags.icon("rocket")).assertDoesNotExist()
        assertTrue("remove under upload", rule.node(EntityIconPickerTags.REMOVE).bounds.top > rule.node(EntityIconPickerTags.UPLOAD).bounds.bottom)
    }

    /** With art and emoji: Icons, Minimal and Emoji, opening on the one the avatar is; the colours only on Minimal. */
    @Test fun tabsOpenOnTheAvatarsKind() {
        show(EntityIcon("/v0/tasks/t1/avatar", null, EntityIconLook.Art("ocean")), tabs = true)
        rule.node(EntityIconPickerTags.tab(EntityIconTab.Icons)).assertIsSelected()
        rule.node(EntityIconPickerTags.art("ocean")).assertIsSelected()
        rule.node(EntityIconPickerTags.color(0)).assertDoesNotExist()
        rule.node(EntityIconPickerTags.art("dune")).performClick()
        rule.node(EntityIconPickerTags.SAVE).performClick()
        assertEquals(listOf<EntityIconLook>(EntityIconLook.Art("dune")), icons)
    }

    /** No avatar: opens on Icons, the art in one unlabelled section until the server sends sections; a tinted one opens on Minimal. */
    @Test fun noAvatarOpensOnIcons() {
        show(null, tabs = true)
        rule.node(EntityIconPickerTags.tab(EntityIconTab.Icons)).assertIsSelected()
        rule.node(EntityIconPickerTags.art("sunset")).assertExists()
        rule.node(EntityIconPickerTags.color(0)).assertDoesNotExist()
    }

    @Test fun tintedAvatarOpensOnMinimal() {
        show(EntityIcon("/v0/tasks/t1/avatar", null, EntityIconLook.Catalog("gear", "#188038")), tabs = true)
        rule.node(EntityIconPickerTags.tab(EntityIconTab.Minimal)).assertIsSelected()
        rule.node(EntityIconPickerTags.color(4)).assertIsSelected()
    }

    /** Without an avatar of its own, the preview is what the row wears now. */
    @Test fun emptyPreviewIsWhatItWears() {
        show(null, tabs = true, wears = true)
        rule.node(EntityIconPickerTags.PREVIEW).assertExists()
        rule.node(EntityIconPickerTags.art("ocean")).performClick()
        rule.waitForIdle()
        rule.node(EntityIconPickerTags.art("ocean")).assertIsSelected()
    }

    /** Emoji: searched by name or keyword, under its category; picking one saves it. */
    @Test fun emojiSearchedAndSaved() {
        show(null, tabs = true)
        rule.node(EntityIconPickerTags.tab(EntityIconTab.Emoji)).performClick()
        rule.waitForIdle()
        rule.node(EntityIconPickerTags.emoji("😀")).assertExists()
        rule.node(EntityIconPickerTags.SEARCH).performTextInput("launch")
        rule.waitForIdle()
        rule.node(EntityIconPickerTags.emoji("😀")).assertDoesNotExist()
        rule.node(EntityIconPickerTags.emoji("🚀")).performClick()
        rule.node(EntityIconPickerTags.SAVE).performClick()
        assertEquals(listOf<EntityIconLook>(EntityIconLook.Emoji("🚀")), icons)
        // The phone's own emoji: none is read from the server, nor the preview of the one picked.
        assertTrue(requested.none { "/emoji/" in it || it.startsWith("/v0/tasks/") })
    }

    /** A vault or a computer: its name and nothing of a picture, held to what the server takes. */
    @Test fun nameOnly() {
        rule.setHappyContent {
            CompositionLocalProvider(LocalAgentPictures provides pictures) {
                EntityIconPickerForm(
                    EntityIconTarget("v1", "Files", EntityIcon("/v0/x", null), nameMax = 8), { catalog },
                    onRename = { names += it }, onIcon = null, onUpload = null, onRemove = {}, onDismiss = {},
                )
            }
        }
        rule.waitForIdle()
        rule.node(EntityIconPickerTags.UPLOAD).assertDoesNotExist()
        rule.node(EntityIconPickerTags.REMOVE).assertDoesNotExist()
        rule.node(EntityIconPickerTags.color(0)).assertDoesNotExist()
        rule.onNode(androidx.compose.ui.test.hasSetTextAction()).performTextReplacement("Handbook pages")
        rule.node(EntityIconPickerTags.SAVE).performClick()
        assertEquals(listOf("Handbook"), names)
        assertEquals(emptyList<EntityIconLook>(), icons)
    }

    @Test fun shot1Dark() = shot(dark = true)
    @Test fun shot2Light() = shot(dark = false)
    @Test fun shot4TabsDark() = tabShots(dark = true)
    @Test fun shot5TabsLight() = tabShots(dark = false)
    @Test fun shot6EmptyDark() = emptyShot(dark = true)
    @Test fun shot7EmptyLight() = emptyShot(dark = false)

    /** A task without an avatar: the preview is its row's mark, on Icons; `entity-icon-picker-empty-{light,dark}.png`. */
    private fun emptyShot(dark: Boolean) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        show(null, dark, tabs = true, wears = true)
        settle()
        save(dir, "entity-icon-picker-empty-${if (dark) "dark" else "light"}")
    }

    /** Each tab, `entity-icon-picker-{icons,minimal,emoji}-{light,dark}.png`. */
    private fun tabShots(dark: Boolean) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        show(EntityIcon("/v0/tasks/t1/avatar", null, EntityIconLook.Catalog("rocket", "#1a73e8"), "#8ab4f8"), dark, tabs = true)
        val theme = if (dark) "dark" else "light"
        // Each tab once first: a picture the image loader hasn't decoded yet in this JVM doesn't land under Robolectric's held clock.
        for (tab in EntityIconTab.entries) { rule.node(EntityIconPickerTags.tab(tab)).performClick(); settle() }
        for ((tab, name) in listOf(EntityIconTab.Icons to "icons", EntityIconTab.Minimal to "minimal", EntityIconTab.Emoji to "emoji")) {
            rule.node(EntityIconPickerTags.tab(tab)).performClick()
            settle()
            save(dir, "entity-icon-picker-$name-$theme")
        }
    }

    @Test fun shot3PicturesOnly() {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        // A bot wearing a built-in icon (`capabilities.entityPictures`): the same picker as a task's.
        // In the light shot's colour: tiles decoded once in this JVM land under Robolectric's held clock.
        show(EntityIcon("/v0/bots/b1/avatar", null, EntityIconLook.Catalog("star", "#1a73e8")), title = "Release bot")
        settle()
        save(dir, "entity-icon-picker-bot-light")
    }

    private fun shot(dark: Boolean) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        show(EntityIcon("/v0/tasks/t1/avatar", null, EntityIconLook.Catalog("rocket", "#1a73e8")), dark)
        settle()
        save(dir, "entity-icon-picker-${if (dark) "dark" else "light"}")
    }

    private fun settle() {
        repeat(60) {
            Thread.sleep(100)
            org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(100))
            rule.mainClock.advanceTimeBy(100)
        }
    }

    private fun save(dir: File, name: String) {
        dir.mkdirs()
        val bitmap = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap().copy(Bitmap.Config.ARGB_8888, true)
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun lighter(rgb: Int): Int {
        fun up(c: Int) = c + (255 - c) * 45 / 100
        return (up(rgb shr 16 and 255) shl 16) or (up(rgb shr 8 and 255) shl 8) or up(rgb and 255)
    }

    /** What the server would serve for [path]: Material's two-tone, a fill at 30% of `color` under a mark in it, a sixth of margin a side, 160 px. */
    private fun drawn(path: String): ByteArray {
        val query = path.substringAfter('?').split('&').associate { it.substringBefore('=') to java.net.URLDecoder.decode(it.substringAfter('='), "UTF-8") }
        // Art in a colour of its name's; dark mode's icons a lighter tone of theirs.
        val named = path.substringBefore('?').substringAfterLast('/')
        val base = query["color"]?.removePrefix("#")?.toLongOrNull(16)?.toInt()
            ?: if ("/art/" in path) listOf(0xe8710a, 0x12858a, 0x188038, 0x9334e6, 0xd93025, 0xf9ab00)[(named.hashCode() and 0x7fffffff) % 6]
            else 0x888888
        val rgb = if (query["theme"] == "dark") lighter(base) else base
        val size = 160
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        paint.color = (0x4D shl 24) or rgb
        canvas.drawRoundRect(RectF(27f, 27f, 133f, 133f), 24f, 24f, paint)
        paint.color = (0xFF shl 24) or rgb
        val turn = (path.substringBefore('?').hashCode() and 3) * 90f
        canvas.rotate(turn, 80f, 80f)
        canvas.drawRoundRect(RectF(60f, 50f, 100f, 110f), 10f, 10f, paint)
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }
}
