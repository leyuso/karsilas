/**
 * Karşılaş Authentication Service (Native Supabase Auth + public.profiles Upsert)
 * - Email/Password sign up, sign in, password reset, and Google OAuth via Supabase Auth ONLY
 * - Strict 18+ age verification via birth date
 * - Strong password policy (8+ chars, uppercase, lowercase, number, special char)
 * - Two-step registration: Step 1 Account Details -> Step 2 Profile Photos (up to 3)
 * - Every registration upserts own row in `public.profiles` with `id: session.user.id`,
 *   `display_name`, `nickname`, `full_name`, `gender`, `birth_date` (YYYY-MM-DD), and `kvkk_accepted_at`
 */

import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { getCentralizedSession, resetCentralizedSessionGate } from './sessionGate';
import { clearStartupCache } from '../utils/startupPerformance';
import {
  checkProfanityOrAbuse,
  findPresetAvatar,
  formatPresetAvatarValue,
  getDefaultAvatarForGender,
} from './complianceService';
import {
  cleanupRemovedOwnedProfilePhotos,
  clearLocalUserPhotoUrls,
  ensureUserProfileUpsert,
  fetchUserProfileFromSupabase,
  normalizeGender,
  recordUserConsentsRpc,
  saveLocalUserPhotoUrls,
  uploadCompressedPhotoBlobToSupabase,
  uploadCompressedPhotoBlobWithResult,
} from './betaSupabaseService';
import { clearLocationCaches } from './locationService';
import { sanitizeDisplayUnicode } from '../utils/contentSafety';
import {
  isValidPersistablePhotoUrl,
  sanitizeProfilePhotoUrls,
} from './radarDiscoveryService';
import { CURRENT_KVKK_VERSION } from '../constants/legal';
import { clearPendingOAuthConsents, savePendingOAuthConsents } from '../utils/legalConsent';
import type { Gender, IntentId, RadiusMeters } from '../types/radar';
import {
  PASSWORD_UPDATED_SUCCESS_MESSAGE,
  RECOVERY_LINK_EXPIRED_ERROR,
  validateRecoveryNewPassword,
} from './passwordRecoveryService';
import { cacheUserNickname, clearPersistedUserPrefs } from '../utils/userId';
import {
  resetPushSessionSyncFlag,
  unsubscribeFromPushNotifications,
} from '../utils/pushNotifications';
import {
  TURKISH_EMAIL_CHAR_ERROR,
  hasTurkishEmailCharacters,
  translateAuthError,
} from '../utils/authErrors';
import { isRateLimitError } from '../utils/clientSecurityGuards';
import {
  MAX_ADULT_AGE,
  MIN_ADULT_AGE,
  getDaysInMonth,
  getIstanbulDateParts,
} from '../utils/birthDatePicker';
import {
  OTP_INVALID_OR_EXPIRED_ERROR,
  OTP_LENGTH,
  hasConfirmedEmailSession,
  mapResendOtpError,
  sanitizeOtpDigits,
} from '../utils/emailOtpLogic';

export interface AuthSession {
  userId: string;
  username?: string | null;
  email: string;
  emailConfirmedAt?: string | null;
  nickname: string;
  age?: number;
  birthDate?: string;
  gender?: Gender;
  profession?: string;
  category?: IntentId;
  statusNote?: string;
  avatarUrl?: string;
  photoUrls?: string[];
  radiusMeters?: RadiusMeters;
  isNewAccount: boolean;
  isDemoSession: boolean;
  provider?: 'email' | 'google';
  metadataKvkkVersion?: string | null;
  metadataExplicitConsentAt?: string | null;
  signedInAt: number;
}

export interface SignUpPhotoInput {
  id: string;
  src: string;
  blob?: Blob;
}

export interface BetaSignUpPayload {
  fullName: string;
  gender?: Gender | '';
  profession?: string;
  birthDate: string;
  email: string;
  password: string;
  photos?: SignUpPhotoInput[];
  captchaToken?: string;
}

export interface BetaSignInPayload {
  email: string;
  password: string;
  captchaToken?: string;
}

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export interface PasswordStrengthStatus {
  minLength: boolean;
  hasUppercase: boolean;
  hasLowercase: boolean;
  hasNumber: boolean;
  hasSpecial: boolean;
  valid: boolean;
}

export interface AuthActionResult {
  ok: boolean;
  error?: string;
  info?: string;
  session?: AuthSession;
  requiresEmailVerification?: boolean;
  pendingEmail?: string;
  recoveryCode?: string;
  redirecting?: boolean;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UPPERCASE_REGEX = /[A-ZÇĞİÖŞÜ]/;
const LOWERCASE_REGEX = /[a-zçğıöşü]/;
const NUMBER_REGEX = /[0-9]/;
const SPECIAL_CHAR_REGEX = /[^A-Za-zÇĞİÖŞÜçğıöşü0-9\s]/;

export const MIN_PASSWORD_LENGTH = 8;
export const MIN_SIGNUP_PASSWORD_LENGTH = MIN_PASSWORD_LENGTH;

export const EMAIL_CONFIRMATION_NOTICE =
  'Kayıt başarılı! Giriş yapmak için e-posta adresine gelen onay bağlantısına tıkla.';

export const UNDERAGE_WARNING_MESSAGE =
  "Karşılaş'a katılabilmek için en az 18 yaşında olmalısın.";

const MISSING_CONFIG_ERROR =
  'Sunucu bağlantısı yapılandırılmamış. Lütfen daha sonra tekrar dene.';

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateEmail(raw: string): ValidationResult {
  const trimmed = raw.trim();
  if (hasTurkishEmailCharacters(trimmed)) {
    return { valid: false, error: TURKISH_EMAIL_CHAR_ERROR };
  }
  if (!EMAIL_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: 'Geçersiz e-posta adresi. Türkçe karakter kullanmadan geçerli bir e-posta girin.',
    };
  }
  return { valid: true };
}

