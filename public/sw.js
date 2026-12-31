const CACHE_NAME = 'karsilas-pwa-v12';
const MAX_RUNTIME_CACHE_ENTRIES = 80;
const SUPABASE_HOST = 'fcdexgbbrqczhtwgrnat.supabase.co';
const CORE_ASSETS = [
  '/logo.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];
const CORE_ASSET_PATHS = new Set(CORE_ASSETS);

const NETWORK_ONLY_PATHS = new Set([
  '/version.json',
  '/sw.js',
  '/manifest.json',
  '/manifest.webmanifest',
]);

const STATIC_ASSET_EXT_REGEX =
  /\.(?:m?js|css|png|jpe?g|webp|gif|svg|ico|avif|woff2?|ttf)(?:\?|$)/i;

function isSupabaseRequest(url) {
  const host = (url.hostname || '').toLowerCase();
  return host === SUPABASE_HOST || host.endsWith('.supabase.co');
}

function isStaticAssetRequest(request, url) {
  if (STATIC_ASSET_EXT_REGEX.test(url.pathname)) return true;
  const dest = request.destination || '';
  return dest === 'script' || dest === 'style' || dest === 'image' || dest === 'font';
}

function isHtmlContentType(response) {
  const ct = (response && response.headers && response.headers.get('content-type')) || '';
  return ct.trim().toLowerCase().startsWith('text/html');
}

function isCacheableRuntimeResponse(request, url, response) {
  if (!response || response.status !== 200 || response.type !== 'basic') {
    return false;
  }
  // SW-01: Cache static assets only; never cache HTML or dynamic responses
  if (!isStaticAssetRequest(request, url) || isHtmlContentType(response)) {
    return false;
  }
  return true;
}

async function pruneCacheEntries(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    let toRemove = keys.length - maxEntries;
    for (const req of keys) {
      if (toRemove <= 0) break;
      try {
        const pathname = new URL(req.url).pathname;
        if (CORE_ASSET_PATHS.has(pathname)) continue;
      } catch {
        // proceed with pruning malformed URL key
      }
      await cache.delete(req);
      toRemove -= 1;
    }
  } catch {
    // non-fatal pruning failure
  }
}

const DEFAULT_PUSH_TITLE = 'Karşılaş';
const DEFAULT_PUSH_BODY = 'Yeni bir bildirimin var.';
const DEFAULT_PUSH_ICON = '/pwa-192x192.png';

const ENGAGEMENT_REPLACEMENT_TAG = 'karsilas-engagement';
const STATIC_COLLAPSING_TAG_REGEX =
  /^(karsilas[-_]?push|chat[-_]?.*|match[-_]?.*|room[-_]?.*|thread[-_]?.*|conversation[-_]?.*|default|notification)$/i;

function supportsNotificationActions() {
  try {
    return typeof Notification !== 'undefined' && 'actions' in Notification.prototype;
  } catch {
    return false;
  }
}

function showSafeNotification(title, options) {
  return self.registration.showNotification(title, options).catch(() => {
    const fallbackOptions = { ...options };
    delete fallbackOptions.actions;
    return self.registration.showNotification(title, fallbackOptions);
  });
}

function resolvePushNotificationType(payload) {
  if (!payload || typeof payload !== 'object') return 'general';

  const explicitCandidates = [
    payload.type,
    payload.notification_type,
    payload.event,
    payload.data && payload.data.type,
  ];

  for (const candidate of explicitCandidates) {
    if (typeof candidate !== 'string') continue;
    const normalized = candidate.trim().toLowerCase();
    if (!normalized) continue;
    if (
      normalized === 'message' ||
      normalized === 'new_message' ||
      normalized === 'chat_message' ||
      normalized === 'chat' ||
      normalized === 'direct_message'
    ) {
      return 'message';
    }
    if (normalized === 'match' || normalized === 'new_match' || normalized === 'mutual_match') {
      return 'match';
    }
    if (normalized === 'engagement' || normalized === 'campaign' || normalized === 'periodic') {
      return 'engagement';
    }
    if (
      normalized === 'meetup_request' ||
      normalized === 'connection_request' ||
      normalized === 'meet_request' ||
      normalized === 'wave' ||
      normalized === 'request'
    ) {
      return 'meetup_request';
    }
  }

  const tagText = typeof payload.tag === 'string' ? payload.tag.toLowerCase() : '';
  if (tagText === ENGAGEMENT_REPLACEMENT_TAG) {
    return 'engagement';
  }
  const urlText =
    typeof payload.url === 'string'
      ? payload.url.toLowerCase()
      : payload.data && typeof payload.data.url === 'string'
        ? payload.data.url.toLowerCase()
        : '';
  const bodyText =
    typeof payload.body === 'string'
      ? payload.body.toLowerCase()
      : typeof payload.message === 'string'
        ? payload.message.toLowerCase()
        : '';

  if (
    /^(msg|message|chat)[-_:]/.test(tagText) ||
    urlText.includes('/chat') ||
    urlText.includes('tab=chat') ||
    /mesaj|fotoğraf gönderdi|sohbetinden yeni/.test(bodyText)
  ) {
    return 'message';
  }

  if (
    /^(meetup|request|wave)[-_:]/.test(tagText) ||
    /tanışmak istedi|tanışmak istiyor|tanışma isteği/.test(bodyText)
  ) {
    return 'meetup_request';
  }

  if (/^match[-_:]/.test(tagText) || /eşleştin|eşleşme|karşılıklı onay/.test(bodyText)) {
    return 'match';
  }

  return 'general';
}

