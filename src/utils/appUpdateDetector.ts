export const UPDATE_INITIAL_DELAY_MS = 2_000;
export const UPDATE_EVENT_THROTTLE_MS = 10_000;
export const UPDATE_POLL_INTERVAL_MS = 30_000;
export const UPDATE_DISMISS_DURATION_MS = 5 * 60 * 1_000;

export interface AssetDocumentLike {
  querySelectorAll(selector: string): Iterable<{ getAttribute(name: string): string | null }>;
}

/**
 * Returns true when an asset URL points to a production hashed bundle asset
 * (e.g. `/assets/index-abc123.js` or `/assets/index-abc123.css`).
 */
export function isProductionHashedAssetUrl(url: string | null | undefined): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  return /(?:^|\/)assets\/[^"'?\s]+\.(?:js|mjs|css)(?:$|\?)/i.test(trimmed);
}

/**
 * Normalizes an asset URL (stripping origin when same-origin style relative/absolute URLs
 * are compared, preserving pathname + search) and returns sorted unique production URLs.
 */
export function normalizeAssetUrls(urls: readonly (string | null | undefined)[]): string[] {
  const unique = new Set<string>();
  for (const raw of urls) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (!isProductionHashedAssetUrl(trimmed)) continue;
    try {
      const parsed = new URL(trimmed, 'https://karsilas.local');
      unique.add(`${parsed.pathname}${parsed.search}`);
    } catch {
      unique.add(trimmed);
    }
  }
  return Array.from(unique).sort();
}

/**
 * Extracts all production `<script type="module" src="...">` and
 * `<link rel="stylesheet" href="...">` URLs from a DOM Document (live `document`
 * or `DOMParser().parseFromString(html, 'text/html')`).
 */
export function extractProductionAssetUrlsFromDocument(doc: AssetDocumentLike): string[] {
  const collected: string[] = [];

  for (const el of doc.querySelectorAll('script[type="module"][src]')) {
    const src = el.getAttribute('src');
    if (src) collected.push(src);
  }

  for (const el of doc.querySelectorAll('link[rel="stylesheet"][href]')) {
    const href = el.getAttribute('href');
    if (href) collected.push(href);
  }

  return normalizeAssetUrls(collected);
}

/**
 * Builds a stable string fingerprint from normalized asset URLs.
 */
export function buildAssetFingerprint(assetUrls: readonly string[]): string {
  return normalizeAssetUrls(assetUrls).join('|');
}

/**
 * Returns true when both running and fetched production asset lists are non-empty
 * and their fingerprints differ (indicating a newly deployed Vercel build).
 */
export function hasAssetFingerprintChanged(
  runningAssetUrls: readonly string[],
  fetchedAssetUrls: readonly string[]
): boolean {
  const runningFingerprint = buildAssetFingerprint(runningAssetUrls);
  const fetchedFingerprint = buildAssetFingerprint(fetchedAssetUrls);
  if (!runningFingerprint || !fetchedFingerprint) return false;
  return runningFingerprint !== fetchedFingerprint;
}

/**
 * Enforces a minimum cooldown window between event-driven update checks.
 */
export function shouldThrottleCheck(
  lastCheckedAtMs: number,
  nowMs: number,
  minIntervalMs = UPDATE_EVENT_THROTTLE_MS
): boolean {
  if (lastCheckedAtMs <= 0) return false;
  return nowMs - lastCheckedAtMs < minIntervalMs;
}

/**
 * Returns true if the banner is currently within its temporary 5-minute dismiss window.
 */
export function isBannerDismissed(dismissedUntilMs: number | null, nowMs: number): boolean {
  if (dismissedUntilMs === null) return false;
  return nowMs < dismissedUntilMs;
}