export function checkPasswordStrength(password: string): PasswordStrengthStatus {
  const minLength = password.length >= MIN_PASSWORD_LENGTH;
  const hasUppercase = UPPERCASE_REGEX.test(password);
  const hasLowercase = LOWERCASE_REGEX.test(password);
  const hasNumber = NUMBER_REGEX.test(password);
  const hasSpecial = SPECIAL_CHAR_REGEX.test(password);
  return {
    minLength,
    hasUppercase,
    hasLowercase,
    hasNumber,
    hasSpecial,
    valid: minLength && hasUppercase && hasLowercase && hasNumber && hasSpecial,
  };
}

export function validatePassword(password: string): ValidationResult {
  const status = checkPasswordStrength(password);
  if (!status.minLength) {
    return {
      valid: false,
      error: `Şifre en az ${MIN_PASSWORD_LENGTH} karakter olmalıdır.`,
    };
  }
  if (!status.hasUppercase) {
    return { valid: false, error: 'Şifre en az 1 büyük harf (A-Z) içermelidir.' };
  }
  if (!status.hasLowercase) {
    return { valid: false, error: 'Şifre en az 1 küçük harf (a-z) içermelidir.' };
  }
  if (!status.hasNumber) {
    return { valid: false, error: 'Şifre en az 1 rakam (0-9) içermelidir.' };
  }
  if (!status.hasSpecial) {
    return {
      valid: false,
      error: 'Şifre en az 1 özel karakter (ör. !@#$%^&*._-) içermelidir.',
    };
  }
  return { valid: true };
}

export function validateSignUpPassword(password: string): ValidationResult {
  return validatePassword(password);
}

export function validateLoginPassword(password: string): ValidationResult {
  if (!password.trim()) {
    return { valid: false, error: 'Lütfen şifrenizi girin.' };
  }
  return { valid: true };
}

export function validateFullName(raw: string): ValidationResult {
  const trimmed = sanitizeDisplayUnicode(raw).trim();
  if (trimmed.length < 2) {
    return { valid: false, error: 'Ad Soyad en az 2 karakter olmalıdır.' };
  }
  if (trimmed.length > 50) {
    return { valid: false, error: 'Ad Soyad en fazla 50 karakter olabilir.' };
  }
  const mod = checkProfanityOrAbuse(trimmed);
  if (mod.blocked) {
    return { valid: false, error: mod.error };
  }
  return { valid: true };
}

export function calculateAgeFromBirthDate(
  raw: string,
  nowDate: Date = new Date()
): number | null {
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return null;
  }
  const [yearStr, monthStr, dayStr] = trimmed.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1900 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > getDaysInMonth(year, month)
  ) {
    return null;
  }

  const today = getIstanbulDateParts(nowDate);
  if (
    year > today.year ||
    (year === today.year && (month > today.month || (month === today.month && day > today.day)))
  ) {
    return -1;
  }

  let age = today.year - year;
  if (today.month < month || (today.month === month && today.day < day)) {
    age -= 1;
  }
  return age;
}

export function validateBirthDate(
  raw: string,
  nowDate: Date = new Date()
): ValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, error: 'Lütfen doğum tarihinizi seçin.' };
  }
  const age = calculateAgeFromBirthDate(trimmed, nowDate);
  if (age === null) {
    return { valid: false, error: 'Lütfen geçerli bir doğum tarihi girin.' };
  }
  if (age < 0) {
    return { valid: false, error: 'Doğum tarihi ileri bir tarih olamaz.' };
  }
  if (age > MAX_ADULT_AGE) {
    return { valid: false, error: 'Lütfen geçerli bir doğum tarihi girin.' };
  }
  if (age < MIN_ADULT_AGE) {
    return { valid: false, error: UNDERAGE_WARNING_MESSAGE };
  }
  return { valid: true };
}

export function validateGender(raw?: Gender | '' | null): ValidationResult {
  if (raw !== 'male' && raw !== 'female' && raw !== 'prefer_not_to_say') {
    return { valid: false, error: 'Lütfen cinsiyetini seç.' };
  }
  return { valid: true };
}

export function validateProfession(raw?: string | null): ValidationResult {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return { valid: true };
  if (trimmed.length < 2) {
    return { valid: false, error: 'Meslek en az 2 karakter olmalıdır.' };
  }
  if (trimmed.length > 40) {
    return { valid: false, error: 'Meslek en fazla 40 karakter olabilir.' };
  }
  const mod = checkProfanityOrAbuse(trimmed);
  if (mod.blocked) {
    return { valid: false, error: mod.error };
  }
  return { valid: true };
}

export function validateBetaSignIn(payload: BetaSignInPayload): ValidationResult {
  const emailCheck = validateEmail(payload.email);
  if (!emailCheck.valid) return emailCheck;
  return validateLoginPassword(payload.password);
}

export function validateEmailSignUp(
  payload: BetaSignUpPayload,
  nowDate: Date = new Date()
): ValidationResult {
  const emailCheck = validateEmail(payload.email);
  if (!emailCheck.valid) return emailCheck;

  const nameCheck = validateFullName(payload.fullName);
  if (!nameCheck.valid) return nameCheck;

  const genderCheck = validateGender(payload.gender);
  if (!genderCheck.valid) return genderCheck;

  const professionCheck = validateProfession(payload.profession);
  if (!professionCheck.valid) return professionCheck;

  const birthDateCheck = validateBirthDate(payload.birthDate, nowDate);
  if (!birthDateCheck.valid) return birthDateCheck;

  return validateSignUpPassword(payload.password);
}

export function validateBetaSignUp(
  payload: BetaSignUpPayload,
  nowDate: Date = new Date()
): ValidationResult {
  const nameCheck = validateFullName(payload.fullName);
  if (!nameCheck.valid) return nameCheck;

  const genderCheck = validateGender(payload.gender);
  if (!genderCheck.valid) return genderCheck;

  const professionCheck = validateProfession(payload.profession);
  if (!professionCheck.valid) return professionCheck;

  const birthDateCheck = validateBirthDate(payload.birthDate, nowDate);
  if (!birthDateCheck.valid) return birthDateCheck;

  const emailCheck = validateEmail(payload.email);
  if (!emailCheck.valid) return emailCheck;

  return validatePassword(payload.password);
}

export function validatePasswordChange(
  newPassword: string,
  confirmPassword: string
): ValidationResult {
  const pwCheck = validatePassword(newPassword);
  if (!pwCheck.valid) return pwCheck;

  if (newPassword !== confirmPassword) {
    return { valid: false, error: 'Yeni şifreler birbiriyle eşleşmiyor.' };
  }

  return { valid: true };
}

