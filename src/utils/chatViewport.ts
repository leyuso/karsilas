import { sanitizeDisplayUnicode } from './contentSafety';

/**
 * Pure Chat Room layout & profile display-name helpers.
 *
 * - Computes mobile `visualViewport` geometry (`top`, `height`, `isKeyboardOpen`)
 *   so iOS Safari & standalone PWAs pin the active Chat Room strictly inside
 *   the visible area above the software keyboard without shifting the header
 *   or composer bar.
 * - Resolves peer display names consistently across Radar cards, Sohbetler list,
 *   and active Chat Room headers without falling back to "Karşılaşma".
 */

export interface ChatViewportMetricsInput {
  innerWidth: number;
  innerHeight: number;
  visualViewportHeight: number | null;
  visualViewportOffsetTop: number | null;
  baselineHeight: number;
}

export interface ChatViewportLayoutState {
  /** True on mobile viewports (< 640px) where the active chat occupies the full fixed viewport */
  isMobileFixed: boolean;
  /** Exact visualViewport.offsetTop clamped to >= 0 (px) */
  topPx: number;
  /** Exact visualViewport.height (px), or null when visualViewport is unavailable (fallback: 100dvh) */
  heightPx: number | null;
  /** True when the on-screen keyboard shrinks the visual viewport significantly */
  isKeyboardOpen: boolean;
}

export const MOBILE_CHAT_BREAKPOINT_PX = 640;
export const KEYBOARD_OPEN_HEIGHT_DELTA_PX = 110;
const MIN_VALID_VIEWPORT_HEIGHT_PX = 200;

export function computeChatViewportState(
  input: ChatViewportMetricsInput
): ChatViewportLayoutState {
  if (input.innerWidth >= MOBILE_CHAT_BREAKPOINT_PX) {
    return {
      isMobileFixed: false,
      topPx: 0,
      heightPx: null,
      isKeyboardOpen: false,
    };
  }

  const rawVvHeight = input.visualViewportHeight;
  if (
    typeof rawVvHeight !== 'number' ||
    !Number.isFinite(rawVvHeight) ||
    rawVvHeight < MIN_VALID_VIEWPORT_HEIGHT_PX
  ) {
    return {
      isMobileFixed: true,
      topPx: 0,
      heightPx: null,
      isKeyboardOpen: false,
    };
  }

  const heightPx = Math.round(rawVvHeight);
  const rawOffsetTop = input.visualViewportOffsetTop;
  const topPx =
    typeof rawOffsetTop === 'number' && Number.isFinite(rawOffsetTop)
      ? Math.max(0, Math.round(rawOffsetTop))
      : 0;

  const effectiveBaseline = Math.max(
    Number.isFinite(input.baselineHeight) ? input.baselineHeight : 0,
    Number.isFinite(input.innerHeight) ? input.innerHeight : 0,
    heightPx
  );
  const isKeyboardOpen = effectiveBaseline - heightPx > KEYBOARD_OPEN_HEIGHT_DELTA_PX;

  return {
    isMobileFixed: true,
    topPx,
    heightPx,
    isKeyboardOpen,
  };
}

const GENERIC_PLACEHOLDER_NAMES = new Set(['karşılaşma', 'karsilasma', 'kullanıcı', 'kullanici']);

function cleanRealName(raw?: string | null): string {
  const trimmed = typeof raw === 'string' ? sanitizeDisplayUnicode(raw).trim() : '';
  if (!trimmed) return '';
  if (GENERIC_PLACEHOLDER_NAMES.has(trimmed.toLocaleLowerCase('tr-TR'))) {
    return '';
  }
  return trimmed;
}

export interface ProfileNameFields {
  nickname?: string | null;
  display_name?: string | null;
  full_name?: string | null;
  first_name?: string | null;
  firstName?: string | null;
}

/**
 * Resolves a peer's real profile name using the exact same priority order as Radar cards
 * (`nickname`, `display_name`, `full_name`, `first_name`), never emitting "Karşılaşma".
 */
export function resolveProfileDisplayName(
  profile?: ProfileNameFields | null,
  fallback = 'Kullanıcı'
): string {
  if (!profile) return fallback;
  return (
    cleanRealName(profile.nickname) ||
    cleanRealName(profile.display_name) ||
    cleanRealName(profile.full_name) ||
    cleanRealName(profile.first_name) ||
    cleanRealName(profile.firstName) ||
    fallback
  );
}

/**
 * Resolves the name displayed in the Sohbetler list and open Chat Room header,
 * cross-checking the active Radar profile when a match record only carries a placeholder.
 */
export function resolveMatchPeerDisplayName(
  matchDisplayName?: string | null,
  peerProfile?: ProfileNameFields | null,
  fallback = 'Kullanıcı'
): string {
  return (
    cleanRealName(matchDisplayName) ||
    resolveProfileDisplayName(peerProfile, '') ||
    fallback
  );
}

/**
 * Parses `get_public_profiles` RPC responses safely regardless of whether PostgREST
 * returns a JSON array, JSON string, or wrapped rows, and resolves each row's user ID
 * from `id` or `user_id`.
 */
export function parsePublicProfilesRpcRows<T extends { id?: string | null; user_id?: string | null }>(
  raw: unknown
): Array<T & { id: string }> {
  let list: unknown[] = [];

  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw.trim());
      if (Array.isArray(parsed)) {
        list = parsed;
      } else if (parsed && typeof parsed === 'object') {
        list = [parsed];
      }
    } catch {
      return [];
    }
  } else if (raw && typeof raw === 'object') {
    list = [raw];
  }

  const normalized: Array<T & { id: string }> = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    const unwrapped =
      candidate.get_public_profiles && typeof candidate.get_public_profiles === 'object'
        ? (candidate.get_public_profiles as Record<string, unknown>)
        : candidate;
    const resolvedId = String(unwrapped.id ?? unwrapped.user_id ?? '').trim();
    if (!resolvedId) continue;
    normalized.push({ ...(unwrapped as T), id: resolvedId });
  }

  return normalized;
}