function resolvePushNotificationTitle(payload) {
  const rawTitle =
    payload && typeof payload.title === 'string' ? payload.title.trim() : '';
  if (rawTitle) {
    return rawTitle;
  }

  const senderName =
    payload && typeof payload.senderName === 'string'
      ? payload.senderName.trim()
      : payload && payload.data && typeof payload.data.senderName === 'string'
        ? payload.data.senderName.trim()
        : '';

  if (senderName) {
    return senderName;
  }

  return DEFAULT_PUSH_TITLE;
}

function formatPushNotificationBody(payload) {
  const rawBody =
    payload && typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim()
      : payload && typeof payload.message === 'string' && payload.message.trim()
        ? payload.message.trim()
        : '';

  return rawBody || DEFAULT_PUSH_BODY;
}

function resolvePushNotificationTag(payload) {
  const pushType = resolvePushNotificationType(payload);
  const nowMs = Date.now();
  const randomToken = Math.random().toString(36).slice(2, 6);
  const rawTag = payload && typeof payload.tag === 'string' ? payload.tag.trim() : '';

  // Scheduled engagement pushes use a single replacement tag so unread alerts never stack
  if (pushType === 'engagement' || rawTag === ENGAGEMENT_REPLACEMENT_TAG) {
    return rawTag || ENGAGEMENT_REPLACEMENT_TAG;
  }

  const rawId =
    (payload &&
      (payload.messageId ||
        payload.message_id ||
        (payload.data && (payload.data.messageId || payload.data.message_id || payload.data.id)) ||
        payload.id ||
        payload.notificationId ||
        payload.notification_id)) ||
    '';
  const idPart = String(rawId)
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 36);

  // Every chat message must get a unique tag so iOS/Web Push never collapses 2nd/3rd messages.
  if (pushType === 'message') {
    return idPart
      ? `msg-${idPart}-${nowMs}-${randomToken}`
      : `msg-${nowMs}-${randomToken}`;
  }

  if (rawTag && !STATIC_COLLAPSING_TAG_REGEX.test(rawTag)) {
    return rawTag;
  }

  const prefix = pushType === 'general' ? 'notif' : pushType;
  return idPart ? `${prefix}-${idPart}-${nowMs}-${randomToken}` : `${prefix}-${nowMs}-${randomToken}`;
}

const SAFE_RELATIVE_PATH_REGEX = /^\/(?!\/)/;

function sanitizeNotificationUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\r\n\u0000\\]/.test(trimmed)) return '/';

  if (SAFE_RELATIVE_PATH_REGEX.test(trimmed)) {
    try {
      const resolved = new URL(trimmed, self.location.origin);
      if (resolved.origin === self.location.origin) {
        return `${resolved.pathname}${resolved.search}${resolved.hash}`;
      }
    } catch {
      return '/';
    }
    return '/';
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (
        parsed.origin === self.location.origin &&
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        SAFE_RELATIVE_PATH_REGEX.test(parsed.pathname)
      ) {
        return `${parsed.pathname}${parsed.search}${parsed.hash}`;
      }
    } catch {
      return '/';
    }
  }

  return '/';
}

function sanitizeNotificationAssetUrl(rawUrl, fallback = DEFAULT_PUSH_ICON) {
  if (typeof rawUrl !== 'string') return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\r\n\u0000\\]/.test(trimmed)) return fallback;

  if (SAFE_RELATIVE_PATH_REGEX.test(trimmed)) {
    try {
      const resolved = new URL(trimmed, self.location.origin);
      if (resolved.origin === self.location.origin) {
        return `${resolved.pathname}${resolved.search}`;
      }
    } catch {
      return fallback;
    }
    return fallback;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (
        parsed.origin === self.location.origin &&
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        SAFE_RELATIVE_PATH_REGEX.test(parsed.pathname)
      ) {
        return `${parsed.pathname}${parsed.search}`;
      }
    } catch {
      return fallback;
    }
  }

  return fallback;
}