export function mapSupabaseAuthError(
  message?: string | null,
  fallback?: string,
  emailValue?: string | null
): string {
  if (emailValue && hasTurkishEmailCharacters(emailValue)) {
    return TURKISH_EMAIL_CHAR_ERROR;
  }
  if (!message?.trim()) {
    return fallback ? translateAuthError(fallback) : translateAuthError(null);
  }
  return translateAuthError(message, emailValue);
}

function normalizeIntent(raw?: string | null): IntentId {
  if (raw === 'coffee' || raw === 'cowork' || raw === 'event' || raw === 'social') {
    return raw;
  }
  return 'coffee';
}

function normalizeRadius(raw?: number | null): RadiusMeters {
  if (raw === 50 || raw === 150 || raw === 300 || raw === 500 || raw === 1000) {
    return raw;
  }
  if (typeof raw === 'number' && raw > 1000) {
    return 1000;
  }
  return 500;
}

function extractPhotoUrlsFromMetadata(meta?: Record<string, unknown>): string[] {
  const raw = meta?.photo_urls;
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, 3);
  }
  const oauthPicture =
    typeof meta?.avatar_url === 'string'
      ? meta.avatar_url
      : typeof meta?.picture === 'string'
        ? meta.picture
        : '';
  return oauthPicture.trim() ? [oauthPicture.trim()] : [];
}

/**
 * Builds the exact `public.profiles` registration payload matching the hardened schema.
 */
export function buildRegistrationProfilePayload(params: {
  userId: string;
  fullName: string;
  gender: Gender;
  birthDate: string;
  profession?: string;
  photos?: string[];
  kvkkAcceptedAt?: string;
}) {
  const cleanName = params.fullName.trim() || 'Kullanıcı';
  const cleanPhotos = sanitizeProfilePhotoUrls(params.photos ?? []);
  const computedAge = calculateAgeFromBirthDate(params.birthDate);

  return {
    userId: params.userId,
    displayName: cleanName,
    nickname: cleanName,
    birthDate: params.birthDate.trim(),
    age: computedAge !== null && computedAge >= 18 ? computedAge : undefined,
    gender: params.gender,
    profession: params.profession?.trim() || undefined,
    category: 'coffee' as IntentId,
    statusNote: 'Şu an yakın çevrede sohbete açığım.',
    avatarUrl: cleanPhotos[0] ?? null,
    photos: cleanPhotos,
    radarScope: 'turkey' as const,
    kvkkAcceptedAt: params.kvkkAcceptedAt ?? new Date().toISOString(),
  };
}

