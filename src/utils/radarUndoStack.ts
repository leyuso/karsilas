import type { NearbyProfileRecord } from '../types/radar';

/**
 * Pushes a passed Radar profile onto the local session undo stack,
 * deduplicating by profile ID so the most recently skipped profile is always last.
 */
export function pushSkippedProfile(
  stack: readonly NearbyProfileRecord[],
  profile: NearbyProfileRecord
): NearbyProfileRecord[] {
  const withoutExisting = stack.filter((item) => item.id !== profile.id);
  return [...withoutExisting, profile];
}

/**
 * Pops the most recently skipped profile (or a specific profile ID if provided)
 * from the local session undo stack.
 */
export function popSkippedProfile(
  stack: readonly NearbyProfileRecord[],
  specificProfileId?: string
): {
  restored: NearbyProfileRecord | null;
  nextStack: NearbyProfileRecord[];
} {
  if (stack.length === 0) {
    return { restored: null, nextStack: [] };
  }

  if (specificProfileId) {
    const idx = stack.findIndex((item) => item.id === specificProfileId);
    if (idx === -1) {
      return { restored: null, nextStack: [...stack] };
    }
    const restored = stack[idx];
    return {
      restored,
      nextStack: [...stack.slice(0, idx), ...stack.slice(idx + 1)],
    };
  }

  const restored = stack[stack.length - 1];
  return {
    restored,
    nextStack: stack.slice(0, -1),
  };
}

/**
 * Places a restored profile immediately at the top (index 0) of the Radar profiles deck
 * without duplicating it if it is already present in the array.
 */
export function promoteRestoredProfileToTop(
  profiles: readonly NearbyProfileRecord[],
  restored: NearbyProfileRecord
): NearbyProfileRecord[] {
  return [restored, ...profiles.filter((item) => item.id !== restored.id)];
}
