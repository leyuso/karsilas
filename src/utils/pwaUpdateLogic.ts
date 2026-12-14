export const UPDATE_CHECK_THROTTLE_MS = 15 * 1000;
export const UPDATE_INITIAL_DELAY_MS = 2 * 1000;
export const UPDATE_POLL_INTERVAL_MS = 5 * 60 * 1000;
export const UPDATE_CACHE_BUST_PARAM = '_u';

export interface VersionManifestPayload {
  version: string;
}

export function parseVersionManifestPayload(raw: unknown): VersionManifestPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = (raw as { version?: unknown }).version;
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  return { version: trimmed };
}

export function isRemoteVersionNewer(
  currentVersion: string | null | undefined,
  remoteVersion: string | null | undefined
): boolean {
  const current = typeof currentVersion === 'string' ? currentVersion.trim() : '';
  const remote = typeof remoteVersion === 'string' ? remoteVersion.trim() : '';
  if (!current || !remote) return false;
  return remote !== current;
}

export function shouldThrottleUpdateCheck(
  lastCheckedAtMs: number,
  nowMs: number,
  minIntervalMs = UPDATE_CHECK_THROTTLE_MS
): boolean {
  if (lastCheckedAtMs <= 0) return false;
  return nowMs - lastCheckedAtMs < minIntervalMs;
}

export function buildCacheBustedReloadUrl(
  currentHref: string,
  remoteVersion?: string | null,
  nowMs = Date.now()
): string {
  const parsed = new URL(currentHref);
  const rawToken =
    typeof remoteVersion === 'string' && remoteVersion.trim()
      ? remoteVersion.trim()
      : String(nowMs);
  const safeToken = rawToken.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64) || String(nowMs);
  parsed.searchParams.set(UPDATE_CACHE_BUST_PARAM, safeToken);
  return parsed.toString();
}

export function stripUpdateBustParamFromUrl(currentHref: string): string | null {
  try {
    const parsed = new URL(currentHref);
    if (!parsed.searchParams.has(UPDATE_CACHE_BUST_PARAM)) {
      return null;
    }
    parsed.searchParams.delete(UPDATE_CACHE_BUST_PARAM);
    const search = parsed.searchParams.toString();
    return `${parsed.pathname}${search ? `?${search}` : ''}${parsed.hash}`;
  } catch {
    return null;
  }
}
