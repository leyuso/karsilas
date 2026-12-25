/**
 * Shared Web Push subscription endpoint allowlist validator.
 * Kept outside `api/` so Vercel never deploys it as a public serverless route.
 */
export const ALLOWED_PUSH_ENDPOINT_REGEX =
  /^https:\/\/((fcm|android)\.googleapis\.com|([a-z0-9-]+\.)?push\.services\.mozilla\.com|([a-z0-9-]+\.)?push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com|([a-z0-9-]+\.)?push\.samsungosp\.com|([a-z0-9-]+\.)?push\.opera\.com)\//i;

export function isAllowedPushEndpoint(rawEndpoint: unknown): boolean {
  if (typeof rawEndpoint !== 'string') return false;
  const endpoint = rawEndpoint.trim();
  if (!endpoint || endpoint.length > 1024) return false;
  if (!ALLOWED_PUSH_ENDPOINT_REGEX.test(endpoint)) return false;

  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}
