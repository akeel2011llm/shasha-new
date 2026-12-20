// Intentionally no caching: private responses and auth callbacks must never be cached.
// Installability/offline messaging only; add a versioned public-asset-only cache in Phase 2.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
