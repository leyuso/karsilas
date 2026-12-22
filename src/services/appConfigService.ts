import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  DEFAULT_APP_CONFIG,
  normalizeAppConfig,
  normalizeLiveCommunityStats,
  type AppConfig,
  type LiveCommunityStats,
} from '../utils/appConfig';

/**
 * Fetches `public.app_config` (single row, `id = true`).
 * Always fails open to all `true` flags if offline or if any network/RLS hiccup occurs.
 */
export async function fetchAppConfigFromSupabase(): Promise<AppConfig> {
  if (!isSupabaseConfigured) {
    return { ...DEFAULT_APP_CONFIG };
  }
  try {
    const { data, error } = await supabase
      .from('app_config')
      .select('signups_enabled, nationwide_feed_enabled, chat_enabled, maintenance_message')
      .eq('id', true)
      .maybeSingle();

    if (error || !data) {
      return { ...DEFAULT_APP_CONFIG };
    }
    return normalizeAppConfig(data);
  } catch {
    return { ...DEFAULT_APP_CONFIG };
  }
}

/**
 * Fetches total active profiles nationwide via `get_nationwide_profiles_count()` RPC.
 * Non-blocking and returns `null` on failure.
 */
export async function fetchNationwideProfilesCountRpc(): Promise<number | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabase.rpc('get_nationwide_profiles_count');
    if (error) return null;
    const raw = Array.isArray(data) ? data[0] : data;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return Math.max(0, Math.floor(raw));
    }
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : null;
    }
    if (raw && typeof raw === 'object') {
      const val = Object.values(raw as Record<string, unknown>)[0];
      if (typeof val === 'number' && Number.isFinite(val)) {
        return Math.max(0, Math.floor(val));
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Fetches real live community metrics via `get_live_community_stats()` RPC.
 * Non-blocking and returns `null` on failure.
 */
export async function fetchLiveCommunityStatsRpc(): Promise<LiveCommunityStats | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabase.rpc('get_live_community_stats');
    if (error || !data) return null;
    return normalizeLiveCommunityStats(data);
  } catch {
    return null;
  }
}
