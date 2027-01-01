// The web build prepends a version and an assets map of relative names to SRI hashes.
const root = self.registration.scope
const prefix = `engineering.happy.desktop.blood:${encodeURIComponent(root)}:`
const name = prefix + version
const files = new Map()
for (const path of ['index.html', 'happy.wasm', 'surface.mjs', 'io.mjs']) {
  if (!assets[path]) throw new Error('Incomplete app package')
}
for (const [path, integrity] of Object.entries(assets)) {
  if (!/^sha256-[A-Za-z0-9+/]{43}=$/.test(integrity) ||
      !/^(?:index\.html|happy\.wasm|[\w.-]+\.mjs|assets\/(?:[\w-]+\/)*[\w.-]+\.(?:ttf|woff2|png|webp))$/.test(path)) {
    throw new Error('Unexpected app asset')
  }
  const url = new URL(path, root).href
  files.set(url, new Request(url, {
    mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'reload', integrity,
  }))
}

async function reuse(previous, cache, asset) {
  const hit = await previous.match(asset)
  if (hit?.status !== 200 || hit.url !== asset.url || hit.redirected) return false
  // Cache keys alone do not prove the old response matches the new manifest.
  const bytes = await hit.clone().arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if ('sha256-' + btoa(String.fromCharCode(...digest)) !== asset.integrity) return false
  await cache.put(asset, hit)
  return true
}

async function install() {
  const prior = (await caches.keys()).find(key => key.startsWith(prefix) && key !== name)
  const cache = await caches.open(name)
  try {
    const pending = [...files.values()]
    if (!prior) return await cache.addAll(pending)
    const previous = await caches.open(prior)
    const missing = []
    // Bound the number of responses being read into memory during updates.
    for (let i = 0; i < pending.length; i += 8) {
      await Promise.all(pending.slice(i, i + 8).map(async asset => {
        if (!await reuse(previous, cache, asset)) missing.push(asset)
      }))
    }
    if (missing.length) await cache.addAll(missing)
  } catch (error) {
    await caches.delete(name)
    throw error
  }
}

self.addEventListener('install', event => event.waitUntil(install()))

// Let existing tabs finish using their original package before removing it.
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== name)
    .map(key => caches.delete(key)))))
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET' || request.headers.has('authorization') || request.headers.has('range')) return
  const navigation = request.mode === 'navigate'
  const url = navigation ? request.url.split('#', 1)[0] : request.url
  const asset = files.get(navigation && url === root ? root + 'index.html' : url)
  if (!asset) return
  event.respondWith(caches.match(asset, { cacheName: name }).then(hit => hit || fetch(asset)))
})
