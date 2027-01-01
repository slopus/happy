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
// Original Happy Desktop shader adapted for WebGL 2 with the authored layers
// from onboarding-sky.css. The field remains unchanged as the light moves.

export const grainVertex = `#version 300 es
void main() {
    vec2 position = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
    gl_Position = vec4(position, 0.0, 1.0);
}
`;

export const grainField = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;
uniform vec2 u_resolution;
const float COUNT = 4.;
const float SOFTNESS = .5;
const float INTENSITY = .5;
const float NOISE = .25;
const float CORNER_REACH = .7;
const vec2 FIELD_MIN = vec2(-1., 0.);
const vec2 FIELD_SPAN = vec2(3., 4.);

vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g = vec3(0.);
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

vec2 rotate(vec2 uv, float th) {
  return mat2(cos(th), sin(th), -sin(th), cos(th)) * uv;
}

float hash21(vec2 p) {
  p = fract(p * vec2(0.3183099, 0.3678794)) + 0.1;
  p += dot(p, p + 19.19);
  return fract(p.x * p.y);
}

float randomR(vec2 p) { return hash21(mod(floor(p), 100.)); }

float valueNoiseR(vec2 st) {
  vec2 i = floor(st);
  vec2 f = fract(st);
  float a = randomR(i);
  float b = randomR(i + vec2(1.0, 0.0));
  float c = randomR(i + vec2(0.0, 1.0));
  float d = randomR(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 n) {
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

float grain(vec2 g, vec3 slow) {
  float baseNoise = snoise(g * .5);
  float grainDist = baseNoise * snoise(g * .2) - slow.x - slow.y;
  float rawNoise = .75 * baseNoise - (slow.z + fbm(rotate(.4 * g, 2.)));
  float noise = clamp(rawNoise, 0., 1.);
  return INTENSITY * 2. / COUNT * (grainDist + .5) + NOISE * 10. / COUNT * noise;
}

vec2 pack16(float value) {
  float level = floor(clamp(value, 0., 1.) * 65535. + .5);
  float high = floor(level / 256.);
  return vec2(high, level - high * 256.) / 255.;
}

void main() {
  float box = min(u_resolution.x, u_resolution.y);
  vec2 uv = gl_FragCoord.xy / u_resolution - .5;
  vec2 shape_uv = uv * u_resolution / box;
  vec2 grain_uv = shape_uv * box * .7;

  vec3 slow = vec3(fbm(.002 * grain_uv + 10.), fbm(.003 * grain_uv), fbm(.001 * grain_uv));
  float added = grain(grain_uv, slow);
  float aa = abs(grain(grain_uv + vec2(.7, 0.), slow) - added) + abs(grain(grain_uv - vec2(0., .7), slow) - added);
  vec2 field = (vec2(added, aa) - FIELD_MIN) / FIELD_SPAN;
  fragColor = vec4(pack16(field.x), pack16(field.y));
}
`;

export const grainShade = `#version 300 es
precision highp float;
precision highp int;
out vec4 fragColor;
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_scale;
uniform sampler2D u_field;
uniform vec3 u_colorBack;
uniform vec3 u_color0;
uniform vec3 u_color1;
uniform vec3 u_color2;
uniform vec3 u_color3;
const float COUNT = 4.;
const float SOFTNESS = .5;
const float INTENSITY = .5;
const float NOISE = .25;
const float CORNER_REACH = .7;
const vec2 FIELD_MIN = vec2(-1., 0.);
const vec2 FIELD_SPAN = vec2(3., 4.);

float unpack16(vec2 bytes) {
  return dot(floor(bytes * 255. + .5), vec2(256., 1.)) / 65535.;
}

float band(float mixer, float aa) {
  return smoothstep(.5 - .5 * SOFTNESS - aa, .5 + .5 * SOFTNESS + aa, clamp(mixer, 0., 1.));
}

// Composite the original radial and top fades in premultiplied space.
vec3 applyFades(vec3 shader) {
    vec2 px = vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y);
    float r = length((px / u_resolution - vec2(0.5, 0.52)) / vec2(0.44, 0.52));
    float halo = r < 0.6 ? 0.72 - r * 0.32 / 0.6 : max(0.0, 1.0 - r);
    float top = 0.56 * max(0.0, 1.0 - px.y / (u_scale * 128.0));
    // Each 256-row strip has a one-pixel gutter above and below.
    uint x = uint(px.x), row = uint(px.y);
    uint y = row == 0u ? 0u : 1u + (row - 1u) % 254u;
    uint order = ((y & 1u) << 5) | ((x & 1u) << 4) | ((y & 2u) << 2)
               | ((x & 2u) << 1) | ((y & 4u) >> 1) | ((x & 4u) >> 2);
    float dither = (float(order) + 0.5) / 64.0 - 0.5;
    float a = halo * 255.0, b = round(top * 255.0);
    vec3 haloRGB = clamp(u_colorBack * a + dither, 0.0, a);
    vec3 topRGB = clamp(round(u_colorBack * top * 255.0 + dither), 0.0, b);
    float alpha = round(a + b * (1.0 - halo));
    vec3 rgb = round(haloRGB + topRGB * (1.0 - halo));
    return round(rgb + round(shader * 255.0) * (255.0 - alpha) / 255.0) / 255.0;
}

void main() {
  float t = .1 * (u_time + 7.);
  float box = min(u_resolution.x, u_resolution.y);
  vec2 uv = gl_FragCoord.xy / u_resolution - .5;
  vec2 shape_uv = uv * u_resolution / box;

  shape_uv *= .6;
  // Compress each field toward its own corner without moving that anchor.
  // Its inward reach is 30% shorter; grain still uses the original coordinates.
  vec2 corner = .3 * u_resolution / box;
  vec2 corner_uv = corner + (shape_uv - corner) / CORNER_REACH;
  vec2 outer = vec2(.5);
  vec2 bl = smoothstep(vec2(0.), outer, corner_uv + vec2(.1 + .1 * sin(3. * t), .2 - .1 * sin(5.25 * t)));
  vec2 tr = smoothstep(vec2(0.), outer, 1. - corner_uv);
  float shape = 1. - bl.x * bl.y * tr.x * tr.y;
  corner_uv = corner + (-shape_uv - corner) / CORNER_REACH;
  bl = smoothstep(vec2(0.), outer, corner_uv + vec2(.1 + .1 * sin(3. * t), .2 - .1 * cos(5.25 * t)));
  tr = smoothstep(vec2(0.), outer, 1. - corner_uv);
  shape -= bl.x * bl.y * tr.x * tr.y;
  shape = 1. - smoothstep(0., 1., shape);

  vec4 stored = texture(u_field, gl_FragCoord.xy / u_resolution);
  vec2 field = FIELD_MIN + FIELD_SPAN * vec2(unpack16(stored.rg), unpack16(stored.ba));
  float added = field.x;
  float aa = field.y;
  shape += added;
  shape = clamp(shape - .5 / COUNT, 0., 1.);
  float totalShape = smoothstep(0., SOFTNESS + 2. * aa, clamp(shape * COUNT, 0., 1.));
  float mixer = shape * (COUNT - 1.);

  vec3 gradient = u_color0;
  gradient = mix(gradient, u_color1, band(mixer, aa));
  gradient = mix(gradient, u_color2, band(mixer - 1., aa));
  gradient = mix(gradient, u_color3, band(mixer - 2., aa));
  fragColor = vec4(applyFades(gradient * totalShape + u_colorBack * (1. - totalShape)), 1.);
}
`;

// The two programs share one context only while this surface displays the sky.
function program(gl, fragment, names) {
  const handle = gl.createProgram()
  if (!handle) throw new Error('Unable to allocate grain program')
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, grainVertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type)
      if (!shader) throw new Error('Unable to allocate grain shader')
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(handle, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(handle)
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) throw new Error('Cannot link grain shader')
    const locations = { handle }
    for (const name of names) {
      const loc = gl.getUniformLocation(handle, 'u_' + name)
      if (loc === null) throw new Error('Missing grain uniform')
      locations[name] = loc
    }
    return locations
  } catch (error) {
    gl.deleteProgram(handle)
    throw error
  }
}

function createStage() {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false })
  if (!gl) return null
  let field, shade, target, texture, width = 0, height = 0

  function release() {
    if (gl.isContextLost()) return
    gl.useProgram(null)
    if (target) gl.deleteFramebuffer(target)
    if (texture) gl.deleteTexture(texture)
    if (field) gl.deleteProgram(field.handle)
    if (shade) gl.deleteProgram(shade.handle)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }

  try {
    field = program(gl, grainField, ['resolution'])
    shade = program(gl, grainShade, ['resolution', 'field', 'scale', 'time', 'colorBack', 'color0', 'color1', 'color2', 'color3'])
    target = gl.createFramebuffer()
    texture = gl.createTexture()
    if (!target || !texture) throw new Error('Unable to allocate grain field')
    gl.disable(gl.DITHER)
    gl.disable(gl.BLEND)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  } catch {
    release()
    return null
  }

  function resize(w, h) {
    canvas.width = w
    canvas.height = h
    if (gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h) return false
    gl.viewport(0, 0, w, h)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false
    gl.useProgram(field.handle)
    gl.uniform2f(field.resolution, w, h)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.useProgram(shade.handle)
    gl.uniform2f(shade.resolution, w, h)
    gl.uniform1i(shade.field, 0)
    width = w
    height = h
    return true
  }

  function rgb(uniform, value) {
    gl.uniform3f(uniform, ((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255)
  }

  function paint(w, h, scale, time, base, c0, c1, c2, c3) {
    if (gl.isContextLost()) return false
    if ((w !== width || h !== height) && !resize(w, h)) return false
    gl.uniform1f(shade.scale, scale)
    gl.uniform1f(shade.time, time)
    rgb(shade.colorBack, base)
    rgb(shade.color0, c0)
    rgb(shade.color1, c1)
    rgb(shade.color2, c2)
    rgb(shade.color3, c3)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    return gl.getError() === gl.NO_ERROR && !gl.isContextLost()
  }
  return { canvas, paint, release }
}

export function createGrain() {
  // Undefined means unused, null means unavailable until the next sign-in stage.
  let stage, used = false
  function draw(ctx, width, height, scale, time, base, c0, c1, c2, c3) {
    const w = Math.round(width * scale), h = Math.round(height * scale)
    // Bound each RGBA8 surface to 32 MiB. Never resample a larger viewport.
    if (!(scale > 0 && w > 0 && h > 0 && w <= 4096 && h <= 4096 && w * h <= 8388608)) return 0
    used = true
    try {
      if (stage === undefined) stage = createStage()
      if (!stage) return 0
      if (stage.paint(w, h, scale, time, base, c0, c1, c2, c3)) {
        ctx.drawImage(stage.canvas, 0, 0, width, height)
        return 1
      }
    } catch { /* Blood can draw the bundled image immediately. */ }
    stage?.release()
    stage = null
    return 0
  }
  function finish() {
    if (!used) {
      stage?.release()
      stage = undefined
    }
    used = false
  }
  return { draw, finish }
}
