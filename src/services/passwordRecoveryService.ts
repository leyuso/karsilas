import { translateAuthError } from '../utils/authErrors';
import {
  STRONG_SIGNUP_PASSWORD_MIN_LENGTH,
  evaluateStrongSignupPassword,
} from '../utils/signupPasswordPolicy';

export const RECOVERY_LINK_EXPIRED_ERROR =
  'Şifre sıfırlama bağlantısının süresi dolmuş veya geçersiz. Lütfen yeni bir bağlantı isteyin.';

export const PASSWORD_UPDATED_SUCCESS_MESSAGE = 'Şifren başarıyla güncellendi!';

export const MIN_RECOVERY_PASSWORD_LENGTH = STRONG_SIGNUP_PASSWORD_MIN_LENGTH;

const RECOVERY_UPPERCASE_REGEX = /[A-ZÇĞİÖŞÜ]/;
const RECOVERY_LOWERCASE_REGEX = /[a-zçğıöşü]/;
const RECOVERY_NUMBER_REGEX = /[0-9]/;
const RECOVERY_SPECIAL_CHAR_REGEX = /[^A-Za-zÇĞİÖŞÜçğıöşü0-9\s]/;

export type ParsedRecoveryUrlState =
  | { status: 'none' }
  | { status: 'error'; errorCode: string; errorMessage: string }
  | { status: 'pkce_code'; code: string; type?: string }
  | { status: 'token_hash'; tokenHash: string; type: 'recovery' }
  | {
      status: 'implicit_recovery';
      accessToken?: string;
      refreshToken?: string;
    };

export interface RecoveryValidationResult {
  valid: boolean;
  error?: string;
}

export function parseRecoveryUrlState(
  search: string,
  hash: string
): ParsedRecoveryUrlState {
  const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const hashClean = hash.startsWith('#') ? hash.slice(1) : hash;
  // Support hash fragments like "#error=..." or "#/path?error=..."
  const hashQuery = hashClean.includes('?') ? hashClean.slice(hashClean.indexOf('?') + 1) : hashClean;
  const hashParams = new URLSearchParams(hashQuery);

  const error = hashParams.get('error') || searchParams.get('error');
  const errorCode = hashParams.get('error_code') || searchParams.get('error_code');
  const errorDescription =
    hashParams.get('error_description') || searchParams.get('error_description') || '';
  if (error || errorCode) {
    const combinedRaw = [error, errorCode, errorDescription].filter(Boolean).join(' ');
    const combinedLower = combinedRaw.toLowerCase();
    const isRecoveryLinkError =
      combinedLower.includes('otp_expired') ||
      combinedLower.includes('otp_disabled') ||
      combinedLower.includes('email link') ||
      combinedLower.includes('recovery') ||
      combinedLower.includes('expired') ||
      combinedLower.includes('token');
    return {
      status: 'error',
      errorCode: errorCode || error || 'invalid_recovery_link',
      errorMessage: isRecoveryLinkError
        ? RECOVERY_LINK_EXPIRED_ERROR
        : translateAuthError(combinedRaw),
    };
  }

  const tokenHash = searchParams.get('token_hash') || hashParams.get('token_hash');
  const explicitType = hashParams.get('type') || searchParams.get('type') || undefined;
  if (tokenHash && explicitType === 'recovery') {
    return {
      status: 'token_hash',
      tokenHash,
      type: 'recovery',
    };
  }

  const code = searchParams.get('code');
  if (code) {
    return {
      status: 'pkce_code',
      code,
      type: explicitType,
    };
  }

  const accessToken = hashParams.get('access_token') || searchParams.get('access_token') || undefined;
  const refreshToken = hashParams.get('refresh_token') || searchParams.get('refresh_token') || undefined;
  if (explicitType === 'recovery') {
    return {
      status: 'implicit_recovery',
      accessToken,
      refreshToken,
    };
  }

  return { status: 'none' };
}

export function validateRecoveryNewPassword(
  newPassword: string,
  confirmPassword: string
): RecoveryValidationResult {
  if (newPassword.length < MIN_RECOVERY_PASSWORD_LENGTH) {
    return {
      valid: false,
      error: `Şifre en az ${MIN_RECOVERY_PASSWORD_LENGTH} karakter olmalıdır.`,
    };
  }
  if (!RECOVERY_UPPERCASE_REGEX.test(newPassword)) {
    return { valid: false, error: 'Şifre en az 1 büyük harf (A-Z) içermelidir.' };
  }
  if (!RECOVERY_LOWERCASE_REGEX.test(newPassword)) {
    return { valid: false, error: 'Şifre en az 1 küçük harf (a-z) içermelidir.' };
  }
  if (!RECOVERY_NUMBER_REGEX.test(newPassword)) {
    return { valid: false, error: 'Şifre en az 1 rakam (0-9) içermelidir.' };
  }
  if (!RECOVERY_SPECIAL_CHAR_REGEX.test(newPassword) && !evaluateStrongSignupPassword(newPassword).valid) {
    return {
      valid: false,
      error: 'Şifre en az 1 özel karakter (ör. !@#$%^&*._-) içermelidir.',
    };
  }
  if (newPassword !== confirmPassword) {
    return {
      valid: false,
      error: 'Yeni şifreler birbiriyle eşleşmiyor.',
    };
  }
  return { valid: true };
}

export function cleanAuthUrlParams(): void {
  if (typeof window === 'undefined') return;
  try {
    const cleanUrl = window.location.pathname || '/';
    window.history.replaceState({}, document.title, cleanUrl);
  } catch {
    // ignore history restriction errors
  }
}
