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
