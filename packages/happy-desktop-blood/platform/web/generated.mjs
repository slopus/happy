const limit = 32
const interval = 1000 / 8

// Blood supplies the visible faces as it paints. Keep at most one atlas in
// flight and one on screen. Unavailable tiles use the bundled still immediately.
export function createGenerated(invalidate) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let worker, battery, timer, bitmap, enabled = false, unavailable = false
  let next = [], visible = [], pending, placed = new Map()
  let canAnimate = true, moving = false, lastTime = -Infinity

  function animate() {
    return canAnimate && !reduced.matches && (battery?.charging ?? true)
  }

  function cancelTimer() {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
  }

  function stop() {
    cancelTimer()
    worker?.terminate()
    worker = pending = undefined
    bitmap?.close()
    bitmap = undefined
    placed.clear()
    visible = []
  }

  function failed() {
    unavailable = true
    stop()
    if (!document.hidden) invalidate()
  }

  function submit() {
    timer = undefined
    if (!worker || pending || !visible.length || document.hidden) return
    const now = performance.now()
    moving = animate()
    pending = visible
    lastTime = now
    worker.postMessage({ tiles: visible, seconds: moving ? now / 1000 : 0 })
  }

  function reschedule() {
    cancelTimer()
    if (document.hidden || !worker || !visible.length || pending) return
    if (moving !== animate() || visible.some(tile => !placed.has(tile.key))) submit()
    else if (moving) timer = setTimeout(submit, Math.max(0, lastTime + interval - performance.now()))
  }

  function start() {
    try {
      const current = worker = new Worker(new URL('./generated-worker.mjs', import.meta.url), { type: 'module' })
      current.onerror = current.onmessageerror = () => { if (current === worker) failed() }
      current.onmessage = ({ data }) => {
        if (worker !== current || document.hidden) {
          data?.bitmap?.close()
          return
        }
        if (!data) return failed()
        canAnimate = data.canAnimate
        if (!canAnimate) moving = false
        // Ignore frames superseded by scrolling or a change in motion policy.
        if (visible === pending && moving === animate()) {
          bitmap?.close()
          bitmap = data.bitmap
          placed = new Map(data.tiles.map(tile => [tile.key, tile]))
          invalidate()
        } else data.bitmap.close()
        pending = undefined
        reschedule()
      }
    } catch { failed() }
  }

  function draw(ctx, clip, index, x, y, side) {
    if (!enabled || unavailable || document.hidden || index < 0 || index >= 200 ||
        !(side > 0) || Math.max(x, clip.left) >= Math.min(x + side, clip.right) ||
        Math.max(y, clip.top) >= Math.min(y + side, clip.bottom)) return 0
    const pixels = Math.min(512, Math.ceil(side * (window.devicePixelRatio || 1)))
    const speed = side <= 48 ? 1 : 0.75
    const key = `${index}/${pixels}/${speed}`
    if (!next.some(tile => tile.key === key)) {
      let i = next.length
      while (i && next[i - 1].pixels < pixels) i--
      if (i >= limit) return 0
      if (next.length === limit) next.pop()
      next.splice(i, 0, { key, index, pixels, speed })
    }
    const tile = placed.get(key)
    if (!tile) return 0
    ctx.drawImage(bitmap, tile.x, tile.y, pixels, pixels, x, y, side, side)
    return 1
  }

  function finish() {
    enabled = false
    if (!next.length) {
      if (worker) stop()
      return
    }
    if (!worker) start()
    if (worker && (next.length !== visible.length || next.some((tile, i) => tile.key !== visible[i].key))) {
      visible = next
      next = []
      reschedule()
    } else next.length = 0
  }

  reduced.addEventListener('change', reschedule)
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop() })
  window.addEventListener('pagehide', stop)
  if (navigator.getBattery) {
    // Freeze while the power state is being discovered, including the first frame.
    battery = { charging: false }
    navigator.getBattery().then(info => {
      battery = info
      battery.addEventListener('chargingchange', reschedule)
      reschedule()
    }, () => {
      battery = undefined
      reschedule()
    })
  }
  return { draw, finish, enable(value) { enabled = value !== 0 } }
}
