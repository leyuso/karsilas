import { supabase } from '../lib/supabase';

const AVATARS_PUBLIC_MARKER = '/storage/v1/object/public/avatars/';

/**
 * Bulletproof avatar URL resolver for Supabase Storage (`avatars` bucket).
 * - Returns `null` for empty values, `blob:` URLs, or inline `data:` strings.
 * - Extracts the relative Storage path after `/storage/v1/object/public/avatars/`
 *   and reconstructs the canonical public URL via `supabase.storage.from('avatars').getPublicUrl(...)`
 *   to automatically repair malformed domain URLs.
 * - Resolves bare relative Storage paths (e.g. `${userId}/avatar-123.jpg`) via `getPublicUrl(...)`.
 * - Preserves other valid `http://` or `https://` URLs.
 */
export function resolveAvatarUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('blob:') || lower.startsWith('data:')) {
    return null;
  }

  const markerIndex = trimmed.indexOf(AVATARS_PUBLIC_MARKER);
  if (markerIndex !== -1) {
    const relativePath = trimmed
      .slice(markerIndex + AVATARS_PUBLIC_MARKER.length)
      .split('?')[0]
      .split('#')[0]
      .replace(/^\/+/, '');
    if (!relativePath) return null;
    const { data } = supabase.storage.from('avatars').getPublicUrl(relativePath);
    return data?.publicUrl?.trim() || null;
  }

  if (!lower.startsWith('http://') && !lower.startsWith('https://')) {
    const relativePath = trimmed.split('?')[0].split('#')[0].replace(/^\/+/, '');
    if (!relativePath) return null;
    const { data } = supabase.storage.from('avatars').getPublicUrl(relativePath);
    return data?.publicUrl?.trim() || null;
  }

  return trimmed;
}