export async function buildSessionFromSupabaseUser(
  user: {
    id: string;
    email?: string | null;
    email_confirmed_at?: string | null;
    app_metadata?: Record<string, unknown>;
    user_metadata?: Record<string, unknown>;
  },
  fallbackNickname?: string,
  explicitPhotoUrls?: string[],
  overrides?: {
    gender?: Gender;
    profession?: string;
    birthDate?: string;
    kvkkAcceptedAt?: string;
    skipProfileFetch?: boolean;
  }
): Promise<AuthSession> {
  const metaNick =
    typeof user.user_metadata?.display_name === 'string'
      ? user.user_metadata.display_name
      : typeof user.user_metadata?.full_name === 'string'
        ? user.user_metadata.full_name
        : typeof user.user_metadata?.name === 'string'
          ? user.user_metadata.name
          : typeof user.user_metadata?.nickname === 'string'
            ? user.user_metadata.nickname
            : typeof user.user_metadata?.first_name === 'string'
              ? user.user_metadata.first_name
              : '';

  const metaGender = normalizeGender(user.user_metadata?.gender);
  const metaProfession =
    typeof user.user_metadata?.profession === 'string'
      ? user.user_metadata.profession.trim()
      : '';
  const metaBirthDate =
    typeof user.user_metadata?.birth_date === 'string'
      ? user.user_metadata.birth_date.trim()
      : '';

  const provider: 'email' | 'google' =
    user.app_metadata?.provider === 'google' ? 'google' : 'email';

  const profileRow = overrides?.skipProfileFetch
    ? null
    : await fetchUserProfileFromSupabase(user.id);
  const resolvedNickname =
    (profileRow?.display_name ?? '').trim() ||
    (profileRow?.full_name ?? '').trim() ||
    (profileRow?.nickname ?? '').trim() ||
    (fallbackNickname ?? '').trim() ||
    metaNick.trim() ||
    'Kullanıcı';

  const resolvedGender =
    overrides?.gender ?? normalizeGender(profileRow?.gender) ?? metaGender;
  const resolvedProfession =
    overrides?.profession?.trim() ||
    profileRow?.profession?.trim() ||
    metaProfession ||
    undefined;

  const rawBirthDate =
    overrides?.birthDate || profileRow?.birth_date || metaBirthDate || undefined;
  const computedAge = rawBirthDate ? calculateAgeFromBirthDate(rawBirthDate) : null;
  const resolvedAge =
    computedAge !== null && computedAge >= 18
      ? computedAge
      : typeof profileRow?.age === 'number' && profileRow.age >= 18
        ? Math.round(profileRow.age)
        : undefined;

  const resolvedCategory = normalizeIntent(profileRow?.category);
  const resolvedStatusNote =
    (profileRow?.bio ?? '').trim() ||
    (profileRow?.status_note ?? '').trim() ||
    'Şu an yakın çevrede sohbete açığım.';
  const rawRadius = profileRow?.radar_radius ?? profileRow?.radius_meters;
  const resolvedRadius = normalizeRadius(
    typeof rawRadius === 'string' ? Number(rawRadius) : rawRadius
  );
  const genderDefaultAvatar = getDefaultAvatarForGender(resolvedGender).src;

  const dbPhotoUrls = sanitizeProfilePhotoUrls(profileRow?.photos, profileRow?.avatar_url);
  const metaPhotoUrls = sanitizeProfilePhotoUrls(extractPhotoUrlsFromMetadata(user.user_metadata));
  const explicitCleanUrls = sanitizeProfilePhotoUrls(explicitPhotoUrls ?? []);
  const persistedPhotoUrls =
    explicitCleanUrls.length > 0
      ? explicitCleanUrls
      : dbPhotoUrls.length > 0
        ? dbPhotoUrls
        : metaPhotoUrls;

  const savedPresetAvatar =
    findPresetAvatar(profileRow?.avatar_id) ??
    findPresetAvatar(profileRow?.avatar_url) ??
    (persistedPhotoUrls.length === 0
      ? findPresetAvatar(
          typeof user.user_metadata?.avatar_url === 'string'
            ? user.user_metadata.avatar_url
            : null
        )
      : null);

  const resolvedAvatarUrl = savedPresetAvatar
    ? formatPresetAvatarValue(savedPresetAvatar.id)
    : persistedPhotoUrls[0] || genderDefaultAvatar;
  const finalPhotoUrls =
    persistedPhotoUrls.length > 0
      ? persistedPhotoUrls
      : [savedPresetAvatar?.src ?? genderDefaultAvatar];

  cacheUserNickname(user.id, resolvedNickname);
  saveLocalUserPhotoUrls(user.id, persistedPhotoUrls);

  const pendingOAuthIntent = readValidOAuthIntent();
  const skipPrematureProfileCreate = pendingOAuthIntent === 'login' && !profileRow;

  const needsProfileSync =
    !overrides?.skipProfileFetch &&
    !skipPrematureProfileCreate &&
    (!profileRow ||
      !(profileRow.display_name ?? '').trim() ||
      !(profileRow.nickname ?? '').trim() ||
      (resolvedAge !== undefined && profileRow.age !== resolvedAge) ||
      (rawBirthDate !== undefined && !profileRow.birth_date) ||
      (resolvedProfession !== undefined && !(profileRow.profession ?? '').trim()) ||
      !(profileRow.category ?? '').trim() ||
      !(profileRow.bio ?? '').trim() ||
      (persistedPhotoUrls.length > 0 && !(profileRow.avatar_url ?? '').trim()));

  if (needsProfileSync) {
    await ensureUserProfileUpsert({
      userId: user.id,
      displayName: resolvedNickname,
      nickname: resolvedNickname,
      birthDate: !profileRow?.birth_date ? rawBirthDate : undefined,
      age: resolvedAge,
      gender: resolvedGender,
      profession: resolvedProfession,
      category: resolvedCategory,
      statusNote: resolvedStatusNote,
      avatarId: savedPresetAvatar ? savedPresetAvatar.id : null,
      avatarUrl: savedPresetAvatar
        ? formatPresetAvatarValue(savedPresetAvatar.id)
        : (persistedPhotoUrls[0] ?? null),
      photos: persistedPhotoUrls,
      radarScope: !profileRow ? 'turkey' : undefined,
      kvkkAcceptedAt: !profileRow ? overrides?.kvkkAcceptedAt : undefined,
    });
  }

  const resolvedUsername =
    (profileRow?.username ?? '').trim() ||
    (typeof user.user_metadata?.username === 'string' ? user.user_metadata.username.trim() : '') ||
    null;

  const metadataKvkkVersion =
    typeof user.user_metadata?.kvkk_version === 'string' && user.user_metadata.kvkk_version.trim()
      ? user.user_metadata.kvkk_version.trim()
      : null;
  const metadataExplicitConsentAt =
    typeof user.user_metadata?.explicit_consent_at === 'string' &&
    user.user_metadata.explicit_consent_at.trim()
      ? user.user_metadata.explicit_consent_at.trim()
      : null;

  const emailConfirmedAt =
    typeof user.email_confirmed_at === 'string' && user.email_confirmed_at.trim()
      ? user.email_confirmed_at.trim()
      : null;

  return {
    userId: user.id,
    username: resolvedUsername,
    email: user.email ?? '',
    emailConfirmedAt,
    nickname: resolvedNickname,
    age: resolvedAge,
    birthDate: rawBirthDate,
    gender: resolvedGender,
    profession: resolvedProfession,
    category: resolvedCategory,
    statusNote: resolvedStatusNote,
    avatarUrl: resolvedAvatarUrl,
    photoUrls: finalPhotoUrls,
    radiusMeters: resolvedRadius,
    isNewAccount: false,
    isDemoSession: false,
    provider,
    metadataKvkkVersion,
    metadataExplicitConsentAt,
    signedInAt: Date.now(),
  };
}

export const OAUTH_INTENT_STORAGE_KEY = 'karsilas_oauth_intent';
export const OAUTH_INTENT_TTL_MS = 5 * 60 * 1000;
export type OAuthAuthIntent = 'login' | 'signup';

export function parseStoredOAuthIntent(
  raw: string | null | undefined,
  nowMs: number = Date.now()
): OAuthAuthIntent | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as { intent?: unknown; ts?: unknown };
    if (parsed.intent !== 'login' && parsed.intent !== 'signup') return null;
    if (typeof parsed.ts !== 'number' || !Number.isFinite(parsed.ts)) return null;
    if (nowMs - parsed.ts > OAUTH_INTENT_TTL_MS || parsed.ts > nowMs + 60_000) {
      return null;
    }
    return parsed.intent;
  } catch {
    return null;
  }
}

export function saveOAuthIntent(intent: OAuthAuthIntent, nowMs: number = Date.now()): void {
  if (typeof window === 'undefined') return;
  const serialized = JSON.stringify({ intent, ts: nowMs });
  let savedToSession = false;
  try {
    if (window.sessionStorage) {
      window.sessionStorage.setItem(OAUTH_INTENT_STORAGE_KEY, serialized);
      savedToSession = true;
    }
  } catch {
    // Fallback to localStorage below when sessionStorage is unavailable
  }
  if (!savedToSession) {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(OAUTH_INTENT_STORAGE_KEY, serialized);
      }
    } catch {
      // ignore storage errors
    }
  }
}

