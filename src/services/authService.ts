/**
 * Karşılaş Authentication Service (Live Supabase Auth + public.profiles Upsert)
 * - Direct login after registration (email confirmation disabled)
 * - Strict 18+ age verification via birth date
 * - Strong password policy (8+ chars, uppercase, lowercase, number, special char)
 * - Two-step registration: Step 1 Account Details -> Step 2 Profile Photos (up to 3)
 */

import { signInWithPopup, signOut as firebaseSignOut } from 'firebase/auth';
import { auth as firebaseAuth, googleProvider } from '../lib/firebase';
import { supabase } from '../lib/supabase';
import {
  checkProfanityOrAbuse,
  findPresetAvatar,
  formatPresetAvatarValue,
  getDefaultAvatarForGender,
} from './complianceService';
import {
  ensureUserProfileUpsert,
  fetchUserProfileFromSupabase,
  normalizeGender,
  saveLocalUserPhotoUrls,
  uploadCompressedPhotoBlobToSupabase,
} from './betaSupabaseService';
import {
  isValidPersistablePhotoUrl,
  sanitizeProfilePhotoUrls,
} from './radarDiscoveryService';
import type { Gender, IntentId, RadiusMeters } from '../types/radar';
import {
  PASSWORD_UPDATED_SUCCESS_MESSAGE,
  RECOVERY_LINK_EXPIRED_ERROR,
  validateRecoveryNewPassword,
} from './passwordRecoveryService';
import { cacheUserNickname, toSupabaseUuid } from '../utils/userId';

export interface AuthSession {
  userId: string;
  email: string;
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
  signedInAt: number;
}

export const GOOGLE_SESSION_STORAGE_KEY = 'karsilas_google_session_v1';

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
}

export interface BetaSignInPayload {
  email: string;
  password: string;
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
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const UPPERCASE_REGEX = /[A-ZÇĞİÖŞÜ]/;
const LOWERCASE_REGEX = /[a-zçğıöşü]/;
const NUMBER_REGEX = /[0-9]/;
const SPECIAL_CHAR_REGEX = /[^A-Za-zÇĞİÖŞÜçğıöşü0-9\s]/;

export const MIN_PASSWORD_LENGTH = 8;

export const UNDERAGE_WARNING_MESSAGE =
  "Karşılaş'a katılabilmek için en az 18 yaşında olmalısın.";

export function normalizeEmail(raw: string): string {
  return raw.trim().toLocaleLowerCase('tr-TR');
}

export function validateEmail(raw: string): ValidationResult {
  const trimmed = raw.trim();
  if (!EMAIL_REGEX.test(trimmed)) {
    return { valid: false, error: 'Lütfen geçerli bir e-posta adresi girin.' };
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

export function validateLoginPassword(password: string): ValidationResult {
  if (!password.trim()) {
    return { valid: false, error: 'Lütfen şifrenizi girin.' };
  }
  return { valid: true };
}

export function validateFullName(raw: string): ValidationResult {
  const trimmed = raw.trim();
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
  if (parsed > today) {
    return -1;
  }

  let age = today.getFullYear() - year;
  const monthDiff = today.getMonth() - (month - 1);
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < day)) {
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
  if (age < 18) {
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
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, 3);
}

export async function buildSessionFromSupabaseUser(
  user: {
    id: string;
    email?: string | null;
    user_metadata?: Record<string, unknown>;
  },
  fallbackNickname?: string,
  explicitPhotoUrls?: string[],
  overrides?: {
    gender?: Gender;
    profession?: string;
    birthDate?: string;
  }
): Promise<AuthSession> {
  const metaNick =
    typeof user.user_metadata?.full_name === 'string'
      ? user.user_metadata.full_name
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

  const profileRow = await fetchUserProfileFromSupabase(user.id);
  const resolvedNickname =
    (profileRow?.full_name ?? '').trim() ||
    (profileRow?.nickname ?? '').trim() ||
    (fallbackNickname ?? '').trim() ||
    metaNick.trim() ||
    (user.email ? user.email.split('@')[0].slice(0, 20) : 'Misafir');

  const resolvedGender =
    overrides?.gender ?? normalizeGender(profileRow?.gender) ?? metaGender;
  const resolvedProfession =
    overrides?.profession?.trim() ||
    profileRow?.profession?.trim() ||
    metaProfession ||
    undefined;

  const rawBirthDate = overrides?.birthDate || profileRow?.birth_date || metaBirthDate || undefined;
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

  // Hydrate permanent public photo URLs directly from `public.profiles` (`photos` + `avatar_url`),
  // falling back to valid auth metadata URLs only if DB columns are empty. Filters out dead `blob:` / base64 URLs.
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

  // Always sync full profile fields to public.profiles on login / app open so existing
  // accounts immediately populate nickname, age, birth_date, profession, category, bio, avatar_url, photos.
  const needsProfileSync =
    !profileRow ||
    !(profileRow.nickname ?? '').trim() ||
    (resolvedAge !== undefined && profileRow.age !== resolvedAge) ||
    (rawBirthDate !== undefined && !profileRow.birth_date) ||
    (resolvedProfession !== undefined && !(profileRow.profession ?? '').trim()) ||
    !(profileRow.category ?? '').trim() ||
    !(profileRow.bio ?? '').trim() ||
    (persistedPhotoUrls.length > 0 && !(profileRow.avatar_url ?? '').trim());

  if (needsProfileSync) {
    await ensureUserProfileUpsert({
      userId: user.id,
      nickname: resolvedNickname,
      birthDate: rawBirthDate,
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
      radiusMeters: resolvedRadius,
    });
  }

  return {
    userId: user.id,
    email: user.email ?? '',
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
    signedInAt: Date.now(),
  };
}

export function mapFirebaseGoogleAuthError(code?: string): string {
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Google giriş penceresi kapatıldı.';
    case 'auth/cancelled-popup-request':
      return 'Google giriş işlemi iptal edildi.';
    case 'auth/popup-blocked':
      return 'Tarayıcı açılır pencereyi engelledi. Lütfen açılır pencerelere izin verip tekrar dene.';
    case 'auth/unauthorized-domain':
      return 'Bu alan adı Google ile giriş için yetkilendirilmemiş.';
    case 'auth/network-request-failed':
      return 'Ağ bağlantısı kurulamadı. İnternet bağlantını kontrol edip tekrar dene.';
    case 'auth/account-exists-with-different-credential':
      return 'Bu e-posta adresi farklı bir giriş yöntemiyle zaten kayıtlı.';
    default:
      return 'Google ile giriş yapılamadı. Lütfen tekrar dene.';
  }
}

function saveGoogleSessionToStorage(session: AuthSession): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(GOOGLE_SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage quota errors
  }
}

