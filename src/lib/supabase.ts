import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const env = (import.meta.env ?? {}) as Record<string, string | undefined>;

/**
 * Pure client-side Supabase configuration resolved strictly from
 * `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
 * Never hardcode project credentials or expose `service_role` keys here.
 */
export const SUPABASE_URL: string = (env.VITE_SUPABASE_URL ?? '').trim();
export const SUPABASE_ANON_KEY: string = (env.VITE_SUPABASE_ANON_KEY ?? '').trim();
export const SUPABASE_KEY: string = SUPABASE_ANON_KEY;

export function isValidSupabaseClientEnv(
  url: string | null | undefined,
  anonKey: string | null | undefined
): boolean {
  const cleanUrl = (url ?? '').trim();
  const cleanKey = (anonKey ?? '').trim();
  const validUrl = cleanUrl.startsWith('https://') || cleanUrl.startsWith('http://');
  return validUrl && cleanKey.length > 0;
}

export const isSupabaseConfigured: boolean = isValidSupabaseClientEnv(
  SUPABASE_URL,
  SUPABASE_ANON_KEY
);

/**
 * Inert non-secret placeholder used ONLY when env vars are absent (e.g., local unit tests
 * or unconfigured preview boot) so `createClient` never crashes the React tree on import.
 */
const UNCONFIGURED_FALLBACK_URL = 'https://unconfigured.supabase.invalid';
const UNCONFIGURED_FALLBACK_KEY = 'anon-key-not-configured';

export const SUPABASE_CLIENT_URL: string = isSupabaseConfigured
  ? SUPABASE_URL
  : UNCONFIGURED_FALLBACK_URL;

if (!isSupabaseConfigured && typeof window !== 'undefined') {
  console.warn(
    '[Karşılaş] Supabase istemcisi yapılandırılmamış: VITE_SUPABASE_URL ve VITE_SUPABASE_ANON_KEY tanımlanmalıdır.'
  );
}

export const supabase: SupabaseClient = createClient(
  SUPABASE_CLIENT_URL,
  isSupabaseConfigured ? SUPABASE_ANON_KEY : UNCONFIGURED_FALLBACK_KEY,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  }
);