export function readValidOAuthIntent(nowMs: number = Date.now()): OAuthAuthIntent | null {
  if (typeof window === 'undefined') return null;
  try {
    const sessionRaw = window.sessionStorage?.getItem(OAUTH_INTENT_STORAGE_KEY);
    const sessionIntent = parseStoredOAuthIntent(sessionRaw, nowMs);
    if (sessionIntent) return sessionIntent;
  } catch {
    // ignore sessionStorage errors
  }
  try {
    const localRaw = window.localStorage?.getItem(OAUTH_INTENT_STORAGE_KEY);
    return parseStoredOAuthIntent(localRaw, nowMs);
  } catch {
    return null;
  }
}

export function clearOAuthIntent(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage?.removeItem(OAUTH_INTENT_STORAGE_KEY);
  } catch {
    // ignore sessionStorage errors
  }
  try {
    window.localStorage?.removeItem(OAUTH_INTENT_STORAGE_KEY);
  } catch {
    // ignore localStorage errors
  }
}

/**
 * Initiates native Supabase Google OAuth flow.
 * Redirects to Google and returns to `window.location.origin` (zero query params appended),
 * storing the user's tab intent (`login` | `signup`) in `localStorage` for 5 minutes.
 */
export async function signInWithSupabaseGoogle(
  intent: OAuthAuthIntent = 'login'
): Promise<AuthActionResult> {
  if (!isSupabaseConfigured) {
    return { ok: false, error: MISSING_CONFIG_ERROR };
  }

  try {
    saveOAuthIntent(intent);
    const redirectTo =
      typeof window !== 'undefined' ? window.location.origin : undefined;
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo },
    });

    if (error) {
      clearOAuthIntent();
      return {
        ok: false,
        error: mapSupabaseAuthError(
          error.message,
          'Google ile giriş yapılamadı. Lütfen tekrar dene.'
        ),
      };
    }

    return { ok: true, redirecting: true };
  } catch {
    clearOAuthIntent();
    return {
      ok: false,
      error: 'Google ile giriş başlatılamadı. İnternet bağlantını kontrol edip tekrar dene.',
    };
  }
}

export async function restoreSupabaseSession(): Promise<AuthSession | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await getCentralizedSession();
    if (!error && data.session?.user && hasConfirmedEmailSession(data.session)) {
      return await buildSessionFromSupabaseUser(data.session.user);
    }
  } catch {
    // ignore transient session lookup errors
  }
  return null;
}

export async function signInWithSupabase(
  payload: BetaSignInPayload
): Promise<AuthActionResult> {
  const check = validateBetaSignIn(payload);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }
  if (!isSupabaseConfigured) {
    return { ok: false, error: MISSING_CONFIG_ERROR };
  }

  const email = normalizeEmail(payload.email);

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password: payload.password,
      ...(payload.captchaToken
        ? { options: { captchaToken: payload.captchaToken } }
        : {}),
    });

    if (error) {
      const normalizedErrMsg = (error.message ?? '').toLowerCase();
      if (normalizedErrMsg.includes('email not confirmed')) {
        return {
          ok: false,
          requiresEmailVerification: true,
          pendingEmail: email,
          error: translateAuthError(error, email),
        };
      }
      return {
        ok: false,
        error: translateAuthError(error, email),
      };
    }

    if (!data.user || !data.session) {
      return { ok: false, error: 'Oturum başlatılamadı. Lütfen tekrar dene.' };
    }

    if (!hasConfirmedEmailSession(data.session)) {
      return {
        ok: false,
        requiresEmailVerification: true,
        pendingEmail: email,
        error: 'Giriş yapmadan önce e-posta adresini doğrulaman gerekiyor.',
      };
    }

    const session = await buildSessionFromSupabaseUser(data.user);
    return { ok: true, session };
  } catch {
    return {
      ok: false,
      error: 'Bağlantı kurulamadı. İnternet bağlantını kontrol edip tekrar dene.',
    };
  }
}

export async function signUpWithSupabase(
  payload: BetaSignUpPayload
): Promise<AuthActionResult> {
  const check = validateEmailSignUp(payload);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }
  if (!isSupabaseConfigured) {
    return { ok: false, error: MISSING_CONFIG_ERROR };
  }

  const email = normalizeEmail(payload.email);
  const fullName = payload.fullName.trim();
  const gender: Gender = normalizeGender(payload.gender) ?? 'prefer_not_to_say';
  const profession = payload.profession?.trim() || undefined;
  const birthDate = payload.birthDate.trim();
  const selectedPhotos = (payload.photos ?? []).slice(0, 3);
  const defaultGenderAvatar = getDefaultAvatarForGender(gender).src;
  const kvkkAcceptedAt = new Date().toISOString();

  try {
    const { data, error } = await supabase.auth.signUp({
      email,
      password: payload.password,
      options: {
        ...(payload.captchaToken ? { captchaToken: payload.captchaToken } : {}),
        data: {
          full_name: fullName,
          display_name: fullName,
          gender,
          birth_date: birthDate,
          profession: profession ?? null,
          radar_scope: 'turkey',
          kvkk_version: CURRENT_KVKK_VERSION,
          kvkk_accepted_at: kvkkAcceptedAt,
          explicit_consent_at: kvkkAcceptedAt,
        },
      },
    });

    if (error) {
      return {
        ok: false,
        error: translateAuthError(error, email),
      };
    }

    const activeUser = data.user;
    const activeSession = data.session;

    if (!activeUser) {
      return { ok: false, error: 'Hesap oluşturulamadı. Lütfen tekrar dene.' };
    }

    // Strictly require BOTH an active session AND a confirmed email (`email_confirmed_at`)
    // before unlocking profile setup or profile photo selection.
    if (!activeSession || !hasConfirmedEmailSession({ user: activeUser })) {
      savePendingOAuthConsents(CURRENT_KVKK_VERSION);
      return {
        ok: true,
        requiresEmailVerification: true,
        pendingEmail: email,
        info: EMAIL_CONFIRMATION_NOTICE,
      };
    }

    const uploadedPhotoUrls: string[] = [];
    for (let idx = 0; idx < selectedPhotos.length; idx++) {
      const item = selectedPhotos[idx];
      if (item.blob) {
        const uploadedUrl = await uploadCompressedPhotoBlobToSupabase(
          activeUser.id,
          item.blob,
          item.src,
          idx
        );
        if (uploadedUrl) {
          uploadedPhotoUrls.push(uploadedUrl);
        }
      } else if (isValidPersistablePhotoUrl(item.src)) {
        uploadedPhotoUrls.push(item.src.trim());
      }
    }

    const cleanUploadedUrls = sanitizeProfilePhotoUrls(uploadedPhotoUrls);
    const primaryAvatarUrl = cleanUploadedUrls[0] || defaultGenderAvatar;
    const finalPhotoUrls =
      cleanUploadedUrls.length > 0 ? cleanUploadedUrls : [primaryAvatarUrl];

    saveLocalUserPhotoUrls(activeUser.id, cleanUploadedUrls);

    if (cleanUploadedUrls.length > 0) {
      try {
        await supabase.auth.updateUser({
          data: {
            full_name: fullName,
            display_name: fullName,
            gender,
            birth_date: birthDate,
            profession: profession ?? null,
            photo_urls: cleanUploadedUrls,
          },
        });
      } catch {
        // ignore metadata update failure; primary avatar remains intact
      }
    }

    const registrationProfile = buildRegistrationProfilePayload({
      userId: activeSession.user.id,
      fullName,
      gender,
      birthDate,
      profession,
      photos: cleanUploadedUrls,
      kvkkAcceptedAt,
    });

    await ensureUserProfileUpsert(registrationProfile);
    await recordUserConsentsRpc(CURRENT_KVKK_VERSION);

    const session = await buildSessionFromSupabaseUser(
      activeUser,
      fullName,
      finalPhotoUrls,
      { gender, profession, birthDate, kvkkAcceptedAt }
    );
    return { ok: true, session: { ...session, isNewAccount: true } };
  } catch {
    return {
      ok: false,
      error: 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.',
    };
  }
}