function loadGoogleSessionFromStorage(): AuthSession | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(GOOGLE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (!parsed.userId || !parsed.nickname) return null;
    const normalizedUserId = toSupabaseUuid(parsed.userId);
    if (!normalizedUserId) return null;
    const session: AuthSession = {
      userId: normalizedUserId,
      email: parsed.email ?? '',
      nickname: parsed.nickname,
      age: parsed.age,
      birthDate: parsed.birthDate,
      gender: parsed.gender,
      profession: parsed.profession,
      category: parsed.category ?? 'coffee',
      statusNote: parsed.statusNote ?? 'Şu an yakın çevrede sohbete açığım.',
      avatarUrl: parsed.avatarUrl,
      photoUrls: parsed.photoUrls,
      radiusMeters: parsed.radiusMeters ?? 500,
      isNewAccount: false,
      isDemoSession: false,
      provider: 'google',
      signedInAt: parsed.signedInAt ?? Date.now(),
    };
    if (parsed.userId !== normalizedUserId) {
      saveGoogleSessionToStorage(session);
    }
    return session;
  } catch {
    return null;
  }
}

function clearGoogleSessionFromStorage(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(GOOGLE_SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function syncGoogleSessionStorage(updates: Partial<AuthSession>): void {
  const existing = loadGoogleSessionFromStorage();
  if (!existing) return;
  saveGoogleSessionToStorage({ ...existing, ...updates });
}

export async function signInWithFirebaseGoogle(): Promise<AuthActionResult> {
  try {
    const credential = await signInWithPopup(firebaseAuth, googleProvider);
    const fbUser = credential.user;

    if (!fbUser?.uid) {
      return { ok: false, error: 'Google hesabı doğrulanamadı. Lütfen tekrar dene.' };
    }

    const supabaseUserId = toSupabaseUuid(fbUser.uid);
    const email = (fbUser.email ?? '').trim();
    const displayName =
      (fbUser.displayName ?? '').trim() ||
      (email ? email.split('@')[0].slice(0, 30) : 'Karşılaş Kullanıcısı');
    const photoUrl = fbUser.photoURL?.trim() || undefined;

    const existingRow = await fetchUserProfileFromSupabase(supabaseUserId).catch(() => null);
    const resolvedNickname =
      (existingRow?.nickname ?? '').trim() ||
      (existingRow?.full_name ?? '').trim() ||
      displayName;
    const resolvedGender = normalizeGender(existingRow?.gender);
    const resolvedProfession = existingRow?.profession?.trim() || undefined;
    const resolvedBirthDate = existingRow?.birth_date || undefined;
    const computedAge = resolvedBirthDate ? calculateAgeFromBirthDate(resolvedBirthDate) : null;
    const resolvedAge =
      computedAge !== null && computedAge >= 18
        ? computedAge
        : typeof existingRow?.age === 'number' && existingRow.age >= 18
          ? Math.round(existingRow.age)
          : undefined;
    const resolvedCategory = normalizeIntent(existingRow?.category);
    const resolvedStatusNote =
      (existingRow?.bio ?? '').trim() ||
      (existingRow?.status_note ?? '').trim() ||
      'Şu an yakın çevrede sohbete açığım.';

    const dbPhotos = sanitizeProfilePhotoUrls(existingRow?.photos, existingRow?.avatar_url);
    const savedPreset =
      findPresetAvatar(existingRow?.avatar_id) ?? findPresetAvatar(existingRow?.avatar_url);
    const mergedPhotos =
      dbPhotos.length > 0
        ? dbPhotos
        : !savedPreset && photoUrl && isValidPersistablePhotoUrl(photoUrl)
          ? [photoUrl]
          : [];
    const defaultAvatar = getDefaultAvatarForGender(resolvedGender).src;
    const resolvedAvatarUrl = savedPreset
      ? formatPresetAvatarValue(savedPreset.id)
      : (mergedPhotos[0] ?? defaultAvatar);
    const finalPhotoUrls =
      mergedPhotos.length > 0 ? mergedPhotos : [savedPreset?.src ?? defaultAvatar];

    cacheUserNickname(supabaseUserId, resolvedNickname);

    const session: AuthSession = {
      userId: supabaseUserId,
      email,
      nickname: resolvedNickname,
      age: resolvedAge,
      birthDate: resolvedBirthDate,
      gender: resolvedGender,
      profession: resolvedProfession,
      category: resolvedCategory,
      statusNote: resolvedStatusNote,
      avatarUrl: resolvedAvatarUrl,
      photoUrls: finalPhotoUrls,
      radiusMeters: normalizeRadius(
        typeof existingRow?.radius_meters === 'number' ? existingRow.radius_meters : 500
      ),
      isNewAccount: false,
      isDemoSession: false,
      provider: 'google',
      signedInAt: Date.now(),
    };

    saveGoogleSessionToStorage(session);

    // Best-effort profile sync to Supabase public.profiles using deterministic UUID
    void ensureUserProfileUpsert({
      userId: supabaseUserId,
      nickname: session.nickname,
      birthDate: session.birthDate,
      age: session.age,
      gender: session.gender,
      profession: session.profession,
      category: session.category,
      statusNote: session.statusNote,
      avatarId: savedPreset ? savedPreset.id : null,
      avatarUrl: savedPreset
        ? formatPresetAvatarValue(savedPreset.id)
        : (mergedPhotos[0] ?? null),
      photos: mergedPhotos,
      radiusMeters: session.radiusMeters,
    });

    return { ok: true, session };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : undefined;
    return {
      ok: false,
      error: mapFirebaseGoogleAuthError(code),
    };
  }
}

export async function restoreSupabaseSession(): Promise<AuthSession | null> {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (!error && data.session?.user) {
      return await buildSessionFromSupabaseUser(data.session.user);
    }
  } catch {
    // fall through to check persisted Google session
  }

  const storedGoogle = loadGoogleSessionFromStorage();
  if (storedGoogle) {
    return storedGoogle;
  }

  const activeFbUser = firebaseAuth.currentUser;
  if (activeFbUser?.uid) {
    const supabaseUserId = toSupabaseUuid(activeFbUser.uid);
    const email = (activeFbUser.email ?? '').trim();
    const nickname =
      (activeFbUser.displayName ?? '').trim() ||
      (email ? email.split('@')[0].slice(0, 30) : 'Karşılaş Kullanıcısı');
    const session: AuthSession = {
      userId: supabaseUserId,
      email,
      nickname,
      category: 'coffee',
      statusNote: 'Şu an yakın çevrede sohbete açığım.',
      avatarUrl: activeFbUser.photoURL?.trim() || getDefaultAvatarForGender(undefined).src,
      photoUrls: activeFbUser.photoURL?.trim() ? [activeFbUser.photoURL.trim()] : [],
      radiusMeters: 500,
      isNewAccount: false,
      isDemoSession: false,
      provider: 'google',
      signedInAt: Date.now(),
    };
    saveGoogleSessionToStorage(session);
    return session;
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

  const email = normalizeEmail(payload.email);

  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password: payload.password,
    });

    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes('invalid login credentials')) {
        return { ok: false, error: 'E-posta veya şifre hatalı.' };
      }
      return { ok: false, error: error.message || 'Giriş yapılamadı. Lütfen tekrar dene.' };
    }

    if (!data.user) {
      return { ok: false, error: 'Oturum başlatılamadı. Lütfen tekrar dene.' };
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
  const check = validateBetaSignUp(payload);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }

  const email = normalizeEmail(payload.email);
  const fullName = payload.fullName.trim();
  const gender: Gender = normalizeGender(payload.gender) ?? 'prefer_not_to_say';
  const profession = payload.profession?.trim() || undefined;
  const birthDate = payload.birthDate.trim();
  const selectedPhotos = (payload.photos ?? []).slice(0, 3);
  const defaultGenderAvatar = getDefaultAvatarForGender(gender).src;

  try {
    const { data, error } = await supabase.auth.signUp({
      email,
      password: payload.password,
      options: {
        data: {
          full_name: fullName,
          gender,
          profession: profession ?? null,
          birth_date: birthDate,
        },
      },
    });

    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes('already registered') || msg.includes('already exists')) {
        return {
          ok: false,
          error: 'Bu e-posta adresiyle kayıtlı bir hesap zaten var. Giriş Yap sekmesini dene.',
        };
      }
      if (msg.includes('rate limit')) {
        return {
          ok: false,
          error: 'Çok fazla deneme yapıldı. Lütfen kısa süre sonra tekrar dene.',
        };
      }
      return { ok: false, error: error.message || 'Kayıt oluşturulamadı.' };
    }

    let activeUser = data.user;
    let activeSession = data.session;

    // Direct sign-in fallback if signUp returned user without attaching session
    if (activeUser && !activeSession) {
      const signInRes = await supabase.auth.signInWithPassword({
        email,
        password: payload.password,
      });
      if (!signInRes.error && signInRes.data.user) {
        activeUser = signInRes.data.user;
        activeSession = signInRes.data.session;
      }
    }

    if (!activeUser) {
      return { ok: false, error: 'Hesap oluşturulamadı. Lütfen tekrar dene.' };
    }

    // Upload up to 3 selected profile photos to Supabase Storage `avatars` bucket
    const uploadedPhotoUrls: string[] = [];
    for (let idx = 0; idx < selectedPhotos.length; idx++) {
      const item = selectedPhotos[idx];
      if (item.blob && activeSession) {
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

    if (activeSession) {
      if (cleanUploadedUrls.length > 0) {
        try {
          await supabase.auth.updateUser({
            data: {
              full_name: fullName,
              gender,
              profession: profession ?? null,
              birth_date: birthDate,
              photo_urls: cleanUploadedUrls,
            },
          });
        } catch {
          // ignore metadata update failure; primary avatar remains intact
        }
      }

      const computedAge = calculateAgeFromBirthDate(birthDate);
      await ensureUserProfileUpsert({
        userId: activeUser.id,
        nickname: fullName,
        birthDate,
        age: computedAge !== null && computedAge >= 18 ? computedAge : undefined,
        gender,
        profession,
        category: 'coffee',
        statusNote: 'Şu an yakın çevrede sohbete açığım.',
        avatarUrl: cleanUploadedUrls[0] ?? null,
        photos: cleanUploadedUrls,
        radiusMeters: 500,
      });
    }

    const session = await buildSessionFromSupabaseUser(
      activeUser,
      fullName,
      finalPhotoUrls,
      { gender, profession, birthDate }
    );
    return { ok: true, session: { ...session, isNewAccount: true } };
  } catch {
    return {
      ok: false,
      error: 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.',
    };
  }
}

