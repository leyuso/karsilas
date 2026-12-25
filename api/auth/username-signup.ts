import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  containsTurkishProfanity,
  normalizeUsername,
  validateUsername,
} from '../../src/utils/contentSafety.js';

export interface ApiRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface ApiResponse {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ApiResponse;
  json: (payload: unknown) => unknown;
}

export const SIGNUP_RATE_LIMIT_ERROR =
  'Bu ağ üzerinden kısa sürede çok fazla hesap oluşturuldu. Lütfen daha sonra tekrar dene.';
export const USERNAME_TAKEN_ERROR = 'Bu kullanıcı adı zaten kullanılıyor.';
export const UNDERAGE_SIGNUP_ERROR =
  "Karşılaş'a katılabilmek için en az 18 yaşında olmalısın.";

export const SIGNUPS_DISABLED_ERROR = 'Yeni kayıtlar kısa süreliğine durduruldu.';
export const RATE_LIMIT_UNAVAILABLE_ERROR =
  'Güvenlik kontrolü şu an yapılamıyor. Lütfen biraz sonra tekrar dene.';

function readHeaderValue(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string
): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== target) continue;
    const raw = Array.isArray(value) ? value[0] : value;
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
  }
  return '';
}

function isPrivateOrLoopbackIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^::ffff:/, '');
  if (!ip) return true;
  if (ip === '::1' || ip === '0.0.0.0' || ip === 'localhost') return true;
  if (ip.startsWith('10.') || ip.startsWith('127.') || ip.startsWith('169.254.') || ip.startsWith('192.168.')) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) {
    return true;
  }
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:')) {
    return true;
  }
  return false;
}

function pickRightmostTrustedIp(rawList: string): string {
  const parts = rawList
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return '';
  for (let i = parts.length - 1; i >= 0; i--) {
    if (!isPrivateOrLoopbackIp(parts[i])) {
      return parts[i];
    }
  }
  return parts[parts.length - 1];
}

export function extractClientIp(
  headers?: Record<string, string | string[] | undefined>
): string {
  if (!headers) return 'unknown';

  // Prefer trusted platform-injected edge headers over client-spoofable leftmost XFF
  const vercelForwarded = readHeaderValue(headers, 'x-vercel-forwarded-for');
  if (vercelForwarded) {
    const picked = pickRightmostTrustedIp(vercelForwarded);
    if (picked) return picked;
  }

  const cfConnectingIp = readHeaderValue(headers, 'cf-connecting-ip');
  if (cfConnectingIp) return cfConnectingIp;

  const realIp = readHeaderValue(headers, 'x-real-ip');
  if (realIp) return realIp;

  // Fallback to rightmost non-private proxy hop in X-Forwarded-For (resists leftmost client spoofing)
  const forwarded = readHeaderValue(headers, 'x-forwarded-for');
  if (forwarded) {
    const picked = pickRightmostTrustedIp(forwarded);
    if (picked) return picked;
  }

  return 'unknown';
}

export function hashClientIp(ip: string, salt: string): string {
  return crypto.createHash('sha256').update(`${ip}${salt}`).digest('hex');
}

const RECOVERY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates a cryptographically random one-time KVKK recovery code formatted as
 * `KRS-XXXX-XXXX-XXXX` using an unambiguous uppercase alphabet.
 */
