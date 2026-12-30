/*
 * The fragment shader below is ported from Paper's Grain Gradient
 * (https://github.com/paper-design/shaders, packages/shaders/src/shaders/
 * grain-gradient.ts, with simplexNoise, rotation2 and proceduralHash21 from
 * shader-utils.ts and the object sizing from vertex-shader.ts).
 *
 * Its NOTICE file reads:
 *
 *     Powered by Paper Shaders:
 *     https://shaders.paper.design
 *
 * Paper Shaders is licensed under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance with the
 * License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS, WITHOUT
 * WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the
 * License for the specific language governing permissions and limitations
 * under the License.
 *
 * Changes from the original: GLSL ES 3.0 to AGSL; only the "corners" shape,
 * with Paper's defaults (fit contain, scale 1, no rotation or offset,
 * softness 0.5, intensity 0.5, noise 0.25, four colours) fixed in
 * the source; the noise texture behind randomR replaced by Paper's
 * proceduralHash21 over the same 100-cell period; fwidth, which AGSL lacks,
 * replaced by forward differences of the grain one pixel right and one down.
 * It moves at half Paper's speed ([GRAIN_SPEED]).
 * The grain, which never moves, is worked out once per size into a bitmap
 * (`grainField`) that every frame reads, as happy-ios's `grain_field` does.
 */
package com.slopus.happy.ui.start

import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Paint
import android.graphics.Picture
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.os.Build
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.compose.animation.core.withInfiniteAnimationFrameNanos
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.IntSize
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.max
import kotlin.math.roundToInt

/** The background colour and the four colours Grain Gradient blends, in Paper's order. */
@Immutable
data class GrainPalette(val back: Color, val colors: List<Color>) {
    init {
        require(colors.size == 4) { "Grain Gradient takes four colours" }
    }
}

object GrainGradientTags {
    const val SHADER = "grainGradient.shader"
    const val FALLBACK = "grainGradient.fallback"
}

/**
 * Paper's Grain Gradient, "corners" shape, behind [modifier]'s bounds. It
 * moves at half Paper's speed ([GRAIN_SPEED]) while the screen is resumed, a frame on
 * every one of the display's (120 a second on the Fold's and other
 * high-rate screens, which `MaxRefreshRate` asks for, 60 elsewhere), as
 * happy-ios's does, and holds still while covered or in the background, and
 * on Paper's frame 0 where [rememberShadersMove] says (animations removed,
 * Battery Saver, a low-RAM or hot phone). Each frame draws only the moving
 * corners over the grain, worked out once for its size ([GrainCache],
 * shared by every gradient of that size, so the Happy Cloud welcome over
 * Start draws from its first frame); until it is, or where it can't be,
 * frames work the grain out themselves, the same picture. The app compiles
 * the programs off the main thread before the first screen
 * ([GrainCache.warm]); a gradient composed before that compiles them where
 * it is, so its first frame is late rather than drawn without its grain.
 * Nothing fades in. Before Android 13 there is no runtime shader: the same
 * frame 0 is drawn once by OpenGL ES ([ShaderStills]).
 *
 * [maxRate] caps the frames a second it moves at, for a screen whose
 * see-through rows and faded edges are composited over it again on every
 * frame it draws (onboarding's AI and Tools steps: 30, as iOS's); while
 * [held] says so (a finger scrolling what lies over it) it holds still where
 * it is, and goes on from there once let go. Each frame is drawn in its own
 * layer: nothing over it is recorded again because it moved.
 */
@Composable
fun GrainGradient(palette: GrainPalette, modifier: Modifier = Modifier, maxRate: Int? = null, held: () -> Boolean = { false }) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && GrainCache.available) {
        ShaderGrainGradient(palette, modifier, maxRate, held)
    } else {
        StillGrainGradient(palette, modifier)
    }
}

/** How fast the sky moves beside Paper's default. The clock and its frame cap keep real time; only the time drawn is scaled. */
internal const val GRAIN_SPEED = 0.5

/** The shader's `u_time`, in seconds, once the clock has moved [elapsed] nanoseconds. */
internal fun grainTime(elapsed: Long): Float = (elapsed / 1_000_000_000.0 * GRAIN_SPEED).toFloat()

/**
 * The gradient's clock: the nanoseconds it has moved, summed whole so its
 * rate holds however long it runs, and shown at most [maxRate] times a
 * second (every frame without one). [frame] takes each of the display's
 * frames and gives the time to draw, or null where the frame shows nothing
 * new; [hold] stops it where it is, so time stands still until the next
 * frame after it starts it again.
 */
