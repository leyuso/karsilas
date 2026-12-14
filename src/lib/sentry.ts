import * as Sentry from '@sentry/react';
import { APP_VERSION } from '../constants/appVersion';

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const COORD_PAIR_PATTERN =
  /(^|[^\d-])(-?(?:[1-8]?\d(?:\.\d{3,})|90(?:\.0+)?))\s*,\s*(-?(?:1[0-7]\d(?:\.\d{3,})|[1-9]?\d(?:\.\d{3,})|180(?:\.0+)?))(?=$|[^\d])/g;

const SENSITIVE_LOCATION_KEYS = new Set([
  'lat',
  'lng',
  'lon',
  'long',
  'latitude',
  'longitude',
  'p_lat',
  'p_lng',
  'coords',
  'coordinates',
  'location',
  'position',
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
]);

export function scrubSensitiveText(input: string): string {
  return input
    .replace(EMAIL_PATTERN, '[REDACTED_EMAIL]')
    .replace(COORD_PAIR_PATTERN, '$1[REDACTED_COORDS]');
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return scrubSensitiveText(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [rawKey, rawVal] of Object.entries(value as Record<string, unknown>)) {
      const lowerKey = rawKey.toLowerCase();
      if (SENSITIVE_LOCATION_KEYS.has(lowerKey)) {
        out[rawKey] = '[REDACTED_LOCATION]';
        continue;
      }
      if (SENSITIVE_MESSAGE_KEYS.has(lowerKey)) {
        out[rawKey] = '[REDACTED_CONTENT]';
        continue;
      }
      out[rawKey] = sanitizeValue(rawVal, depth + 1);
    }
    return out;
  }

  return value;
}

/**
 * Pure Sentry `beforeSend` sanitizer: removes PII (email, IP, username),
 * GPS coordinates, and chat message bodies before any event leaves the client.
 */
export function sanitizeSentryEvent<T extends Record<string, unknown>>(event: T): T {
  const cloned = sanitizeValue(event) as Record<string, unknown>;

  if (cloned.user && typeof cloned.user === 'object') {
    const userObj = { ...(cloned.user as Record<string, unknown>) };
    delete userObj.email;
    delete userObj.ip_address;
    delete userObj.username;
    cloned.user = userObj;
  }

  if (cloned.request && typeof cloned.request === 'object') {
    const reqObj = { ...(cloned.request as Record<string, unknown>) };
    if (typeof reqObj.url === 'string') {
      reqObj.url = scrubSensitiveText(reqObj.url);
    }
    if (reqObj.data !== undefined) {
      reqObj.data = sanitizeValue(reqObj.data);
    }
    if (reqObj.headers && typeof reqObj.headers === 'object') {
      const cleanHeaders = { ...(reqObj.headers as Record<string, unknown>) };
      delete cleanHeaders.authorization;
      delete cleanHeaders.Authorization;
      delete cleanHeaders.cookie;
      delete cleanHeaders.Cookie;
      reqObj.headers = cleanHeaders;
    }
    cloned.request = reqObj;
  }

  return cloned as T;
}

export const SENTRY_PRIVACY_CONFIG = {
  sendDefaultPii: false,
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 0,
} as const;

let sentryInitialized = false;

export function initSentry(): boolean {
  if (sentryInitialized) return true;
  const env = (import.meta.env ?? {}) as Record<string, string | undefined>;
  const dsn = (env.VITE_SENTRY_DSN ?? '').trim();
  if (!dsn) return false;

  try {
    const initOptions: Sentry.BrowserOptions & { sendDefaultPii: boolean } = {
      dsn,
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
        if (!breadcrumb) return null;
        return sanitizeValue(breadcrumb) as typeof breadcrumb;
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
