import { createIO } from './io.mjs'
import { createGrain } from './grain.mjs'
import { createGenerated } from './generated.mjs'

const families = ['Figtree', 'Ionicons', 'Octicons', 'JetBrainsMono']
const assets = new URL('./assets/', import.meta.url)
const encoder = new TextEncoder()
const decoder = new TextDecoder()

async function cacheApp() {
  if (!window.isSecureContext || window.happyBloodOffline === false || !navigator.serviceWorker) return
  const root = new URL('./', import.meta.url)
  if (location.origin !== root.origin ||
      (location.pathname !== root.pathname && location.pathname !== root.pathname + 'index.html')) return
  await navigator.serviceWorker.register(new URL('offline.js', root), { scope: root.href, updateViaCache: 'none' })
}

async function loadFont(family, index) {
  const weight = index === 0 ? '300 900' : index === 3 ? '100 800' : '400'
  const source = new URL(`fonts/${family}.ttf`, assets)
  const face = new FontFace(family, `url("${source}")`, { weight })
  document.fonts.add(await face.load())
}

async function loadWasm(env) {
  const response = await fetch(new URL('./happy.wasm', import.meta.url))
  if (!response.ok) throw new Error('Could not load happy.wasm')
  const source = response.headers.get('Content-Type') === 'application/wasm'
    ? await WebAssembly.instantiateStreaming(response, { env })
    : await WebAssembly.instantiate(await response.arrayBuffer(), { env })
  return source.instance.exports
}

function color(value) {
  return '#' + (value >>> 0).toString(16).padStart(8, '0')
}

function primaryLanguage() {
  return navigator.languages?.[0] || navigator.language || ''
}

