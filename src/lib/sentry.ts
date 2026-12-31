import * as Sentry from '@sentry/react';
import { APP_VERSION } from '../constants/appVersion';

const JWT_PATTERN = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const SENSITIVE_URL_PARAM_PATTERN =
  /([?&#](?:access_token|refresh_token|token|code|apikey|signature)=)[^&#\s]+/gi;
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const COORD_PAIR_PATTERN =
  /(^|[^\d-])(-?(?:[1-8]?\d(?:\.\d{3,})|90(?:\.0+)?))\s*,\s*(-?(?:1[0-7]\d(?:\.\d{3,})|[1-9]?\d(?:\.\d{3,})|180(?:\.0+)?))(?=$|[^\d])/g;
// Matches international (+90 532 123 45 67, +1 (555) 123-4567) and Turkish mobile (0532 123 45 67, 05321234567, 532-123-45-67) numbers
const PHONE_PATTERN =
  /(?<![a-zA-Z0-9])(?:\+\d{1,3}[\s.-]?(?:\(?\d{2,4}\)?[\s.-]?){2,4}\d{2,4}|0?5\d{2}[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}|\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4}|\d{3}[\s.-]\d{3}[\s.-]\d{2}[\s.-]?\d{2})(?![a-zA-Z0-9])/g;
// Matches standalone 11-digit T.C. Kimlik No patterns without touching 13-digit epoch timestamps or hex UUIDs
const TC_ID_PATTERN = /(?<![a-zA-Z0-9])\d{11}(?![a-zA-Z0-9])/g;

export const SENSITIVE_LOCATION_KEYS = new Set([
  'lat',
  'lng',
  'lon',
  'long',
  'latitude',
  'longitude',
  'p_lat',
  'p_lng',
  'grid_lat',
  'grid_lng',
  'center',
  'center_lat',
  'center_lng',
  'blind_zone',
  'blind_zones',
  'coords',
  'coordinates',
  'location',
  'position',
  'neighborhood',
  'district',
  'venue_name',
]);

const SENSITIVE_MESSAGE_KEYS = new Set([
  'body',
  'message',
  'messages',
  'chat_body',
  'chat_message',
  'message_body',
  'text',
  'draft',
  'email',
  'user_email',
  'phone',
  'phone_number',
  'tc',
  'tc_no',
  'tckn',
  'display_name',
  'nickname',
  'full_name',
  'bio',
  'status_note',
  'birth_date',
  'endpoint',
  'p256dh',
  'auth',
  'query',
  'sql',
  'token',
  'access_token',
  'refresh_token',
  'password',
]);

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'cookie',
  'cookies',
  'set-cookie',
  'x-api-key',
  'apikey',
]);

export function scrubSensitiveText(input: string): string {
  return input
    .replace(JWT_PATTERN, '[REDACTED_JWT]')
    .replace(BEARER_TOKEN_PATTERN, 'Bearer [REDACTED_TOKEN]')
    .replace(SENSITIVE_URL_PARAM_PATTERN, '$1[REDACTED]')
    .replace(EMAIL_PATTERN, '[REDACTED_EMAIL]')
    .replace(COORD_PAIR_PATTERN, '$1[REDACTED_COORDS]')
    .replace(PHONE_PATTERN, '[REDACTED_PHONE]')
    .replace(TC_ID_PATTERN, '[REDACTED_TC_ID]');
}

function stripSensitiveHeaders(headers: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_KEYS.has(key.toLowerCase())) {
      continue;
    }
    clean[key] = typeof val === 'string' ? scrubSensitiveText(val) : val;
  }
  return clean;
}

function sanitizeValue(value: unknown, depth = 0, redactRootMessageKeys = true): unknown {
  if (depth > 8 || value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return scrubSensitiveText(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1, true));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [rawKey, rawVal] of Object.entries(value as Record<string, unknown>)) {
      const lowerKey = rawKey.toLowerCase();
      if (SENSITIVE_HEADER_KEYS.has(lowerKey)) {
        continue;
      }
      if (SENSITIVE_LOCATION_KEYS.has(lowerKey)) {
        out[rawKey] = '[REDACTED_LOCATION]';
        continue;
      }
      if (SENSITIVE_MESSAGE_KEYS.has(lowerKey) && (depth > 0 || redactRootMessageKeys)) {
        out[rawKey] = '[REDACTED_CONTENT]';
        continue;
      }
      out[rawKey] = sanitizeValue(rawVal, depth + 1, true);
    }
    return out;
  }

  return value;
}