function parsePushBadgeCount(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const raw =
    payload.badge_count !== undefined
      ? payload.badge_count
      : payload.data && payload.data.badge_count !== undefined
        ? payload.data.badge_count
        : undefined;
  if (raw === undefined || raw === null || raw === '') return null;
  const parsed = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.floor(parsed);
}

function syncServiceWorkerAppBadge(badgeCount) {
  if (badgeCount === null) return Promise.resolve();
  const nav = typeof self !== 'undefined' ? self.navigator : undefined;
  if (!nav) return Promise.resolve();
  try {
    if (badgeCount > 0) {
      if (typeof nav.setAppBadge === 'function') {
        return Promise.resolve(nav.setAppBadge(badgeCount)).catch(() => undefined);
      }
      return Promise.resolve();
    }
    if (typeof nav.clearAppBadge === 'function') {
      return Promise.resolve(nav.clearAppBadge()).catch(() => undefined);
    }
    if (typeof nav.setAppBadge === 'function') {
      return Promise.resolve(nav.setAppBadge(0)).catch(() => undefined);
    }
  } catch {
    // non-fatal on browsers without Badging API support
  }
  return Promise.resolve();
}

self.addEventListener('install', (event) => {
  // SW-01: Do NOT call self.skipWaiting() unconditionally during install — wait until
  // explicit SKIP_WAITING message or natural tab close so active tabs never hit reload loops.
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .catch(() => {})
  );
});

