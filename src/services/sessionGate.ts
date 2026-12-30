import type { Session } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  createSingleFlightSessionGate,
  NETWORK_REQUEST_TIMEOUT_MS,
} from '../utils/startupPerformance';

export interface CentralizedSessionResult {
  data: { session: Session | null };
  error: { message: string } | null;
  timedOut?: boolean;
}

const EMPTY_SESSION_RESULT: CentralizedSessionResult = {
  data: { session: null },
  error: null,
  timedOut: false,
};

const TIMEOUT_SESSION_RESULT: CentralizedSessionResult = {
  data: { session: null },
  error: null,
  timedOut: true,
};

const sessionGate = createSingleFlightSessionGate<CentralizedSessionResult>(
  async () => {
    if (!isSupabaseConfigured) {
      return EMPTY_SESSION_RESULT;
    }
    const res = await supabase.auth.getSession();
    return {
      data: { session: res.data.session ?? null },
      error: res.error ? { message: res.error.message } : null,
      timedOut: false,
    };
  },
  TIMEOUT_SESSION_RESULT,
  {
    coalesceWindowMs: 1_500,
    defaultTimeoutMs: NETWORK_REQUEST_TIMEOUT_MS,
  }
);

/**
 * Single centralized session resolver shared across startup, Realtime subscriptions,
 * presence heartbeats, and long-idle resume so concurrent hooks never fire simultaneous
 * `getSession()` refresh races.
 */
export function getCentralizedSession(options?: {
  force?: boolean;
  timeoutMs?: number;
}): Promise<CentralizedSessionResult> {
  return sessionGate.getSession(options);
}

/**
 * Clears any memoized short-window session result (call on sign-out or forced auth reset).
 */
export function resetCentralizedSessionGate(): void {
  sessionGate.reset();
}
