// Keeps a copy of the page, so it opens without internet. Your health data isn't in here: that's in
// store.js. The two lines below are written by stamp.js, which must run before every upload.
const VERSION = '7118093113';
const FILES = ['./', 'app.js', 'check.html', 'check.js', 'draw.js', 'health.js', 'index.html', 'link.js', 'metrics.js', 'protocol.js', 'pull.js', 'simulated-watch.js', 'store.js', 'style.css', 'watch.js', 'workouts.js'];

const NAME = `page-${VERSION}`;

self.addEventListener('install', event => event.waitUntil((async () => {
  // All or nothing, and fresh from the site: never a mix of old and new files
  const cache = await caches.open(NAME);
  await cache.addAll(FILES.map(file => new Request(file, { cache: 'reload' })));
  await self.skipWaiting();
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith('page-') && name !== NAME) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(NAME);
    return await cache.match(request, { ignoreSearch: true }) ?? fetch(request);
  })());
});
