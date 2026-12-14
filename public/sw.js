const CACHE_NAME = 'karsilas-pwa-v3';
const CORE_ASSETS = [
  '/',
  '/manifest.json',
  '/logo.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];

const DEFAULT_PUSH_TITLE = 'Karşılaş';
const DEFAULT_PUSH_BODY = 'Yakınında yeni bir karşılaşma seni bekliyor olabilir!';
const DEFAULT_PUSH_ICON = '/pwa-192x192.png';

function sanitizeNotificationUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '/';
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, self.location.origin);
    if (parsed.origin === self.location.origin && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
  } catch {
    // fallback below
  }
  return '/';
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .catch(() => {})
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(request, clone))
            .catch(() => {});
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      const text = event.data.text();
      if (text) {
        payload = { body: text };
      }
    }
  }

  const title =
    typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim()
      : DEFAULT_PUSH_TITLE;
  const body =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim()
      : DEFAULT_PUSH_BODY;
  const icon =
    typeof payload.icon === 'string' && payload.icon.trim()
      ? payload.icon.trim()
      : DEFAULT_PUSH_ICON;
  const targetUrl = sanitizeNotificationUrl(payload.url);

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon,
      badge: DEFAULT_PUSH_ICON,
      tag: typeof payload.tag === 'string' && payload.tag.trim() ? payload.tag.trim() : 'karsilas-push',
      renotify: true,
      data: { url: targetUrl },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = sanitizeNotificationUrl(event.notification?.data?.url);

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          try {
            const clientOrigin = new URL(client.url).origin;
            if (clientOrigin === self.location.origin) {
              if ('navigate' in client && targetUrl !== '/') {
                void client.navigate(targetUrl).catch(() => {});
              }
              return client.focus();
            }
          } catch {
            // continue checking remaining clients
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});
