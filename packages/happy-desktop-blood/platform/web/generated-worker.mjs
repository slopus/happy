// Fixed, licensed Desktop shaders and their 200 original parameter sets.
import { vertex, fragment, table } from './generated-data.mjs'

const effects = { linear: 0, thermal: 1, topography: 2, plasma: 3, radial: 4 }

function context(failIfMajorPerformanceCaveat) {
  const canvas = new OffscreenCanvas(1, 1)
  return canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
    powerPreference: 'low-power', failIfMajorPerformanceCaveat,
  })
}

function createRenderer() {
  const fast = context(true)
  const gl = fast ?? context(false)
  if (!gl) return null
  // Some browsers accept the caveat even with a software adapter.
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const renderer = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
  const canAnimate = !!fast && !/swiftshader|llvmpipe|softpipe|software rasterizer/i.test(renderer)
  const program = gl.createProgram()
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(kind)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  gl.bindVertexArray(gl.createVertexArray())
  gl.disable(gl.BLEND)
  gl.disable(gl.DEPTH_TEST)
  const u = {}
  for (const name of ['col1', 'col2', 'col3', 'col4', 'layout', 'fx', 't', 'angle', 'grain', 'grainCell', 'grainT', 'size', 'origin', 'warp', 'scale', 'one']) {
    u[name] = gl.getUniformLocation(program, 'u_' + name)
  }
  gl.uniform1f(u.warp, 1)
  gl.uniform1f(u.scale, 1)
  gl.uniform1f(u.one, 1)

  function draw({ tiles, seconds }) {
    // Match the Desktop atlas. Tiles arrive in descending pixel size.
    let x = 0, y = 0, row = 0, width = 0
    for (const tile of tiles) {
      const p = tile.pixels
      if (x + p > 2048) {
        y += row
        x = row = 0
      }
      tile.x = x
      tile.y = y
      row = Math.max(row, p)
      x += p
      width = Math.max(width, x)
    }
    const { canvas } = gl
    if (canvas.width < width) canvas.width = width
    if (canvas.height < y + row) canvas.height = y + row
    if (gl.drawingBufferWidth !== canvas.width || gl.drawingBufferHeight !== canvas.height) return null
    for (const tile of tiles) {
      const { colors, layout, effect, phase, angle } = table[tile.index]
      const p = tile.pixels, bottom = canvas.height - tile.y - p
      gl.viewport(tile.x, bottom, p, p)
      gl.uniform3fv(u.col1, colors[0])
      gl.uniform3fv(u.col2, colors[1])
      gl.uniform3fv(u.col3, colors[2])
      gl.uniform3fv(u.col4, colors[3])
      gl.uniform4fv(u.layout, layout)
      gl.uniform1f(u.fx, effects[effect])
      gl.uniform1f(u.t, phase + (canAnimate ? seconds * tile.speed : 0))
      gl.uniform1f(u.angle, angle)
      gl.uniform1f(u.grain, 0.07 * Math.min(1, p / 384))
      gl.uniform1f(u.grainCell, Math.max(1, p / 540))
      gl.uniform1f(u.grainT, phase)
      gl.uniform1f(u.size, p)
      gl.uniform2f(u.origin, tile.x, bottom)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) return null
    return { bitmap: canvas.transferToImageBitmap(), tiles, canAnimate }
  }
  return draw
}

let render
self.onmessage = ({ data }) => {
  try {
    render ??= createRenderer()
    const result = render?.(data)
    if (result) {
      self.postMessage(result, [result.bitmap])
      return
    }
  } catch { /* The caller draws its bundled stills. */ }
  self.postMessage(null)
}
