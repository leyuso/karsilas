import type { NearbyProfileRecord } from '../types/radar';

export interface MergeProfilesPreservingOrderOptions {
  /**
   * When true (explicit scope change or fresh manual reset), uses the incoming list order directly
   * instead of preserving the previous card sequence.
   */
  resetOrder?: boolean;
}

/**
 * Merges a background radar/location/Realtime profile refresh into the current profile list
 * WITHOUT resetting or swapping the card the user is currently viewing.
 *
 * Rules:
 * - If `activeViewedProfileId` is still present in `incomingProfiles`, it stays pinned at index 0
 *   (with its fresh profile fields updated in place so bio/online/distance stay current).
 * - Other profiles that were already in `prevProfiles` and remain in `incomingProfiles` keep their
 *   existing relative order so the card deck never jumps or reshuffles underneath the user.
 * - Brand-new profiles from `incomingProfiles` are appended to the end of the list.
 * - If `options.resetOrder` is true (e.g., user explicitly switched Radar scope), `incomingProfiles`
 *   order is adopted directly.
 */
export function mergeProfilesPreservingViewedOrder(
  prevProfiles: readonly NearbyProfileRecord[],
  incomingProfiles: readonly NearbyProfileRecord[],
  activeViewedProfileId?: string | null,
  options?: MergeProfilesPreservingOrderOptions
): NearbyProfileRecord[] {
  if (incomingProfiles.length === 0) {
    return [];
  }

  if (options?.resetOrder || prevProfiles.length === 0) {
    return [...incomingProfiles];
  }

  const incomingById = new Map<string, NearbyProfileRecord>();
  for (const profile of incomingProfiles) {
    if (!profile?.id) continue;
    incomingById.set(profile.id, profile);
  }

  const result: NearbyProfileRecord[] = [];
  const addedIds = new Set<string>();

  // 1. Pin the currently viewed card first if it is still in the refreshed list
  if (activeViewedProfileId && incomingById.has(activeViewedProfileId)) {
    result.push(incomingById.get(activeViewedProfileId)!);
    addedIds.add(activeViewedProfileId);
  }

  // 2. Preserve the existing relative order of all remaining previously loaded cards
  for (const prev of prevProfiles) {
    if (!prev?.id || addedIds.has(prev.id)) continue;
    const updated = incomingById.get(prev.id);
    if (updated) {
      result.push(updated);
      addedIds.add(prev.id);
    }
  }

  // 3. Append newly discovered profiles at the end without disturbing the active card
  for (const incoming of incomingProfiles) {
    if (!incoming?.id || addedIds.has(incoming.id)) continue;
    result.push(incoming);
    addedIds.add(incoming.id);
  }

  return result;
}