export function generateRecoveryCode(): string {
  const bytes = crypto.randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i++) {
    chars += RECOVERY_CODE_ALPHABET[bytes[i] % RECOVERY_CODE_ALPHABET.length];
  }
  return `KRS-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function hashRecoveryCode(rawCode: string, salt: string): string {
  const normalized = normalizeRecoveryCode(rawCode);
  return crypto.createHash('sha256').update(`${normalized}${salt}`).digest('hex');
}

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

function calculateAgeFromIsoDate(raw: string, nowDate: Date = new Date()): number | null {
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const [yStr, mStr, dStr] = trimmed.split('-');
  const year = Number(yStr);
  const month = Number(mStr);
  const day = Number(dStr);
  const parsed = new Date(year, month - 1, day);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day ||
    year < 1900
  ) {
    return null;
  }

  const today = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  if (parsed > today) return -1;

  let age = today.getFullYear() - year;
  const monthDiff = today.getMonth() - (month - 1);
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < day)) {
    age -= 1;
  }
  return age;
}

export interface UsernameSignupHandlerDeps {
  env?: Record<string, string | undefined>;
  createAdminClient?: (url: string, serviceRoleKey: string) => SupabaseClient;
  createAnonClient?: (url: string, anonKey: string) => SupabaseClient;
  nowDate?: () => Date;
}

export function createUsernameSignupHandler(deps: UsernameSignupHandlerDeps = {}) {
  return async function handleUsernameSignup(req: ApiRequest, res: ApiResponse) {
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

    const rawUsername = typeof body.username === 'string' ? body.username : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const birthDate = typeof body.birth_date === 'string' ? body.birth_date.trim() : '';
    const kvkkAccepted = body.kvkk_accepted === true;
    const rawDisplayName =
      typeof body.display_name === 'string'
        ? body.display_name.trim()
        : typeof body.full_name === 'string'
          ? body.full_name.trim()
          : '';
    const rawGender = typeof body.gender === 'string' ? body.gender.trim() : '';
    const gender =
      rawGender === 'male' || rawGender === 'female' || rawGender === 'prefer_not_to_say'
        ? rawGender
        : 'prefer_not_to_say';
    const profession =
      typeof body.profession === 'string' && body.profession.trim().length > 0
        ? body.profession.trim().slice(0, 40)
        : null;

    const usernameCheck = validateUsername(rawUsername);
    if (!usernameCheck.ok) {
      return res.status(400).json({ error: usernameCheck.error });
    }
    const username = normalizeUsername(rawUsername);

    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'Şifre en az 6 karakter olmalıdır.' });
    }

    const age = calculateAgeFromIsoDate(birthDate, deps.nowDate ? deps.nowDate() : new Date());
    if (age === null || age < 0) {
      return res.status(400).json({ error: 'Lütfen geçerli bir doğum tarihi girin.' });
    }
    if (age < 18) {
      return res.status(400).json({ error: UNDERAGE_SIGNUP_ERROR });
    }

    if (!kvkkAccepted) {
      return res.status(400).json({
        error: 'Devam etmek için KVKK aydınlatma metnini onaylaman gerekiyor.',
      });
    }

    const displayName = (rawDisplayName || username).slice(0, 50);
    if (containsTurkishProfanity(displayName)) {
      return res.status(400).json({ error: 'Küfür, argo veya saygısız ifadeler kullanılamaz.' });
    }
    if (profession && containsTurkishProfanity(profession)) {
      return res.status(400).json({ error: 'Küfür, argo veya saygısız ifadeler kullanılamaz.' });
    }

    const env = deps.env ?? process.env;
    const supabaseUrl = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim();
    const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const anonKey = (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim();
    const ipHashSalt = (env.IP_HASH_SALT || serviceRoleKey).trim();

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      return res.status(500).json({
        error: 'Sunucu yapılandırması eksik. Kayıt işlemi şu an gerçekleştirilemiyor.',
      });
    }

    const adminClient = deps.createAdminClient
      ? deps.createAdminClient(supabaseUrl, serviceRoleKey)
      : createClient(supabaseUrl, serviceRoleKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });

    // IP-based anti-fake-account rate limits (max 3/day AND max 2/10 min)
    const ipHash = hashClientIp(extractClientIp(req.headers), ipHashSalt);
    const [dailyLimitRes, burstLimitRes] = await Promise.all([
      adminClient.rpc('check_ip_rate_limit', {
        p_ip_hash: ipHash,
        p_action: 'signup_daily',
        p_max_requests: 3,
        p_window_seconds: 86400,
      }),
      adminClient.rpc('check_ip_rate_limit', {
        p_ip_hash: ipHash,
        p_action: 'signup_burst',
        p_max_requests: 2,
        p_window_seconds: 600,
      }),
    ]);

    if (dailyLimitRes.error || burstLimitRes.error) {
      console.error(
        '[Karşılaş /api/auth/username-signup] IP rate-limit check failed:',
        dailyLimitRes.error?.message ?? burstLimitRes.error?.message
      );
      return res.status(503).json({ error: RATE_LIMIT_UNAVAILABLE_ERROR });
    }

    if (dailyLimitRes.data !== true || burstLimitRes.data !== true) {
      return res.status(429).json({ error: SIGNUP_RATE_LIMIT_ERROR });
    }

    // Enforce server-side `app_config.signups_enabled` gate before creating a new account
    try {
      const appConfigQuery = adminClient
        .from('app_config')
        .select('signups_enabled, maintenance_message');
      if (typeof appConfigQuery?.eq === 'function') {
        const { data: configRow } = await appConfigQuery.eq('id', true).maybeSingle();
        if (configRow && (configRow as { signups_enabled?: unknown }).signups_enabled === false) {
          const customMessage =
            typeof (configRow as { maintenance_message?: unknown }).maintenance_message === 'string'
              ? ((configRow as { maintenance_message: string }).maintenance_message).trim()
              : '';
          return res.status(403).json({
            error: customMessage || SIGNUPS_DISABLED_ERROR,
          });
        }
      }
    } catch {
      // Allow signup to proceed if app_config table/row is not yet seeded
    }

    // Check username uniqueness against public.profiles (case-insensitive)
    const { data: existingProfile, error: lookupError } = await adminClient
      .from('profiles')
      .select('id')
      .ilike('username', username)
      .limit(1)
      .maybeSingle();

    if (lookupError) {
      return res.status(500).json({
        error: 'Kullanıcı adı kontrol edilemedi. Lütfen tekrar dene.',
      });
    }

    if (existingProfile?.id) {
      return res.status(409).json({ error: USERNAME_TAKEN_ERROR });
    }

    const syntheticEmail = `${username}@users.karsilas.internal`;
    const kvkkAcceptedAt = new Date().toISOString();

    const { data: createdData, error: createError } = await adminClient.auth.admin.createUser({
      email: syntheticEmail,
      password,
      email_confirm: true,
      user_metadata: {
        username,
        nickname: displayName,
        display_name: displayName,
        full_name: displayName,
        birth_date: birthDate,
        gender,
        profession,
        radar_scope: 'turkey',
        kvkk_accepted_at: kvkkAcceptedAt,
      },
    });

    if (createError || !createdData?.user?.id) {
      const msg = (createError?.message || '').toLowerCase();
      if (msg.includes('already') || msg.includes('exists') || msg.includes('duplicate')) {
        return res.status(409).json({ error: USERNAME_TAKEN_ERROR });
      }
      return res.status(400).json({
        error: 'Hesap oluşturulamadı. Lütfen bilgilerini kontrol edip tekrar dene.',
      });
    }

    const newUserId = createdData.user.id;

    // Persist profile row with normalized username (never sending locked city/district columns)
    const { error: profileUpsertError } = await adminClient.from('profiles').upsert(
      {
        id: newUserId,
        username,
        display_name: displayName,
        nickname: displayName,
        full_name: displayName,
        birth_date: birthDate,
        age,
        gender,
        profession,
        category: 'coffee',
        bio: 'Şu an yakın çevrede sohbete açığım.',
        radar_scope: 'turkey',
        kvkk_accepted_at: kvkkAcceptedAt,
      },
      { onConflict: 'id' }
    );

    if (profileUpsertError) {
      const msg = (profileUpsertError.message || '').toLowerCase();
      if (msg.includes('duplicate') || msg.includes('unique')) {
        // Roll back newly created auth user if username raced
        try {
          await adminClient.auth.admin.deleteUser(newUserId);
        } catch {
          // ignore cleanup errors
        }
        return res.status(409).json({ error: USERNAME_TAKEN_ERROR });
      }
    }

    // Generate and store hashed one-time KVKK recovery code (plaintext returned once)
    const recoveryCode = generateRecoveryCode();
    const codeHash = hashRecoveryCode(recoveryCode, ipHashSalt);
    await adminClient.from('user_recovery_codes').upsert(
      {
        user_id: newUserId,
        code_hash: codeHash,
        used_at: null,
      },
      { onConflict: 'user_id' }
    );

    // Create a standard session via anon client
    const anonClient = deps.createAnonClient
      ? deps.createAnonClient(supabaseUrl, anonKey)
      : createClient(supabaseUrl, anonKey, {
          auth: { autoRefreshToken: false, persistSession: false },
        });

    const { data: signInData, error: signInError } = await anonClient.auth.signInWithPassword({
      email: syntheticEmail,
      password,
    });

    if (signInError || !signInData?.session?.access_token || !signInData?.session?.refresh_token) {
      return res.status(500).json({
        error: 'Hesap oluşturuldu ancak oturum başlatılamadı. Lütfen kullanıcı adınla giriş yap.',
      });
    }

    return res.status(200).json({
      session: {
        access_token: signInData.session.access_token,
        refresh_token: signInData.session.refresh_token,
      },
      user: {
        id: newUserId,
        username,
      },
      recovery_code: recoveryCode,
    });
  };
}

export default createUsernameSignupHandler();
