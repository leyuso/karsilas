import {
  sanitizeInstantCaption,
  sanitizeInstantLocationLabel,
} from '../services/radarInstantService';
import type { Gender } from '../types/radar';
import type { RadarInstant, RadarInstantScope } from '../types/radarInstant';

export interface InstantScopeOption {
  id: RadarInstantScope;
  shortLabel: string;
  fullLabel: string;
  description: string;
}

export const RADAR_INSTANT_SCOPE_OPTIONS: readonly InstantScopeOption[] = [
  {
    id: 'near_500m',
    shortLabel: '500m',
    fullLabel: 'Çok Yakınında (500m)',
    description: 'Sadece yakın çevrendeki kişiler görür',
  },
  {
    id: 'near_5km',
    shortLabel: '5km',
    fullLabel: 'Yakın Çevrende (5km)',
    description: 'Semtindeki ve çevrendeki kişiler görür',
  },
  {
    id: 'turkey',
    shortLabel: 'Türkiye',
    fullLabel: 'Türkiye Geneli',
    description: 'Türkiye genelindeki kullanıcılar görür',
  },
] as const;

export const INSTANT_DAILY_QUOTA_LIMIT = 5;

export function getInstantScopeShortLabel(scope: RadarInstantScope): string {
  const found = RADAR_INSTANT_SCOPE_OPTIONS.find((item) => item.id === scope);
  return found?.shortLabel ?? 'Türkiye';
}

/**
 * Formats remaining lifetime of a Radar Instant in concise Turkish.
 * Examples: "18 sa", "42 dk", "< 1 dk", "Süresi doldu".
 */
export function formatInstantRemainingTime(
  expiresAt: string,
  nowMs: number = Date.now(),
  variant: 'compact' | 'verbose' = 'compact'
): string {
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresMs)) {
    return variant === 'verbose' ? 'Aktif' : '24 sa';
  }
  const diffMs = expiresMs - nowMs;
  if (diffMs <= 0) {
    return 'Süresi doldu';
  }

  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) {
    return variant === 'verbose' ? '1 dk’dan az kaldı' : '< 1 dk';
  }
  if (totalMinutes < 60) {
    return variant === 'verbose' ? `${totalMinutes} dk kaldı` : `${totalMinutes} dk`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const remMins = totalMinutes % 60;
  if (variant === 'verbose') {
    return remMins > 0 && hours < 6 ? `${hours} sa ${remMins} dk kaldı` : `${hours} sa kaldı`;
  }
  return `${hours} sa`;
}

/**
 * Formats a past ISO timestamp into concise natural Turkish relative time
 * (e.g. "Az önce", "2 dk önce", "3 sa önce", "1 gün önce").
 */
export function formatInstantRelativeTime(
  isoTimestamp?: string | null,
  nowMs: number = Date.now()
): string {
  if (!isoTimestamp) return '';
  const tsMs = Date.parse(isoTimestamp);
  if (!Number.isFinite(tsMs)) return '';

  const diffSec = Math.max(0, Math.floor((nowMs - tsMs) / 1000));
  if (diffSec < 60) {
    return 'Az önce';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin} dk önce`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    return `${diffHours} sa önce`;
  }
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} gün önce`;
}


/**
 * Formats rounded server-provided distance without ever revealing exact precision or coordinates.
 */
export function formatInstantRoundedDistance(distanceMeters?: number | null): string | null {
  if (typeof distanceMeters !== 'number' || !Number.isFinite(distanceMeters) || distanceMeters < 0) {
    return null;
  }
  if (distanceMeters < 50) {
    return '~50 m';
  }
  if (distanceMeters < 1000) {
    const rounded = Math.max(50, Math.round(distanceMeters / 50) * 50);
    return `~${rounded} m`;
  }
  const km = Math.round((distanceMeters / 1000) * 10) / 10;
  return `${km.toFixed(1)} km`;
}

/**
 * Produces a safe human-readable location & rounded distance line for an Instant.
 * Strictly strips raw latitude/longitude strings.
 */
export function formatInstantLocationMeta(
  instant: Pick<RadarInstant, 'locationLabel' | 'distanceMeters' | 'scope'>
): string | null {
  const safeLabel = sanitizeInstantLocationLabel(instant.locationLabel);
  const roundedDist =
    instant.scope === 'turkey' ? null : formatInstantRoundedDistance(instant.distanceMeters);

  if (safeLabel && roundedDist) {
    return `${safeLabel} · ${roundedDist}`;
  }
  return safeLabel ?? roundedDist ?? null;
}

