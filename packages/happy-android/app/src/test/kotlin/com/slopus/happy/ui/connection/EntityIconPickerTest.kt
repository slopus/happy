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
    )
    private var icons = ArrayList<EntityIconLook>()
    private var names = ArrayList<String>()
    private val artwork = ArrayList<String>()

    private val pictures = AgentPictures("c1") { path -> drawn(path) }

    private fun show(icon: EntityIcon?, dark: Boolean = false) {
        // Every tile read before the first frame, so each is in from it.
        kotlinx.coroutines.runBlocking {
            for (name in catalog.icons) pictures.read(EntityIcon.sized(EntityIconLook.Catalog(name, icon?.look?.color ?: catalog.colors.first()).path, 156), null)
        }
        rule.setHappyContent(dark) {
            CompositionLocalProvider(LocalAgentPictures provides pictures) {
                androidx.compose.foundation.layout.Box(androidx.compose.ui.Modifier.background(com.slopus.happy.ui.theme.HappyTheme.colors.surface)) { EntityIconPickerForm(
                    EntityIconTarget("t1", "Launch plan", icon), { catalog },
                    onRename = { names += it }, onIcon = { icons += it }, onUpload = {}, onUploadIcon = { artwork += it }, onRemove = {}, onDismiss = {},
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
        assertTrue("tile gap", (second.left - first.right - gap).value in -0.34f..0f)
        assertTrue("row end", rule.node(EntityIconPickerTags.icon("house")).bounds.right.value in 385f..387f)
        assertDp("inset", EntityIconPickerSpec.inset, first.left)
        val swatch = rule.node(EntityIconPickerTags.color(0)).bounds
        assertDp("swatch", EntityIconPickerSpec.swatch + EntityIconPickerSpec.ring * 3, swatch.right - swatch.left)
        // Title row, then Upload image (the row's first half), the colours, the icons.
        val upload = rule.node(EntityIconPickerTags.UPLOAD).bounds
        assertDp("upload left", EntityIconPickerSpec.inset, upload.left)
        assertDp("upload right", (PHONE_WIDTH.dp - EntityIconPickerSpec.buttonGap) / 2, upload.right)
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
    /** Upload image and Upload icon share their row; Upload icon asks for artwork in the colour chosen. */
    @Test fun uploadRow() {
        show(null)
        val image = rule.node(EntityIconPickerTags.UPLOAD).bounds
        val icon = rule.node(EntityIconPickerTags.UPLOAD_ICON).bounds
        assertDp("same top", image.top, icon.top)
        assertDp("half each", image.right - image.left, icon.right - icon.left)
        assertDp("gap", EntityIconPickerSpec.buttonGap, icon.left - image.right)
        assertDp("row end", PHONE_WIDTH.dp - EntityIconPickerSpec.inset, icon.right)
        assertTrue("hint under them", rule.node(EntityIconPickerTags.HINT).bounds.top >= image.bottom)
        rule.node(EntityIconPickerTags.color(7)).performClick()
        rule.node(EntityIconPickerTags.UPLOAD_ICON).performClick()
        assertEquals(listOf("#9334e6"), artwork)
    }

    /** Artwork goes as a PNG, transparency kept, its long side at most 1024. */
    @Test fun artworkPrepared() {
        val big = Bitmap.createBitmap(3000, 1500, Bitmap.Config.ARGB_8888)
        Canvas(big).drawCircle(1500f, 750f, 600f, Paint().apply { color = 0xFF202020.toInt() })
        val png = ByteArrayOutputStream().also { big.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        val out = com.slopus.happy.agent.EntityIconArtwork.prepare { png.inputStream() }
        val decoded = android.graphics.BitmapFactory.decodeByteArray(out, 0, out.size)
        assertEquals(1024, decoded.width)
        assertEquals(512, decoded.height)
        assertTrue("transparent corner", decoded.getPixel(0, 0) ushr 24 == 0)
        assertTrue("PNG", out[1] == 'P'.code.toByte() && out[2] == 'N'.code.toByte())
    }

    /** A custom icon: no catalog icon picked, its colour is; a new colour retints it, sent without a name. */
    @Test fun customIconRetinted() {
        show(EntityIcon("/v0/tasks/t1/avatar", null, EntityIconLook.Custom("#188038")))
        rule.node(EntityIconPickerTags.icon("gear")).assertIsNotSelected()
        rule.node(EntityIconPickerTags.color(4)).assertIsSelected()
        rule.node(EntityIconPickerTags.color(6)).performClick()
        rule.node(EntityIconPickerTags.SAVE).performClick()
        assertEquals(listOf<EntityIconLook>(EntityIconLook.Custom("#1a73e8")), icons)
    }

    @Test fun shot1Dark() = shot(dark = true)
    @Test fun shot2Light() = shot(dark = false)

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

    /** What the server would serve for [path]: Material's two-tone, a fill at 30% of `color` under a mark in it, a sixth of margin a side, 160 px. */
    private fun drawn(path: String): ByteArray {
        val query = path.substringAfter('?').split('&').associate { it.substringBefore('=') to java.net.URLDecoder.decode(it.substringAfter('='), "UTF-8") }
        val rgb = (query["color"]?.removePrefix("#")?.toLongOrNull(16) ?: 0x888888L).toInt()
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
