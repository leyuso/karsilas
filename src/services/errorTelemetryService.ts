import { APP_VERSION } from '../constants/appVersion';
import {
  SENSITIVE_LOCATION_KEYS,
  scrubSensitiveText,
  captureSafeSentryException,
} from '../lib/sentry';
import { supabase } from '../lib/supabase';
import { toSupabaseUuid } from '../utils/userId';

export { SENSITIVE_LOCATION_KEYS };

export const MAX_ERROR_REPORTS_PER_SESSION = 5;
export const ERROR_DEDUPE_WINDOW_MS = 60_000;
export const MAX_ERROR_STACK_LENGTH = 2000;
export const MAX_ERROR_MESSAGE_LENGTH = 500;

export interface AppErrorPayload {
  user_id: string | null;
  app_version: string;
  error_message: string;
  error_stack: string | null;
  route: string;
  user_agent: string;
}

export class ErrorTelemetryLimiter {
  private count = 0;
  private recentByMessage = new Map<string, number>();

  canSend(message: string, nowMs = Date.now()): boolean {
    if (this.count >= MAX_ERROR_REPORTS_PER_SESSION) {
      return false;
    }
    const key = message.trim().slice(0, 200);
    const lastSent = this.recentByMessage.get(key);
    if (lastSent !== undefined && nowMs - lastSent < ERROR_DEDUPE_WINDOW_MS) {
      return false;
    }
    this.count += 1;
    this.recentByMessage.set(key, nowMs);
    return true;
  }

  reset(): void {
    this.count = 0;
    this.recentByMessage.clear();
  }
}

export function buildAppErrorPayload(input: {
  error: unknown;
  rawUserId?: string | null;
  route?: string;
  userAgent?: string;
}): AppErrorPayload {
  const errObj = input.error instanceof Error ? input.error : null;
  const rawMessage = errObj?.message
    ? errObj.message
    : typeof input.error === 'string'
      ? input.error
      : 'Bilinmeyen istemci hatası';

  const sanitizedMessage = scrubSensitiveText(rawMessage)
    .trim()
    .slice(0, MAX_ERROR_MESSAGE_LENGTH) || 'Bilinmeyen istemci hatası';

  const rawStack = errObj?.stack ? scrubSensitiveText(errObj.stack) : null;
  const truncatedStack = rawStack ? rawStack.slice(0, MAX_ERROR_STACK_LENGTH) : null;

  const trimmedUid = (input.rawUserId ?? '').trim();
  const normalizedUid = trimmedUid ? toSupabaseUuid(trimmedUid) : null;

  const rawRoute =
    input.route ??
    (typeof window !== 'undefined' ? window.location.pathname : '/');
  const pathnameOnly = (rawRoute.split(/[?#]/)[0] || '/').slice(0, 120);

  const safeUa =
    input.userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 250) : 'unknown');

  return {
    user_id: normalizedUid,
    app_version: APP_VERSION,
    error_message: sanitizedMessage,
    error_stack: truncatedStack,
    route: scrubSensitiveText(pathnameOnly),
    user_agent: safeUa,
  };
}

const sessionLimiter = new ErrorTelemetryLimiter();

/**
 * Silently reports fatal/unhandled client crashes to `public.app_errors` and Sentry.
 * Strictly rate-limited (5/session), deduplicated (60s), sanitized, and never throws.
 */
export async function reportAppErrorSilently(
  error: unknown,
  options?: { rawUserId?: string | null; route?: string }
): Promise<boolean> {
  try {
    let resolvedRawUserId = options?.rawUserId ?? null;
    if (!resolvedRawUserId || !toSupabaseUuid(resolvedRawUserId)) {
      try {
        const { data } = await supabase.auth.getSession();
        resolvedRawUserId = data.session?.user?.id ?? null;
      } catch {
        resolvedRawUserId = null;
      }
    }

    const payload = buildAppErrorPayload({
      error,
      rawUserId: resolvedRawUserId,
      route: options?.route,
    });

    if (!sessionLimiter.canSend(payload.error_message)) {
      return false;
    }

    captureSafeSentryException(error);

    // RL-07: Skip DB insert when unauthenticated (live RLS blocks anon inserts to app_errors)
    if (!payload.user_id) {
      return false;
    }

    const { error: insertError } = await supabase.from('app_errors').insert(payload);
    if (insertError) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function attachGlobalErrorTelemetryListeners(getCurrentUserId?: () => string | null): () => void {
  if (typeof window === 'undefined') return () => {};

  const handleError = (event: ErrorEvent) => {
    const err = event.error ?? new Error(event.message || 'Window error');
    void reportAppErrorSilently(err, { rawUserId: getCurrentUserId?.() ?? null });
  };

  const handleRejection = (event: PromiseRejectionEvent) => {
    void reportAppErrorSilently(event.reason ?? new Error('Unhandled promise rejection'), {
      rawUserId: getCurrentUserId?.() ?? null,
    });
  };

  window.addEventListener('error', handleError);
  window.addEventListener('unhandledrejection', handleRejection);

  return () => {
    window.removeEventListener('error', handleError);
    window.removeEventListener('unhandledrejection', handleRejection);
  };
}