self.addEventListener('message', (event) => {
  if (
    event.data === 'SKIP_WAITING' ||
    (event.data && event.data.type === 'SKIP_WAITING')
  ) {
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

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // SW-01: Strictly network-only for ALL Supabase requests (REST, RPC, Auth, Realtime, Storage)
  if (isSupabaseRequest(url)) return;
  if (request.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Always bypass cache for explicit update-check requests (`?_upd=...`)
  if (url.searchParams.has('_upd')) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  // NEVER serve /version.json, /sw.js, or manifest files from cache
  if (NETWORK_ONLY_PATHS.has(url.pathname)) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  // SW-01: Network-first for HTML navigations (fallback to cache ONLY when offline)
  // so reload never serves a stale cached index.html while still working offline.
  const acceptHeader = request.headers.get('accept') || '';
  const isHtmlNavigation =
    request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/index.html' ||
    acceptHeader.includes('text/html');

  if (isHtmlNavigation) {
    event.respondWith(
      fetch(request, { cache: 'no-store' }).catch(() =>
        caches.match(request).then((cached) => cached || Response.error())
      )
    );
    return;
  }

  // SW-01: Cache static assets only; leave all other dynamic requests network-only
  const staticAsset = isStaticAssetRequest(request, url);
  if (!staticAsset) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (isCacheableRuntimeResponse(request, url, response)) {
          const clone = response.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) =>
              cache
                .put(request, clone)
                .then(() => pruneCacheEntries(CACHE_NAME, MAX_RUNTIME_CACHE_ENTRIES))
            )
            .catch(() => {});
        }
        return response;
      })
      .catch(() =>
        caches.match(request).then((cached) => {
          if (cached && isHtmlContentType(cached)) {
            return Response.error();
          }
          return cached || Response.error();
        })
      )
  );
});

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = parsed;
      }
    } catch {
      try {
        const text = event.data.text();
        if (text && text.trim()) {
          payload = { body: text.trim() };
        }
      } catch {
        payload = {};
      }
    }
  }

  const matchId =
    (payload.data && (payload.data.matchId || payload.data.match_id)) ||
    payload.matchId ||
    payload.match_id ||
    null;
  const senderId =
    (payload.data && (payload.data.senderId || payload.data.sender_id)) ||
    payload.senderId ||
    payload.sender_id ||
    null;

  let title = DEFAULT_PUSH_TITLE;
  let body = DEFAULT_PUSH_BODY;
  let icon = DEFAULT_PUSH_ICON;
  let badge = DEFAULT_PUSH_ICON;
  let targetUrl = '/';
  let pushType = 'general';
  let uniqueTag = `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  try {
    pushType = resolvePushNotificationType(payload);
    title = resolvePushNotificationTitle(payload);
    body = formatPushNotificationBody(payload);
    icon = sanitizeNotificationAssetUrl(payload.icon, DEFAULT_PUSH_ICON);
    badge = sanitizeNotificationAssetUrl(payload.badge, DEFAULT_PUSH_ICON);

    const fallbackUrl =
      pushType === 'message' || pushType === 'match'
        ? matchId
          ? `/?tab=chat&match=${encodeURIComponent(String(matchId))}`
          : '/?tab=chat'
        : pushType === 'meetup_request'
          ? '/?tab=notifications'
          : '/';

    targetUrl = sanitizeNotificationUrl(
      (payload.data && payload.data.url) || payload.url || fallbackUrl
    );
    uniqueTag = resolvePushNotificationTag(payload);
  } catch {
    // Keep safe defaults so showNotification ALWAYS executes on iOS Safari PWA
  }

  const notificationOptions = {
    body,
    icon,
    badge,
    tag: uniqueTag,
    renotify: true,
    silent: false,
    data: { url: targetUrl, type: pushType, matchId },
  };

  if (pushType === 'message' && supportsNotificationActions()) {
    notificationOptions.actions = [
      { action: 'reply', title: 'Cevapla' },
      { action: 'dismiss', title: 'Kapat' },
    ];
  }

  const badgeCount = parsePushBadgeCount(payload);

  event.waitUntil(
    Promise.all([
      syncServiceWorkerAppBadge(badgeCount),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clientList) => {
          const visibleClients = clientList.filter((client) => {
            try {
              return (
                new URL(client.url).origin === self.location.origin &&
                (client.focused || client.visibilityState === 'visible')
              );
            } catch {
              return false;
            }
          });

          if (visibleClients.length > 0) {
            for (const client of visibleClients) {
              try {
                client.postMessage({
                  type: 'KARSILAS_PUSH_FOREGROUND',
                  payload: {
                    title,
                    body,
                    url: targetUrl,
                    type: pushType,
                    matchId,
                    senderId,
                    ...(badgeCount !== null ? { badge_count: badgeCount } : {}),
                  },
                });
              } catch {
                // ignore postMessage failure
              }
            }
            return undefined;
          }

          return showSafeNotification(title, notificationOptions);
        })
        .catch(() => showSafeNotification(title, notificationOptions)),
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  // "Kapat" butonuna basıldıysa uygulamayı açma
  if (event.action === 'dismiss') {
    return;
  }

  const targetUrl = sanitizeNotificationUrl(event.notification?.data?.url);
  const resolvedHref = new URL(targetUrl || '/', self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        const sameOriginClients = clientList.filter((client) => {
          try {
            return new URL(client.url).origin === self.location.origin;
          } catch {
            return false;
          }
        });

        const existingClient =
          sameOriginClients.find((client) => client.focused || client.visibilityState === 'visible') ||
          sameOriginClients[0] ||
          null;

        if (existingClient) {
          const navigateFallback = () => {
            if ('navigate' in existingClient && existingClient.url !== resolvedHref) {
              return existingClient.navigate(resolvedHref).catch(() => undefined);
            }
            return undefined;
          };

          const deliverNavigation = () => {
            if (typeof MessageChannel !== 'undefined') {
              return new Promise((resolve) => {
                let settled = false;
                const channel = new MessageChannel();
                const timer = setTimeout(() => {
                  if (settled) return;
                  settled = true;
                  Promise.resolve(navigateFallback()).finally(() => resolve(undefined));
                }, 450);

                channel.port1.onmessage = () => {
                  if (settled) return;
                  settled = true;
                  clearTimeout(timer);
                  resolve(undefined);
                };

                try {
                  existingClient.postMessage(
                    {
                      type: 'KARSILAS_NAVIGATE',
                      url: targetUrl,
                      action: event.action || 'open',
                    },
                    [channel.port2]
                  );
                } catch {
                  if (!settled) {
                    settled = true;
                    clearTimeout(timer);
                    Promise.resolve(navigateFallback()).finally(() => resolve(undefined));
                  }
                }
              });
            }

            try {
              existingClient.postMessage({
                type: 'KARSILAS_NAVIGATE',
                url: targetUrl,
                action: event.action || 'open',
              });
            } catch {
              return navigateFallback();
            }
            return undefined;
          };

          return Promise.resolve(existingClient.focus())
            .catch(() => undefined)
            .then(() => deliverNavigation());
        }

        if (self.clients.openWindow) {
          return self.clients.openWindow(resolvedHref);
        }
        return undefined;
      })
  );
});
