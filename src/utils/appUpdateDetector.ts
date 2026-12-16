export const UPDATE_INITIAL_DELAY_MS = 5_000;
export const UPDATE_FOREGROUND_THROTTLE_MS = 30_000;
export const UPDATE_POLL_INTERVAL_MS = 180_000;
export const UPDATE_DISMISS_DURATION_MS = 10 * 60 * 1_000;

const MODULE_SCRIPT_TYPE_FIRST_REGEX =
  /<script[^>]+type=["']module["'][^>]+src=["']([^"']+)["']/i;
const MODULE_SCRIPT_SRC_FIRST_REGEX =
  /<script[^>]+src=["']([^"']+)["'][^>]+type=["']module["']/i;

/**
 * Returns true only when the running script src points to a production hashed
 * bundle asset (e.g. `/assets/index-abc123.js`), preventing false update prompts
 * in local Vite dev mode (`/src/main.tsx`).
 */
export function isProductionHashedModuleScript(src: string | null | undefined): boolean {
  if (typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  return /(?:^|\/)assets\/[^"'?\s]+\.js(?:$|\?)/i.test(trimmed);
}

/**
 * Extracts the main `<script type="module" src="...">` URL from fetched HTML text.
 */
export function extractModuleScriptSrc(html: string): string | null {
  if (typeof html !== 'string' || !html) return null;
  const primaryMatch = html.match(MODULE_SCRIPT_TYPE_FIRST_REGEX);
  if (primaryMatch?.[1]) {
    const src = primaryMatch[1].trim();
    return src || null;
  }
  const fallbackMatch = html.match(MODULE_SCRIPT_SRC_FIRST_REGEX);
  if (fallbackMatch?.[1]) {
    const src = fallbackMatch[1].trim();
    return src || null;
  }
  return null;
}

/**
 * Returns true when a non-empty deployed script URL differs from the currently
 * loaded production module script URL.
 */
export function hasBuildScriptChanged(
  currentScriptSrc: string | null | undefined,
  fetchedScriptSrc: string | null | undefined
): boolean {
  const current = typeof currentScriptSrc === 'string' ? currentScriptSrc.trim() : '';
  const fetched = typeof fetchedScriptSrc === 'string' ? fetchedScriptSrc.trim() : '';
  if (!current || !fetched) return false;
  return current !== fetched;
}

/**
 * Enforces a minimum cooldown window between foreground/focus update checks.
 */
export function shouldThrottleCheck(
  lastCheckedAtMs: number,
  nowMs: number,
  minIntervalMs = UPDATE_FOREGROUND_THROTTLE_MS
): boolean {
  if (lastCheckedAtMs <= 0) return false;
  return nowMs - lastCheckedAtMs < minIntervalMs;
}

/**
 * Returns true if the banner is currently within its temporary dismiss window.
 */
export function isBannerDismissed(dismissedUntilMs: number | null, nowMs: number): boolean {
  if (dismissedUntilMs === null) return false;
  return nowMs < dismissedUntilMs;
}
