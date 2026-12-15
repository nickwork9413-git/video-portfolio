// Only cache the public landing page. Never intercept MP4 range requests.
const root = new URL('./', self.registration.scope).href;
const cacheName = 'portfolio-home-v1-' + self.registration.scope;
async function refresh() {
  const response = await fetch(root, {cache:'no-cache'});
  if (response.status === 200 && !response.redirected &&
      response.headers.get('Content-Type')?.includes('text/html')) {
    const copy = response.clone();
    try {
      if ((await copy.text()).includes('name="portfolio-build"')) {
        const cache = await caches.open(cacheName);
        await cache.put(root, response.clone());
      }
    } catch { /* Storage can be unavailable in private browsing. */ }
  }
  return response;
}
self.addEventListener('install', event => event.waitUntil(refresh().then(()=>self.skipWaiting())));
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || request.mode !== 'navigate' ||
      url.origin + url.pathname !== root || url.search || request.cache === 'reload') return;
  const latest = refresh();
  event.waitUntil(latest.catch(()=>{}));
  event.respondWith(caches.match(root,{cacheName}).catch(()=>null).then(hit=>hit || latest));
});
