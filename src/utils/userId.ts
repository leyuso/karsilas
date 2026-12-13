/**
 * Deterministic, synchronous, dependency-free converter from raw Firebase Auth UIDs
 * (or any non-UUID external user ID) to valid RFC-4122 UUID strings for Supabase `uuid` columns.
 */

export const STANDARD_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Checks whether a string is already a valid standard UUID (v1–v5/etc.).
 */
export function isValidUuid(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return false;
  return STANDARD_UUID_REGEX.test(raw.trim());
}

/**
 * Computes a 32-bit FNV-1a + Murmur3-finalizer hash for a given input and domain seed.
 * Pure, synchronous, and completely deterministic across all JS engines.
 */
function hash32WithSeed(input: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  // Murmur3 fmix32 avalanche for uniform hex distribution
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function toHex8(value: number): string {
  return (value >>> 0).toString(16).padStart(8, '0');
}

/**
 * Converts any user ID to a valid lowercase Supabase UUID:
 * - If `rawId` already matches a standard UUID, returns it lowercased unchanged.
 * - Otherwise, deterministically hashes `rawId` into a valid RFC-4122 UUID
 *   (`xxxxxxxx-xxxx-5xxx-8xxx-xxxxxxxxxxxx`) so the same Firebase UID always maps
 *   to the exact same UUID across every session and device.
 */
export function toSupabaseUuid(rawId: string): string {
  const trimmed = typeof rawId === 'string' ? rawId.trim() : '';
  if (!trimmed) return '';

  if (STANDARD_UUID_REGEX.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  // Four independent domain-separated 32-bit hashes -> 128 bits (32 hex chars)
  const h1 = hash32WithSeed(`karsilas:uid:v1:p0:${trimmed}`, 0x1a2b3c4d);
  const h2 = hash32WithSeed(`karsilas:uid:v1:p1:${trimmed}`, 0x5e6f7a8b);
  const h3 = hash32WithSeed(`karsilas:uid:v1:p2:${trimmed}`, 0x9c0d1e2f);
  const h4 = hash32WithSeed(`karsilas:uid:v1:p3:${trimmed}`, 0x3f4e5d6c);

  const hex = `${toHex8(h1)}${toHex8(h2)}${toHex8(h3)}${toHex8(h4)}`;

  // Format as RFC-4122 UUID with version nibble '5' and variant nibble '8'
  const part1 = hex.slice(0, 8);
  const part2 = hex.slice(8, 12);
  const part3 = `5${hex.slice(13, 16)}`;
  const part4 = `8${hex.slice(17, 20)}`;
  const part5 = hex.slice(20, 32);

  return `${part1}-${part2}-${part3}-${part4}-${part5}`;
}
