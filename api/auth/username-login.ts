import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  RATE_LIMIT_UNAVAILABLE_ERROR,
  extractClientIp,
  hashClientIp,
  type ApiRequest,
  type ApiResponse,
} from './username-signup';

export const LOGIN_RATE_LIMIT_ERROR =
  'Çok fazla başarısız giriş denemesi. Lütfen biraz sonra tekrar dene.';
export const GENERIC_LOGIN_ERROR = 'Kullanıcı adı veya şifre hatalı.';
export const MAX_LOGIN_IDENTIFIER_LENGTH = 128;
export const MAX_LOGIN_PASSWORD_LENGTH = 256;

function parseJsonBody(rawBody: unknown): Record<string, unknown> | null {
  if (!rawBody) return null;
  let parsed: unknown = rawBody;
  if (typeof rawBody === 'string') {
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Record<string, unknown>;
}

export interface UsernameLoginHandlerDeps {
  env?: Record<string, string | undefined>;
  createAdminClient?: (url: string, serviceRoleKey: string) => SupabaseClient;
  createAnonClient?: (url: string, anonKey: string) => SupabaseClient;
}

export function createUsernameLoginHandler(deps: UsernameLoginHandlerDeps = {}) {
  return async function handleUsernameLogin(req: ApiRequest, res: ApiResponse) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Yalnızca POST isteği desteklenir.' });
    }

    const body = parseJsonBody(req.body);
    if (!body) {
      return res.status(400).json({ error: 'Geçersiz istek gövdesi.' });
    }

    const identifier = typeof body.identifier === 'string' ? body.identifier.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Lütfen kullanıcı adı ve şifreni gir.' });
    }

    if (
      identifier.length > MAX_LOGIN_IDENTIFIER_LENGTH ||
      password.length > MAX_LOGIN_PASSWORD_LENGTH
    ) {
      return res.status(400).json({ error: 'Kullanıcı adı veya şifre geçersiz uzunlukta.' });
    }

    const env = deps.env ?? process.env;
    const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
    const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const anonKey = (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim();
    const ipHashSalt = (env.IP_HASH_SALT || serviceRoleKey).trim();

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return res.status(500).json({
        error: 'Sunucu yapılandırması eksik. Giriş işlemi şu an gerçekleştirilemiyor.',
      });
    }

    const adminClient = deps.createAdminClient
      ? deps.createAdminClient(supabaseUrl, serviceRoleKey)
      : createClient(supabaseUrl, serviceRoleKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });

    // IP-based brute-force protection: max 15 attempts per 10 minutes
    const ipHash = hashClientIp(extractClientIp(req.headers), ipHashSalt);
    const { data: allowed, error: rateError } = await adminClient.rpc('check_ip_rate_limit', {
      p_ip_hash: ipHash,
      p_action: 'login',
      p_max_requests: 15,
      p_window_seconds: 600,
    });

    if (rateError) {
      console.error('[Karşılaş /api/auth/username-login] IP rate-limit check failed:', rateError.message);
      return res.status(503).json({ error: RATE_LIMIT_UNAVAILABLE_ERROR });
    }

    if (allowed !== true) {
      return res.status(429).json({ error: LOGIN_RATE_LIMIT_ERROR });
    }

    let resolvedEmail: string | null = null;

    if (identifier.includes('@')) {
      resolvedEmail = identifier.toLowerCase();
    } else {
      const normalizedUsername = identifier.toLowerCase();
      const { data: profileRow, error: profileError } = await adminClient
        .from('profiles')
        .select('id')
        .ilike('username', normalizedUsername)
        .limit(1)
        .maybeSingle();

      if (profileError || !profileRow?.id) {
        // Generic 401 prevents username/email enumeration
        return res.status(401).json({ error: GENERIC_LOGIN_ERROR });
      }

      const { data: userRes, error: userErr } = await adminClient.auth.admin.getUserById(
        profileRow.id
      );

      if (userErr || !userRes?.user?.email) {
        return res.status(401).json({ error: GENERIC_LOGIN_ERROR });
      }

      resolvedEmail = userRes.user.email;
    }

    const anonClient = deps.createAnonClient
      ? deps.createAnonClient(supabaseUrl, anonKey)
      : createClient(supabaseUrl, anonKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });

    const { data: signInData, error: signInError } = await anonClient.auth.signInWithPassword({
      email: resolvedEmail,
      password,
    });

    if (signInError || !signInData?.session?.access_token || !signInData?.session?.refresh_token) {
      return res.status(401).json({ error: GENERIC_LOGIN_ERROR });
    }

    // NEVER return resolvedEmail to the client (KVKK & anti-oracle)
    return res.status(200).json({
      session: {
        access_token: signInData.session.access_token,
        refresh_token: signInData.session.refresh_token,
      },
    });
  };
}

export default createUsernameLoginHandler();