export function isOptimisticInstantId(id: string): boolean {
  return id.startsWith('optimistic_');
}

export function isInstantViewedByMe(
  instant: Pick<RadarInstant, 'id' | 'hasViewed' | 'isMine'>,
  locallyViewedIds: ReadonlySet<string>
): boolean {
  return Boolean(instant.isMine || instant.hasViewed || locallyViewedIds.has(instant.id));
}

/**
 * Filters out instants from blocked users (`user_blocks` session state) and expired instants,
 * then orders them naturally: own instants first, then unviewed instants, then viewed instants
 * (preserving backend recency order within each tier).
 */
export function filterAndOrderRadarInstants(
  instants: readonly RadarInstant[],
  blockedUserIds: readonly string[],
  locallyViewedIds: ReadonlySet<string> = new Set(),
  nowMs: number = Date.now()
): RadarInstant[] {
  const blockedSet = new Set(
    blockedUserIds.map((id) => id.trim().toLowerCase()).filter(Boolean)
  );

  const visible = instants.filter((item) => {
    const normalizedAuthorId = item.userId.trim().toLowerCase();
    if (blockedSet.has(normalizedAuthorId)) {
      return false;
    }
    if (isOptimisticInstantId(item.id)) {
      return true;
    }
    const expiresMs = Date.parse(item.expiresAt);
    if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
      return false;
    }
    return true;
  });

  const own: RadarInstant[] = [];
  const unviewed: RadarInstant[] = [];
  const viewed: RadarInstant[] = [];

  for (const item of visible) {
    if (item.isMine) {
      own.push(item);
    } else if (!isInstantViewedByMe(item, locallyViewedIds)) {
      unviewed.push(item);
    } else {
      viewed.push(item);
    }
  }

  return [...own, ...unviewed, ...viewed];
}

export interface BuildOptimisticInstantParams {
  tempId: string;
  userId: string;
  authorName: string;
  authorAge?: number;
  authorGender?: Gender;
  authorAvatarUrl?: string | null;
  authorAvatarId?: string | null;
  imageUrl: string;
  caption?: string | null;
  scope: RadarInstantScope;
  locationLabel?: string | null;
  isLiveCapture: boolean;
  nowMs?: number;
}

export function buildOptimisticRadarInstant(params: BuildOptimisticInstantParams): RadarInstant {
  const nowMs = params.nowMs ?? Date.now();
  const createdAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();

  return {
    id: params.tempId,
    userId: params.userId,
    imageUrl: params.imageUrl,
    caption: sanitizeInstantCaption(params.caption),
    scope: params.scope,
    locationLabel: sanitizeInstantLocationLabel(params.locationLabel),
    isLiveCapture: params.isLiveCapture,
    createdAt,
    expiresAt,
    viewCount: 0,
    reactionCount: 0,
    hasViewed: true,
    hasReacted: false,
    isMine: true,
    distanceMeters: null,
    authorName: params.authorName.trim() || 'Sen',
    authorAge: params.authorAge,
    authorGender: params.authorGender,
    authorAvatarUrl: params.authorAvatarUrl ?? null,
    authorAvatarId: params.authorAvatarId ?? null,
    city: null,
    district: null,
    neighborhood: null,
  };
}

export function replaceOptimisticInstant(
  list: readonly RadarInstant[],
  tempId: string,
  confirmed: RadarInstant
): RadarInstant[] {
  const withoutDuplicates = list.filter((item) => item.id !== confirmed.id);
  const idx = withoutDuplicates.findIndex((item) => item.id === tempId);
  if (idx === -1) {
    return [confirmed, ...withoutDuplicates];
  }
  const next = [...withoutDuplicates];
  next[idx] = confirmed;
  return next;
}

export function rollbackOptimisticInstant(
  list: readonly RadarInstant[],
  tempId: string
): RadarInstant[] {
  return list.filter((item) => item.id !== tempId);
}

/**
 * Extracts a concise first-name label for compact horizontal story cards.
 */