export function sanitizeSentryBreadcrumb<T extends Record<string, unknown>>(
  breadcrumb: T | null | undefined
): T | null {
  if (!breadcrumb || typeof breadcrumb !== 'object') return null;
  if (
    typeof breadcrumb.category === 'string' &&
    breadcrumb.category.trim().toLowerCase() === 'console'
  ) {
    return null;
  }
  return sanitizeValue(breadcrumb, 1, true) as T;
}

/**
 * Pure Sentry `beforeSend` sanitizer: removes PII (emails, phone numbers,
 * 11-digit T.C. IDs, IP, username), `request.cookies`, `Authorization` headers,
 * GPS coordinates (`lat`/`lng`), and `body`/`message` fields from extra and
 * breadcrumb payloads before any event leaves the client.
 */
export function sanitizeSentryEvent<T extends Record<string, unknown>>(event: T): T {
  const cloned = sanitizeValue(event, 0, false) as Record<string, unknown>;

  if (cloned.user && typeof cloned.user === 'object') {
    const userObj = { ...(cloned.user as Record<string, unknown>) };
    delete userObj.email;
    delete userObj.ip_address;
    delete userObj.username;
    delete userObj.phone;
    cloned.user = userObj;
  }

  if (cloned.request && typeof cloned.request === 'object') {
    const reqObj = { ...(cloned.request as Record<string, unknown>) };
    delete reqObj.cookies;
    if (typeof reqObj.url === 'string') {
      reqObj.url = scrubSensitiveText(reqObj.url);
    }
    if (reqObj.data !== undefined) {
      reqObj.data = sanitizeValue(reqObj.data, 1, true);
    }
    if (reqObj.headers && typeof reqObj.headers === 'object') {
      reqObj.headers = stripSensitiveHeaders(reqObj.headers as Record<string, unknown>);
    }
    cloned.request = reqObj;
  }

  if (Array.isArray(cloned.breadcrumbs)) {
    cloned.breadcrumbs = cloned.breadcrumbs
      .map((crumb) => sanitizeSentryBreadcrumb(crumb as Record<string, unknown>))
      .filter((crumb): crumb is Record<string, unknown> => crumb !== null);
  } else if (
    cloned.breadcrumbs &&
    typeof cloned.breadcrumbs === 'object' &&
    Array.isArray((cloned.breadcrumbs as Record<string, unknown>).values)
  ) {
    const bcObj = { ...(cloned.breadcrumbs as Record<string, unknown>) };
    bcObj.values = (bcObj.values as unknown[])
      .map((crumb) => sanitizeSentryBreadcrumb(crumb as Record<string, unknown>))
      .filter((crumb): crumb is Record<string, unknown> => crumb !== null);
    cloned.breadcrumbs = bcObj;
  }

  return cloned as T;
}

export const SENTRY_PRIVACY_CONFIG = {
  sendDefaultPii: false,
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 0,
} as const;

export function isSentryEnabledForHost(hostname?: string | null): boolean {
  if (typeof hostname !== 'string') return false;
  const host = hostname.trim().toLowerCase();
  if (!host) return false;
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    host.endsWith('.run.app') ||
    host.endsWith('.local')
  ) {
    return false;
  }
  return true;
}

let sentryInitialized = false;

export function initSentry(): boolean {
  if (sentryInitialized) return true;
  const env = (import.meta.env ?? {}) as Record<string, string | undefined>;
  const dsn = (env.VITE_SENTRY_DSN ?? '').trim();
  if (!dsn) return false;

  const hostname = typeof window !== 'undefined' ? window.location?.hostname : undefined;
  const enabled = isSentryEnabledForHost(hostname);
  if (!enabled) return false;

  try {
    const initOptions: Sentry.BrowserOptions & { sendDefaultPii: boolean } = {
      dsn,
      enabled,
      release: `karsilas@${APP_VERSION}`,
      sendDefaultPii: SENTRY_PRIVACY_CONFIG.sendDefaultPii,
      replaysSessionSampleRate: SENTRY_PRIVACY_CONFIG.replaysSessionSampleRate,
      replaysOnErrorSampleRate: SENTRY_PRIVACY_CONFIG.replaysOnErrorSampleRate,
      beforeSend(event) {
        return sanitizeSentryEvent(
          event as unknown as Record<string, unknown>
        ) as unknown as typeof event;
      },
      beforeBreadcrumb(breadcrumb) {
        return sanitizeSentryBreadcrumb(
          breadcrumb as unknown as Record<string, unknown> | null | undefined
        ) as unknown as typeof breadcrumb | null;
      },
    };
    Sentry.init(initOptions);
    sentryInitialized = true;
    return true;
  } catch {
    return false;
  }
}

export function captureSafeSentryException(error: unknown): void {
  if (!sentryInitialized) return;
  try {
    Sentry.captureException(error);
  } catch {
    // never throw from error telemetry
  }
}
