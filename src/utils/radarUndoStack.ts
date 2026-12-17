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

function normalizeUserIdKey(id: string | null | undefined): string {
  return (id ?? '').trim().toLowerCase();
}

/**
 * Removes a muted or blocked user from the Radar Undo profile stack immediately.
 */
export function removeProfileFromUndoStack(
  stack: readonly NearbyProfileRecord[],
  targetId: string
): NearbyProfileRecord[] {
  const normalized = normalizeUserIdKey(targetId);
  if (!normalized) return [...stack];
  return stack.filter((item) => normalizeUserIdKey(item.id) !== normalized);
}

/**
 * Removes a muted or blocked user ID from the passed/skipped ID list immediately.
 */
export function removeIdFromUndoIds(ids: readonly string[], targetId: string): string[] {
  const normalized = normalizeUserIdKey(targetId);
  if (!normalized) return [...ids];
  return ids.filter((id) => normalizeUserIdKey(id) !== normalized);
}

/**
 * Returns true only when there is at least one regularly passed profile eligible
 * for "Geri Al" (excluding any muted or blocked users).
 */
export function canRewindFromUndoStack(
  stack: readonly NearbyProfileRecord[],
  passedIds: readonly string[],
  excludedUserIds: readonly string[] = []
): boolean {
  const excludedSet = new Set(excludedUserIds.map(normalizeUserIdKey).filter(Boolean));
  if (stack.some((item) => !excludedSet.has(normalizeUserIdKey(item.id)))) {
    return true;
  }
  return passedIds.some((id) => {
    const key = normalizeUserIdKey(id);
    return Boolean(key) && !excludedSet.has(key);
  });
}

/**
 * Pops the most recently passed profile that is NOT muted or blocked.
 * Never restores any user present in `excludedUserIds`, and purges excluded entries
 * from the returned `nextStack` and `nextPassedIds`.
 */
export function popEligibleSkippedProfile(
  stack: readonly NearbyProfileRecord[],
  passedIds: readonly string[],
  excludedUserIds: readonly string[] = [],
  specificProfileId?: string
): {
  targetId: string | null;
  restored: NearbyProfileRecord | null;
  nextStack: NearbyProfileRecord[];
  nextPassedIds: string[];
} {
  const excludedSet = new Set(excludedUserIds.map(normalizeUserIdKey).filter(Boolean));
  const cleanStack = stack.filter((item) => !excludedSet.has(normalizeUserIdKey(item.id)));
  const cleanPassedIds = passedIds.filter((id) => {
    const key = normalizeUserIdKey(id);
    return Boolean(key) && !excludedSet.has(key);
  });

  if (specificProfileId) {
    const specificKey = normalizeUserIdKey(specificProfileId);
    if (!specificKey || excludedSet.has(specificKey)) {
      return {
        targetId: null,
        restored: null,
        nextStack: cleanStack,
        nextPassedIds: cleanPassedIds,
      };
    }
    const { restored, nextStack } = popSkippedProfile(cleanStack, specificProfileId);
    const matchedPassedId = cleanPassedIds.find((id) => normalizeUserIdKey(id) === specificKey);
    const targetId = restored?.id ?? matchedPassedId ?? null;
    if (!targetId) {
      return {
        targetId: null,
        restored: null,
        nextStack: cleanStack,
        nextPassedIds: cleanPassedIds,
      };
    }
    return {
      targetId,
      restored,
      nextStack,
      nextPassedIds: cleanPassedIds.filter((id) => normalizeUserIdKey(id) !== specificKey),
    };
  }

  const { restored, nextStack } = popSkippedProfile(cleanStack);
  const targetId =
    restored?.id ?? (cleanPassedIds.length > 0 ? cleanPassedIds[cleanPassedIds.length - 1] : null);

  if (!targetId) {
    return {
      targetId: null,
      restored: null,
      nextStack: cleanStack,
      nextPassedIds: cleanPassedIds,
    };
  }

  const targetKey = normalizeUserIdKey(targetId);
  return {
    targetId,
    restored,
    nextStack,
    nextPassedIds: cleanPassedIds.filter((id) => normalizeUserIdKey(id) !== targetKey),
  };
}