internal class GrainClock(maxRate: Int?, start: Long = 0L) {
    /** The time last given to draw. */
    var shown = start
        private set
    private var moved = 0L
    private var last: Long? = null
    // A tenth short of the period, so a frame a little early still counts (four of 120's, two of 60's, three of 90's at 30).
    private val period = maxRate?.let { 900_000_000L / it } ?: 0L

    fun frame(now: Long): Long? {
        val before = last
        last = now
        if (before == null) return null
        moved += now - before
        if (moved < period) return null
        shown += moved
        moved = 0L
        return shown
    }

    fun hold() {
        last = null
    }

    fun reset() {
        shown = 0L
        moved = 0L
        last = null
    }
}

/** Frame 0 drawn by OpenGL ES ([ShaderStills.sky]), waited for; the corners' glow only where that can't be drawn either. */
@Composable
private fun StillGrainGradient(palette: GrainPalette, modifier: Modifier) {
    Box(
        modifier.testTag(GrainGradientTags.FALLBACK).drawWithCache {
            val still = ShaderStills.sky(IntSize(size.width.roundToInt(), size.height.roundToInt()), palette)?.asImageBitmap()
            onDrawBehind { if (still != null) drawImage(still) else drawFallback(palette) }
        },
    )
}

/** The grain worked out for one size, read pixel for pixel. */
internal class GrainField(val size: IntSize, val bitmap: Bitmap, val shader: BitmapShader)

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
@Composable
private fun ShaderGrainGradient(palette: GrainPalette, modifier: Modifier, maxRate: Int?, held: () -> Boolean) {
    // Nanoseconds moved, as last shown: only a frame that shows something new is drawn.
    val elapsed = remember { mutableLongStateOf(0L) }
    // Another cap goes on from where the last one was.
    val clock = remember(maxRate) { GrainClock(maxRate, elapsed.longValue) }
    val moves = rememberShadersMove()
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val holds by rememberUpdatedState(held)
    LaunchedEffect(lifecycle, moves, clock) {
        if (!moves) {
            clock.reset()
            elapsed.longValue = 0L
            return@LaunchedEffect
        }
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            // Time stands still while paused or held; it picks up where it stopped, asking for no frames meanwhile.
            snapshotFlow { holds() }.collectLatest { still ->
                clock.hold()
                if (still) return@collectLatest
                while (true) {
                    withInfiniteAnimationFrameNanos { now -> clock.frame(now)?.let { elapsed.longValue = it } }
                }
            }
        }
    }
    DisposableEffect(Unit) {
        GrainCache.hold()
        onDispose { GrainCache.release() }
    }
    var size by remember { mutableStateOf(IntSize.Zero) }
    // Compiled here only when the app hadn't yet: the first frame waits for them.
    val programs = remember { GrainCache.programsNow ?: GrainCache.programsHere() }
    // The last size's field until this one's is worked out: a screen the size of the last one has it at once.
    var field by remember { mutableStateOf(GrainCache.fieldNow) }
    LaunchedEffect(size) {
        if (size.width > 0 && size.height > 0 && field?.size != size) field = GrainCache.field(size)
    }
    if (programs == null) return StillGrainGradient(palette, modifier)
    Box(
        modifier.testTag(GrainGradientTags.SHADER).onSizeChanged { size = it }.graphicsLayer {}.drawBehind {
            val sized = field?.takeIf { it.size.width.toFloat() == this.size.width && it.size.height.toFloat() == this.size.height }
            // Until the field is worked out, the grain is worked out in the frame: the same picture.
            val shader = if (sized != null) programs.corners.also { it.setInputBuffer("u_field", sized.shader) } else GrainCache.wholeHere()
            if (shader == null) return@drawBehind drawFallback(palette)
            shader.setFloatUniform("u_resolution", this.size.width, this.size.height)
            shader.setFloatUniform("u_time", grainTime(elapsed.longValue))
            shader.setColorUniform("u_colorBack", palette.back.toArgb())
            palette.colors.forEachIndexed { i, color -> shader.setColorUniform("u_color$i", color.toArgb()) }
            drawRect(ShaderBrush(shader))
        },
    )
}

/**
 * What every Grain Gradient shares, made off the main thread one thing at
 * a time: its programs, compiled once for the app (AGSL compiles as a
 * [RuntimeShader] is made, which on the main thread held the first frame of
 * every screen with a gradient), and the grain for the last size asked.
 * The grain, 11 MB on the Fold's cover screen and 17 on its inner one, is
 * let go once no gradient is composed. Each program is one object every
 * gradient sets its uniforms on just before it draws (a draw takes the
 * shader as it is then), on the main thread.
 */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
