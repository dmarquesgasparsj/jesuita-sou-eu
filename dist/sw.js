const VERSION = '20261212-v19';
const CACHE_PREFIX = 'jesuita-sou-eu-';
const CACHE_NAME = CACHE_PREFIX + VERSION;
let requiredAssets;
const absolute = path => new URL(path, self.registration.scope).href;
function listedAssets(data) {
  if (data.version !== VERSION || !Array.isArray(data.assets) ||
      !['index.html', 'app.js', 'offline-assets.json'].every(path => data.assets.includes(path))) {
    throw new Error('Lista de recursos incompleta ou desatualizada.');
  }
  return data.assets.map(path => {
    if (typeof path !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9_./-]*$/.test(path) ||
        path.includes('..') || !absolute(path).startsWith(self.registration.scope)) {
      throw new Error('O recurso não pertence à aplicação.');
    }
    return absolute(path);
  });
}
async function assetList() {
  if (requiredAssets) return requiredAssets;
  const response = await fetch(absolute('offline-assets.json'), { cache: 'no-store' });
  if (!response.ok) throw new Error('A lista de recursos não está disponível.');
  const data = await response.json();
  requiredAssets = listedAssets(data);
  return requiredAssets;
}
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const assets = await assetList(); const cache = await caches.open(CACHE_NAME);
    await cache.addAll(assets.map(url => new Request(url, { credentials: 'same-origin', cache: 'reload' })));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Keep this site's caches separate from every other application.
    for (const key of await caches.keys()) if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (event.request.mode === 'navigate' && (url.origin + url.pathname === self.registration.scope || url.origin + url.pathname === absolute('index.html'))) {
      const home = await cache.match(absolute('index.html'));
      if (home) {
        // Hosting redirects /index.html to /. Navigation uses redirect: manual,
        // which rejects cached redirected responses. Rebuild the response to
        // keep its content and headers without the redirect metadata.
        return home.redirected
          ? new Response(home.body, { status: home.status, statusText: home.statusText, headers: home.headers })
          : home;
      }
      return fetch(event.request);
    }
    const cached = await cache.match(event.request, { ignoreSearch: false });
    return cached || fetch(event.request);
  })());
});
self.addEventListener('message', event => {
  if (event.data?.type !== 'CHECK_READY' || !event.ports[0]) return;
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME);
      // Read the cached manifest to make this check work without a network.
      const response = await cache.match(absolute('offline-assets.json'));
      if (!response) { event.ports[0].postMessage({ ready: false }); return; }
      const assets = listedAssets(await response.json());
      for (const url of assets) {
        if (!(await cache.match(url))) { event.ports[0].postMessage({ ready: false }); return; }
      }
      event.ports[0].postMessage({ ready: true, count: assets.length });
    } catch { event.ports[0].postMessage({ ready: false }); }
  })());
});