export interface EmailSignupDraft {
  fullName?: string;
  gender?: Gender;
  birthDate?: string;
  profession?: string;
}

/**
 * Verifies the 6-digit email OTP sent right after signup via
 * `supabase.auth.verifyOtp({ email, token: code, type: 'email' })`.
 * Strictly requires an active `session` AND `user.email_confirmed_at` before
 * completing profile registration and returning a confirmed `AuthSession`.
 */
export async function verifyEmailSignupOtp(params: {
  email: string;
  code: string;
  signupDraft?: EmailSignupDraft;
}): Promise<AuthActionResult> {
  if (!isSupabaseConfigured) {
    return { ok: false, error: MISSING_CONFIG_ERROR };
  }

  const email = normalizeEmail(params.email);
  const emailCheck = validateEmail(email);
  if (!emailCheck.valid) {
    return { ok: false, error: emailCheck.error ?? 'Lütfen geçerli bir e-posta adresi gir.' };
  }

  const cleanCode = sanitizeOtpDigits(params.code);
  if (cleanCode.length !== OTP_LENGTH) {
    return { ok: false, error: OTP_INVALID_OR_EXPIRED_ERROR };
  }

  try {
    const { data, error } = await supabase.auth.verifyOtp({
      email,
      token: cleanCode,
      type: 'email',
    });

    const verifiedUser = data?.session?.user ?? data?.user ?? null;
    if (error || !data?.session || !verifiedUser || !hasConfirmedEmailSession({ user: verifiedUser })) {
      return {
        ok: false,
        error: OTP_INVALID_OR_EXPIRED_ERROR,
      };
    }

    const meta = (verifiedUser.user_metadata ?? {}) as Record<string, unknown>;
    const resolvedFullName =
      params.signupDraft?.fullName?.trim() ||
      (typeof meta.display_name === 'string' ? meta.display_name.trim() : '') ||
      (typeof meta.full_name === 'string' ? meta.full_name.trim() : '') ||
      '';
    const resolvedGender: Gender =
      params.signupDraft?.gender ??
      normalizeGender(meta.gender) ??
      'prefer_not_to_say';
    const resolvedBirthDate =
      params.signupDraft?.birthDate?.trim() ||
      (typeof meta.birth_date === 'string' ? meta.birth_date.trim() : '') ||
      '';
    const resolvedProfession =
      params.signupDraft?.profession?.trim() ||
      (typeof meta.profession === 'string' ? meta.profession.trim() : '') ||
      undefined;
    const kvkkAcceptedAt =
      (typeof meta.kvkk_accepted_at === 'string' && meta.kvkk_accepted_at.trim()) ||
      new Date().toISOString();

    if (resolvedFullName && resolvedBirthDate) {
      const registrationProfile = buildRegistrationProfilePayload({
        userId: verifiedUser.id,
        fullName: resolvedFullName,
        gender: resolvedGender,
        birthDate: resolvedBirthDate,
        profession: resolvedProfession,
        photos: [],
        kvkkAcceptedAt,
      });
      await ensureUserProfileUpsert(registrationProfile);
    }

    await recordUserConsentsRpc(CURRENT_KVKK_VERSION);
    clearPendingOAuthConsents();

    const defaultGenderAvatar = getDefaultAvatarForGender(resolvedGender).src;
    const session = await buildSessionFromSupabaseUser(
      verifiedUser,
      resolvedFullName || undefined,
      [defaultGenderAvatar],
      {
        gender: resolvedGender,
        profession: resolvedProfession,
        birthDate: resolvedBirthDate || undefined,
        kvkkAcceptedAt,
      }
    );

    return {
      ok: true,
      session: {
        ...session,
        isNewAccount: true,
        emailConfirmedAt: verifiedUser.email_confirmed_at ?? session.emailConfirmedAt ?? null,
      },
    };
  } catch {
    return {
      ok: false,
      error: 'Doğrulama sırasında bağlantı kurulamadı. Lütfen tekrar dene.',
    };
  }
}

/**
 * Resends the signup verification email via `supabase.auth.resend({ type: 'signup', email })`
 * (since signup uses password-based `supabase.auth.signUp`, never `signInWithOtp`).
 * Forwards `options.captchaToken` when Cloudflare Turnstile is enabled so `/auth/v1/resend`
 * succeeds without 400 captcha errors, and maps known Supabase errors to clear Turkish copy.
 */
