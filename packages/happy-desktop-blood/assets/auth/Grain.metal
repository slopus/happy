/*!
 * Powered by Paper Shaders: https://shaders.paper.design
 * https://github.com/paper-design/shaders
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy at http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * Ported from slopus/happy at 0d226074d:
 * packages/happy-android/app/src/main/kotlin/com/slopus/happy/ui/start/GrainGradient.kt
 * packages/happy-ios/Sources/HappyUI/Start/GrainGradientView.swift
 * Their Paper Grain Gradient "corners" port fixes softness .5, intensity .5,
 * noise .25 and speed 1, replaces the noise texture with proceduralHash21,
 * and uses forward differences instead of fwidth. Those choices are retained.
 * Desktop changes: AGSL/Metal types to GLSL ES 1.00, gl_FragColor output,
 * WebGL's already-upward fragment Y coordinate (no native Y inversion), and
 * corner fields compressed to 70% of their native reach around each corner.
 *
 * The grain and its anti-aliasing width depend only on the pixel and the
 * canvas size, never on time. `onboardingGrainFieldShader` draws them once per
 * canvas size into a texture that `onboardingGrainFragmentShader` reads pixel
 * for pixel, so a frame draws only the moving corners. Each value is packed
 * into two 8-bit channels: an RGBA8 target renders on every WebGL 1 context,
 * and 16 bits is far finer than the 8-bit colour it feeds.
 */
// Translated to two Metal compute passes from onboardingGrainShader.ts.
// Keep grain tied to physical pixel centers. Invert Y before passing those
// coordinates to the original upward-facing shader. The output is BGRA8.
#include <metal_stdlib>
using namespace metal;

struct Parameters {
    float time;
    float scale;
    uint width;
    uint height;
    uint colors[5];
};

inline float3 palette(uint color) {
    return float3(color >> 16, (color >> 8) & 255u, color & 255u) / 255.0f;
}

inline float2 glmod(float2 a, float b) { return a - b * floor(a / b); }
inline float3 glmod(float3 a, float b) { return a - b * floor(a / b); }

// Reproduce the two translucent layers from onboarding-sky.css. Dither
// premultiplied RGB before composing each layer. Coverage stays undithered.
inline float3 fade(float3 shader, float3 base, float2 px, float2 wh, float scale, uint2 id) {
    float r = length((px / wh - float2(0.5f, 0.52f)) / float2(0.44f, 0.52f));
    float halo = r < 0.6f ? 0.72f - r * 0.32f / 0.6f : max(0.0f, 1.0f - r);
    float top = 0.56f * max(0.0f, 1.0f - px.y / (scale * 128.0f));
    // Chromium rasterizes this full-width gradient in 256-row strips. A
    // one-pixel gutter on each side leaves 254 rows of new content. The
    // ordered dither uses the local raster coordinates, unlike the gradient.
    uint x = id.x;
    uint y = id.y == 0u ? 0u : 1u + (id.y - 1u) % 254u;
    uint order = ((y & 1u) << 5) | ((x & 1u) << 4) | ((y & 2u) << 2)
               | ((x & 2u) << 1) | ((y & 4u) >> 1) | ((x & 4u) >> 2);
    float noise = (float(order) + 0.5f) / 64.0f - 0.5f;
    float a = halo * 255.0f;
    float b = round(top * 255.0f);
    // The first gradient has already landed in the color buffer. Keep the
    // overlaid radial gradient in floating point until that blend completes.
    float3 haloRGB = clamp(base * a + noise, 0.0f, a);
    float3 topRGB = clamp(round(base * top * 255.0f + noise), 0.0f, b);
    float alpha = round(a + b * (1.0f - halo));
    float3 rgb = round(haloRGB + topRGB * (1.0f - halo));
    return round(rgb + round(shader * 255.0f) * (255.0f - alpha) / 255.0f) / 255.0f;
}

constant float COUNT = 4.f;
constant float SOFTNESS = .5f;
constant float INTENSITY = .5f;
constant float NOISE = .25f;
constant float CORNER_REACH = .7f;

