import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

export type RateLimitHeaders = Record<string, string | string[] | undefined>;

export interface IpRateLimitParams {
  headers?: RateLimitHeaders;
  action: string;
  maxRequests: number;
  windowSeconds: number;
}

export type IpRateLimitResult =
  | { allowed: true; status: 200; clientIp: string }
  | { allowed: false; status: 429; clientIp: string }
  | { allowed: false; status: 503; clientIp: string; errorMessage: string };

type IpParamKey = 'p_ip' | 'p_ip_address' | 'p_ip_hash';
const IP_PARAM_FALLBACK_ORDER: readonly IpParamKey[] = ['p_ip', 'p_ip_address', 'p_ip_hash'];

let cachedIpParamKey: IpParamKey | null = null;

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

function normalizeIpCandidate(raw: string): string {
  const firstHop = raw.split(',')[0]?.trim() ?? '';
  if (!firstHop) return '';
  // Strip IPv6 brackets and optional :port on IPv4
  let cleaned = firstHop;
  if (cleaned.startsWith('[')) {
    const closeIdx = cleaned.indexOf(']');
    if (closeIdx > 1) {
      cleaned = cleaned.slice(1, closeIdx);
    }
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(cleaned)) {
    cleaned = cleaned.slice(0, cleaned.lastIndexOf(':'));
  }
  const safe = cleaned.replace(/[^0-9a-fA-F:.]/g, '').slice(0, 64);
  return safe;
}

/**
 * Extracts caller IP address from proxy headers (preferring Vercel's edge header).
 * Falls back to `0.0.0.0` so both TEXT and PostgreSQL INET parameters remain valid.
 */
export function extractClientIp(headers?: RateLimitHeaders): string {
  const candidates = [
    readHeaderValue(headers, 'x-vercel-forwarded-for'),
    readHeaderValue(headers, 'x-real-ip'),
    readHeaderValue(headers, 'cf-connecting-ip'),
    readHeaderValue(headers, 'x-forwarded-for'),
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const normalized = normalizeIpCandidate(raw);
    if (normalized) return normalized;
  }
  return '0.0.0.0';
}

function isRpcSignatureMismatchError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === 'PGRST202') return true;
  const msg = typeof err.message === 'string' ? err.message : '';
  return /could not find the function/i.test(msg);
}

function buildIpRpcPayload(
  paramKey: IpParamKey,
  clientIp: string,
  params: Pick<IpRateLimitParams, 'action' | 'maxRequests' | 'windowSeconds'>
): Record<string, unknown> {
  const ipValue =
    paramKey === 'p_ip_hash'
      ? crypto.createHash('sha256').update(clientIp).digest('hex')
      : clientIp;
  return {
    [paramKey]: ipValue,
    p_action: params.action,
    p_max_requests: params.maxRequests,
    p_window_seconds: params.windowSeconds,
  };
}

/**
 * Enforces fail-closed IP-level throttling via `public.check_ip_rate_limit`
 * using the service-role client before expensive auth/DB/decode work.
 */
export async function enforceIpRateLimit(
  adminClient: SupabaseClient,
  params: IpRateLimitParams
): Promise<IpRateLimitResult> {
  const clientIp = extractClientIp(params.headers);
  const candidateKeys: IpParamKey[] = cachedIpParamKey
    ? [cachedIpParamKey, ...IP_PARAM_FALLBACK_ORDER.filter((k) => k !== cachedIpParamKey)]
    : [...IP_PARAM_FALLBACK_ORDER];

  let lastErrorMessage = 'IP rate limit check failed';

  for (const key of candidateKeys) {
    const { data, error } = await adminClient.rpc(
      'check_ip_rate_limit',
      buildIpRpcPayload(key, clientIp, params)
    );

    if (!error) {
      cachedIpParamKey = key;
      if (data === true) {
        return { allowed: true, status: 200, clientIp };
      }
      return { allowed: false, status: 429, clientIp };
    }

    lastErrorMessage = error.message || lastErrorMessage;
    if (!isRpcSignatureMismatchError(error as { code?: string; message?: string })) {
      return { allowed: false, status: 503, clientIp, errorMessage: lastErrorMessage };
    }
  }

  return { allowed: false, status: 503, clientIp, errorMessage: lastErrorMessage };
}

export function resetIpRateLimitParamCacheForTests(): void {
  cachedIpParamKey = null;
}
