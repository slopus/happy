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

async function install() {
  const cache = await caches.open(name)
  try {
    // addAll commits only after every response passes its integrity check.
    await cache.addAll([...files.values()])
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
  const url = request.mode === 'navigate' && request.url === root ? root + 'index.html' : request.url
  const asset = files.get(url)
  if (!asset) return
  event.respondWith(caches.match(asset, { cacheName: name }).then(hit => hit || fetch(asset)))
})