function drawing(ctx, read, invalidate) {
  const grain = createGrain()
  let generated
  const images = new Map()
  const used = new Set()
  let preloading = new Set(), waiting = null
  const clips = []
  let spare = null, usedLayer = false
  const cursors = ['default', 'pointer', 'text', 'col-resize']
  let cursor = 'default'

  function viewport(width, height) {
    clips.length = 1
    clips[0] = { left: 0, top: 0, right: width, bottom: height }
  }

  function font(size, weight, index, tracking) {
    const fallback = index === 3 ? 'monospace' : 'system-ui'
    ctx.font = `${weight || 400} ${size}px ${families[index] ?? fallback}, ${fallback}`
    const spacing = tracking ? `${tracking}px` : '0px'
    if (ctx.letterSpacing !== spacing) ctx.letterSpacing = spacing
  }

  function text(p, n, x, y, size, weight, rgba, index, tracking) {
    font(size, weight, index, tracking)
    ctx.fillStyle = color(rgba)
    ctx.fillText(read(p, n), x, y)
  }

  function gradient(x1, y1, x2, y2, from, to, sweep = false) {
    const ramp = ctx.createLinearGradient(x1, y1, x2, y2)
    ramp.addColorStop(0, color(from))
    if (sweep) ramp.addColorStop(0.5, color(to))
    ramp.addColorStop(1, color(sweep ? from : to))
    return ramp
  }

  function gradientRect(x, y, w, h, x1, y1, x2, y2, from, to, sweep = false) {
    ctx.save()
    ctx.fillStyle = gradient(x1, y1, x2, y2, from, to, sweep)
    ctx.fillRect(x, y, w, h)
    ctx.restore()
  }

  function rampText(p, n, x, y, size, weight, rgba, index, center, radius, highlight, fadeStart, fadeEnd) {
    const fade = fadeEnd > fadeStart
    if (fade) layer(0, 0, 1, 1, true)
    ctx.save()
    font(size, weight, index, 0)
    ctx.fillStyle = radius > 0
      ? gradient(center - radius, 0, center + radius, 0, rgba, highlight, true)
      : color(rgba)
    ctx.fillText(read(p, n), x, y)
    if (fade) {
      // Mask the glyphs alone, including where the fade crosses the highlight.
      const { a, e } = ctx.getTransform()
      ctx.resetTransform()
      const mask = ctx.createLinearGradient(a * fadeStart + e, 0, a * fadeEnd + e, 0)
      mask.addColorStop(0, '#fff')
      mask.addColorStop(1, '#fff0')
      ctx.globalCompositeOperation = 'destination-in'
      ctx.fillStyle = mask
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    }
    ctx.restore()
    if (fade) restore()
  }

  function measure(p, n, size, weight, index, tracking) {
    font(size, weight, index, tracking)
    return ctx.measureText(read(p, n)).width
  }

  function box(x, y, w, h, radius) {
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, Math.max(0, radius))
  }

  function shadow(x, y, w, h, radius, dx, dy, blur, rgba) {
    if (w <= 0 || h <= 0 || !(rgba & 255)) return
    const { a, d, e } = ctx.getTransform()
    if (a <= 0 || d <= 0) return
    const { left, top, right, bottom } = clips.at(-1)
    const shape = new Path2D()
    shape.roundRect(x, y, w, h, Math.max(0, radius))
    const outside = new Path2D(shape)
    outside.rect(left, top, right - left, bottom - top)
    ctx.save()
    ctx.clip(outside, 'evenodd')
    // Canvas shadow lengths are in device pixels. Move the opaque caster off
    // canvas so only its shadow can contribute at antialiased corners.
    const shift = Math.ceil(a * (x + w) + e) + 1
    ctx.translate(-shift / a, 0)
    ctx.shadowOffsetX = shift + dx * a
    ctx.shadowOffsetY = dy * d
    ctx.shadowBlur = Math.max(0, blur * a)
    ctx.shadowColor = color(rgba)
    ctx.fillStyle = '#000'
    ctx.fill(shape)
    ctx.restore()
  }

  function clip(x, y, w, h, radius = 0) {
    const parent = clips.at(-1)
    clips.push({
      left: Math.max(parent.left, x), right: Math.min(parent.right, x + w),
      top: Math.max(parent.top, y), bottom: Math.min(parent.bottom, y + h),
    })
    ctx.save()
    box(x, y, w, h, radius)
    ctx.clip()
  }

  function layer(x, y, scale, alpha, isolate = false) {
    const parent = clips.at(-1)
    const entry = {
      left: x + (parent.left - x) / scale, right: x + (parent.right - x) / scale,
      top: y + (parent.top - y) / scale, bottom: y + (parent.bottom - y) / scale,
    }
    clips.push(entry)
    if (alpha < 1 || isolate) {
      // Composite the whole group once. Per-shape opacity darkens overlaps.
      const canvas = spare ?? document.createElement('canvas')
      spare = null
      usedLayer = true
      entry.parent = ctx
      entry.alpha = Math.max(0, alpha)
      if (canvas.width !== ctx.canvas.width) canvas.width = ctx.canvas.width
      if (canvas.height !== ctx.canvas.height) canvas.height = ctx.canvas.height
      ctx = canvas.getContext('2d')
      ctx.resetTransform()
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.setTransform(entry.parent.getTransform())
      ctx.textBaseline = entry.parent.textBaseline
      ctx.textRendering = entry.parent.textRendering
    } else ctx.save()
    ctx.translate(x, y)
    ctx.scale(scale, scale)
    ctx.translate(-x, -y)
  }

  function restore() {
    if (clips.length <= 1) return
    const entry = clips.pop()
    if (entry.parent) {
      spare = ctx.canvas
      ctx = entry.parent
      ctx.save()
      ctx.resetTransform()
      ctx.globalAlpha = entry.alpha
      ctx.drawImage(spare, 0, 0)
    }
    ctx.restore()
  }

  function finish() {
    while (clips.length > 1) restore()
    grain.finish()
    generated?.finish()
    if (!usedLayer) spare = null
    usedLayer = false
    if (ctx.canvas.style.cursor !== cursor) ctx.canvas.style.cursor = cursor
    cursor = 'default'
    for (const [path, entry] of images) {
      if (used.has(path)) continue
      if (entry.state === 'pending') entry.image.removeAttribute('src')
      images.delete(path)
    }
    used.clear()
    // Keep only a batch Blood actually waited for, until the next draw.
    if (waiting === preloading) preloading = new Set()
    else {
      waiting = null
      preloading.clear()
    }
  }

  function settled(path, entry, state) {
    entry.state = state
    const observed = waiting?.delete(entry)
    preloading.delete(entry)
    if (images.get(path) !== entry) return
    if (observed) {
      if (waiting.size) return
      waiting = null
      invalidate()
    } else if (entry.drawn && state === 'ready') invalidate()
  }

  function bundled(path) {
    if (used.size >= 64 && !used.has(path)) return
    let entry = images.get(path)
    if (!entry) {
      // Only bundled images. No absolute, escaped, or parent paths from Wasm.
      if (!/^(?:[\w-]+\/)*[\w.-]+\.(?:png|webp)$/i.test(path)) return
      const image = new Image()
      entry = { image, state: 'pending' }
      images.set(path, entry)
      image.decoding = 'async'
      image.src = new URL(path, assets)
      image.decode().then(() => settled(path, entry, 'ready'), () => settled(path, entry, 'failed'))
    }
    used.add(path)
    return entry
  }

  const imports = {
    hb_generated_enabled(enabled) {
      if (enabled) generated ??= createGenerated(invalidate)
      generated?.enable(enabled)
    },
    hb_generated(index, x, y, side) {
      return generated?.draw(ctx, clips.at(-1), index, x, y, side) ?? 0
    },
    hb_grain(...args) { return grain.draw(ctx, ...args) },
    hb_shadow: shadow,
    hb_gradient: gradientRect,
    hb_sweep(x, y, w, h, x1, y1, x2, y2, base, peak) {
      gradientRect(x, y, w, h, x1, y1, x2, y2, base, peak, true)
    },
    hb_rect(x, y, w, h, radius, rgba) {
      ctx.fillStyle = color(rgba)
      if (!radius) return ctx.fillRect(x, y, w, h)
      box(x, y, w, h, radius)
      ctx.fill()
    },
    hb_stroke(x, y, w, h, radius, width, rgba) {
      box(x, y, w, h, radius)
      ctx.strokeStyle = color(rgba)
      ctx.lineWidth = width
      ctx.stroke()
    },
    hb_line(x1, y1, x2, y2, width, rgba) {
      ctx.beginPath()
      ctx.moveTo(x1, y1)
      ctx.lineTo(x2, y2)
      ctx.strokeStyle = color(rgba)
      ctx.lineWidth = width
      ctx.stroke()
    },
    hb_text: text,
    hb_ramp_text: rampText,
    hb_tracked_text: text,
    hb_measure: measure,
    hb_tracked_measure: measure,
    hb_preload(p, n, w, h, scale) {
      // The browser decodes the original once, independently of display scale.
      if (w <= 0 || h <= 0 || scale <= 0) return
      const entry = bundled(read(p, n))
      if (entry?.state === 'pending') preloading.add(entry)
    },
    hb_preload_pending() {
      waiting = preloading.size ? preloading : null
      return preloading.size
    },
    hb_image(p, n, x, y, w, h, alpha) {
      const bounds = clips.at(-1)
      // A transparent call may explicitly preload a sprite for a later frame.
      if (alpha > 0 && (Math.max(x, bounds.left) >= Math.min(x + w, bounds.right) ||
                        Math.max(y, bounds.top) >= Math.min(y + h, bounds.bottom))) return
      const entry = bundled(read(p, n))
      if (!entry) return
      entry.drawn = true
      if (entry.state !== 'ready' || alpha <= 0) return
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha))
      ctx.drawImage(entry.image, x, y, w, h)
      ctx.globalAlpha = 1
    },
    hb_clip: clip,
    hb_round_clip: clip,
    hb_layer: layer,
    hb_restore: restore,
    hb_cursor(kind) { cursor = cursors[kind] ?? 'default' },
    hb_invalidate: invalidate,
    hb_damage: invalidate,
  }
  return { imports, viewport, finish, context: () => ctx }
}

