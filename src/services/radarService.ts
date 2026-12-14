import type {
  BlindZone,
  CurrentUserProfile,
  DiscoveryCardProfile,
  DistanceBand,
  IntentFilter,
  MatchThread,
  NearbyProfileRecord,
} from '../types/radar';
import { calculateBehavioralRisk } from './trustSafetyService';
import {
  DISTANCE_BAND_RANK,
  getDistanceBandLabel,
  normalizeDistanceBand,
} from './radarDiscoveryService';

export const VISIBILITY_PERSIST_STORAGE_KEY = 'karsilas_visibility_active_v1';
export const VISIBILITY_UNTIL_STORAGE_KEY = 'karsilas_visibility_until_v1';

/** Strictly 30-minute ephemeral lifetime for every matched conversation */
export const MATCH_TTL_MS = 30 * 60 * 1000;

export function formatDisplayName(nickname: string, _legacyInitial?: string): string {
  return nickname.trim() || 'Misafir';
}

export function loadPersistedVisibility(defaultValue = false): boolean {
  try {
    if (typeof window === 'undefined') return defaultValue;
    const raw = window.localStorage.getItem(VISIBILITY_PERSIST_STORAGE_KEY);
    if (raw === '1') {
      const untilRaw = window.localStorage.getItem(VISIBILITY_UNTIL_STORAGE_KEY);
      if (untilRaw) {
        const untilMs = Number(untilRaw);
        if (Number.isFinite(untilMs) && untilMs <= Date.now()) {
          window.localStorage.setItem(VISIBILITY_PERSIST_STORAGE_KEY, '0');
          window.localStorage.removeItem(VISIBILITY_UNTIL_STORAGE_KEY);
          return false;
        }
      }
      return true;
    }
    if (raw === '0') return false;
    return defaultValue;
  } catch {
    return defaultValue;
  }
}

export function loadPersistedVisibleUntil(): number | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(VISIBILITY_UNTIL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > Date.now() ? parsed : null;
  } catch {
    return null;
  }
}

export function savePersistedVisibility(visible: boolean, visibleUntilMs?: number | null): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(VISIBILITY_PERSIST_STORAGE_KEY, visible ? '1' : '0');
      if (visible && typeof visibleUntilMs === 'number' && Number.isFinite(visibleUntilMs)) {
        window.localStorage.setItem(VISIBILITY_UNTIL_STORAGE_KEY, String(visibleUntilMs));
      } else if (!visible) {
        window.localStorage.removeItem(VISIBILITY_UNTIL_STORAGE_KEY);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export function formatRemainingVisibilityLabel(
  visibleUntilMs: number | null | undefined,
  nowMs = Date.now()
): string | null {
  if (typeof visibleUntilMs !== 'number' || !Number.isFinite(visibleUntilMs)) return null;
  const remainingMs = visibleUntilMs - nowMs;
  if (remainingMs <= 0) return null;
  const totalMinutes = Math.max(1, Math.ceil(remainingMs / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) return `${hours}s ${mins}dk`;
  if (hours > 0) return `${hours}s`;
  return `${mins}dk`;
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
  intentFilter: IntentFilter;
  mockGpsDetected?: boolean;
  passedIds: string[];
  wavedIds: string[];
  matchedProfileIds: string[];
  blockedIds: string[];
}

export function toDiscoveryCard(profile: NearbyProfileRecord): DiscoveryCardProfile {
  const band = normalizeDistanceBand(profile.distanceBand ?? profile.serverDistanceMeters);
  const bandLabel = getDistanceBandLabel(band);
  return {
    id: profile.id,
    displayName: profile.firstName.trim() || 'Kullanıcı',
    age: profile.age,
    gender: profile.gender,
    occupation: profile.occupation,
    photos: profile.photos,
    intent: profile.intent,
    hasExplicitCategory: profile.hasExplicitCategory,
    liveNote: profile.liveNote,
    areaLabel: profile.areaLabel,
    distanceBand: band,
    distanceBandLabel: bandLabel,
    distanceLabel: bandLabel,
    sessionExpiresAt: profile.sessionExpiresAt,
    status: profile.status,
  };
}

export function getDiscoveryQueue(
  profiles: NearbyProfileRecord[],
  input: DiscoveryQueueInput
): DiscoveryCardProfile[] {
  if (!input.isVisible) {
    return [];
  }
  if (input.mockGpsDetected) {
    return [];
  }
  if (getActiveTriggeredBlindZone(input.blindZones)) {
    return [];
  }

  const maxRank = DISTANCE_BAND_RANK[normalizeDistanceBand(input.distanceBand ?? 'area')];
  const excludedIds = new Set([
    ...input.passedIds,
    ...input.wavedIds,
    ...input.matchedProfileIds,
    ...input.blockedIds,
  ]);

  return profiles
    .filter((profile) => {
      if (profile.status !== 'active') return false;
      if (excludedIds.has(profile.id)) return false;
      if (!profile.fromNearbyRpc) {
        const band = normalizeDistanceBand(profile.distanceBand ?? profile.serverDistanceMeters);
        if (DISTANCE_BAND_RANK[band] > maxRank) return false;
      }
      if (input.intentFilter !== 'all') {
        if (profile.hasExplicitCategory === false) return false;
        if (profile.intent !== input.intentFilter) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const riskA = calculateBehavioralRisk(a);
      const riskB = calculateBehavioralRisk(b);
      if (riskA.shouldDemote !== riskB.shouldDemote) {
        return riskA.shouldDemote ? 1 : -1;
      }
      const rankA = DISTANCE_BAND_RANK[normalizeDistanceBand(a.distanceBand ?? a.serverDistanceMeters)];
      const rankB = DISTANCE_BAND_RANK[normalizeDistanceBand(b.distanceBand ?? b.serverDistanceMeters)];
      if (rankA !== rankB) {
        return rankA - rankB;
      }
      return b.sessionExpiresAt - a.sessionExpiresAt;
    })
    .map(toDiscoveryCard);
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
  now = Date.now()
): { activeMatches: MatchThread[]; purgedMatchIds: string[] } {
  const activeMatches: MatchThread[] = [];
  const purgedMatchIds: string[] = [];

  for (const match of matches) {
    // Do not auto-purge a chat that hasn't started its 30-min timer yet (waiting for partner)
    if (match.timerStartedAt === null) {
      activeMatches.push(match);
      continue;
    }
    if (match.expiresAt <= now) {
      purgedMatchIds.push(match.id);
    } else {
      activeMatches.push(match);
    }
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