export async function resendEmailSignupOtp(
  emailRaw: string,
  captchaToken?: string
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured) {
    return { ok: false, error: MISSING_CONFIG_ERROR };
  }

  const trimmedEmail = (emailRaw ?? '').trim();
  if (!trimmedEmail) {
    return { ok: false, error: 'Lütfen geçerli bir e-posta adresi gir.' };
  }

  const email = normalizeEmail(trimmedEmail);
  const emailCheck = validateEmail(email);
  if (!emailCheck.valid) {
    return { ok: false, error: emailCheck.error ?? 'Lütfen geçerli bir e-posta adresi gir.' };
  }

  const cleanCaptchaToken =
    typeof captchaToken === 'string' && captchaToken.trim() ? captchaToken.trim() : undefined;

  try {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
      ...(cleanCaptchaToken ? { options: { captchaToken: cleanCaptchaToken } } : {}),
    });

    if (error) {
      const errWithMeta = error as {
        status?: number | null;
        code?: string | null;
        message?: string | null;
      };
      if (import.meta.env.DEV) {
        console.error('[authService] resendEmailSignupOtp Supabase error:', {
          status: errWithMeta.status ?? null,
          code: errWithMeta.code ?? null,
          message: errWithMeta.message ?? null,
          error,
        });
      }
      return {
        ok: false,
        error: mapResendOtpError(errWithMeta, email),
      };
    }

    return { ok: true };
  } catch (caughtError) {
    if (import.meta.env.DEV) {
      console.error('[authService] resendEmailSignupOtp unexpected error:', caughtError);
    }
    return {
      ok: false,
      error: 'Kod tekrar gönderilemedi. İnternet bağlantını kontrol edip tekrar dene.',
    };
  }
}

/**
 * Step 2 of registration ("Profilini Tamamla"):
 * Uploads up to 3 selected profile photos to Supabase Storage `avatars` bucket,
 * or assigns the automatic gender-based default silhouette avatar when skipped,
 * then updates `user_metadata.photo_urls`, `public.profiles`, and localStorage.
 */
export async function saveOnboardingPhotosForSession(
  session: AuthSession,
  photos: SignUpPhotoInput[]
): Promise<{ ok: boolean; photoUrls: string[]; error?: string }> {
  const defaultGenderAvatar = getDefaultAvatarForGender(session.gender).src;
  const selected = photos.slice(0, 3);

  const newlyUploadedUrls: string[] = [];
  const rollbackNewlyUploaded = async () => {
    if (newlyUploadedUrls.length === 0) return;
    const toRemove = [...newlyUploadedUrls];
    newlyUploadedUrls.length = 0;
    try {
      await cleanupRemovedOwnedProfilePhotos(session.userId, toRemove, []);
    } catch {
      // Best-effort orphan cleanup; never mask the primary error
    }
  };

  try {
    const uploadedUrls: string[] = [];
    let lastUploadError: string | undefined;
    for (let idx = 0; idx < selected.length; idx++) {
      const item = selected[idx];
      if (item.blob) {
        const res = await uploadCompressedPhotoBlobWithResult(
          session.userId,
          item.blob,
          'avatars'
        );
        if (res.ok && res.publicUrl) {
          uploadedUrls.push(res.publicUrl);
          newlyUploadedUrls.push(res.publicUrl);
        } else if (res.error) {
          lastUploadError = res.error;
        }
      } else if (isValidPersistablePhotoUrl(item.src)) {
        uploadedUrls.push(item.src.trim());
      }
    }

    if (selected.length > 0 && uploadedUrls.length === 0) {
      return {
        ok: false,
        photoUrls: [defaultGenderAvatar],
        error: lastUploadError ?? 'Fotoğraflar depolama alanına yüklenemedi. Lütfen tekrar dene.',
      };
    }

    const cleanUploadedUrls = sanitizeProfilePhotoUrls(uploadedUrls);
    const finalPhotoUrls =
      cleanUploadedUrls.length > 0 ? cleanUploadedUrls : [defaultGenderAvatar];

    const existingProfile = await fetchUserProfileFromSupabase(session.userId);
    const initialBirthDate = !existingProfile?.birth_date ? session.birthDate : undefined;
    const baseProfilePayload = {
      userId: session.userId,
      displayName: session.nickname,
      nickname: session.nickname,
      birthDate: initialBirthDate,
      age: session.age,
      gender: session.gender,
      profession: session.profession,
      category: session.category ?? 'coffee',
      statusNote: session.statusNote ?? 'Şu an yakın çevrede sohbete açığım.',
      avatarUrl: cleanUploadedUrls[0] ?? null,
      photos: cleanUploadedUrls,
      radarScope: 'turkey' as const,
    };

    const missingDbConsents =
      !existingProfile?.kvkk_accepted_at || !existingProfile?.explicit_consent_at;

    let createdInitialRow = false;
    if (missingDbConsents && !existingProfile) {
      const preUpsertRes = await ensureUserProfileUpsert({
        ...baseProfilePayload,
        onboardingCompleted: false,
      });
      if (!preUpsertRes.ok) {
        await rollbackNewlyUploaded();
        return {
          ok: false,
          error: preUpsertRes.error ?? 'Profil kaydedilemedi. Lütfen tekrar dene.',
          photoUrls: finalPhotoUrls,
        };
      }
      createdInitialRow = true;
    }

    if (missingDbConsents) {
      const consentRes = await recordUserConsentsRpc(CURRENT_KVKK_VERSION);
      if (!consentRes.ok) {
        await rollbackNewlyUploaded();
        return {
          ok: false,
          error: consentRes.error ?? 'Yasal onaylar kaydedilemedi. Lütfen tekrar dene.',
          photoUrls: finalPhotoUrls,
        };
      }
      clearPendingOAuthConsents();
    }

    const upsertRes = await ensureUserProfileUpsert({
      ...baseProfilePayload,
      birthDate: createdInitialRow ? undefined : initialBirthDate,
      onboardingCompleted: true,
    });

    if (!upsertRes.ok) {
      await rollbackNewlyUploaded();
      return {
        ok: false,
        error: upsertRes.error ?? 'Profil tamamlanamadı. Lütfen tekrar dene.',
        photoUrls: finalPhotoUrls,
      };
    }

    saveLocalUserPhotoUrls(session.userId, cleanUploadedUrls);
    try {
      await supabase.auth.updateUser({
        data: {
          gender: session.gender ?? null,
          profession: session.profession ?? null,
          photo_urls: cleanUploadedUrls,
        },
      });
    } catch {
      // ignore metadata update error
    }

    return { ok: true, photoUrls: finalPhotoUrls };
  } catch {
    await rollbackNewlyUploaded();
    return {
      ok: false,
      error: 'Fotoğraflar kaydedilirken bir sorun oluştu. Lütfen tekrar dene.',
      photoUrls: [defaultGenderAvatar],
    };
  }
}