export function getInstantCardShortName(instant: Pick<RadarInstant, 'authorName' | 'isMine'>): string {
  if (instant.isMine) return 'Sen';
  const trimmed = instant.authorName.trim();
  if (!trimmed) return 'Kullanıcı';
  return trimmed.split(/\s+/)[0] || trimmed;
}

export interface OwnCircularInstantSummary {
  hasActive: boolean;
  firstIndex: number;
  count: number;
  isLiveCapture: boolean;
}

export interface CircularInstantAuthorEntry {
  userId: string;
  authorName: string;
  shortName: string;
  authorAvatarUrl: string | null;
  authorAvatarId: string | null;
  authorGender?: Gender;
  hasUnviewed: boolean;
  isLiveCapture: boolean;
  firstIndex: number;
  count: number;
}

/**
 * Groups ordered Radar Instants into Instagram-style circular story strip entries:
 * - Separate `own` summary (always rendered first on the left with the `+` badge)
 * - Deduplicated per-author circles for other users, opening on their first unviewed instant
 *   (or first instant if all viewed), ordered unviewed-first then viewed.
 */
export function buildCircularInstantStripEntries(
  instants: readonly RadarInstant[],
  locallyViewedIds: ReadonlySet<string> = new Set()
): {
  own: OwnCircularInstantSummary;
  others: CircularInstantAuthorEntry[];
} {
  const own: OwnCircularInstantSummary = {
    hasActive: false,
    firstIndex: -1,
    count: 0,
    isLiveCapture: false,
  };

  const otherMap = new Map<string, CircularInstantAuthorEntry>();

  instants.forEach((instant, index) => {
    if (instant.isMine) {
      if (!own.hasActive) {
        own.hasActive = true;
        own.firstIndex = index;
      }
      own.count += 1;
      if (instant.isLiveCapture) {
        own.isLiveCapture = true;
      }
      return;
    }

    const viewed = isInstantViewedByMe(instant, locallyViewedIds);
    const key = instant.userId.trim().toLowerCase() || instant.id;
    const existing = otherMap.get(key);

    if (!existing) {
      otherMap.set(key, {
        userId: instant.userId,
        authorName: instant.authorName,
        shortName: getInstantCardShortName(instant),
        authorAvatarUrl: instant.authorAvatarUrl,
        authorAvatarId: instant.authorAvatarId,
        authorGender: instant.authorGender,
        hasUnviewed: !viewed,
        isLiveCapture: instant.isLiveCapture,
        firstIndex: index,
        count: 1,
      });
      return;
    }

    existing.count += 1;
    if (!existing.authorAvatarUrl && instant.authorAvatarUrl) {
      existing.authorAvatarUrl = instant.authorAvatarUrl;
    }
    if (!existing.authorAvatarId && instant.authorAvatarId) {
      existing.authorAvatarId = instant.authorAvatarId;
    }
    if (instant.isLiveCapture) {
      existing.isLiveCapture = true;
    }
    if (!viewed && !existing.hasUnviewed) {
      existing.hasUnviewed = true;
      existing.firstIndex = index;
    }
  });

  const others = Array.from(otherMap.values()).sort((a, b) => {
    if (a.hasUnviewed !== b.hasUnviewed) {
      return a.hasUnviewed ? -1 : 1;
    }
    return a.firstIndex - b.firstIndex;
  });

  return { own, others };
}

export interface PublicProfileAvatarPatch {
  displayName?: string | null;
  avatarUrl?: string | null;
  avatarId?: string | null;
  age?: number | null;
  gender?: Gender | null;
  profession?: string | null;
  city?: string | null;
  district?: string | null;
}

/**
 * Enriches a RadarInstant with missing author profile photo / metadata resolved via
 * `get_public_profiles`, preserving any non-empty data already on the instant row.
 */
