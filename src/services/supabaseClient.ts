import type { SupabaseClient } from '@supabase/supabase-js';
import { isValidSupabaseClientEnv, supabase } from '../lib/supabase';

export type SupabaseConnectionStatus = 'checking' | 'connected' | 'local_demo';

export interface SupabaseEnvConfig {
  url: string | null;
  anonKey: string | null;
  isConfigured: boolean;
}

/**
 * Reads client-safe Supabase configuration strictly from `VITE_SUPABASE_URL`
 * and `VITE_SUPABASE_ANON_KEY` (never `service_role`, never hardcoded keys).
 */
export function readSupabaseEnv(
  env: Record<string, string | undefined> = (import.meta.env ?? {}) as Record<
    string,
    string | undefined
  >
): SupabaseEnvConfig {
  const url = (env.VITE_SUPABASE_URL ?? '').trim();
  const anonKey = (env.VITE_SUPABASE_ANON_KEY ?? '').trim();
  const isConfigured = isValidSupabaseClientEnv(url, anonKey);

  return {
    url: isConfigured ? url : null,
    anonKey: isConfigured ? anonKey : null,
    isConfigured,
  };
}

export function getSupabaseClient(): SupabaseClient {
  return supabase;
}

export async function verifySupabaseConnection(): Promise<{
  status: SupabaseConnectionStatus;
  detail: string;
}> {
  const config = readSupabaseEnv();
  if (!config.isConfigured) {
    return {
      status: 'local_demo',
      detail: 'Sunucu yapılandırması bekleniyor.',
    };
  }

  try {
    const { error } = await supabase.auth.getSession();
    if (error) {
      return {
        status: 'local_demo',
        detail: `Oturum kontrolü yapılamadı (${error.message}).`,
      };
    }

    return {
      status: 'connected',
      detail: 'Karşılaş canlı altyapısı aktif.',
    };
  } catch {
    return {
      status: 'local_demo',
      detail: 'Ağ erişimi sınırlı.',
    };
  }
}

export { supabase };
