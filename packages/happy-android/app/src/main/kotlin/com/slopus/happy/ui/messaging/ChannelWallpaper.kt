package com.slopus.happy.ui.messaging

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageShader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import com.slopus.happy.R
import com.slopus.happy.ui.theme.HappyColors
import com.slopus.happy.ui.theme.RoleToken
import com.slopus.happy.ui.theme.mixed
import com.slopus.happy.ui.theme.themed

/**
 * The wallpaper behind a channel's and a DM's messages, where everything
 * is a bubble: one tile ([tile], a drawable of any kind, at its own size)
 * repeated from the page's top left across the whole page, under the glass
 * bar and the floating composer, and fixed while the messages scroll over
 * it. A light tile and a dark one, by the app's theme and not the
 * system's; a library theme that recolours the ground has the doodles alone
 * drawn on it in an ink of its own ([doodle]). [ground] is the tile's own ground colour: what the glass of
 * the bar and the dock tints with, and what shows before the tile is read.
 * An agent's chat has it too with Always use bubbles
 * ([com.slopus.happy.ui.conversation.AgentBubbles]).
 */
object ChannelWallpaperSpec {
    fun tile(dark: Boolean): Int = if (dark) R.drawable.messaging_wallpaper_dark else R.drawable.messaging_wallpaper_light

    /** The tile's ground, the same on every platform: `#EEF0F3` light, `#181818` dark (ink `#DCE0E8` / `#272727`). */
    val token = RoleToken("ChannelWallpaper.ground", "channel-background", Color(0xFFEEF0F3), Color(0xFF181818))

    fun ground(colors: HappyColors): Color = token.of(colors)

    /** The doodles' ink on a theme's own ground, or null where the built-in tile stays. */
    fun doodle(colors: HappyColors): Color? = colors.themed(token.role)?.mixed(colors.text, if (colors.dark) 0.09f else 0.08f)
}

/** The tile in [colors], repeated both ways from where it is drawn. */
@Composable
internal fun rememberChannelWallpaper(colors: HappyColors): ShaderBrush {
    val context = LocalContext.current
    val ground = ChannelWallpaperSpec.ground(colors)
    val doodle = ChannelWallpaperSpec.doodle(colors)
    return remember(context, colors.dark, ground, doodle) {
        val tile = if (doodle == null) ChannelWallpaperSpec.tile(colors.dark) else R.drawable.messaging_wallpaper_doodles
        val drawable = checkNotNull(context.getDrawable(tile)).mutate()
        val bitmap = Bitmap.createBitmap(drawable.intrinsicWidth.coerceAtLeast(1), drawable.intrinsicHeight.coerceAtLeast(1), Bitmap.Config.ARGB_8888)
        if (doodle != null) {
            bitmap.eraseColor(ground.toArgb())
            drawable.setTint(doodle.toArgb())
        }
        drawable.setBounds(0, 0, bitmap.width, bitmap.height)
        drawable.draw(Canvas(bitmap))
        ShaderBrush(ImageShader(bitmap.asImageBitmap(), TileMode.Repeated, TileMode.Repeated))
    }
}

/** The wallpaper itself, filling what [modifier] gives it. */
@Composable
internal fun ChannelWallpaper(wallpaper: ShaderBrush, modifier: Modifier = Modifier) {
    Box(modifier.testTag(ChannelTags.WALLPAPER).drawBehind { drawRect(wallpaper) })
}