const PASSWORD_RESET_UNIFORM_CONFIRMATION =
  'Bu e-posta adresiyle kayıtlı bir hesap varsa şifre sıfırlama bağlantısı gönderildi. Gelen kutunu ve Spam / Gereksiz klasörünü kontrol et.';

function isPasswordResetRateLimitError(error: unknown): boolean {
  if (isRateLimitError(error)) return true;
  if (!error || typeof error !== 'object') return false;
  const msg =
    typeof (error as { message?: unknown }).message === 'string'
      ? (error as { message: string }).message.toLowerCase()
      : '';
  return (
    msg.includes('for security purposes') ||
    msg.includes('over_email_send_rate_limit') ||
    msg.includes('over_request_rate_limit')
  );
}

export async function requestPasswordReset(
  emailRaw: string,
  captchaToken?: string
): Promise<{ ok: boolean; error?: string; message?: string }> {
  const check = validateEmail(emailRaw);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }
  if (!isSupabaseConfigured) {
    return { ok: false, error: MISSING_CONFIG_ERROR };
  }

  const email = normalizeEmail(emailRaw);
  try {
    const redirectTo =
      typeof window !== 'undefined' ? window.location.origin : undefined;
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo,
      ...(captchaToken ? { captchaToken } : {}),
    });
    if (error) {
      if (isPasswordResetRateLimitError(error)) {
        return {
          ok: false,
          error: translateAuthError(error, email),
        };
      }
      return {
        ok: true,
        message: PASSWORD_RESET_UNIFORM_CONFIRMATION,
      };
    }
    return {
      ok: true,
      message: PASSWORD_RESET_UNIFORM_CONFIRMATION,
    };
  } catch {
    return {
      ok: false,
      error: 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.',
    };
  }
}

export async function updateAccountPassword(
  newPassword: string,
  confirmPassword: string
): Promise<{ ok: boolean; error?: string; message?: string }> {
  const check = validatePasswordChange(newPassword, confirmPassword);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }

  try {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      return { ok: false, error: translateAuthError(error) };
    }
    return { ok: true, message: 'Şifren başarıyla güncellendi.' };
  } catch {
    return {
      ok: false,
      error: 'Bağlantı hatası oluştu. İnternet bağlantını kontrol edip tekrar dene.',
    };
  }
}

export async function createAccountPassword(
  newPassword: string,
  confirmPassword: string
): Promise<{ ok: boolean; error?: string; message?: string }> {
  const pwCheck = validatePassword(newPassword);
  if (!pwCheck.valid) {
    return { ok: false, error: pwCheck.error };
  }
  if (newPassword !== confirmPassword) {
    return { ok: false, error: 'Girdiğin şifreler birbiriyle eşleşmiyor.' };
  }

  try {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      return { ok: false, error: translateAuthError(error) };
    }
    return { ok: true, message: 'Şifren oluşturuldu.' };
  } catch {
    return {
      ok: false,
      error: 'Bağlantı hatası oluştu. İnternet bağlantını kontrol edip tekrar dene.',
    };
  }
}

export async function completePasswordRecovery(
  newPassword: string,
  confirmPassword: string
): Promise<{ ok: boolean; error?: string; message?: string }> {
  const check = validateRecoveryNewPassword(newPassword, confirmPassword);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }

  try {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      const msg = error.message.toLowerCase();
      if (
        msg.includes('session missing') ||
        msg.includes('expired') ||
        msg.includes('not authenticated')
      ) {
        return { ok: false, error: RECOVERY_LINK_EXPIRED_ERROR };
      }
      return { ok: false, error: translateAuthError(error) };
    }
    return { ok: true, message: PASSWORD_UPDATED_SUCCESS_MESSAGE };
  } catch {
    return {
      ok: false,
      error: 'Bağlantı hatası oluştu. İnternet bağlantını kontrol edip tekrar dene.',
    };
  }
}

async function runWithShortTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise.catch(() => undefined),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

const LOGOUT_LOCAL_STORAGE_KEYS = [
  'karsilas_notif_prefs_v2',
  'karsilas_chat_safety_ack_v1',
  'karsilas_beta_feedback_v1',
  'karsilas_selective_visibility_v1',
] as const;

const LOGOUT_SESSION_STORAGE_KEYS = [
  'karsilas_auto_opened_match_ids_v1',
  'karsilas_push_prompt_dismissed_session_v1',
] as const;

export function clearUserScopedBrowserStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const key of LOGOUT_LOCAL_STORAGE_KEYS) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
  try {
    for (const key of LOGOUT_SESSION_STORAGE_KEYS) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

export async function signOutAccount(): Promise<void> {
  // RLS-02 & PUSH-01: Current-device-only local browser unsubscribe + best-effort server endpoint delete
  // BEFORE signing out (bounded timeout inside try/catch so logout never hangs and other devices stay active).
  let currentUserId: string | undefined;
  try {
    currentUserId = await runWithShortTimeout(
      supabase.auth.getSession().then(({ data }) => data.session?.user?.id ?? undefined),
      800
    );
    await runWithShortTimeout(unsubscribeFromPushNotifications(currentUserId), 1500);
  } catch {
    // Ignore push cleanup failures on sign-out
  } finally {
    resetPushSessionSyncFlag();
  }

  // PRIV-05: Clear all client-side user caches & user-scoped browser storage
  clearStartupCache();
  clearLocationCaches();
  clearLocalUserPhotoUrls(currentUserId);
  clearPersistedUserPrefs(currentUserId);
  clearUserScopedBrowserStorage();
  resetCentralizedSessionGate();
  try {
    await supabase.auth.signOut();
  } catch {
    // ignore transient signOut errors
  }
}