constant float2 FIELD_MIN = float2(-1.f, 0.f);
constant float2 FIELD_SPAN = float2(3.f, 4.f);

float3 permute(float3 x) { return glmod(((x * 34.0f) + 1.0f) * x, 289.0f); }

float snoise(float2 v) {
  const float4 C = float4(0.211324865405187f, 0.366025403784439f, -0.577350269189626f, 0.024390243902439f);
  float2 i = floor(v + dot(v, C.yy));
  float2 x0 = v - i + dot(i, C.xx);
  float2 i1 = (x0.x > x0.y) ? float2(1.0f, 0.0f) : float2(0.0f, 1.0f);
  float4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = glmod(i, 289.0f);
  float3 p = permute(permute(i.y + float3(0.0f, i1.y, 1.0f)) + i.x + float3(0.0f, i1.x, 1.0f));
  float3 m = max(0.5f - float3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0f);
  m = m * m;
  m = m * m;
  float3 x = 2.0f * fract(p * C.www) - 1.0f;
  float3 h = abs(x) - 0.5f;
  float3 ox = floor(x + 0.5f);
  float3 a0 = x - ox;
  m *= 1.79284291400159f - 0.85373472095314f * (a0 * a0 + h * h);
  float3 g = float3(0.f);
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0f * dot(m, g);
}

float2 rotate(float2 uv, float th) {
  return float2x2(float2(cos(th),sin(th)),float2(-sin(th),cos(th))) * uv;
}

float hash21(float2 p) {
  p = fract(p * float2(0.3183099f, 0.3678794f)) + 0.1f;
  p += dot(p, p + 19.19f);
  return fract(p.x * p.y);
}

float randomR(float2 p) { return hash21(glmod(floor(p), 100.f)); }