export function mergeInstantWithPublicProfile(
  instant: RadarInstant,
  patch?: PublicProfileAvatarPatch | null
): RadarInstant {
  if (!patch) return instant;

  const nextAvatarUrl = instant.authorAvatarUrl || patch.avatarUrl || null;
  const nextAvatarId = instant.authorAvatarId || patch.avatarId || null;
  const nextName =
    instant.authorName && instant.authorName !== 'Kullanıcı'
      ? instant.authorName
      : patch.displayName?.trim() || instant.authorName;

  if (
    nextAvatarUrl === instant.authorAvatarUrl &&
    nextAvatarId === instant.authorAvatarId &&
    nextName === instant.authorName &&
    (instant.authorAge !== undefined || patch.age == null) &&
    (instant.authorGender !== undefined || patch.gender == null)
  ) {
    return instant;
  }

  return {
    ...instant,
    authorName: nextName,
    authorAvatarUrl: nextAvatarUrl,
    authorAvatarId: nextAvatarId,
    authorAge: instant.authorAge ?? (typeof patch.age === 'number' ? patch.age : undefined),
    authorGender: instant.authorGender ?? (patch.gender ?? undefined),
    authorProfession: instant.authorProfession ?? (patch.profession ?? undefined),
    city: instant.city ?? patch.city ?? null,
    district: instant.district ?? patch.district ?? null,
  };
}

export interface InstantStripEmptyState {
  variant: 'own_only' | 'none';
  message: string;
  actionKind: 'create' | 'switch_scope';
  actionLabel: string;
  nextScope: RadarInstantScope | null;
}

/**
 * Computes concise, non-contradictory empty-state copy and action for the
 * circular Radar Instants strip when no other users have active instants in scope.
 */
export function resolveInstantStripEmptyState(
  ownHasActive: boolean,
  radarScope: RadarInstantScope,
  canSwitchScope: boolean = true
): InstantStripEmptyState {
  if (!ownHasActive) {
    return {
      variant: 'none',
      message: 'İlk anlığı sen paylaş',
      actionKind: 'create',
      actionLabel: '+ Ekle',
      nextScope: null,
    };
  }

  if (canSwitchScope && radarScope === 'near_500m') {
    return {
      variant: 'own_only',
      message: 'Bu kapsamda başka anlık yok',
      actionKind: 'switch_scope',
      actionLabel: '5km’ye bak',
      nextScope: 'near_5km',
    };
  }

  if (canSwitchScope && radarScope === 'near_5km') {
    return {
      variant: 'own_only',
      message: 'Bu kapsamda başka anlık yok',
      actionKind: 'switch_scope',
      actionLabel: 'Türkiye’ye bak',
      nextScope: 'turkey',
    };
  }

  return {
    variant: 'own_only',
    message: 'Bu kapsamda başka anlık yok',
    actionKind: 'create',
    actionLabel: '+ Ekle',
    nextScope: null,
  };
}

export const INSTANT_ICEBREAKER_CHIPS: readonly string[] = [
  '👋 Selam!',
  '☕ Kahveye ne dersin?',
  '🔥 Harika kare!',
  '✨ Tanışalım mı?',
] as const;

export interface IncomingPrioritySortable {
  has_incoming_request: boolean;
  active_match_id: string | null;
}

/**
 * Stably sorts own-Instant viewers/reactors so users who already sent an
 * incoming meetup request (and are not yet matched) always appear at the top.
 */
export function sortInstantActivityByPriority<T extends IncomingPrioritySortable>(
  items: readonly T[]
): T[] {
  const priority: T[] = [];
  const rest: T[] = [];

  for (const item of items) {
    if (item.has_incoming_request && !item.active_match_id) {
      priority.push(item);
    } else {
      rest.push(item);
    }
  }

  return [...priority, ...rest];
}

/**
 * Finds the best active Instant index in `instants` for a given Radar profile user ID,
 * preferring their first unviewed Instant (falling back to their first active Instant).
 * Returns -1 when the user has no active Instant in the loaded list.
 */
export function findActiveInstantIndexForUser(
  instants: readonly RadarInstant[],
  targetUserId: string | null | undefined,
  locallyViewedIds: ReadonlySet<string> = new Set()
): number {
  const normalizedTarget = (targetUserId ?? '').trim().toLowerCase();
  if (!normalizedTarget) return -1;

  let firstMatchIndex = -1;
  for (let i = 0; i < instants.length; i += 1) {
    const item = instants[i];
    if (item.isMine) continue;
    if (item.userId.trim().toLowerCase() !== normalizedTarget) continue;
    if (firstMatchIndex === -1) {
      firstMatchIndex = i;
    }
    if (!isInstantViewedByMe(item, locallyViewedIds)) {
      return i;
    }
  }
  return firstMatchIndex;
}

export const PWA_RESUME_STALE_REFRESH_MS = 60_000;

