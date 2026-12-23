package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffColorFilter
import android.graphics.Shader
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.agent.ConversationKind
import com.slopus.happy.agent.EntityIcon
import com.slopus.happy.agent.EntityIconLook
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.conversation.ThumbHashEncoder
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.FixMethodOrder
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.MethodSorters
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.ByteArrayOutputStream
import java.io.File

/**
 * Review renders of built-in icon avatars where home draws entity avatars: sidebar rows (30, radius 8),
 * a large pinned tile's avatar (44, radius 10) and the agent page header (88, radius 19), beside a
 * channel's # and a photo. An icon (catalog or custom) is its tinted tile under the server's PNG
 * drawn full-tile ([EntityIconMark]); stand-ins for that PNG are made from the masks
 * (HAPPY_MASKS_DIR): a sixth of margin a side, the fill layer at 30% of the colour, the shape at full. Written to HAPPY_SHOTS_DIR as `sidebar-icons-*.png`.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class EntityIconSidebarShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val masks = System.getenv("HAPPY_MASKS_DIR")?.let(::File)

    private class Pic(val bytes: ByteArray, val hash: String)

    private fun icon(name: String, color: Int): Pic {
        val size = 160
        val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(out)
        fun layer(part: String, alpha: Int) {
            val mask = BitmapFactory.decodeFile(File(masks, "$name.$part.png").path)
            val paint = Paint(Paint.FILTER_BITMAP_FLAG).apply { colorFilter = PorterDuffColorFilter(color or (0xFF shl 24), PorterDuff.Mode.SRC_IN); this.alpha = alpha }
            // The server's margin: a sixth of the side each way.
            canvas.drawBitmap(mask, null, android.graphics.Rect(size / 6, size / 6, size - size / 6, size - size / 6), paint)
        }
        layer("secondary", 77)
        layer("primary", 255)
        return pic(out)
    }

    private fun lighter(rgb: Int): Int {
        fun up(c: Int) = c + (255 - c) * 45 / 100
        return (up(rgb shr 16 and 255) shl 16) or (up(rgb shr 8 and 255) shl 8) or up(rgb and 255)
    }

    private fun photo(): Pic {
        val out = Bitmap.createBitmap(160, 160, Bitmap.Config.ARGB_8888)
        Canvas(out).drawRect(0f, 0f, 160f, 160f, Paint().apply { shader = LinearGradient(0f, 0f, 160f, 160f, 0xFFFF7A59.toInt(), 0xFF5B3FD9.toInt(), Shader.TileMode.CLAMP) })
        return pic(out)
    }

    private fun pic(bitmap: Bitmap): Pic {
        val small = Bitmap.createScaledBitmap(bitmap, 32, 32, true)
        val px = IntArray(32 * 32).also { small.getPixels(it, 0, 32, 0, 0, 32, 32) }
        val rgba = ByteArray(px.size * 4)
        px.forEachIndexed { i, c -> rgba[i * 4] = (c shr 16).toByte(); rgba[i * 4 + 1] = (c shr 8).toByte(); rgba[i * 4 + 2] = c.toByte(); rgba[i * 4 + 3] = (c ushr 24).toByte() }
        val bytes = ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        return Pic(bytes, java.util.Base64.getEncoder().encodeToString(ThumbHashEncoder.encode(32, 32, rgba)))
    }

    private fun show(dark: Boolean, loading: Boolean) {
        val pics = mapOf(
            EntityIcon.taskPath("t1") to icon("rocket", 0x1a73e8),
            EntityIcon.taskPath("t2") to icon("bug", 0xd93025),
            EntityIcon.taskPath("t3") to icon("chart", 0x188038),
            EntityIcon.channelPath("c1") to icon("megaphone", 0xe8710a),
            EntityIcon.channelPath("c3") to photo(),
            EntityIcon.spacePath("s1") to icon("calendar", 0x9334e6),
            EntityIcon.taskPath("t5") to icon("brain", 0x12858a),
            EntityIcon.botPath("b1") to icon("star", 0xd01884),
            EntityIcon.botPath("b2") to photo(),
            EntityIcon.taskPath("t6") to photo(),
        )
        // Dark mode's tones (`theme=dark`, `darkColor`): each tinted icon a lighter one of its colour.
        val tones = mapOf(
            EntityIcon.taskPath("t1") to ("rocket" to 0x1a73e8), EntityIcon.taskPath("t2") to ("bug" to 0xd93025), EntityIcon.taskPath("t3") to ("chart" to 0x188038),
            EntityIcon.channelPath("c1") to ("megaphone" to 0xe8710a), EntityIcon.spacePath("s1") to ("calendar" to 0x9334e6),
            EntityIcon.taskPath("t5") to ("brain" to 0x12858a), EntityIcon.botPath("b1") to ("star" to 0xd01884),
        )
        val darkPics = tones.mapValues { (_, t) -> icon(t.first, lighter(t.second)) }
        fun darkOf(path: String) = tones[path]?.let { "#%06x".format(lighter(it.second)) }
        val looks = mapOf("t1" to EntityIconLook.Catalog("rocket", "#1a73e8"), "t2" to EntityIconLook.Catalog("bug", "#d93025"), "t3" to EntityIconLook.Catalog("chart", "#188038"), "t5" to EntityIconLook.Custom("#12858a"))
        val pictures = AgentPictures("c1") { path -> if (loading) kotlinx.coroutines.awaitCancellation() else (darkPics[path.substringBefore('?')]?.takeIf { "theme=dark" in path } ?: pics.getValue(path.substringBefore('?'))).bytes }
        fun task(id: String, title: String) = AgentFeedRow.Conversation(
            agentId = "a-$id", title = title, kind = ConversationKind.Task, depth = 0,
            picture = EntityIcon.taskPath(id), thumbhash = null, seed = id, taskId = id, ownIcon = true,
            icon = EntityIcon(EntityIcon.taskPath(id), pics.getValue(EntityIcon.taskPath(id)).hash, looks.getValue(id), darkOf(EntityIcon.taskPath(id))),
        )
        val plain = AgentFeedRow.Conversation(agentId = "a-t4", title = "No icon of its own", kind = ConversationKind.Task, depth = 0, seed = "t4", taskId = "t4")
        // Art and an emoji: drawn as they are, on a neutral tile.
        fun drawnAsIs(id: String, title: String, look: EntityIconLook) = AgentFeedRow.Conversation(
            agentId = "a-$id", title = title, kind = ConversationKind.Task, depth = 0,
            picture = EntityIcon.taskPath(id), thumbhash = null, seed = id, taskId = id, ownIcon = true,
            icon = EntityIcon(EntityIcon.taskPath(id), pics[EntityIcon.taskPath(id)]?.hash, look),
        )
        val tasks = listOf(task("t1", "Launch plan"), task("t2", "Fix the login bug"), task("t3", "Q4 metrics"), task("t5", "Research notes (custom icon)"),
            drawnAsIs("t6", "Moodboard (art)", EntityIconLook.Art("sunset")), drawnAsIs("t7", "Celebrations (emoji)", EntityIconLook.Emoji("🎉")), plain)
        val channels = listOf(
            AgentFeedRow.Channel("c1", "announcements", icon = EntityIcon(EntityIcon.channelPath("c1"), pics.getValue(EntityIcon.channelPath("c1")).hash, EntityIconLook.Catalog("megaphone", "#e8710a"), darkOf(EntityIcon.channelPath("c1")))),
            AgentFeedRow.Channel("c2", "general"),
            AgentFeedRow.Channel("c3", "design", icon = EntityIcon(EntityIcon.channelPath("c3"), pics.getValue(EntityIcon.channelPath("c3")).hash)),
        )
        val space = AgentFeedRow.OpenSpace("s1", "Team calendar", false, EntityIcon(EntityIcon.spacePath("s1"), pics.getValue(EntityIcon.spacePath("s1")).hash, EntityIconLook.Catalog("calendar", "#9334e6"), darkOf(EntityIcon.spacePath("s1"))))
        // Bots as the feed reads them (`capabilities.entityPictures`): a built-in icon, and a picture from before kinds.
        fun bot(id: String, title: String, avatar: kotlinx.serialization.json.JsonObject): AgentFeedRow.Conversation {
            val icon = EntityIcon.bot(kotlinx.serialization.json.buildJsonObject { put("id", kotlinx.serialization.json.JsonPrimitive(id)); put("avatar", avatar) })!!
                .let { it.copy(thumbhash = pics.getValue(it.path).hash, darkColor = darkOf(it.path)) }
            return AgentFeedRow.Conversation(agentId = "a-$id", title = title, kind = ConversationKind.Bot, depth = 0, picture = icon.path, thumbhash = icon.thumbhash, seed = id, botId = id, icon = icon)
        }
        val bots = listOf(
            bot("b1", "Release bot (icon)", kotlinx.serialization.json.buildJsonObject {
                put("kind", kotlinx.serialization.json.JsonPrimitive("icon")); put("source", kotlinx.serialization.json.JsonPrimitive("catalog"))
                put("name", kotlinx.serialization.json.JsonPrimitive("star")); put("color", kotlinx.serialization.json.JsonPrimitive("#d01884"))
            }),
            bot("b2", "Research bot (picture)", kotlinx.serialization.json.JsonObject(emptyMap())),
        )
        fun rows(list: List<AgentFeedRow>) = list.mapIndexed { i, r -> AgentHomeItem.Row(r, i == 0, i == list.lastIndex) }
        rule.setHappyContent(dark) {
            CompositionLocalProvider(LocalAgentPictures provides pictures) {
                Column(Modifier.fillMaxSize().background(HappyTheme.colors.grouped.background)) {
                    LazyColumn(Modifier.weight(1f)) {
                        agentHomeRows(rows(bots) + listOf(AgentHomeItem.Gap(com.slopus.happy.agent.AgentFeedSection.Tasks, first = false)) + rows(tasks) + listOf(AgentHomeItem.Gap(com.slopus.happy.agent.AgentFeedSection.Channels, first = false)) + rows(channels), false, {}, {}, {})
                    }
                    // Pinned tiles' avatars (44, radius 10) beside a # tile and one without an icon, a Space's mark (30), the page header (88, radius 19).
                    Row(Modifier.padding(16.dp), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                        ConversationMark(tasks[0], HomeLayoutSpec.avatar, HomeLayoutSpec.avatarRadius)
                        ConversationMark(tasks[1], HomeLayoutSpec.avatar, HomeLayoutSpec.avatarRadius)
                        com.slopus.happy.ui.messaging.MarkTile(size = HomeLayoutSpec.avatar) { ink -> Text("#", style = com.slopus.happy.ui.messaging.MessagingHomeSpec.markGlyph, color = ink) }
                        ConversationMark(plain, HomeLayoutSpec.avatar, HomeLayoutSpec.avatarRadius)
                        Box(Modifier.size(AgentHomeSpec.mark)) { PlaceMark(space) }
                        ConversationMark(bots[0], HomeLayoutSpec.avatar, HomeLayoutSpec.avatarRadius)
                        ConversationMark(tasks[5], HomeLayoutSpec.avatar, HomeLayoutSpec.avatarRadius)
                        ConversationMark(bots[0], com.slopus.happy.ui.components.ProfileHeaderSpec.mark, com.slopus.happy.ui.conversation.AgentPageSpec.markRadius)
                    }
                    Text(if (loading) "Loading: placeholders only" else "", color = HappyTheme.colors.textSecondary, modifier = Modifier.padding(start = 16.dp, bottom = 16.dp))
                }
            }
        }
        repeat(60) {
            Thread.sleep(100)
            org.robolectric.shadows.ShadowSystemClock.advanceBy(java.time.Duration.ofMillis(100))
            rule.mainClock.advanceTimeBy(100)
        }
    }

    private fun save(name: String) {
        val d = dir ?: return
        d.mkdirs()
        val bitmap = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap().copy(Bitmap.Config.ARGB_8888, true)
        File(d, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    // The image loader's first decodes in a JVM don't land under Robolectric's held clock: one throwaway render first.
    @Test fun a0Warm() { if (dir == null || masks == null) return; show(dark = false, loading = false) }
    // Dark mode's tones are their own pictures: warmed too.
    @Test fun a0aWarmDark() { if (dir == null || masks == null) return; show(dark = true, loading = false) }
    @Test fun a1Dark() { if (dir == null || masks == null) return; show(dark = true, loading = false); save("sidebar-icons-dark") }
    @Test fun a2Light() { if (dir == null || masks == null) return; show(dark = false, loading = false); save("sidebar-icons-light") }
    @Test fun a3LoadingLight() { if (dir == null || masks == null) return; show(dark = false, loading = true); save("sidebar-icons-loading-light") }
    @Test fun a4LoadingDark() { if (dir == null || masks == null) return; show(dark = true, loading = true); save("sidebar-icons-loading-dark") }
}
