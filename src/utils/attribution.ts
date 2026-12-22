import { isSupabaseConfigured, supabase } from '../lib/supabase';

export const ATTRIBUTION_STORAGE_KEY = 'karsilas_attr_v1';
const LEGACY_ATTRIBUTION_STORAGE_KEY = 'karsilas_attribution_v1';
export const ATTRIBUTION_RECORDED_KEY_PREFIX = 'karsilas_attribution_recorded_v1_';

export type FunnelEventName =
  | 'signup_completed'
  | 'first_card_viewed'
  | 'first_request_sent'
  | 'first_match'
  | 'first_message_sent'
  | 'notification_prompted'
  | 'notification_granted'
  | 'pwa_installed'
  | 'install_banner_shown'
  | 'install_cta_clicked'
  | 'install_accepted'
  | 'install_dismissed';

export interface StoredAttribution {
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  ref: string | null;
  captured_at: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getBrowserStorage(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in restrictive WebViews / private mode
  }
  return null;
}

function cleanParam(value: string | null): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().slice(0, 120);
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Pure parser for first-touch UTM + referral query parameters.
 * Returns null if none of `utm_source`, `utm_medium`, `utm_campaign`, or `ref` are present.
 */
export function parseAttributionFromSearch(
  search: string,
  nowIso: string = new Date().toISOString()
): StoredAttribution | null {
  try {
    const params = new URLSearchParams(search || '');
    const utm_source = cleanParam(params.get('utm_source'));
    const utm_medium = cleanParam(params.get('utm_medium'));
    const utm_campaign = cleanParam(params.get('utm_campaign'));
    const ref = cleanParam(params.get('ref'));

    if (!utm_source && !utm_medium && !utm_campaign && !ref) {
      return null;
    }

    return {
      utm_source,
      utm_medium,
      utm_campaign,
      ref,
      captured_at: nowIso,
    };
  } catch {
    return null;
  }
}

export function readStoredAttribution(storage?: StorageLike | null): StoredAttribution | null {
  const store = storage === undefined ? getBrowserStorage() : storage;
  if (!store) return null;
  try {
    const raw =
      store.getItem(ATTRIBUTION_STORAGE_KEY) ?? store.getItem(LEGACY_ATTRIBUTION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAttribution> | null;
    if (!parsed || typeof parsed !== 'object') return null;

    const utm_source = cleanParam(parsed.utm_source ?? null);
    const utm_medium = cleanParam(parsed.utm_medium ?? null);
    const utm_campaign = cleanParam(parsed.utm_campaign ?? null);
    const ref = cleanParam(parsed.ref ?? null);
    if (!utm_source && !utm_medium && !utm_campaign && !ref) {
      return null;
    }

    return {
      utm_source,
      utm_medium,
      utm_campaign,
      ref,
      captured_at:
        typeof parsed.captured_at === 'string' && parsed.captured_at
          ? parsed.captured_at
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/**
 * Captures `utm_source`, `utm_medium`, `utm_campaign`, and `ref` from `window.location.search`
 * and stores them in `localStorage` (`karsilas_attribution_v1`) ONLY if not already stored
 * (strict first-touch attribution).
 */
export function captureFirstTouchAttribution(
  search?: string,
  storage?: StorageLike | null
): StoredAttribution | null {
  const store = storage === undefined ? getBrowserStorage() : storage;
  const existing = readStoredAttribution(store);
  if (existing) {
    return existing;
  }

  const rawSearch =
    typeof search === 'string'
      ? search
      : typeof window !== 'undefined' && typeof window.location?.search === 'string'
        ? window.location.search
        : '';

  const parsed = parseAttributionFromSearch(rawSearch);
  if (!parsed) {
    return null;
  }

  if (store) {
    try {
      store.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify(parsed));
    } catch {
      // Non-blocking
    }
  }
  return parsed;
}

const inFlightAttributionUsers = new Set<string>();

export function hasRecordedSignupAttribution(
  userId: string,
  storage?: StorageLike | null
): boolean {
  if (!userId) return false;
  const store = storage === undefined ? getBrowserStorage() : storage;
  if (!store) return false;
  try {
    return store.getItem(`${ATTRIBUTION_RECORDED_KEY_PREFIX}${userId}`) === '1';
  } catch {
    return false;
  }
}

function markSignupAttributionRecorded(userId: string, storage?: StorageLike | null): void {
  if (!userId) return;
  const store = storage === undefined ? getBrowserStorage() : storage;
  if (!store) return;
  try {
    store.setItem(`${ATTRIBUTION_RECORDED_KEY_PREFIX}${userId}`, '1');
  } catch {
    // Non-blocking
  }
}

/**
 * Fire-and-forget RPC to persist first-touch attribution once per authenticated user.
 * Never throws or blocks user flows.
 */
export function recordSignupAttributionOnce(userId: string | null | undefined): void {
  try {
    if (!isSupabaseConfigured) return;
    const cleanUid = typeof userId === 'string' ? userId.trim() : '';
    if (!cleanUid) return;
    if (inFlightAttributionUsers.has(cleanUid) || hasRecordedSignupAttribution(cleanUid)) {
      return;
    }

    const attr = readStoredAttribution();
    inFlightAttributionUsers.add(cleanUid);

    void Promise.resolve(
      supabase.rpc('record_signup_attribution', {
        p_utm_source: attr?.utm_source ?? null,
        p_utm_medium: attr?.utm_medium ?? null,
        p_utm_campaign: attr?.utm_campaign ?? null,
        p_ref_code: attr?.ref ?? null,
      })
    )
      .then((res) => {
        if (!res?.error) {
          markSignupAttributionRecorded(cleanUid);
        }
      })
      .catch(() => {
        // Non-blocking fire-and-forget
      })
      .finally(() => {
        inFlightAttributionUsers.delete(cleanUid);
      });
  } catch {
    // Non-blocking fire-and-forget
  }
}

/**
 * Lightweight fire-and-forget funnel event logger backed by `public.log_event`.
 * Reads stored first-touch UTM values automatically and can never throw or block.
 */
export function trackEvent(eventName: FunnelEventName): void {
  try {
    if (!isSupabaseConfigured) return;
    const attr = readStoredAttribution();
    void Promise.resolve(
      supabase.rpc('log_event', {
        p_event_name: eventName,
        p_utm_source: attr?.utm_source ?? null,
        p_utm_medium: attr?.utm_medium ?? null,
        p_utm_campaign: attr?.utm_campaign ?? null,
      })
    ).catch(() => {
      // Non-blocking fire-and-forget
    });
  } catch {
    // Non-blocking fire-and-forget
  }
}
