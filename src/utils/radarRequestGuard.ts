import type { IntentFilter, RadarScope } from '../types/radar';

export interface RadarRequestKeyParams {
  userId: string;
  scope: RadarScope;
  category: IntentFilter;
  lat: number | null;
  lng: number | null;
  syncOwnFirst?: boolean;
}

/**
 * Builds a deterministic deduplication key for a Radar discovery RPC call.
 * Coordinates are rounded to ~110 m (3 decimal places) so minor GPS jitter
 * does not break in-flight deduplication while distinct scope/category changes
 * always produce distinct keys.
 */
export function buildRadarRequestKey(params: RadarRequestKeyParams): string {
  const latKey =
    typeof params.lat === 'number' && Number.isFinite(params.lat)
      ? params.lat.toFixed(3)
      : 'null';
  const lngKey =
    typeof params.lng === 'number' && Number.isFinite(params.lng)
      ? params.lng.toFixed(3)
      : 'null';
  const syncKey = params.syncOwnFirst ? '1' : '0';
  return `${params.userId}|${params.scope}|${params.category}|${latKey}|${lngKey}|${syncKey}`;
}

export interface RadarRequestTracker {
  /** Returns an existing in-flight promise for the exact same request key, if any. */
  getInFlight: (key: string) => Promise<void> | null;
  /** Returns whether any Radar request is currently in flight. */
  hasAnyInFlight: () => boolean;
  /** Registers a new request, advancing the monotonic request ID and storing its promise. */
  begin: (key: string) => {
    requestId: number;
    attachPromise: (promise: Promise<void>) => Promise<void>;
    finish: () => void;
  };
  /** Returns true only if `requestId` is still the latest issued Radar request. */
  isLatest: (requestId: number) => boolean;
  /** Returns the current monotonic request ID (primarily for diagnostics/tests). */
  getLatestRequestId: () => number;
}

/**
 * Coordinates monotonic request IDs (stale-response guard) and identical
 * in-flight request deduplication for Radar discovery calls.
 */
export function createRadarRequestTracker(): RadarRequestTracker {
  let latestRequestId = 0;
  const inFlightByKey = new Map<string, Promise<void>>();

  return {
    getInFlight(key: string) {
      return inFlightByKey.get(key) ?? null;
    },
    hasAnyInFlight() {
      return inFlightByKey.size > 0;
    },
    begin(key: string) {
      latestRequestId += 1;
      const requestId = latestRequestId;
      let trackedPromise: Promise<void> | null = null;

      return {
        requestId,
        attachPromise(promise: Promise<void>) {
          trackedPromise = promise;
          inFlightByKey.set(key, promise);
          return promise;
        },
        finish() {
          if (trackedPromise && inFlightByKey.get(key) === trackedPromise) {
            inFlightByKey.delete(key);
          } else if (!trackedPromise) {
            inFlightByKey.delete(key);
          }
        },
      };
    },
    isLatest(requestId: number) {
      return requestId === latestRequestId;
    },
    getLatestRequestId() {
      return latestRequestId;
    },
  };
}