/**
 * Removes expired non-optimistic Instants whose `expiresAt <= nowMs`.
 * Preserves array reference when nothing expired to avoid redundant re-renders.
 */
export function pruneExpiredRadarInstants(
  instants: readonly RadarInstant[],
  nowMs: number = Date.now()
): RadarInstant[] {
  let expiredCount = 0;
  for (const item of instants) {
    if (isOptimisticInstantId(item.id)) continue;
    const expiresMs = Date.parse(item.expiresAt);
    if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
      expiredCount += 1;
    }
  }
  if (expiredCount === 0) {
    return instants as RadarInstant[];
  }
  return instants.filter((item) => {
    if (isOptimisticInstantId(item.id)) return true;
    const expiresMs = Date.parse(item.expiresAt);
    return !Number.isFinite(expiresMs) || expiresMs > nowMs;
  });
}

/**
 * Returns true if enough time (> 60s by default) has elapsed since the last fetch
 * to justify a silent background-resume refresh.
 */
export function shouldRefreshOnResume(
  lastFetchedAtMs: number,
  nowMs: number = Date.now(),
  staleThresholdMs: number = PWA_RESUME_STALE_REFRESH_MS
): boolean {
  if (!Number.isFinite(lastFetchedAtMs) || lastFetchedAtMs <= 0) {
    return true;
  }
  return nowMs - lastFetchedAtMs > staleThresholdMs;
}

export interface RadarInstantUserGroup {
  userKey: string;
  userId: string;
  isMine: boolean;
  authorName: string;
  shortName: string;
  authorAvatarUrl: string | null;
  authorAvatarId: string | null;
  authorGender?: Gender;
  /** Active Instants belonging to this user, sorted chronologically (`created_at ASC`). */
  instants: RadarInstant[];
  /** Latest `created_at` timestamp (ms) among this user's active Instants. */
  latestCreatedAtMs: number;
  /** True if at least one of this user's active Instants is unviewed (always false for own). */
  hasUnviewed: boolean;
  /** Index within `instants` of the first unviewed Instant, or `0` if all are already viewed. */
  firstUnviewedIndex: number;
  isLiveCapture: boolean;
}

function parseInstantTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Groups active, non-blocked Radar Instants into one Instagram-style story group per `user_id`.
 *
 * Ordering rules:
 * - Inside each user group, Instants are sorted chronologically (`created_at ASC`).
 * - `hasUnviewed` is true if *at least one* active Instant for that user has `hasViewed === false`
 *   (and is not in `locallyViewedIds`).
 * - `firstUnviewedIndex` points to the first unviewed Instant in `group.instants`, or `0` if all viewed.
 * - Across users (when `frozenUserOrder` is NOT active):
 *   1. Current user's own group first,
 *   2. Users with any unviewed Instant (`latestCreatedAtMs DESC`),
 *   3. Users whose Instants are all viewed at the very end (`latestCreatedAtMs DESC`).
 * - When `frozenUserOrder` IS provided (while the Instant Viewer is open), preserves the exact
 *   user order so marking an Instant viewed turns its ring muted without mid-swipe jumping.
 */