// A fixed-size sample window, enabled only by the browser QA harness before boot.
function timings() {
  const samples = new Float64Array(16384)
  let count = 0
  return {
    record(start) { samples[count++ % samples.length] = performance.now() - start },
    snapshot(reset) {
      const sorted = samples.slice(0, count).sort()
      const at = fraction => sorted[Math.ceil(sorted.length * fraction) - 1] ?? 0
      const result = { count, p50: at(.5), p95: at(.95), p99: at(.99), max: at(1) }
      if (reset) count = 0
      return result
    },
  }
}

async function boot() {
  const canvas = document.querySelector('#surface')
  const input = document.querySelector('#input')
  const selection = document.querySelector('#selection')
  const ctx = canvas.getContext('2d')
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const profile = window.happyBloodProfile === true
  const events = profile && timings()
  const draws = profile && timings()
  const recordFrames = profile && window.happyBloodFrames === true
  const markerDecoder = recordFrames && new TextDecoder('utf-8', { fatal: true })
  const frames = profile && []
  let framesDropped = 0
  let visited = 0, drawn = 0, reindexed = 0, projection
  let wasm, slot = 0n, frame = null, timer, deadline = Infinity
  let nextClipboardId = 0x40000000
  let width = 0, height = 0, scale = 1, x = -1, y = -1
  let contextLost = false
  let localInput = false, inputQueued = false
  let frameRequested = false
  let pointerId = null, pointerButton = 0, captured = false

  function read(p, n) {
    return decoder.decode(new Uint8Array(wasm.memory.buffer, p >>> 0, n >>> 0))
  }

  function copyText(p, n, id = 0) {
    try {
      if (!navigator.userActivation?.isActive || !navigator.clipboard?.writeText) return 0
      // Start within the gesture. Only the tagged API reports actual completion.
      const write = navigator.clipboard.writeText(read(p, n))
      if (id) write.then(() => send(22, null, '', 0, 0, id, 1), () => send(22, null, '', 0, 0, id, 0))
      else write.catch(() => {})
      return 1
    } catch { return 0 }
  }

  function send(kind, e, text = '', dx = 0, dy = 0, id = 0, status = 0) {
    const now = performance.now()
    const flags = (dark.matches ? 1 : 0) | (reduced.matches ? 2 : 0) |
      (e?.metaKey ? 8 : 0) | (e?.shiftKey ? 16 : 0) | (e?.altKey ? 32 : 0) |
      (e?.ctrlKey ? 64 : 0) | (document.fullscreenElement ? 128 : 0) |
      ((kind === 2 || kind === 3) && e?.button === 2 ? 65536 : 0) |
      (Math.min(255, Math.round(16 * scale)) << 8)
    const bytes = text ? encoder.encode(text) : null
    const len = bytes?.length ?? 0
    const p = len ? wasm.blood_alloc(len, 16) >>> 0 : 0
    try {
      if (len) {
        if (!p) throw new Error('Wasm allocation failed')
        new Uint8Array(wasm.memory.buffer, p, len).set(bytes)
      }
      // Text insertion follows a printable keydown. Promote the committed edit.
      localInput = kind === 2 || kind === 3 || kind === 6 ||
        (kind === 5 && (text.length !== 1 || e.metaKey || e.ctrlKey))
      wasm.hb_event(kind, width, height, x, y, dx, dy, now, flags, id, status, p, len)
    } finally {
      localInput = false
      if (p) wasm.blood_free(p, len)
      if (profile) events.record(now)
    }
  }

  function scheduleFrame() {
    if (frame === null && !inputQueued && !document.hidden && !contextLost) {
      frame = requestAnimationFrame(() => paint(true))
    }
  }

  function paint(display = false) {
    const advance = display && frameRequested
    if (advance) frameRequested = false
    if (scale !== window.devicePixelRatio) resize()
    send(advance ? 20 : 0)
    frame = null
    inputQueued = false
    const start = profile && performance.now()
    ctx.clearRect(0, 0, width, height)
    wasm.hb_draw()
    surface.finish()
    if (profile) draws.record(start)
    if (frameRequested) scheduleFrame()
  }

  function invalidate() {
    if (document.hidden || contextLost || inputQueued) return
    if (localInput) {
      // Finish the Wasm event before drawing. Fold any pending sync frame into
      // this paint so a throttled animation callback can't hold up local input.
      if (frame !== null) cancelAnimationFrame(frame)
      inputQueued = true
      queueMicrotask(() => {
        if (inputQueued) paint()
      })
    } else scheduleFrame()
  }

  function wake(delay) {
    const target = performance.now() + (delay >>> 0)
    if (target >= deadline) return
    clearTimeout(timer)
    deadline = target
    timer = setTimeout(() => {
      deadline = Infinity
      send(0)
    }, Math.min(delay >>> 0, 0x7fffffff))
  }

  const surface = drawing(ctx, read, invalidate)
  const env = {
    ...surface.imports,
    ...createIO({
      memory: () => wasm.memory,
      context: surface.context,
      invalidate,
      receive(kind, id, status, text) {
        // Peer changes and page restores already refresh I/O's cache. Until
        // the first resize boots Blood there is no live session to notify.
        if (wasm) send(kind, null, text, 0, 0, id, status)
      },
    }),
    hb_slot(value) {
      if (value !== 0n) slot = value
      return slot
    },
    hb_wake: wake,
    hb_language(out, capacity) {
      const bytes = encoder.encode(primaryLanguage())
      const p = out >>> 0
      if (!p || !bytes.length || bytes.length > (capacity >>> 0) ||
          p + bytes.length > wasm.memory.buffer.byteLength) return 0
      new Uint8Array(wasm.memory.buffer, p, bytes.length).set(bytes)
      return bytes.length
    },
    hb_frame_next() {
      frameRequested = true
      scheduleFrame()
    },
    hb_capture: capture,
    hb_title(p, n) {
      const title = read(p, n).trim() || 'Happy'
      if (document.title === title) return
      document.title = title
      selection.textContent = title
    },
    hb_drag() {}, // Native window chrome only.
    hb_work(rows, painted, indexed) {
      if (!profile) return
      visited += Number(rows)
      drawn += Number(painted)
      reindexed += Number(indexed)
    },
    hb_projection(p, n) {
      if (profile && projection !== undefined) projection = read(p, n)
    },
    hb_frame_enabled() { return recordFrames ? 1 : 0 },
    hb_frame(p, n) {
      if (!recordFrames) return
      // Keep launch and restoration evidence even if a later burst fills the log.
      if (frames.length >= 4096 || (n >>> 0) > 4096) {
        framesDropped++
        return
      }
      try {
        const bytes = new Uint8Array(wasm.memory.buffer, p >>> 0, n)
        const marker = JSON.parse(markerDecoder.decode(bytes))
        if (marker && typeof marker === 'object' && !Array.isArray(marker)) {
          frames.push({ ...marker, atMs: performance.now() })
          return
        }
      } catch {
        // A malformed marker must never interrupt a draw.
      }
      framesDropped++
    },
    hb_clipboard: copyText,
    hb_clipboard_id: () => nextClipboardId < 0x80000000 ? nextClipboardId++ : 0,
    hb_clipboard_request(p, n, id) {
      return id ? copyText(p, n, id >>> 0) : 0
    },
  }
  const [exports] = await Promise.all([loadWasm(env), Promise.allSettled(families.map(loadFont))])
  wasm = exports
  wasm.__wasm_call_ctors?.()
  if (profile) {
    window.happyBloodProfile = reset => {
      const work = { visited, drawn, reindexed }
      const snapshot = {
        event: events.snapshot(reset), draw: draws.snapshot(reset), work, wasmBytes: wasm.memory.buffer.byteLength,
        frames: frames.slice(), framesDropped,
      }
      if (reset) {
        visited = drawn = reindexed = framesDropped = 0
        frames.length = 0
      }
      return snapshot
    }
    if (wasm.hb_dump) window.happyBloodDump = () => {
      projection = ''
      try {
        wasm.hb_dump()
        return projection
      } finally {
        projection = undefined
      }
    }
  }

  function resize() {
    width = canvas.clientWidth
    height = canvas.clientHeight
    scale = window.devicePixelRatio || 1
    const w = Math.round(width * scale), h = Math.round(height * scale)
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.textBaseline = 'middle'
    // Match the desktop renderer's grayscale text antialiasing.
    ctx.textRendering = 'geometricPrecision'
    surface.viewport(width, height)
    send(11)
    invalidate()
  }

  function watchScale() {
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
      watchScale()
      resize()
    }, { once: true })
  }

  // Let Blood finish its edits before draining deferred storage writes.
  function suspend() {
    cancelPointer()
    send(8)
    env.hb_flush_preferences?.()
  }

  function cancelDraw() {
    inputQueued = false
    cancelAnimationFrame(frame)
    frame = null
  }

  contextLost = ctx.isContextLost?.() ?? false
  canvas.addEventListener('contextlost', () => {
    contextLost = true
    cancelDraw()
  })
  canvas.addEventListener('contextrestored', () => {
    // The restored context starts with a blank surface and default text and scale.
    contextLost = false
    resize()
  })
  window.addEventListener('resize', resize)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      cancelDraw()
      suspend()
    } else invalidate()
  })
  document.addEventListener('fullscreenchange', resize)
  dark.addEventListener('change', resize)
  reduced.addEventListener('change', resize)
  let language = primaryLanguage()
  window.addEventListener('languagechange', () => {
    const next = primaryLanguage()
    if (next === language) return
    language = next
    send(21)
  })
  watchScale()
  resize()

  const focus = () => input.focus({ preventScroll: true })
  // Opening a window can synchronously change focus inside a Wasm import.
  window.addEventListener('focus', () => { focus(); queueMicrotask(() => send(7)) })
  window.addEventListener('blur', () => queueMicrotask(suspend))
  // Deliver before the document can be frozen, including back/forward cache entries.
  window.addEventListener('pagehide', suspend, { capture: true })
  focus()

  function pointer(kind, e, dx, dy) {
    x = e.clientX
    y = e.clientY
    send(kind, e, '', dx, dy)
  }

  function capture(enabled) {
    if (pointerId === null) return enabled ? 0 : 1
    try {
      if (enabled) {
        canvas.setPointerCapture(pointerId)
        captured = canvas.hasPointerCapture(pointerId)
        return Number(captured)
      }
      captured = false
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId)
      return 1
    } catch {
      captured = false
      return 0
    }
  }

  function cancelPointer() {
    if (pointerId === null) return
    capture(0)
    pointerId = null
    send(19)
  }

  canvas.addEventListener('contextmenu', e => e.preventDefault())
  canvas.addEventListener('pointerdown', e => {
    if (!e.isPrimary || (e.button !== 0 && e.button !== 2) || pointerId !== null) return
    e.preventDefault()
    focus()
    pointerId = e.pointerId
    pointerButton = e.button
    capture(1)
    pointer(2, e)
  })
  canvas.addEventListener('pointermove', e => {
    if (e.isPrimary && (pointerId === null || e.pointerId === pointerId)) pointer(1, e)
  })
  window.addEventListener('pointerup', e => {
    if (e.pointerId !== pointerId || e.button !== pointerButton) return
    capture(0)
    pointerId = null
    pointer(3, e)
  })
  window.addEventListener('pointercancel', e => { if (e.pointerId === pointerId) cancelPointer() })
  canvas.addEventListener('lostpointercapture', e => {
    if (e.pointerId === pointerId && captured) cancelPointer()
  })
  canvas.addEventListener('wheel', e => {
    if (e.ctrlKey) return // Keep browser zoom.
    e.preventDefault()
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1
    pointer(4, e, e.deltaX * unit, e.deltaY * unit)
  }, { passive: false })

  // The native editor holds only the current IME pre-edit. Blood owns committed text.
  let composing = false
  input.addEventListener('keydown', e => {
    if (composing || e.isComposing || e.keyCode === 229) return
    send(5, e, e.key)
    if (e.key === 'Tab' || e.key === 'Enter' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
      e.preventDefault()
    }
  })
  input.addEventListener('compositionstart', () => { composing = true })
  input.addEventListener('compositionend', e => {
    composing = false
    input.value = ''
    if (e.data) send(6, e, e.data)
  })
  input.addEventListener('input', e => {
    if (composing || e.isComposing) return
    const text = input.value
    input.value = ''
    if (text) send(6, e, text)
  })
  input.addEventListener('paste', e => {
    if (!e.clipboardData) return
    e.preventDefault()
    const text = e.clipboardData.getData('text/plain')
    if (text) send(6, e, text)
  })

  // Browser storage may be unavailable. Online use must still work.
  cacheApp().catch(() => {})
}

boot().catch(error => {
  document.body.textContent = 'Happy could not start. Reload to try again.'
  throw error
})
