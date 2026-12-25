import { CURRENT_KVKK_VERSION } from '../constants/legal';

export type PublicLegalTab = 'kvkk' | 'terms' | 'privacy' | 'imprint';

export const PENDING_CONSENT_SESSION_KEY = 'karsilas_pending_kvkk_consents_v1';
export const PENDING_CONSENT_TTL_MS = 15 * 60 * 1000;

interface StoredPendingConsent {
  kvkkVersion: string;
  ts: number;
}

/**
 * Parses public legal hash fragments without interfering with Supabase Auth / recovery hashes.
 */
export function parseLegalHashRoute(hash: string | null | undefined): PublicLegalTab | null {
  if (!hash || typeof hash !== 'string') return null;
  const normalized = hash.trim().replace(/^#/, '').toLowerCase();
  if (normalized === 'kvkk') return 'kvkk';
  if (normalized === 'kosullar' || normalized === 'kullanim-kosullari' || normalized === 'terms') {
    return 'terms';
  }
  if (normalized === 'gizlilik' || normalized === 'privacy') {
    return 'privacy';
  }
  if (normalized === 'kunye' || normalized === 'imprint') {
    return 'imprint';
  }
  return null;
}

/**
 * Checks whether a scrollable container has reached the bottom within a small tolerance.
 */
export function hasScrolledToBottom(
  metrics: { scrollTop: number; clientHeight: number; scrollHeight: number },
  tolerancePx = 24
): boolean {
  const { scrollTop, clientHeight, scrollHeight } = metrics;
  if (!Number.isFinite(scrollTop) || !Number.isFinite(clientHeight) || !Number.isFinite(scrollHeight)) {
    return false;
  }
  if (scrollHeight <= 0) return false;
  return scrollTop + clientHeight >= scrollHeight - Math.max(0, tolerancePx);
}

/**
 * Parses a pending consent payload from sessionStorage with TTL validation.
 */
export function parsePendingConsentPayload(
  raw: string | null | undefined,
  nowMs: number = Date.now()
): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredPendingConsent>;
    if (typeof parsed.kvkkVersion !== 'string') return null;
    const version = parsed.kvkkVersion.trim();
    if (!version || version !== CURRENT_KVKK_VERSION) return null;
    if (typeof parsed.ts !== 'number' || !Number.isFinite(parsed.ts)) return null;
    if (nowMs - parsed.ts > PENDING_CONSENT_TTL_MS || parsed.ts > nowMs + 60_000) {
      return null;
    }
    return version;
  } catch {
    return null;
  }
}

export function savePendingOAuthConsents(
  kvkkVersion: string = CURRENT_KVKK_VERSION,
  nowMs: number = Date.now()
): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const payload: StoredPendingConsent = {
        kvkkVersion: kvkkVersion.trim() || CURRENT_KVKK_VERSION,
        ts: nowMs,
      };
      window.sessionStorage.setItem(PENDING_CONSENT_SESSION_KEY, JSON.stringify(payload));
    }
  } catch {
    // ignore storage errors
  }
}

export function readValidPendingOAuthConsents(nowMs: number = Date.now()): string | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(PENDING_CONSENT_SESSION_KEY);
    return parsePendingConsentPayload(raw, nowMs);
  } catch {
    return null;
  }
}

export function clearPendingOAuthConsents(): void {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(PENDING_CONSENT_SESSION_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export interface ConsentPersistenceDecision {
  hasDbConsents: boolean;
  shouldAutoRecordRpc: boolean;
  kvkkVersionToRecord: string;
  needsOnboardingConsentCheckboxes: boolean;
}

/**
 * Determines how post-auth / onboarding consent persistence should behave:
 * - Existing legacy users who already completed onboarding are NEVER locked out.
 * - New / onboarding users who already checked both boxes prior to OAuth (pending sessionStorage flag)
 *   or during email sign-up (metadata flag) automatically persist consents via RPC once profile exists.
 * - New / onboarding users with missing DB consent timestamps and no pending flag MUST confirm both
 *   checkboxes before finishing onboarding.
 */
export function evaluatePostAuthConsentState(params: {
  hasProfileRow: boolean;
  kvkkAcceptedAt?: string | null;
  explicitConsentAt?: string | null;
  isOnboardingOrNew: boolean;
  pendingSessionConsentVersion?: string | null;
  metadataExplicitConsentAt?: string | null;
  metadataKvkkVersion?: string | null;
}): ConsentPersistenceDecision {
  const hasDbConsents = Boolean(
    params.kvkkAcceptedAt &&
      params.kvkkAcceptedAt.trim() &&
      params.explicitConsentAt &&
      params.explicitConsentAt.trim()
  );

  if (hasDbConsents) {
    return {
      hasDbConsents: true,
      shouldAutoRecordRpc: false,
      kvkkVersionToRecord: CURRENT_KVKK_VERSION,
      needsOnboardingConsentCheckboxes: false,
    };
  }

  const pendingVersion = params.pendingSessionConsentVersion?.trim() || null;
  const hasMetadataConsent = Boolean(
    params.metadataExplicitConsentAt && params.metadataExplicitConsentAt.trim()
  );
  const metadataVersion = params.metadataKvkkVersion?.trim() || CURRENT_KVKK_VERSION;

  if (pendingVersion) {
    return {
      hasDbConsents: false,
      shouldAutoRecordRpc: params.hasProfileRow,
      kvkkVersionToRecord: pendingVersion,
      needsOnboardingConsentCheckboxes: false,
    };
  }

  if (hasMetadataConsent) {
    return {
      hasDbConsents: false,
      shouldAutoRecordRpc: params.hasProfileRow,
      kvkkVersionToRecord: metadataVersion,
      needsOnboardingConsentCheckboxes: false,
    };
  }

  return {
    hasDbConsents: false,
    shouldAutoRecordRpc: false,
    kvkkVersionToRecord: CURRENT_KVKK_VERSION,
    needsOnboardingConsentCheckboxes: params.isOnboardingOrNew,
  };
}