export function groupRadarInstantsByUser(
  instants: readonly RadarInstant[],
  blockedUserIds: readonly string[] = [],
  locallyViewedIds: ReadonlySet<string> = new Set(),
  nowMs: number = Date.now(),
  frozenUserOrder?: readonly string[] | null
): RadarInstantUserGroup[] {
  const blockedSet = new Set(
    blockedUserIds.map((id) => id.trim().toLowerCase()).filter(Boolean)
  );

  const buckets = new Map<string, { items: RadarInstant[]; isMine: boolean }>();

  for (const item of instants) {
    const normalizedAuthorId = item.userId.trim().toLowerCase();
    if (!item.isMine && normalizedAuthorId && blockedSet.has(normalizedAuthorId)) {
      continue;
    }
    if (!isOptimisticInstantId(item.id)) {
      const expiresMs = Date.parse(item.expiresAt);
      if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
        continue;
      }
    }

    const userKey = item.isMine
      ? `self:${normalizedAuthorId || 'me'}`
      : normalizedAuthorId || `instant:${item.id}`;
    const bucket = buckets.get(userKey);
    if (!bucket) {
      buckets.set(userKey, { items: [item], isMine: item.isMine });
    } else {
      bucket.items.push(item);
      if (item.isMine) bucket.isMine = true;
    }
  }

  const groups: RadarInstantUserGroup[] = [];

  for (const [userKey, bucket] of buckets.entries()) {
    // Chronological order within each user's story reel (`created_at ASC`)
    const sortedItems = [...bucket.items].sort((a, b) => {
      const diff = parseInstantTimestampMs(a.createdAt) - parseInstantTimestampMs(b.createdAt);
      if (diff !== 0) return diff;
      return a.id.localeCompare(b.id);
    });

    const firstItem = sortedItems[0];
    let latestCreatedAtMs = 0;
    let authorAvatarUrl: string | null = null;
    let authorAvatarId: string | null = null;
    let authorGender: Gender | undefined = firstItem.authorGender;
    let authorName = firstItem.authorName;
    let isLiveCapture = false;
    let firstUnviewedIndex = -1;

    sortedItems.forEach((item, idx) => {
      const createdMs = parseInstantTimestampMs(item.createdAt);
      if (createdMs > latestCreatedAtMs) {
        latestCreatedAtMs = createdMs;
      }
      if (!authorAvatarUrl && item.authorAvatarUrl) {
        authorAvatarUrl = item.authorAvatarUrl;
      }
      if (!authorAvatarId && item.authorAvatarId) {
        authorAvatarId = item.authorAvatarId;
      }
      if (!authorGender && item.authorGender) {
        authorGender = item.authorGender;
      }
      if ((!authorName || authorName === 'Kullanıcı') && item.authorName) {
        authorName = item.authorName;
      }
      if (item.isLiveCapture) {
        isLiveCapture = true;
      }
      if (!bucket.isMine && firstUnviewedIndex === -1 && !isInstantViewedByMe(item, locallyViewedIds)) {
        firstUnviewedIndex = idx;
      }
    });

    const hasUnviewed = !bucket.isMine && firstUnviewedIndex !== -1;

    groups.push({
      userKey,
      userId: firstItem.userId,
      isMine: bucket.isMine,
      authorName: bucket.isMine ? authorName || 'Sen' : authorName || 'Kullanıcı',
      shortName: getInstantCardShortName({ authorName, isMine: bucket.isMine }),
      authorAvatarUrl,
      authorAvatarId,
      authorGender,
      instants: sortedItems,
      latestCreatedAtMs,
      hasUnviewed,
      firstUnviewedIndex: hasUnviewed ? firstUnviewedIndex : 0,
      isLiveCapture,
    });
  }

  const compareInstagramOrder = (a: RadarInstantUserGroup, b: RadarInstantUserGroup): number => {
    if (a.isMine !== b.isMine) {
      return a.isMine ? -1 : 1;
    }
    if (a.hasUnviewed !== b.hasUnviewed) {
      return a.hasUnviewed ? -1 : 1;
    }
    if (b.latestCreatedAtMs !== a.latestCreatedAtMs) {
      return b.latestCreatedAtMs - a.latestCreatedAtMs;
    }
    return a.userKey.localeCompare(b.userKey);
  };

  if (frozenUserOrder && frozenUserOrder.length > 0) {
    const orderIndex = new Map<string, number>();
    frozenUserOrder.forEach((key, idx) => {
      orderIndex.set(key, idx);
    });

    return groups.sort((a, b) => {
      const ia = orderIndex.get(a.userKey);
      const ib = orderIndex.get(b.userKey);
      if (ia !== undefined && ib !== undefined) {
        return ia - ib;
      }
      if (ia !== undefined) return -1;
      if (ib !== undefined) return 1;
      return compareInstagramOrder(a, b);
    });
  }

  return groups.sort(compareInstagramOrder);
}

/**
 * Finds the active story group for a given Radar profile user ID (excluding own group).
 */
export function findStoryGroupForUser(
  groups: readonly RadarInstantUserGroup[],
  targetUserId: string | null | undefined
): RadarInstantUserGroup | null {
  const normalizedTarget = (targetUserId ?? '').trim().toLowerCase();
  if (!normalizedTarget) return null;
  return (
    groups.find(
      (group) => !group.isMine && group.userId.trim().toLowerCase() === normalizedTarget
    ) ?? null
  );
}



