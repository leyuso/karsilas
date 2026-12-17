import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createRadarInstant,
  deleteRadarInstant,
  getRadarInstants,
  markRadarInstantViewed,
  reactToRadarInstant,
  uploadRadarInstantPhoto,
} from '../services/radarInstantService';
import type { CurrentUserProfile, LiveGpsCoordinate, RadarScope } from '../types/radar';
import type {
  RadarInstant,
  RadarInstantScope,
  ReactToRadarInstantResult,
} from '../types/radarInstant';
import {
  buildOptimisticRadarInstant,
  filterAndOrderRadarInstants,
  isOptimisticInstantId,
  replaceOptimisticInstant,
  rollbackOptimisticInstant,
} from '../utils/radarInstantUi';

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
  caption?: string;
  scope: RadarInstantScope;
  locationLabel?: string;
  isLiveCapture: boolean;
  onStageChange?: (stage: 'uploading' | 'saving') => void;
}

export interface PublishRadarInstantOutcome {
  ok: boolean;
  instant?: RadarInstant;
  error?: string;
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

  const requestSeqRef = useRef<number>(0);
  const inFlightKeyRef = useRef<string | null>(null);
  const coordsRef = useRef<LiveGpsCoordinate>(liveCoords);
  coordsRef.current = liveCoords;
  const scopeRef = useRef<RadarScope>(radarScope);
  scopeRef.current = radarScope;
  const currentUserRef = useRef<CurrentUserProfile>(currentUser);
  currentUserRef.current = currentUser;

  const fetchInstants = useCallback(
    async (options?: { force?: boolean; scopeOverride?: RadarScope }) => {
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
      setLoading(true);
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

        setRawInstants(res.data ?? []);
      } finally {
        if (inFlightKeyRef.current === reqKey) {
          inFlightKeyRef.current = null;
        }
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [enabled, isVisible]
  );

  // Sync cleanly whenever scope, visibility, or authenticated user changes (NO aggressive polling)
  useEffect(() => {
    if (!enabled || !isVisible || !currentUser.id) {
      setRawInstants([]);
      setLoading(false);
      setError(null);
      return;
    }
    void fetchInstants({ force: true, scopeOverride: radarScope });
  }, [enabled, isVisible, currentUser.id, radarScope, fetchInstants]);

  // Immediately filter out users blocked in the current session (`user_blocks`)
  const instants = useMemo(
    () => filterAndOrderRadarInstants(rawInstants, blockedUserIds, locallyViewedIds),
    [rawInstants, blockedUserIds, locallyViewedIds]
  );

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
        caption: input.caption,
        scope: input.scope,
        locationLabel: input.locationLabel,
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
        caption: input.caption,
        scope: input.scope,
        lat,
        lng,
        locationLabel: input.locationLabel,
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
