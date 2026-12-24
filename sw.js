// Keeps the app itself available offline. app.js looks after the charger list.
const SHELL = 'charger-shell-v3';
const FILES = ['./', 'style.css', 'core.js', 'checked.js', 'prices.js', 'traffic.js', 'map.js', 'app.js', 'vendor/leaflet.js', 'vendor/leaflet.css', 'manifest.webmanifest', 'icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith('charger-shell-') && k !== SHELL).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const key = url.origin + url.pathname; // one saved copy per file, whatever its ?v= number
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(SHELL).then(c => c.put(key, copy))); }
    return r;
  }).catch(async () => (await (await caches.open(SHELL)).match(key)) || Response.error()));
});
