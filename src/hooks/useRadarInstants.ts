import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createRadarInstant,
  deleteRadarInstant,
  getRadarInstants,
  markRadarInstantViewed,
  reactToRadarInstant,
  uploadRadarInstantPhoto,
} from '../services/radarInstantService';
import { fetchPublicProfilesRpc } from '../services/betaSupabaseService';
import {
  getCachedPublicProfile,
  normalizePublicProfileRow,
  setCachedPublicProfile,
} from '../services/publicProfileCardService';
import type { CurrentUserProfile, LiveGpsCoordinate, RadarScope } from '../types/radar';
import type {
  InstantTextOverlayOptions,
  RadarInstant,
  RadarInstantScope,
  ReactToRadarInstantResult,
} from '../types/radarInstant';
import {
  PWA_RESUME_STALE_REFRESH_MS,
  buildOptimisticRadarInstant,
  isOptimisticInstantId,
  mergeInstantWithPublicProfile,
  pruneExpiredRadarInstants,
  replaceOptimisticInstant,
  rollbackOptimisticInstant,
  shouldRefreshOnResume,
  type PublicProfileAvatarPatch,
} from '../utils/radarInstantUi';
import { toSupabaseUuid } from '../utils/userId';

export interface UseRadarInstantsParams {
  enabled: boolean;
  isVisible: boolean;
  currentUser: CurrentUserProfile;
  radarScope: RadarScope;
  liveCoords: LiveGpsCoordinate;
  blockedUserIds: readonly string[];
}

export interface PublishRadarInstantInput {
  file: File;
  scope: RadarInstantScope;
  isLiveCapture: boolean;
  textOverlay?: InstantTextOverlayOptions | null;
  onStageChange?: (stage: 'uploading' | 'saving') => void;
}

export interface PublishRadarInstantOutcome {
  ok: boolean;
  instant?: RadarInstant;
  error?: string;
}

function patchFromNormalizedProfile(
  profile: ReturnType<typeof normalizePublicProfileRow>
): PublicProfileAvatarPatch {
  return {
    displayName: profile.displayName,
    avatarUrl: profile.photos[0] ?? null,
    age: profile.age,
    gender: profile.gender,
    profession: profile.profession,
    city: profile.city,
    district: profile.district,
  };
}

