import type {
  BlindZone,
  CurrentUserProfile,
  DiscoveryCardProfile,
  DistanceBand,
  IntentFilter,
  MatchThread,
  NearbyProfileRecord,
  RadarScope,
} from '../types/radar';
import { calculateBehavioralRisk } from './trustSafetyService';
import {
  DISTANCE_BAND_RANK,
  getDistanceBandLabel,
  normalizeDistanceBand,
} from './radarDiscoveryService';

export const VISIBILITY_PERSIST_STORAGE_KEY = 'karsilas_visibility_active_v1';
export const VISIBILITY_UNTIL_STORAGE_KEY = 'karsilas_visibility_until_v1';

/** Strictly 10-minute ephemeral lifetime for every matched conversation */
export const MATCH_TTL_MS = 10 * 60 * 1000;

export function formatDisplayName(nickname: string, _legacyInitial?: string): string {
  return nickname.trim() || 'Misafir';
}

export function loadPersistedVisibility(defaultValue = false): boolean {
  try {
    if (typeof window === 'undefined') return defaultValue;
    window.localStorage.removeItem(VISIBILITY_UNTIL_STORAGE_KEY);
    const raw = window.localStorage.getItem(VISIBILITY_PERSIST_STORAGE_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return defaultValue;
  } catch {
    return defaultValue;
  }
}

export function savePersistedVisibility(visible: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(VISIBILITY_PERSIST_STORAGE_KEY, visible ? '1' : '0');
      window.localStorage.removeItem(VISIBILITY_UNTIL_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getActiveTriggeredBlindZone(blindZones: BlindZone[]): BlindZone | null {
  return blindZones.find((zone) => zone.enabled && zone.simulatedInside) ?? null;
}

export interface VisibilityActivationCheck {
  allowed: boolean;
  reason?: 'blind_zone' | 'mock_gps';
  activeBlindZoneLabel?: string;
}

export function canActivateVisibility(
  _user: CurrentUserProfile,
  blindZones: BlindZone[],
  options: { mockGpsDetected?: boolean } = {}
): VisibilityActivationCheck {
  if (options.mockGpsDetected) {
    return { allowed: false, reason: 'mock_gps' };
  }
  const triggered = getActiveTriggeredBlindZone(blindZones);
  if (triggered) {
    return {
      allowed: false,
      reason: 'blind_zone',
      activeBlindZoneLabel: triggered.label,
    };
  }
  return { allowed: true };
}

export interface DiscoveryQueueInput {
  user: CurrentUserProfile;
  isVisible: boolean;
  blindZones: BlindZone[];
  distanceBand?: DistanceBand;
  radarScope?: RadarScope;
  intentFilter: IntentFilter;
  mockGpsDetected?: boolean;
  passedIds: string[];
  wavedIds: string[];
  matchedProfileIds: string[];
  blockedIds: string[];
  mutedIds?: string[];
}

function cleanCardLocationValue(raw?: string | null): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return '';
  const lower = trimmed.toLocaleLowerCase('tr-TR');
  if (
    lower === 'türkiye' ||
    lower === 'turkiye' ||
    lower === 'turkey' ||
    lower === 'yakın çevre' ||
    lower === 'yakin cevre' ||
    lower === 'null' ||
    lower === 'undefined' ||
    lower.includes('nan') ||
    lower === '0 m'
  ) {
    return '';
  }
  return trimmed;
}

export function toDiscoveryCard(
  profile: NearbyProfileRecord,
  scope?: RadarScope
): DiscoveryCardProfile {
  const band = normalizeDistanceBand(profile.distanceBand ?? profile.serverDistanceMeters);
  const bandLabel = getDistanceBandLabel(band);
  const cleanCity = cleanCardLocationValue(profile.city);
  const cleanDistrict = cleanCardLocationValue(profile.district);
  const cleanNeighborhood = cleanCardLocationValue(profile.neighborhood);
  const cleanArea = cleanCardLocationValue(profile.areaLabel);
  const cleanFormatted = cleanCardLocationValue(profile.formattedDistanceLabel);

  let resolvedDistanceLabel: string;
  if (scope === 'turkey') {
    resolvedDistanceLabel = cleanCity || '';
  } else if (scope === 'near_5km') {
    resolvedDistanceLabel = cleanDistrict || cleanCity || '';
  } else if (scope === 'near_500m') {
    resolvedDistanceLabel = cleanNeighborhood || cleanDistrict || cleanCity || '';
  } else {
    resolvedDistanceLabel =
      cleanFormatted || cleanCity || cleanDistrict || cleanArea || (profile.isOnline === false ? '' : bandLabel);
  }

  const resolvedProfession =
    (profile.profession ?? profile.occupation ?? '').trim() || undefined;
  const resolvedPhotos = Array.isArray(profile.photos)
    ? profile.photos.filter(
        (photo) => Boolean(photo && typeof photo.src === 'string' && photo.src.trim().length > 0)
      )
    : [];

  return {
    id: profile.id,
    displayName: (profile.firstName ?? '').trim() || 'Kullanıcı',
    age: profile.age,
    gender: profile.gender,
    profession: resolvedProfession,
    occupation: resolvedProfession,
    avatarId: profile.avatarId ?? null,
    photos: resolvedPhotos,
    intent: profile.intent,
    hasExplicitCategory: profile.hasExplicitCategory,
    liveNote: profile.liveNote ?? '',
    city: cleanCity || null,
    district: cleanDistrict || null,
    neighborhood: cleanNeighborhood || null,
    areaLabel: cleanNeighborhood || cleanDistrict || cleanCity || cleanArea || '',
    distanceBand: band,
    distanceMeters: profile.distanceMeters ?? null,
    formattedDistanceLabel: resolvedDistanceLabel,
    distanceBandLabel: resolvedDistanceLabel,
    distanceLabel: resolvedDistanceLabel,
    isOnline: profile.isOnline,
    lastSeenAt: profile.lastSeenAt ?? null,
    hasChattedBefore: Boolean(profile.hasChattedBefore),
    previousChatNotice: profile.previousChatNotice ?? null,
    sessionExpiresAt: profile.sessionExpiresAt,
    status: profile.status,
  };
}

export function getDiscoveryQueue(
  profiles: NearbyProfileRecord[],
  input: DiscoveryQueueInput
): DiscoveryCardProfile[] {
  const isTurkeyScope = input.radarScope === 'turkey';
  if (!input.isVisible) {
    return [];
  }
  if (input.mockGpsDetected) {
    return [];
  }
  if (!isTurkeyScope && getActiveTriggeredBlindZone(input.blindZones)) {
    return [];
  }

  const maxRank = DISTANCE_BAND_RANK[normalizeDistanceBand(input.distanceBand ?? 'area')];
  const excludedIds = new Set([
    ...input.passedIds,
    ...input.wavedIds,
    ...input.matchedProfileIds,
    ...input.blockedIds,
    ...(input.mutedIds ?? []),
  ]);

  const filtered = profiles.filter((profile) => {
    if (profile.status !== 'active') return false;
    if (excludedIds.has(profile.id)) return false;
    if (!isTurkeyScope && !profile.fromNearbyRpc) {
      const band = normalizeDistanceBand(profile.distanceBand ?? profile.serverDistanceMeters);
      if (DISTANCE_BAND_RANK[band] > maxRank) return false;
    }
    if (input.intentFilter !== 'all') {
      if (profile.hasExplicitCategory === false) return false;
      if (profile.intent !== input.intentFilter) return false;
    }
    return true;
  });

  // Preserve exact server ordering from get_nearby_radar_profiles (opposite-gender priority + fallback)
  if (isTurkeyScope || filtered.every((p) => p.fromNearbyRpc === true)) {
    return filtered.map((p) => toDiscoveryCard(p, input.radarScope));
  }

  return filtered
    .sort((a, b) => {
      const riskA = calculateBehavioralRisk(a);
      const riskB = calculateBehavioralRisk(b);
      if (riskA.shouldDemote !== riskB.shouldDemote) {
        return riskA.shouldDemote ? 1 : -1;
      }
      if (typeof a.distanceMeters === 'number' && typeof b.distanceMeters === 'number') {
        return a.distanceMeters - b.distanceMeters;
      }
      const rankA = DISTANCE_BAND_RANK[normalizeDistanceBand(a.distanceBand ?? a.serverDistanceMeters)];
      const rankB = DISTANCE_BAND_RANK[normalizeDistanceBand(b.distanceBand ?? b.serverDistanceMeters)];
      if (rankA !== rankB) {
        return rankA - rankB;
      }
      return b.sessionExpiresAt - a.sessionExpiresAt;
    })
    .map((p) => toDiscoveryCard(p, input.radarScope));
}

export interface WaveActionResult {
  ok: boolean;
  errorReason?: 'not_visible' | 'profile_unavailable' | 'blocked';
  isMutualMatch: boolean;
  newMatch?: MatchThread;
}

export function processWave(
  profiles: NearbyProfileRecord[],
  targetProfileId: string,
  state: {
    user: CurrentUserProfile;
    isVisible: boolean;
    blockedIds: string[];
    now?: number;
  }
): WaveActionResult {
  if (!state.isVisible) {
    return { ok: false, errorReason: 'not_visible', isMutualMatch: false };
  }
  if (state.blockedIds.includes(targetProfileId)) {
    return { ok: false, errorReason: 'blocked', isMutualMatch: false };
  }

  const target = profiles.find((p) => p.id === targetProfileId);
  if (!target || target.status !== 'active') {
    return { ok: false, errorReason: 'profile_unavailable', isMutualMatch: false };
  }

  const now = state.now ?? Date.now();
  if (!target.willMutualMatch) {
    return { ok: true, isMutualMatch: false };
  }

  const matchId = `match_${target.id}_${now}`;
  const newMatch: MatchThread = {
    id: matchId,
    profileId: target.id,
    displayName: formatDisplayName(target.firstName),
    avatarSrc: target.photos[0]?.src ?? '',
    intent: target.intent,
    quotedLiveNote: target.liveNote,
    createdAt: now,
    timerStartedAt: null,
    expiresAt: now + MATCH_TTL_MS,
    extendedOnce: false,
    extensionRequestedBy: null,
    unreadCount: 0,
    messages: [],
    anomalyWarningActive: false,
  };

  return {
    ok: true,
    isMutualMatch: true,
    newMatch,
  };
}

export function clampMatchToEphemeralWindow(
  match: MatchThread,
  now = Date.now()
): MatchThread {
  const maxAllowedExpiry = now + (match.extendedOnce ? MATCH_TTL_MS * 2 : MATCH_TTL_MS);
  if (match.expiresAt <= maxAllowedExpiry) {
    return match;
  }
  return {
    ...match,
    expiresAt: maxAllowedExpiry,
  };
}

export function purgeExpiredMatches(
  matches: MatchThread[],
  now = Date.now(),
  preserveOpenMatchId?: string | null
): { activeMatches: MatchThread[]; purgedMatchIds: string[] } {
  const activeMatches: MatchThread[] = [];
  const purgedMatchIds: string[] = [];

  for (const match of matches) {
    const isExplicitlyExpired = match.status === 'expired';
    const isTimerExpired = Boolean(match.timerStartedAt) && match.expiresAt <= now;

    if (isExplicitlyExpired || isTimerExpired) {
      if (preserveOpenMatchId && match.id === preserveOpenMatchId) {
        activeMatches.push(
          match.status === 'expired' ? match : { ...match, status: 'expired' }
        );
      } else {
        purgedMatchIds.push(match.id);
      }
      continue;
    }

    activeMatches.push(match);
  }

  return { activeMatches, purgedMatchIds };
}

export function formatChatCountdown(remainingMs: number): string {
  const clamped = Math.max(0, Math.floor(remainingMs / 1000));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(minutes)}:${pad(seconds)}`;
}
