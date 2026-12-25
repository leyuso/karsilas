import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  RATE_LIMIT_UNAVAILABLE_ERROR,
  extractClientIp,
  generateRecoveryCode,
  hashClientIp,
  hashRecoveryCode,
  normalizeRecoveryCode,
  type ApiRequest,
  type ApiResponse,
} from './username-signup';

export const RECOVER_RATE_LIMIT_ERROR =
  'Çok fazla şifre kurtarma denemesi yapıldı. Lütfen 15 dakika sonra tekrar dene.';
export const GENERIC_RECOVER_ERROR = 'Kullanıcı adı veya kurtarma kodu hatalı.';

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

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface RecoverHandlerDeps {
  env?: Record<string, string | undefined>;
  createAdminClient?: (url: string, serviceRoleKey: string) => SupabaseClient;
  generateCode?: () => string;
}

export function createRecoverHandler(deps: RecoverHandlerDeps = {}) {
  return async function handleRecover(req: ApiRequest, res: ApiResponse) {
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

    const rawUsername = typeof body.username === 'string' ? body.username.trim().replace(/^@+/, '') : '';
    const rawRecoveryCode = typeof body.recovery_code === 'string' ? body.recovery_code : '';
    const newPassword = typeof body.new_password === 'string' ? body.new_password : '';

    if (
      !rawUsername ||
      rawUsername.length > 128 ||
      rawRecoveryCode.length > 64 ||
      !normalizeRecoveryCode(rawRecoveryCode)
    ) {
      return res.status(400).json({ error: 'Lütfen kullanıcı adını ve kurtarma kodunu gir.' });
    }

    if (newPassword.length < 6 || newPassword.length > 128) {
      return res.status(400).json({ error: 'Yeni şifre en az 6 karakter olmalıdır.' });
    }

    const env = deps.env ?? process.env;
    const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
    const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const ipHashSalt = (env.IP_HASH_SALT || serviceRoleKey).trim();

    if (!supabaseUrl || !serviceRoleKey) {
      return res.status(500).json({
        error: 'Sunucu yapılandırması eksik. Kurtarma işlemi şu an gerçekleştirilemiyor.',
      });
    }

    const adminClient = deps.createAdminClient
      ? deps.createAdminClient(supabaseUrl, serviceRoleKey)
      : createClient(supabaseUrl, serviceRoleKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });

    // IP-based brute-force protection: max 5 attempts per 15 minutes
    const ipHash = hashClientIp(extractClientIp(req.headers), ipHashSalt);
    const { data: allowed, error: rateError } = await adminClient.rpc('check_ip_rate_limit', {
      p_ip_hash: ipHash,
      p_action: 'recover',
      p_max_requests: 5,
      p_window_seconds: 900,
    });

    if (rateError) {
      console.error('[Karşılaş /api/auth/recover] IP rate-limit check failed:', rateError.message);
      return res.status(503).json({ error: RATE_LIMIT_UNAVAILABLE_ERROR });
    }

    if (allowed !== true) {
      return res.status(429).json({ error: RECOVER_RATE_LIMIT_ERROR });
    }

    const normalizedUsername = rawUsername.toLowerCase();
    const { data: profileRow, error: profileErr } = await adminClient
      .from('profiles')
      .select('id')
      .ilike('username', normalizedUsername)
      .limit(1)
      .maybeSingle();

    if (profileErr || !profileRow?.id) {
      return res.status(401).json({ error: GENERIC_RECOVER_ERROR });
    }

    const userId = profileRow.id as string;

    const { data: recoveryRow, error: recoveryErr } = await adminClient
      .from('user_recovery_codes')
      .select('code_hash')
      .eq('user_id', userId)
      .is('used_at', null)
      .limit(1)
      .maybeSingle();

    const storedHash =
      typeof (recoveryRow as { code_hash?: unknown } | null)?.code_hash === 'string'
        ? ((recoveryRow as { code_hash: string }).code_hash).trim()
        : '';

    const candidateHash = hashRecoveryCode(rawRecoveryCode, ipHashSalt);
    if (recoveryErr || !storedHash || !timingSafeHexEqual(storedHash, candidateHash)) {
      return res.status(401).json({ error: GENERIC_RECOVER_ERROR });
    }

    const { error: updatePwErr } = await adminClient.auth.admin.updateUserById(userId, {
      password: newPassword,
    });

    if (updatePwErr) {
      return res.status(500).json({
        error: 'Şifre güncellenemedi. Lütfen tekrar dene.',
      });
    }

    // Rotate recovery code immediately so old code can never be reused
    const newRecoveryCode = deps.generateCode ? deps.generateCode() : generateRecoveryCode();
    const newCodeHash = hashRecoveryCode(newRecoveryCode, ipHashSalt);

    const { error: rotateErr } = await adminClient.from('user_recovery_codes').upsert(
      {
        user_id: userId,
        code_hash: newCodeHash,
        used_at: null,
      },
      { onConflict: 'user_id' }
    );

    if (rotateErr) {
      return res.status(500).json({
        error: 'Şifren güncellendi ancak yeni kurtarma kodu oluşturulamadı. Lütfen destek ile iletişime geç.',
      });
    }

    return res.status(200).json({
      ok: true,
      new_recovery_code: newRecoveryCode,
    });
  };
}

export default createRecoverHandler();