export function useRadarInstants({
  enabled,
  isVisible,
  currentUser,
  radarScope,
  liveCoords,
  blockedUserIds,
}: UseRadarInstantsParams) {
  const [rawInstants, setRawInstants] = useState<RadarInstant[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [locallyViewedIds, setLocallyViewedIds] = useState<Set<string>>(() => new Set());
  const [authorProfilePatches, setAuthorProfilePatches] = useState<
    Record<string, PublicProfileAvatarPatch>
  >({});

  const requestSeqRef = useRef<number>(0);
  const inFlightKeyRef = useRef<string | null>(null);
  const lastFetchedAtRef = useRef<number>(0);
  const coordsRef = useRef<LiveGpsCoordinate>(liveCoords);
  coordsRef.current = liveCoords;
  const scopeRef = useRef<RadarScope>(radarScope);
  scopeRef.current = radarScope;
  const currentUserRef = useRef<CurrentUserProfile>(currentUser);
  currentUserRef.current = currentUser;
  const requestedProfileIdsRef = useRef<Set<string>>(new Set());

  const hydrateMissingAuthorProfiles = useCallback(async (items: readonly RadarInstant[]) => {
    const immediatePatches: Record<string, PublicProfileAvatarPatch> = {};
    const idsToFetch: string[] = [];

    for (const item of items) {
      if (item.isMine) continue;
      const uid = toSupabaseUuid(item.userId);
      if (!uid) continue;

      const cached = getCachedPublicProfile(uid);
      if (cached) {
        immediatePatches[uid] = patchFromNormalizedProfile(cached);
        continue;
      }

      if (!item.authorAvatarUrl && !requestedProfileIdsRef.current.has(uid)) {
        requestedProfileIdsRef.current.add(uid);
        idsToFetch.push(uid);
      }
    }

    if (Object.keys(immediatePatches).length > 0) {
      setAuthorProfilePatches((prev) => ({ ...prev, ...immediatePatches }));
    }

    if (idsToFetch.length === 0) return;

    try {
      const profileMap = await fetchPublicProfilesRpc(idsToFetch);
      if (profileMap.size === 0) return;

      const fetchedPatches: Record<string, PublicProfileAvatarPatch> = {};
      profileMap.forEach((row, rawId) => {
        const uid = toSupabaseUuid(rawId);
        if (!uid) return;
        const normalized = normalizePublicProfileRow(row);
        setCachedPublicProfile(uid, normalized);
        fetchedPatches[uid] = {
          ...patchFromNormalizedProfile(normalized),
          avatarId: row.avatar_id ?? null,
        };
      });

      if (Object.keys(fetchedPatches).length > 0) {
        setAuthorProfilePatches((prev) => ({ ...prev, ...fetchedPatches }));
      }
    } catch {
      // allow retry later if network call failed
      for (const id of idsToFetch) {
        requestedProfileIdsRef.current.delete(id);
      }
    }
  }, []);

  const fetchInstants = useCallback(
    async (options?: { force?: boolean; silent?: boolean; scopeOverride?: RadarScope }) => {
      const uid = currentUserRef.current.id;
      if (!enabled || !isVisible || !uid) {
        setRawInstants([]);
        setLoading(false);
        return;
      }

      const targetScope = options?.scopeOverride ?? scopeRef.current;
      const lat =
        targetScope === 'turkey'
          ? null
          : Number.isFinite(coordsRef.current.lat)
            ? coordsRef.current.lat
            : null;
      const lng =
        targetScope === 'turkey'
          ? null
          : Number.isFinite(coordsRef.current.lng)
            ? coordsRef.current.lng
            : null;

      const reqKey = `${uid}:${targetScope}`;
      if (!options?.force && inFlightKeyRef.current === reqKey) {
        return;
      }

      const seq = ++requestSeqRef.current;
      inFlightKeyRef.current = reqKey;
      lastFetchedAtRef.current = Date.now();
      if (!options?.silent) {
        setLoading(true);
      }
      setError(null);

      try {
        const res = await getRadarInstants({
          scope: targetScope,
          lat,
          lng,
          currentUserId: uid,
        });

        if (seq !== requestSeqRef.current) return;

        if (!res.ok) {
          setError(res.error ?? 'Anlıklar yüklenemedi.');
          return;
        }

        const fetched = pruneExpiredRadarInstants(res.data ?? [], Date.now());
        lastFetchedAtRef.current = Date.now();
        setRawInstants(fetched);
        void hydrateMissingAuthorProfiles(fetched);
      } finally {
        if (inFlightKeyRef.current === reqKey) {
          inFlightKeyRef.current = null;
        }
        if (seq === requestSeqRef.current && !options?.silent) {
          setLoading(false);
        }
      }
    },
    [enabled, isVisible, hydrateMissingAuthorProfiles]
  );

  // Sync cleanly whenever scope, visibility, or authenticated user changes (NO aggressive polling)
  useEffect(() => {
    if (!enabled || !isVisible || !currentUser.id) {
      lastFetchedAtRef.current = 0;
      setRawInstants([]);
      setLoading(false);
      setError(null);
      return;
    }
    void fetchInstants({ force: true, scopeOverride: radarScope });
  }, [enabled, isVisible, currentUser.id, radarScope, fetchInstants]);

  // PWA background-resume stale expiration cleanup + >60s silent lightweight refresh
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;

    const handleResumeCleanup = () => {
      if (document.visibilityState === 'hidden') return;
      const nowMs = Date.now();

      // Immediately purge any cached Instants whose expires_at <= Date.now()
      setRawInstants((prev) => pruneExpiredRadarInstants(prev, nowMs));

      if (!enabled || !isVisible || !currentUserRef.current.id) {
        return;
      }

      // Silently refresh active Instants only if > 60s have elapsed since last fetch
      if (shouldRefreshOnResume(lastFetchedAtRef.current, nowMs, PWA_RESUME_STALE_REFRESH_MS)) {
        lastFetchedAtRef.current = nowMs;
        void fetchInstants({
          force: true,
          silent: true,
          scopeOverride: scopeRef.current,
        });
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleResumeCleanup();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleResumeCleanup);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleResumeCleanup);
    };
  }, [enabled, isVisible, fetchInstants]);

  // Enrich instants with real author profile photos & immediately hide blocked/expired items
  // (Instagram grouping & deferred re-ordering are performed in RadarScreen so viewer never jumps mid-swipe)
  const instants = useMemo(() => {
    const me = currentUser;
    const myPhoto = me.photos[0]?.src ?? null;
    const blockedSet = new Set(
      blockedUserIds.map((id) => id.trim().toLowerCase()).filter(Boolean)
    );
    const nowMs = Date.now();
    const enriched: RadarInstant[] = [];

    for (const item of rawInstants) {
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

      if (item.isMine) {
        enriched.push(
          mergeInstantWithPublicProfile(item, {
            displayName: me.firstName || 'Sen',
            avatarUrl: myPhoto,
            avatarId: me.selectedAvatarId ?? null,
            age: me.age,
            gender: me.gender,
          })
        );
      } else {
        const uid = toSupabaseUuid(item.userId);
        const patch = uid ? authorProfilePatches[uid] : undefined;
        enriched.push(mergeInstantWithPublicProfile(item, patch));
      }
    }

    return enriched;
  }, [rawInstants, authorProfilePatches, blockedUserIds, currentUser]);

  const markViewed = useCallback(async (instantId: string) => {
    if (!instantId || isOptimisticInstantId(instantId)) return;

    setLocallyViewedIds((prev) => {
      if (prev.has(instantId)) return prev;
      const next = new Set(prev);
      next.add(instantId);
      return next;
    });

    setRawInstants((prev) =>
      prev.map((item) =>
        item.id === instantId && !item.hasViewed
          ? { ...item, hasViewed: true }
          : item
      )
    );

    await markRadarInstantViewed(instantId);
  }, []);

  const reactToInstant = useCallback(
    async (
      instantId: string,
      note?: string | null
    ): Promise<{ ok: boolean; data?: ReactToRadarInstantResult; error?: string }> => {
      if (!instantId || isOptimisticInstantId(instantId)) {
        return { ok: false, error: 'Bu anlık henüz paylaşılmadı.' };
      }

      const res = await reactToRadarInstant({ instantId, note });
      if (res.ok) {
        setRawInstants((prev) =>
          prev.map((item) =>
            item.id === instantId
              ? {
                  ...item,
                  hasReacted: true,
                  reactionCount: item.hasReacted ? item.reactionCount : item.reactionCount + 1,
                }
              : item
          )
        );
      }
      return res;
    },
    []
  );

  const removeInstant = useCallback(
    async (instant: RadarInstant): Promise<{ ok: boolean; error?: string }> => {
      if (!instant.id || isOptimisticInstantId(instant.id)) {
        setRawInstants((prev) => prev.filter((item) => item.id !== instant.id));
        return { ok: true };
      }

      const previousSnapshot = rawInstants;
      setRawInstants((prev) => prev.filter((item) => item.id !== instant.id));

      const res = await deleteRadarInstant({
        instantId: instant.id,
        imageUrl: instant.imageUrl,
        userId: currentUserRef.current.id,
      });

      if (!res.ok) {
        setRawInstants(previousSnapshot);
        return { ok: false, error: res.error ?? 'Anlık silinemedi.' };
      }

      return { ok: true };
    },
    [rawInstants]
  );

  const publishInstant = useCallback(
    async (input: PublishRadarInstantInput): Promise<PublishRadarInstantOutcome> => {
      const me = currentUserRef.current;
      if (!me.id) {
        return { ok: false, error: 'Anlık paylaşmak için oturum açman gerekir.' };
      }

      input.onStageChange?.('uploading');
      const uploadRes = await uploadRadarInstantPhoto(input.file, {
        userId: me.id,
        textOverlay: input.textOverlay ?? null,
      });

      if (!uploadRes.ok || !uploadRes.publicUrl) {
        return {
          ok: false,
          error: uploadRes.error ?? 'Fotoğraf yüklenemedi. Lütfen tekrar dene.',
        };
      }

      const tempId = `optimistic_${Date.now()}`;
      const optimisticItem = buildOptimisticRadarInstant({
        tempId,
        userId: me.id,
        authorName: me.firstName || 'Sen',
        authorAge: me.age,
        authorGender: me.gender,
        authorAvatarUrl: me.photos[0]?.src ?? null,
        authorAvatarId: me.selectedAvatarId ?? null,
        imageUrl: uploadRes.publicUrl,
        caption: null,
        scope: input.scope,
        locationLabel: null,
        isLiveCapture: input.isLiveCapture,
      });

      const matchesCurrentScope =
        input.scope === scopeRef.current || scopeRef.current === 'turkey';
      if (matchesCurrentScope) {
        setRawInstants((prev) => [optimisticItem, ...prev]);
      }

      input.onStageChange?.('saving');
      const lat =
        input.scope === 'turkey'
          ? null
          : Number.isFinite(coordsRef.current.lat)
            ? coordsRef.current.lat
            : null;
      const lng =
        input.scope === 'turkey'
          ? null
          : Number.isFinite(coordsRef.current.lng)
            ? coordsRef.current.lng
            : null;

      const createRes = await createRadarInstant({
        imageUrl: uploadRes.publicUrl,
        caption: null,
        scope: input.scope,
        lat,
        lng,
        locationLabel: null,
        isLiveCapture: input.isLiveCapture,
        userId: me.id,
      });

      if (!createRes.ok || !createRes.data) {
        if (matchesCurrentScope) {
          setRawInstants((prev) => rollbackOptimisticInstant(prev, tempId));
        }
        return {
          ok: false,
          error: createRes.error ?? 'Anlık paylaşılamadı. Lütfen tekrar dene.',
        };
      }

      const rawCreated = createRes.data;
      const confirmedInstant: RadarInstant =
        'imageUrl' in rawCreated &&
        typeof rawCreated.imageUrl === 'string' &&
        'userId' in rawCreated &&
        typeof rawCreated.userId === 'string'
          ? (rawCreated as RadarInstant)
          : {
              ...optimisticItem,
              id:
                typeof (rawCreated as { id?: unknown }).id === 'string' &&
                (rawCreated as { id: string }).id.trim()
                  ? (rawCreated as { id: string }).id.trim()
                  : optimisticItem.id,
            };

      if (matchesCurrentScope) {
        setRawInstants((prev) => replaceOptimisticInstant(prev, tempId, confirmedInstant));
      }

      // Silently refresh current scope to pick up server-computed metadata
      void fetchInstants({ force: true, scopeOverride: scopeRef.current });

      return { ok: true, instant: confirmedInstant };
    },
    [fetchInstants]
  );

  return {
    instants,
    loading,
    error,
    locallyViewedIds,
    refreshInstants: fetchInstants,
    markViewed,
    reactToInstant,
    removeInstant,
    publishInstant,
  };
}