internal object GrainCache {
    class Programs(val corners: RuntimeShader, val field: RuntimeShader)

    @OptIn(ExperimentalCoroutinesApi::class)
    private val worker = Dispatchers.Default.limitedParallelism(1)
    private val scope = CoroutineScope(SupervisorJob() + worker)

    @Volatile var programsNow: Programs? = null
        private set
    @Volatile var fieldNow: GrainField? = null
        private set
    @Volatile var wholeNow: RuntimeShader? = null
        private set
    @Volatile private var failed = false
    @Volatile private var fieldFailed = false

    /** Gradients composed now; main thread only. */
    private var holders = 0

    /** False once the programs are known not to compile here: the still gradient, then. */
    val available: Boolean get() = !failed

    suspend fun programs(): Programs? = programsNow ?: if (failed) null else withContext(worker) { compile() }

    /** The grain for [size]: the last one when it is that size, else worked out now; null where it can't be. */
    suspend fun field(size: IntSize): GrainField? = fieldNow?.takeIf { it.size == size } ?: if (failed || fieldFailed) null else withContext(worker) {
        fieldNow?.takeIf { it.size == size } ?: compile()?.let { grainField(it.field, size) }?.also { fieldNow = it } ?: run { fieldFailed = true; null }
    }

    /** The whole shader, for frames before the grain is worked out, or where it can't be. */
    suspend fun whole(): RuntimeShader? = wholeNow ?: if (failed) null else withContext(worker) { wholeHere() }

    /** The programs, compiled on this thread if no one has yet: for a gradient composed before [warm] finished. */
    fun programsHere(): Programs? = compile()

    /** [whole], compiled on this thread if no one has yet. */
    @Synchronized
    fun wholeHere(): RuntimeShader? = wholeNow ?: if (failed) null else build("whole") { RuntimeShader(GRAIN_GRADIENT_AGSL) }?.also { wholeNow = it }

    /** The programs, the whole shader and the grain for [size], made now off the main thread: for a screen about to show a gradient. */
    fun warm(size: IntSize?) {
        scope.launch {
            compile()
            wholeHere()
            if (size != null && size.width > 0 && size.height > 0) field(size)
        }
    }

    fun hold() {
        holders++
    }

    fun release() {
        if (--holders == 0) fieldNow = null
    }

    @Synchronized
    private fun compile(): Programs? = programsNow ?: if (failed) null else build("programs") {
        Programs(RuntimeShader(GRAIN_CORNERS_AGSL), RuntimeShader(GRAIN_FIELD_AGSL))
    }.also { if (it == null) failed = true else programsNow = it }

    private fun <T> build(what: String, make: () -> T): T? = try {
        make()
    } catch (e: RuntimeException) {
        // A device whose compiler refuses the source gets the still gradient.
        Log.w("GrainGradient", "Grain Gradient $what unavailable", e)
        null
    } catch (e: LinkageError) {
        // Robolectric without native graphics.
        null
    }
}

/**
 * The grain at each pixel of [size] and fwidth of it, drawn once by the
 * GPU into a bitmap ([GRAIN_FIELD_AGSL]'s packing, [program] made from it);
 * null where it can't be. Read raw ([RuntimeShader.setInputBuffer]): no
 * colour conversion, no filtering. The draw runs on the app's render
 * thread, as long as one full frame of the whole shader.
 */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
internal fun grainField(program: RuntimeShader, size: IntSize): GrainField? = try {
    program.setFloatUniform("u_resolution", size.width.toFloat(), size.height.toFloat())
    // A bitmap's own canvas is software, which has no runtime shaders: the picture is drawn by the GPU renderer.
    val picture = Picture()
    picture.beginRecording(size.width, size.height)
        .drawRect(0f, 0f, size.width.toFloat(), size.height.toFloat(), Paint().also { it.shader = program })
    picture.endRecording()
    val bitmap = Bitmap.createBitmap(picture, size.width, size.height, Bitmap.Config.HARDWARE)
    GrainField(size, bitmap, BitmapShader(bitmap, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).also { it.filterMode = BitmapShader.FILTER_MODE_NEAREST })
} catch (e: RuntimeException) {
    Log.w("GrainGradient", "Grain field unavailable", e)
    null
} catch (e: LinkageError) {
    // Robolectric without native graphics.
    null
}

