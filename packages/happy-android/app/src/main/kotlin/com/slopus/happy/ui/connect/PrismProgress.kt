package com.slopus.happy.ui.connect

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.progressSemantics
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.ui.components.rememberReduceMotion

private class Tile(val x: Int, val y: Int, val page: Int, val color: Color)

// Decorative colors only. The actual colors read by the camera stay in the decoder.
private val tiles = listOf(
    Tile(-1, -1, 1, Color(0xFFFF6682)), Tile(1, -1, 1, Color(0xFF67DCFF)),
    Tile(-1, 0, 2, Color(0xFFFF9A4A)), Tile(1, 0, 2, Color(0xFF688AFF)),
    Tile(-1, 1, 3, Color(0xFFFFDC5C)), Tile(1, 1, 3, Color(0xFFC389FF)),
    Tile(0, 0, 4, Color(0xFF62E5AD)),
)

/** A 34 dp H of seven 10 dp tiles, 2 apart, in a 54 dp minimum pill below the viewfinder.
 * Each confirmed page receives a pair from above. The last one joins the two columns. */
@Composable
internal fun PrismProgress(pages: Int, modifier: Modifier = Modifier) {
    val reduceMotion = rememberReduceMotion()
    val arrivals = remember { List(4) { Animatable(0f) } }
    arrivals.forEachIndexed { index, arrival ->
        val received = index < pages
        LaunchedEffect(received, reduceMotion) {
            when {
                !received -> arrival.snapTo(0f)
                reduceMotion -> arrival.snapTo(1f)
                else -> arrival.animateTo(1f, spring(dampingRatio = 0.58f, stiffness = 420f))
            }
        }
    }
    Row(
        modifier.padding(horizontal = QrScannerSpec.buttonInset)
            .testTag(QrScannerTags.PROGRESS)
            .progressSemantics(pages.toFloat(), 0f..4f, steps = 3)
            .background(Color(0xDA17171E), CircleShape)
            .padding(start = 14.dp, end = 20.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Canvas(Modifier.size(34.dp)) {
            val unit = size.width / 34f
            for (tile in tiles) {
                val target = center + Offset(tile.x * 12f, tile.y * 12f) * unit
                val t = arrivals[tile.page - 1].value
                val half = 5f * unit
                drawRoundRect(Color.White.copy(alpha = 0.16f), target - Offset(half, half),
                    Size(2 * half, 2 * half), CornerRadius(3 * unit))
                if (t <= 0f) continue
                val point = target + Offset(tile.x * 10f, -18f) * (unit * (1f - t))
                val radius = half * (0.5f + 0.5f * t)
                rotate((1f - t) * 32f * tile.x, point) {
                    drawRoundRect(tile.color, point - Offset(radius, radius), Size(2 * radius, 2 * radius),
                        CornerRadius(radius * 0.6f), alpha = t.coerceAtMost(1f))
                }
            }
        }
        Text(
            stringResource(if (pages == 4) R.string.provider_sign_in_checking else R.string.scan_hold_steady),
            modifier = Modifier.padding(start = 12.dp), style = QrScannerSpec.hint, color = Color.White,
        )
    }
}
