import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const env = (import.meta.env ?? {}) as Record<string, string | undefined>;

export const SUPABASE_URL =
  env.VITE_SUPABASE_URL || 'https://fcdexgbbrqczhtwgrnat.supabase.co';

export const SUPABASE_KEY =
  env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_7jU5YgcPrBkqdWZ4Rh43tw_3X9aIwP9';

export const supabase: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});
