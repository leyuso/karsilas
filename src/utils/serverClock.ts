/**
 * Server-synchronized clock helper for accurate chat countdowns and expiry checks
 * even when the client device clock is skewed or after long background sleep.
 */

let clockOffsetMs = 0;

/**
 * Updates `clockOffsetMs = Date.parse(serverTimeIso) - clientNowMs` whenever a valid
 * PostgreSQL ISO timestamp is received from `get_app_bootstrap()`.
 * Returns the active offset in milliseconds.
 */
export function syncServerClock(
  serverTimeIso: string | null | undefined,
  clientNowMs: number = Date.now()
): number {
  if (typeof serverTimeIso !== 'string' || !serverTimeIso.trim()) {
    return clockOffsetMs;
  }
  const parsedServerMs = Date.parse(serverTimeIso);
  if (!Number.isFinite(parsedServerMs) || !Number.isFinite(clientNowMs)) {
    return clockOffsetMs;
  }
  clockOffsetMs = parsedServerMs - clientNowMs;
  return clockOffsetMs;
}

/**
 * Restores a cached clock offset (e.g. from `karsilas_cache_v1` on cold start)
 * if it is a finite number.
 */
export function hydrateServerClockOffset(offsetMs: number | null | undefined): void {
  if (typeof offsetMs === 'number' && Number.isFinite(offsetMs)) {
    clockOffsetMs = offsetMs;
  }
}

export function getServerClockOffsetMs(): number {
  return clockOffsetMs;
}

/**
 * Returns the current server-adjusted epoch timestamp in milliseconds:
 * `Date.now() + clockOffsetMs`.
 */
export function getServerNowMs(clientNowMs: number = Date.now()): number {
  return clientNowMs + clockOffsetMs;
}

export function resetServerClock(): void {
  clockOffsetMs = 0;
}
