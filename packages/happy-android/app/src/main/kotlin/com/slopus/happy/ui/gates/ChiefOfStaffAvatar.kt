package com.slopus.happy.ui.gates

import android.graphics.SurfaceTexture
import android.media.MediaPlayer
import android.net.Uri
import android.view.Surface
import android.view.TextureView
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.viewinterop.AndroidView
import com.slopus.happy.R
import com.slopus.happy.ui.components.rememberReduceMotion
import com.slopus.happy.ui.connection.ChiefOfStaffMark

object ChiefOfStaffAvatarTags {
    const val VIDEO = "chiefOfStaffAvatar.video"
}

/**
 * The Chief of Staff's own avatar, animated (`raw/chief_of_staff.mp4`,
 * happy-desktop's, 384 square, about 5 s, no sound): played once, muted,
 * through the platform's [MediaPlayer] as the viewer's videos are, resting
 * on its last frame, in the still's shape. The still
 * (`drawable/chief_of_staff`) is under it until the first frame is drawn,
 * and is all there is with animations off or where the video can't play.
 */
@Composable
internal fun ChiefOfStaffAvatar(size: Dp, radius: Dp) {
    val shape = RoundedCornerShape(radius)
    Box(Modifier.size(size).clip(shape)) {
        ChiefOfStaffMark(size, radius)
        if (!rememberReduceMotion()) ChiefOfStaffVideo(Modifier.fillMaxSize())
    }
}

@Composable
private fun ChiefOfStaffVideo(modifier: Modifier) {
    val context = LocalContext.current
    val player = remember { MediaPlayer() }
    // Over the still only once a frame of the video is on its surface.
    var drawn by remember { mutableStateOf(false) }
    var prepared by remember { mutableStateOf(false) }
    var surface by remember { mutableStateOf<Surface?>(null) }
    DisposableEffect(player) {
        onDispose {
            runCatching { player.release() }
            surface?.release()
        }
    }
    AndroidView(
        factory = { viewContext ->
            TextureView(viewContext).apply {
                surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                    override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
                        val next = Surface(texture).also { surface = it }
                        runCatching {
                            player.setSurface(next)
                            if (prepared) {
                                // Back after the surface went (the app in the background): its last frame again, not a replay.
                                player.seekTo(player.duration)
                                return@runCatching
                            }
                            player.setDataSource(context, Uri.parse("android.resource://${context.packageName}/${R.raw.chief_of_staff}"))
                            player.setVolume(0f, 0f)
                            player.isLooping = false
                            player.setOnInfoListener { _, what, _ ->
                                if (what == MediaPlayer.MEDIA_INFO_VIDEO_RENDERING_START) drawn = true
                                false
                            }
                            player.setOnSeekCompleteListener { drawn = true }
                            // Whatever goes wrong, the still stays.
                            player.setOnErrorListener { _, _, _ -> drawn = false; true }
                            player.setOnPreparedListener { prepared = true; it.start() }
                            player.prepareAsync()
                        }.onFailure { drawn = false }
                    }

                    override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = Unit

                    override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
                        drawn = false
                        runCatching { player.setSurface(null) }
                        surface?.release()
                        surface = null
                        return true
                    }

                    override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
                }
            }
        },
        modifier = modifier.testTag(ChiefOfStaffAvatarTags.VIDEO).graphicsLayer { alpha = if (drawn) 1f else 0f },
    )
}
