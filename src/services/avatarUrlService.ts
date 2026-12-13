import { supabase } from '../lib/supabase';
import { findPresetAvatar } from './complianceService';

const AVATARS_PUBLIC_MARKER = '/storage/v1/object/public/avatars/';

/**
 * Resolves ONLY uploaded remote/Storage photo URLs (excluding built-in preset avatars,
 * temporary `blob:` URLs, and arbitrary `data:` base64 strings).
 */
export function resolveUploadedPhotoUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (findPresetAvatar(trimmed)) {
    return null;
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('blob:') || lower.startsWith('data:') || lower.startsWith('preset:')) {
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

/**
 * Bulletproof avatar URL resolver for both built-in preset avatars (`preset:<id>`)
 * and Supabase Storage (`avatars` bucket) URLs.
 * - Resolves built-in preset tokens/IDs/URIs to their canonical SVG data URI.
 * - Returns `null` for empty values, `blob:` URLs, or arbitrary inline `data:` strings.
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

  const preset = findPresetAvatar(trimmed);
  if (preset) {
    return preset.src;
  }

  return resolveUploadedPhotoUrl(trimmed);
}