float valueNoiseR(float2 st) {
  float2 i = floor(st);
  float2 f = fract(st);
  float a = randomR(i);
  float b = randomR(i + float2(1.0f, 0.0f));
  float c = randomR(i + float2(0.0f, 1.0f));
  float d = randomR(i + float2(1.0f, 1.0f));
  float2 u = f * f * (3.0f - 2.0f * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(float2 n) {
  float amplitude = 0.2f;
  float total = 0.f;
  for (int i = 0; i < 3; i++) {
    n = rotate(n, 0.3f);
    total += valueNoiseR(n) * amplitude;
    n *= 1.99f;
    amplitude *= 0.6f;
  }
  return total;
}

float grain(float2 g, float3 slow) {
  float baseNoise = snoise(g * .5f);
  float grainDist = baseNoise * snoise(g * .2f) - slow.x - slow.y;
  float rawNoise = .75f * baseNoise - (slow.z + fbm(rotate(.4f * g, 2.f)));
  float noise = clamp(rawNoise, 0.f, 1.f);
  return INTENSITY * 2.f / COUNT * (grainDist + .5f) + NOISE * 10.f / COUNT * noise;
}

float2 pack16(float value) {
  float level = floor(clamp(value, 0.f, 1.f) * 65535.f + .5f);
  float high = floor(level / 256.f);
  return float2(high, level - high * 256.f) / 255.f;
}

// Generate the time-independent packed field once per backing size.
kernel void skyField(
  constant Parameters &p [[buffer(0)]],
  device uchar4 *outField [[buffer(1)]],
  uint2 id [[thread_position_in_grid]]
) {
  if (id.x >= p.width || id.y >= p.height) return;
  float2 u_resolution = float2(p.width, p.height);
  float2 px = float2(id) + 0.5f;
  float2 coord = float2(px.x, u_resolution.y - px.y);

  float box = min(u_resolution.x, u_resolution.y);
  float2 uv = coord / u_resolution - .5f;
  float2 shape_uv = uv * u_resolution / box;
  float2 grain_uv = shape_uv * box * .7f;

  float3 slow = float3(fbm(.002f * grain_uv + 10.f), fbm(.003f * grain_uv), fbm(.001f * grain_uv));
  float added = grain(grain_uv, slow);
  float aa = abs(grain(grain_uv + float2(.7f, 0.f), slow) - added) + abs(grain(grain_uv - float2(0.f, .7f), slow) - added);
  float2 field = (float2(added, aa) - FIELD_MIN) / FIELD_SPAN;
  outField[id.y * p.width + id.x] = uchar4(round(float4(pack16(field.x), pack16(field.y)) * 255.0f));
}

float unpack16(float2 bytes) {
  return dot(floor(bytes * 255.f + .5f), float2(256.f, 1.f)) / 65535.f;
}

float band(float mixer, float aa) {
  return smoothstep(.5f - .5f * SOFTNESS - aa, .5f + .5f * SOFTNESS + aa, clamp(mixer, 0.f, 1.f));
}

// Read the existing field at the same backing position for every frame.
kernel void skyShade(
  constant Parameters &p [[buffer(0)]],
  device const uchar4 *inField [[buffer(1)]],
  device uchar4 *outPixel [[buffer(2)]],
  uint2 id [[thread_position_in_grid]]
) {
  if (id.x >= p.width || id.y >= p.height) return;
  float2 u_resolution = float2(p.width, p.height);
  float2 px = float2(id) + 0.5f;
  float2 coord = float2(px.x, u_resolution.y - px.y);
  float u_time = p.time;
  float3 u_colorBack = palette(p.colors[0]);
  float3 u_color0 = palette(p.colors[1]);
  float3 u_color1 = palette(p.colors[2]);
  float3 u_color2 = palette(p.colors[3]);
  float3 u_color3 = palette(p.colors[4]);

  float t = .1f * (u_time + 7.f);
  float box = min(u_resolution.x, u_resolution.y);
  float2 uv = coord / u_resolution - .5f;
  float2 shape_uv = uv * u_resolution / box;

  shape_uv *= .6f;
  // Compress each field toward its own corner without moving that anchor.
  // Its inward reach is 30% shorter; grain still uses the original coordinates.
  float2 corner = .3f * u_resolution / box;
  float2 corner_uv = corner + (shape_uv - corner) / CORNER_REACH;
  float2 outer = float2(.5f);
  float2 bl = smoothstep(float2(0.f), outer, corner_uv + float2(.1f + .1f * sin(3.f * t), .2f - .1f * sin(5.25f * t)));
  float2 tr = smoothstep(float2(0.f), outer, 1.f - corner_uv);
  float shape = 1.f - bl.x * bl.y * tr.x * tr.y;
  corner_uv = corner + (-shape_uv - corner) / CORNER_REACH;
  bl = smoothstep(float2(0.f), outer, corner_uv + float2(.1f + .1f * sin(3.f * t), .2f - .1f * cos(5.25f * t)));
  tr = smoothstep(float2(0.f), outer, 1.f - corner_uv);
  shape -= bl.x * bl.y * tr.x * tr.y;
  shape = 1.f - smoothstep(0.f, 1.f, shape);

  float4 stored = float4(inField[id.y * p.width + id.x]) / 255.0f;
  float2 field = FIELD_MIN + FIELD_SPAN * float2(unpack16(stored.rg), unpack16(stored.ba));
  float added = field.x;
  float aa = field.y;
  shape += added;
  shape = clamp(shape - .5f / COUNT, 0.f, 1.f);
  float totalShape = smoothstep(0.f, SOFTNESS + 2.f * aa, clamp(shape * COUNT, 0.f, 1.f));
  float mixer = shape * (COUNT - 1.f);

  float3 gradient = u_color0;
  gradient = mix(gradient, u_color1, band(mixer, aa));
  gradient = mix(gradient, u_color2, band(mixer - 1.f, aa));
  gradient = mix(gradient, u_color3, band(mixer - 2.f, aa));
  float3 color = gradient * totalShape + u_colorBack * (1.0f - totalShape);
  float3 composited = fade(color, u_colorBack, px, u_resolution, p.scale, id);
  outPixel[id.y * p.width + id.x] = uchar4(uchar3(round(composited.bgr * 255.0f)), 255);
}