/**
 * Step 2 of registration ("Profilini Tamamla"):
 * Uploads up to 3 selected profile photos to Supabase Storage `avatars` bucket,
 * or assigns the automatic gender-based default silhouette avatar when skipped,
 * then updates `user_metadata.photo_urls`, `public.profiles.avatar_url`, and localStorage.
 */
export async function saveOnboardingPhotosForSession(
  session: AuthSession,
  photos: SignUpPhotoInput[]
): Promise<{ ok: boolean; photoUrls: string[]; error?: string }> {
  const defaultGenderAvatar = getDefaultAvatarForGender(session.gender).src;
  const selected = photos.slice(0, 3);

  try {
    const uploadedUrls: string[] = [];
    for (let idx = 0; idx < selected.length; idx++) {
      const item = selected[idx];
      if (item.blob) {
        const url = await uploadCompressedPhotoBlobToSupabase(
          session.userId,
          item.blob,
          item.src,
          idx
        );
        if (url) {
          uploadedUrls.push(url);
        }
      } else if (isValidPersistablePhotoUrl(item.src)) {
        uploadedUrls.push(item.src.trim());
      }
    }

    if (selected.length > 0 && uploadedUrls.length === 0) {
      return {
        ok: false,
        photoUrls: [defaultGenderAvatar],
        error: 'Fotoğraflar depolama alanına yüklenemedi. Lütfen tekrar dene.',
      };
    }

    const cleanUploadedUrls = sanitizeProfilePhotoUrls(uploadedUrls);
    const finalPhotoUrls =
      cleanUploadedUrls.length > 0 ? cleanUploadedUrls : [defaultGenderAvatar];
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

    await ensureUserProfileUpsert({
      userId: session.userId,
      nickname: session.nickname,
      birthDate: session.birthDate,
      age: session.age,
      gender: session.gender,
      profession: session.profession,
      category: session.category ?? 'coffee',
      statusNote: session.statusNote ?? 'Şu an yakın çevrede sohbete açığım.',
      avatarUrl: cleanUploadedUrls[0] ?? null,
      photos: cleanUploadedUrls,
      radiusMeters: session.radiusMeters ?? 500,
    });

    return { ok: true, photoUrls: finalPhotoUrls };
  } catch {
    return {
      ok: false,
      photoUrls: [defaultGenderAvatar],
      error: 'Fotoğraflar kaydedilirken bir sorun oluştu. Lütfen tekrar dene.',
    };
  }
}

