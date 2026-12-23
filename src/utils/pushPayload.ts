/**
 * Pure Web Push notification payload normalizer for Karşılaş.
 *
 * Ensures:
 * 1. Push titles never duplicate iOS's automatic "from Karşılaş" subtitle
 *    (maps generic/missing titles to clear Turkish action titles).
 * 2. Every incoming chat message receives a unique notification `tag` with
 *    `renotify: true` so sequential messages (2nd, 3rd, ...) each trigger a
 *    distinct push banner instead of being silently collapsed.
 *
 * Note: `public/sw.js` mirrors this exact logic directly because it is served
 * as a standalone root Service Worker script.
 */

export type NormalizedPushType =
  | 'message'
  | 'match'
  | 'meetup_request'
  | 'engagement'
  | 'general';

export interface RawPushPayload {
  type?: unknown;
  notification_type?: unknown;
  event?: unknown;
  title?: unknown;
  senderName?: unknown;
  body?: unknown;
  message?: unknown;
  icon?: unknown;
  url?: unknown;
  tag?: unknown;
  id?: unknown;
  messageId?: unknown;
  message_id?: unknown;
  notificationId?: unknown;
  notification_id?: unknown;
  data?: {
    type?: unknown;
    url?: unknown;
    senderName?: unknown;
    messageId?: unknown;
    message_id?: unknown;
    id?: unknown;
  } | null;
}

export const PUSH_ACTION_TITLES: Record<NormalizedPushType, string> = {
  message: 'Yeni Mesaj',
  match: 'Yeni Eşleşme',
  meetup_request: 'Yeni Tanışma İsteği',
  engagement: 'Yeni Bildirim',
  general: 'Yeni Bildirim',
};

const GENERIC_APP_TITLE_REGEX = /^kar[şs][ıiİ]la[şs]$/i;
const STATIC_COLLAPSING_TAG_REGEX =
  /^(karsilas[-_]?push|chat[-_]?.*|match[-_]?.*|room[-_]?.*|thread[-_]?.*|conversation[-_]?.*|default|notification)$/i;

export function isGenericAppPushTitle(title?: unknown): boolean {
  if (typeof title !== 'string') return true;
  const trimmed = title.trim();
  if (!trimmed) return true;
  return GENERIC_APP_TITLE_REGEX.test(trimmed);
}

export function resolvePushNotificationType(payload: RawPushPayload | null | undefined): NormalizedPushType {
  if (!payload || typeof payload !== 'object') return 'general';

  const explicitCandidates = [
    payload.type,
    payload.notification_type,
    payload.event,
    payload.data?.type,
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
  if (tagText === 'karsilas-engagement') {
    return 'engagement';
  }
  const urlText =
    typeof payload.url === 'string'
      ? payload.url.toLowerCase()
      : typeof payload.data?.url === 'string'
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
    /tanışmak istedi|tanışma isteği/.test(bodyText)
  ) {
    return 'meetup_request';
  }

  if (/^match[-_:]/.test(tagText) || /eşleştin|eşleşme|karşılıklı onay/.test(bodyText)) {
    return 'match';
  }

  return 'general';
}

export const DEFAULT_PUSH_TITLE = 'Karşılaş';
export const DEFAULT_PUSH_BODY = 'Yeni bir bildirimin var.';

export function resolvePushNotificationTitle(payload: RawPushPayload | null | undefined): string {
  if (!payload || typeof payload !== 'object') {
    return DEFAULT_PUSH_TITLE;
  }
  const rawTitle = typeof payload.title === 'string' ? payload.title.trim() : '';
  if (rawTitle) {
    return rawTitle;
  }
  const senderName =
    typeof payload.senderName === 'string'
      ? payload.senderName.trim()
      : typeof payload.data?.senderName === 'string'
        ? payload.data.senderName.trim()
        : '';
  if (senderName) {
    return senderName;
  }
  return DEFAULT_PUSH_TITLE;
}

export function resolvePushNotificationBody(payload: RawPushPayload | null | undefined): string {
  if (!payload || typeof payload !== 'object') {
    return DEFAULT_PUSH_BODY;
  }
  const rawBody =
    typeof payload.body === 'string' && payload.body.trim()
      ? payload.body.trim()
      : typeof payload.message === 'string' && payload.message.trim()
        ? payload.message.trim()
        : '';
  return rawBody || DEFAULT_PUSH_BODY;
}

export function resolveNotificationClickHref(
  rawTargetUrl: unknown,
  origin: string
): { relativePath: string; href: string } {
  const trimmed = typeof rawTargetUrl === 'string' ? rawTargetUrl.trim() : '';
  let relativePath = '/';

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    relativePath = trimmed;
  } else if (trimmed) {
    try {
      const parsed = new URL(trimmed, origin);
      if (parsed.origin === origin && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
        relativePath = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      }
    } catch {
      relativePath = '/';
    }
  }

  return {
    relativePath,
    href: new URL(relativePath || '/', origin).href,
  };
}

export function resolvePushNotificationTag(
  payload: RawPushPayload | null | undefined,
  nowMs: number = Date.now(),
  randomToken: string = Math.random().toString(36).slice(2, 7)
): string {
  const pushType = resolvePushNotificationType(payload);
  const rawTag = payload && typeof payload.tag === 'string' ? payload.tag.trim() : '';
  if (pushType === 'engagement' || rawTag === 'karsilas-engagement') {
    return rawTag || 'karsilas-engagement';
  }
  const rawMessageId =
    payload?.messageId ??
    payload?.message_id ??
    payload?.data?.messageId ??
    payload?.data?.message_id ??
    payload?.id ??
    payload?.data?.id ??
    payload?.notificationId ??
    payload?.notification_id;
  const idPart =
    typeof rawMessageId === 'string' || typeof rawMessageId === 'number'
      ? String(rawMessageId).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36)
      : '';

  // For chat messages, NEVER allow a static conversation/match tag to collapse
  // subsequent messages — every message must carry a unique tag.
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
