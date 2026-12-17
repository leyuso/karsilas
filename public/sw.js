const CACHE_NAME = 'karsilas-pwa-v9';
const CORE_ASSETS = [
  '/logo.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];

const NETWORK_ONLY_PATHS = new Set([
  '/version.json',
  '/sw.js',
  '/manifest.json',
  '/manifest.webmanifest',
]);

const DEFAULT_PUSH_TITLE = 'Yeni Bildirim';
const DEFAULT_PUSH_BODY = "Karşılaş'ta yeni bir gelişme var.";
const DEFAULT_PUSH_ICON = '/pwa-192x192.png';

const PUSH_ACTION_TITLES = {
  message: 'Yeni Mesaj',
  match: 'Yeni Karşılaşma! ✨',
  meetup_request: 'Yeni Karşılaşma! ✨',
  engagement: DEFAULT_PUSH_TITLE,
  general: DEFAULT_PUSH_TITLE,
};

const GENERIC_APP_TITLE_REGEX = /^kar[şs][ıiİ]la[şs]$/i;
const GENERIC_MSG_TITLE_REGEX = /^(kar[şs][ıiİ]la[şs]|yeni mesaj|yeni bildirim)$/i;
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
  const pushType = resolvePushNotificationType(payload);
  const rawTitle =
    payload && typeof payload.title === 'string' ? payload.title.trim() : '';
  const senderName =
    payload && typeof payload.senderName === 'string'
      ? payload.senderName.trim()
      : payload && payload.data && typeof payload.data.senderName === 'string'
        ? payload.data.senderName.trim()
        : '';

  if (pushType === 'message' && senderName && (!rawTitle || GENERIC_MSG_TITLE_REGEX.test(rawTitle))) {
    return senderName;
  }

  if (!rawTitle || GENERIC_APP_TITLE_REGEX.test(rawTitle)) {
    return PUSH_ACTION_TITLES[pushType] || DEFAULT_PUSH_TITLE;
  }
  return rawTitle;
}

function formatPushNotificationBody(payload, title, pushType) {
  const rawBody =
    payload && typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim()
      : payload && typeof payload.message === 'string' && payload.message.trim()
        ? payload.message.trim()
        : DEFAULT_PUSH_BODY;

  if (pushType !== 'message') {
    return rawBody;
  }

  let cleaned = rawBody;
  if (title && !GENERIC_MSG_TITLE_REGEX.test(title)) {
    const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const stripped = cleaned.replace(new RegExp(`^${escaped}\\s*:\\s*`, 'i'), '').trim();
    if (stripped) {
      cleaned = stripped;
    }
  }
  if (cleaned.length <= 120) return cleaned;
  return `${cleaned.slice(0, 119).trimEnd()}…`;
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
  self.skipWaiting();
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

  // Always bypass cache for explicit update-check requests (`?_upd=...`)
  if (url.searchParams.has('_upd')) {
    event.respondWith(
      fetch(request, { cache: 'no-store' }).catch(() =>
        caches.match('/').then((cached) => cached || Response.error())
      )
    );
    return;
  }

  // NEVER serve /version.json, /sw.js, or manifest files from cache
  if (NETWORK_ONLY_PATHS.has(url.pathname)) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  // Always network-first (bypassing HTTP cache) for HTML navigation requests
  const acceptHeader = request.headers.get('accept') || '';
  const isHtmlNavigation =
    request.mode === 'navigate' ||
    url.pathname === '/' ||
    url.pathname === '/index.html' ||
    acceptHeader.includes('text/html');

  if (isHtmlNavigation) {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const clone = response.clone();
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put('/', clone))
              .catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('/')))
    );
    return;
  }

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
    body = formatPushNotificationBody(payload, title, pushType);
    icon =
      typeof payload.icon === 'string' && payload.icon.trim()
        ? payload.icon.trim()
        : DEFAULT_PUSH_ICON;
    badge =
      typeof payload.badge === 'string' && payload.badge.trim()
        ? payload.badge.trim()
        : DEFAULT_PUSH_ICON;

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

  event.waitUntil(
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
      .catch(() => showSafeNotification(title, notificationOptions))
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  // "Kapat" butonuna basıldıysa uygulamayı açma
  if (event.action === 'dismiss') {
    return;
  }

  const targetUrl = sanitizeNotificationUrl(event.notification?.data?.url);

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          try {
            const clientOrigin = new URL(client.url).origin;
            if (clientOrigin === self.location.origin) {
              try {
                client.postMessage({
                  type: 'KARSILAS_NAVIGATE',
                  url: targetUrl,
                  action: event.action || 'open',
                });
              } catch {
                if ('navigate' in client && targetUrl !== '/') {
                  void client.navigate(targetUrl).catch(() => {});
                }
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
