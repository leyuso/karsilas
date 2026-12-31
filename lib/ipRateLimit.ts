import type { SupabaseClient } from '@supabase/supabase-js';

export type RateLimitHeaders = Record<string, string | string[] | undefined>;

export interface IpRateLimitParams {
  headers?: RateLimitHeaders;
  remoteAddress?: string | null;
  action: string;
  maxRequests: number;
  windowSeconds: number;
}

export type IpRateLimitFailureReasonCode =
  | 'missing_client_ip'
  | 'missing_ip_hash_salt'
  | 'ip_rate_limit_rpc_error';

export type IpRateLimitResult =
  | { allowed: true; status: 200; clientIp: string }
  | { allowed: false; status: 429; clientIp: string }
  | {
      allowed: false;
      status: 503;
      clientIp: string;
      reasonCode: IpRateLimitFailureReasonCode;
      errorCode?: string | null;
      errorMessage: string;
    };

const IPV4_REGEX = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6_REGEX = /^[0-9a-fA-F:]+$/;

function readHeaderValue(headers: RateLimitHeaders | undefined, targetName: string): string {
  if (!headers) return '';
  const lowerTarget = targetName.toLowerCase();
  for (const [key, val] of Object.entries(headers)) {
    if (key.toLowerCase() !== lowerTarget) continue;
    const first = Array.isArray(val) ? val[0] : val;
    if (typeof first === 'string' && first.trim()) {
      return first.trim();
    }
  }
  return '';
}

function isValidIpLiteral(candidate: string): boolean {
  if (!candidate || candidate.length > 45) return false;
  if (IPV4_REGEX.test(candidate)) {
    const octets = candidate.split('.');
    return octets.every((part) => {
      const n = Number(part);
      return Number.isInteger(n) && n >= 0 && n <= 255;
    });
  }
  return candidate.includes(':') && IPV6_REGEX.test(candidate);
}

function normalizeSingleIpToken(raw: string): string | null {
  let cleaned = raw.trim();
  if (!cleaned) return null;

  // Strip IPv6 brackets and optional :port on IPv4 or [IPv6]:port
  if (cleaned.startsWith('[')) {
    const closeIdx = cleaned.indexOf(']');
    if (closeIdx > 1) {
      cleaned = cleaned.slice(1, closeIdx);
    }
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(cleaned)) {
    cleaned = cleaned.slice(0, cleaned.lastIndexOf(':'));
  }

  // Unwrap IPv4-mapped IPv6 addresses (e.g., ::ffff:198.51.100.1)
  if (cleaned.toLowerCase().startsWith('::ffff:')) {
    const mapped = cleaned.slice(7);
    if (IPV4_REGEX.test(mapped)) {
      cleaned = mapped;
    }
  }

  return isValidIpLiteral(cleaned) ? cleaned : null;
}

function extractEdgeHeaderIp(raw: string): string | null {
  const hops = raw
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  for (const hop of hops) {
    const normalized = normalizeSingleIpToken(hop);
    if (normalized) return normalized;
  }
  return null;
}

function extractRightmostProxyIp(raw: string): string | null {
  const hops = raw
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i -= 1) {
    const normalized = normalizeSingleIpToken(hops[i]);
    if (normalized) return normalized;
  }
  return null;
}

/**
 * Extracts caller IP address strictly from trusted edge/proxy signals:
 * 1. `x-vercel-forwarded-for` (set authoritatively by Vercel Edge)
 * 2. `x-real-ip` (single edge-injected IP)
 * 3. Rightmost hop of `x-forwarded-for` (appended by the trusted reverse proxy, never client-spoofable leftmost)
 * 4. Optional socket `remoteAddress` (local/direct Node fallback)
 *
 * Returns `null` when no valid IP can be determined so callers never collapse into a shared `0.0.0.0` bucket.
 */
export function extractClientIp(
  headers?: RateLimitHeaders,
  remoteAddress?: string | null
): string | null {
  const vercelHeader = readHeaderValue(headers, 'x-vercel-forwarded-for');
  if (vercelHeader) {
    const ip = extractEdgeHeaderIp(vercelHeader);
    if (ip) return ip;
  }

  const realIpHeader = readHeaderValue(headers, 'x-real-ip');
  if (realIpHeader) {
    const ip = normalizeSingleIpToken(realIpHeader);
    if (ip) return ip;
  }

  const forwardedForHeader = readHeaderValue(headers, 'x-forwarded-for');
  if (forwardedForHeader) {
    const ip = extractRightmostProxyIp(forwardedForHeader);
    if (ip) return ip;
  }

  if (typeof remoteAddress === 'string' && remoteAddress.trim()) {
    const ip = normalizeSingleIpToken(remoteAddress);
    if (ip) return ip;
  }

  return null;
}

function classifyIpRateLimitRpcFailure(
  error: { code?: unknown; message?: unknown } | null | undefined
): IpRateLimitFailureReasonCode {
  const msg = typeof error?.message === 'string' ? error.message.toLowerCase() : '';
  if (msg.includes('ip_hash_salt') || msg.includes('hash_salt')) {
    return 'missing_ip_hash_salt';
  }
  return 'ip_rate_limit_rpc_error';
}

/**
 * Enforces fail-closed IP-level throttling via `public.check_ip_rate_limit`
 * using a single deterministic `p_ip` RPC signature before expensive auth/DB/decode work.
 * Fails closed when client IP cannot be determined (never collapses into `'0.0.0.0'`).
 * Caller MUST pass a `service_role` admin SupabaseClient.
 */
export async function enforceIpRateLimit(
  adminClient: SupabaseClient,
  params: IpRateLimitParams
): Promise<IpRateLimitResult> {
  const clientIp = extractClientIp(params.headers, params.remoteAddress);
  if (!clientIp) {
    return {
      allowed: false,
      status: 503,
      clientIp: '',
      reasonCode: 'missing_client_ip',
      errorCode: null,
      errorMessage: 'Client IP header missing or invalid',
    };
  }

  const { data, error } = await adminClient.rpc('check_ip_rate_limit', {
    p_ip: clientIp,
    p_action: params.action,
    p_max_requests: params.maxRequests,
    p_window_seconds: params.windowSeconds,
  });

  if (error) {
    return {
      allowed: false,
      status: 503,
      clientIp,
      reasonCode: classifyIpRateLimitRpcFailure(error),
      errorCode: typeof error.code === 'string' ? error.code : null,
      errorMessage: error.message || 'IP rate limit check failed',
    };
  }

  if (data === true) {
    return { allowed: true, status: 200, clientIp };
  }

  return { allowed: false, status: 429, clientIp };
}

export function resetIpRateLimitParamCacheForTests(): void {
  // No-op: `check_ip_rate_limit` now uses a single deterministic `p_ip` signature.
}