/** [grainField] with a program of its own: for checks. */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
internal fun grainField(size: IntSize): GrainField? = grainField(RuntimeShader(GRAIN_FIELD_AGSL), size)

/** The still stand-in: the background with each colour glowing in from a corner, as "corners" does. */
private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawFallback(palette: GrainPalette) {
    drawRect(palette.back)
    val radius = max(size.width, size.height) * 0.75f
    val corners = listOf(
        Offset(0f, size.height),
        Offset(size.width, 0f),
        Offset(0f, size.height * 0.6f),
        Offset(size.width, size.height * 0.35f),
    )
    palette.colors.zip(corners).forEach { (color, center) ->
        drawRect(Brush.radialGradient(listOf(color.copy(alpha = 0.7f), Color.Transparent), center, radius))
    }
}

private const val GRAIN_CONSTANTS = """
const float COUNT = 4.;
const float SOFTNESS = .5;
const float INTENSITY = .5;
const float NOISE = .25;

// v_objectUV for fit contain: a square box the size of the shorter side,
// centred, y up.
float2 objectUv(float2 fragCoord, float2 resolution) {
  float2 uv = fragCoord / resolution - .5;
  uv.y = -uv.y;
  return uv * resolution / min(resolution.x, resolution.y);
}
"""

private const val GRAIN_NOISE = """
float3 permute(float3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

float snoise(float2 v) {
  const float4 C = float4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  float2 i = floor(v + dot(v, C.yy));
  float2 x0 = v - i + dot(i, C.xx);
  float2 i1 = (x0.x > x0.y) ? float2(1.0, 0.0) : float2(0.0, 1.0);
  float4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  float3 p = permute(permute(i.y + float3(0.0, i1.y, 1.0)) + i.x + float3(0.0, i1.x, 1.0));
  float3 m = max(0.5 - float3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  float3 x = 2.0 * fract(p * C.www) - 1.0;
  float3 h = abs(x) - 0.5;
  float3 ox = floor(x + 0.5);
  float3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  float3 g = float3(0.);
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float2 rotate(float2 uv, float th) {
  return float2x2(cos(th), sin(th), -sin(th), cos(th)) * uv;
}

float hash21(float2 p) {
  p = fract(p * float2(0.3183099, 0.3678794)) + 0.1;
  p += dot(p, p + 19.19);
  return fract(p.x * p.y);
}

// textureRandomizerR: one value per whole cell, repeating every 100 cells.
float randomR(float2 p) {
  return hash21(mod(floor(p), 100.));
}

float valueNoiseR(float2 st) {
  float2 i = floor(st);
  float2 f = fract(st);
  float a = randomR(i);
  float b = randomR(i + float2(1.0, 0.0));
  float c = randomR(i + float2(0.0, 1.0));
  float d = randomR(i + float2(1.0, 1.0));
  float2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// One channel of fbmR: its four channels never mix, so each is its own sum.
float fbm(float2 n) {
  float amplitude = 0.2;
  float total = 0.;
  for (int i = 0; i < 3; i++) {
    n = rotate(n, 0.3);
    total += valueNoiseR(n) * amplitude;
    n *= 1.99;
    amplitude *= 0.6;
  }
  return total;
}

// What the grain adds to the shape at g. fbmR's x, y and the first half of
// its z change too slowly to differ between neighbouring pixels, so they
// come in worked out once ([slow]); fbmR's w is never written, so 0.
float grain(float2 g, float3 slow) {
  float baseNoise = snoise(g * .5);
  float grainDist = baseNoise * snoise(g * .2) - slow.x - slow.y;
  float rawNoise = .75 * baseNoise - (slow.z + fbm(rotate(.4 * g, 2.)));
  float noise = clamp(rawNoise, 0., 1.);
  return INTENSITY * 2. / COUNT * (grainDist + .5) + NOISE * 10. / COUNT * noise;
}

// The grain at a pixel, and fwidth(shape): the grain one pixel right and
// one pixel down (y is up in grain_uv); the corners themselves barely
// change over a pixel. Neither moves.
float2 grainAt(float2 fragCoord, float2 resolution) {
  float2 grain_uv = objectUv(fragCoord, resolution) * min(resolution.x, resolution.y) * .7;
  float3 slow = float3(fbm(.002 * grain_uv + 10.), fbm(.003 * grain_uv), fbm(.001 * grain_uv));
  float added = grain(grain_uv, slow);
  float aa = abs(grain(grain_uv + float2(.7, 0.), slow) - added) + abs(grain(grain_uv - float2(0., .7), slow) - added);
  return float2(added, aa);
}
"""