export async function requestPasswordReset(
  emailRaw: string
): Promise<{ ok: boolean; error?: string; message?: string }> {
  const check = validateEmail(emailRaw);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }

  const email = normalizeEmail(emailRaw);
  try {
    const redirectTo =
      typeof window !== 'undefined' ? window.location.origin : undefined;
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo,
    });
    if (error) {
      return {
        ok: false,
        error: error.message || 'Şifre sıfırlama bağlantısı gönderilemedi.',
      };
    }
    return {
      ok: true,
      message: 'Şifre sıfırlama bağlantısı e-posta adresine gönderildi.',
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
      const msg = error.message.toLowerCase();
      if (msg.includes('different from the old password') || msg.includes('same password')) {
        return { ok: false, error: 'Yeni şifre mevcut şifrenden farklı olmalıdır.' };
      }
      if (msg.includes('weak') || msg.includes('length')) {
        return {
          ok: false,
          error:
            'Şifre en az 8 karakter, büyük harf, küçük harf, rakam ve özel karakter içermelidir.',
        };
      }
      return { ok: false, error: error.message || 'Şifre güncellenemedi.' };
    }
    return { ok: true, message: 'Şifren başarıyla güncellendi.' };
  } catch {
    return {
      ok: false,
      error: 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.',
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
      if (msg.includes('different from the old password') || msg.includes('same password')) {
        return { ok: false, error: 'Yeni şifre mevcut şifrenden farklı olmalıdır.' };
      }
      if (
        msg.includes('session missing') ||
        msg.includes('expired') ||
        msg.includes('invalid') ||
        msg.includes('not authenticated')
      ) {
        return { ok: false, error: RECOVERY_LINK_EXPIRED_ERROR };
      }
      return { ok: false, error: error.message || 'Şifre güncellenemedi.' };
    }
    return { ok: true, message: PASSWORD_UPDATED_SUCCESS_MESSAGE };
  } catch {
    return {
      ok: false,
      error: 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.',
    };
  }
}

export async function signOutAccount(): Promise<void> {
  clearGoogleSessionFromStorage();
  try {
    await supabase.auth.signOut();
  } catch {
    // ignore transient signOut errors
  }
  try {
    await firebaseSignOut(firebaseAuth);
  } catch {
    // ignore transient Firebase signOut errors
  }
}
