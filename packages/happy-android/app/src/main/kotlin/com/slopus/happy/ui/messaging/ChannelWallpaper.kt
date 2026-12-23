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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import com.slopus.happy.R
import com.slopus.happy.ui.theme.HappyColors

/**
 * The wallpaper behind a channel's and a DM's messages, where everything
 * is a bubble: one tile ([tile], a drawable of any kind, at its own size)
 * repeated from the page's top left across the whole page, under the glass
 * bar and the floating composer, and fixed while the messages scroll over
 * it. A light tile and a dark one, by the app's theme and not the
 * system's. [ground] is the tile's own ground colour: what the glass of
 * the bar and the dock tints with, and what shows before the tile is read.
 * An agent's chat has it too with Always use bubbles
 * ([com.slopus.happy.ui.conversation.AgentBubbles]).
 */
object ChannelWallpaperSpec {
    fun tile(dark: Boolean): Int = if (dark) R.drawable.messaging_wallpaper_dark else R.drawable.messaging_wallpaper_light

    /** The tile's ground, the same on every platform: `#EEF0F3` light, `#181818` dark (ink `#DCE0E8` / `#272727`). */
    fun ground(colors: HappyColors): Color = if (colors.dark) Color(0xFF181818) else Color(0xFFEEF0F3)
}

/** The tile for [dark], repeated both ways from where it is drawn. */
@Composable
internal fun rememberChannelWallpaper(dark: Boolean): ShaderBrush {
    val context = LocalContext.current
    return remember(context, dark) {
        val drawable = checkNotNull(context.getDrawable(ChannelWallpaperSpec.tile(dark)))
        val bitmap = Bitmap.createBitmap(drawable.intrinsicWidth.coerceAtLeast(1), drawable.intrinsicHeight.coerceAtLeast(1), Bitmap.Config.ARGB_8888)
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