private const val GRAIN_PAINT = """
uniform float2 u_resolution;
uniform float u_time;
layout(color) uniform half4 u_colorBack;
layout(color) uniform half4 u_color0;
layout(color) uniform half4 u_color1;
layout(color) uniform half4 u_color2;
layout(color) uniform half4 u_color3;
$GRAIN_CONSTANTS
float band(float mixer, float aa) {
  return smoothstep(.5 - .5 * SOFTNESS - aa, .5 + .5 * SOFTNESS + aa, clamp(mixer, 0., 1.));
}

// The moving corners at a pixel, before the grain.
float corners(float2 fragCoord) {
  float t = .1 * (u_time + 7.);
  float2 shape_uv = objectUv(fragCoord, u_resolution);
  shape_uv *= .6;
  float2 outer = float2(.5);
  float2 bl = smoothstep(float2(0.), outer, shape_uv + float2(.1 + .1 * sin(3. * t), .2 - .1 * sin(5.25 * t)));
  float2 tr = smoothstep(float2(0.), outer, 1. - shape_uv);
  float shape = 1. - bl.x * bl.y * tr.x * tr.y;
  shape_uv = -shape_uv;
  bl = smoothstep(float2(0.), outer, shape_uv + float2(.1 + .1 * sin(3. * t), .2 - .1 * cos(5.25 * t)));
  tr = smoothstep(float2(0.), outer, 1. - shape_uv);
  shape -= bl.x * bl.y * tr.x * tr.y;
  return 1. - smoothstep(0., 1., shape);
}

// The colour of [shape] with its grain added, edges softened by [aa].
half4 paint(float shape, float aa) {
  shape = clamp(shape - .5 / COUNT, 0., 1.);
  float totalShape = smoothstep(0., SOFTNESS + 2. * aa, clamp(shape * COUNT, 0., 1.));
  float mixer = shape * (COUNT - 1.);

  half4 gradient = u_color0;
  gradient = mix(gradient, u_color1, band(mixer, aa));
  gradient = mix(gradient, u_color2, band(mixer - 1., aa));
  gradient = mix(gradient, u_color3, band(mixer - 2., aa));

  half3 color = gradient.rgb * totalShape + u_colorBack.rgb * (1. - totalShape);
  return half4(color, 1.);
}
"""

/**
 * Paper's grain-gradient.ts fragment shader for the "corners" shape (4),
 * with Paper's v_objectUV for fit contain worked out per pixel: the grain
 * worked out on every frame, for the frames before the field is ready.
 */
internal const val GRAIN_GRADIENT_AGSL = """
$GRAIN_PAINT
$GRAIN_NOISE
half4 main(float2 fragCoord) {
  float2 grain = grainAt(fragCoord, u_resolution);
  return paint(corners(fragCoord) + grain.x, grain.y);
}
"""

/**
 * The grain and its fwidth packed into an opaque 8-bit pixel, 12 bits each,
 * read back exactly: the grain, from -0.5 to 1 (Paper's reaches -0.33 to
 * 1), in red and green's high half; fwidth, from 0 to 2, in green's low
 * half and blue.
 */
internal const val GRAIN_FIELD_AGSL = """
uniform float2 u_resolution;
$GRAIN_CONSTANTS
$GRAIN_NOISE
half4 main(float2 fragCoord) {
  float2 grain = grainAt(fragCoord, u_resolution);
  float g = floor(clamp((grain.x + .5) / 1.5, 0., 1.) * 4095. + .5);
  float a = floor(clamp(grain.y / 2., 0., 1.) * 4095. + .5);
  float gHigh = floor(g / 16.);
  float aHigh = floor(a / 256.);
  return half4(gHigh / 255., ((g - gHigh * 16.) * 16. + aHigh) / 255., (a - aHigh * 256.) / 255., 1.);
}
"""

/** [GRAIN_GRADIENT_AGSL] with the grain read from the field ([GRAIN_FIELD_AGSL]) pixel for pixel. */
internal const val GRAIN_CORNERS_AGSL = """
$GRAIN_PAINT
uniform shader u_field;

half4 main(float2 fragCoord) {
  float3 bytes = floor(float3(u_field.eval(fragCoord).rgb) * 255. + .5);
  float middle = floor(bytes.g / 16.);
  float grain = (bytes.r * 16. + middle) / 4095. * 1.5 - .5;
  float aa = ((bytes.g - middle * 16.) * 256. + bytes.b) / 4095. * 2.;
  return paint(corners(fragCoord) + grain, aa);
}
"""
