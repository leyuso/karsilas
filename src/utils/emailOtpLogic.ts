/**
 * Pure 6-digit email OTP input, paste, keyboard navigation, and email-confirmation
 * session gating helpers. Decoupled from React/DOM for deterministic unit testing.
 */

import {
  DEFAULT_TURKISH_AUTH_ERROR,
  INVALID_EMAIL_FORMAT_ERROR,
  TURKISH_EMAIL_CHAR_ERROR,
  hasTurkishEmailCharacters,
} from './authErrors';

export const OTP_LENGTH = 6;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_INVALID_OR_EXPIRED_ERROR =
  'Kod hatalı veya süresi dolmuş. Lütfen tekrar dene.';
export const OTP_RESEND_SUCCESS_MESSAGE = 'Yeni doğrulama kodu gönderildi.';
export const OTP_RESEND_RATE_LIMIT_ERROR =
  'Çok sık istek gönderdin. Lütfen 60 saniye bekleyip tekrar dene.';
export const OTP_RESEND_ALREADY_VERIFIED_ERROR =
  'İşlem tamamlanamadı. Hesabın zaten doğrulanmış olabilir; giriş ekranından devam etmeyi deneyebilirsin.';
export const OTP_RESEND_CAPTCHA_ERROR =
  'Güvenlik doğrulaması tamamlanamadı. Lütfen birkaç saniye bekleyip tekrar dene.';

export interface ResendAuthErrorLike {
  status?: number | null;
  code?: string | null;
  message?: string | null;
  error_description?: string | null;
  error?: string | null;
}

/**
 * Formats the Turkish cooldown label on the resend button: `Kodu tekrar gönder (${seconds}s)`.
 */
export function formatResendCooldownLabel(seconds: number): string {
  const safeSeconds = Math.max(1, Math.ceil(seconds));
  return `Kodu tekrar gönder (${safeSeconds}s)`;
}

/**
 * Maps Supabase Auth resend errors (`status`, `code`, `message`) to specific,
 * clear Turkish feedback without swallowing known errors into the generic fallback.
 */
export function mapResendOtpError(
  error: ResendAuthErrorLike | string | null | undefined,
  emailValue?: string | null
): string {
  if (emailValue && hasTurkishEmailCharacters(emailValue)) {
    return TURKISH_EMAIL_CHAR_ERROR;
  }

  const status =
    error && typeof error === 'object' && typeof error.status === 'number'
      ? error.status
      : null;
  const code =
    error && typeof error === 'object' && typeof error.code === 'string'
      ? error.code.trim().toLowerCase()
      : '';
  const rawMessage =
    typeof error === 'string'
      ? error.trim()
      : error && typeof error === 'object'
        ? (typeof error.message === 'string' && error.message.trim()) ||
          (typeof error.error_description === 'string' && error.error_description.trim()) ||
          (typeof error.error === 'string' && error.error.trim()) ||
          ''
        : '';
  const lowerMessage = rawMessage.toLowerCase();

  // 1. Rate limit / 429 / security cooldown
  if (
    status === 429 ||
    code === 'over_email_send_rate_limit' ||
    code === 'over_request_rate_limit' ||
    lowerMessage.includes('for security purposes') ||
    lowerMessage.includes('rate limit') ||
    lowerMessage.includes('over_email_send_rate_limit') ||
    lowerMessage.includes('over_request_rate_limit') ||
    lowerMessage.includes('too many requests')
  ) {
    return OTP_RESEND_RATE_LIMIT_ERROR;
  }

  // 2. Already verified / confirmed user
  if (
    code === 'email_already_confirmed' ||
    code === 'user_already_confirmed' ||
    lowerMessage.includes('already confirmed') ||
    lowerMessage.includes('already verified') ||
    lowerMessage.includes('already been confirmed') ||
    lowerMessage.includes('email is already confirmed')
  ) {
    return OTP_RESEND_ALREADY_VERIFIED_ERROR;
  }

  // 3. Captcha verification failure (common cause of 400 on /auth/v1/resend when Turnstile is active)
  if (
    code === 'captcha_failed' ||
    lowerMessage.includes('captcha')
  ) {
    return OTP_RESEND_CAPTCHA_ERROR;
  }

  // 4. Invalid email format
  if (
    code === 'email_address_invalid' ||
    code === 'validation_failed' && lowerMessage.includes('email') ||
    lowerMessage.includes('unable to validate email address') ||
    lowerMessage.includes('invalid email') ||
    lowerMessage.includes('email address is invalid')
  ) {
    return INVALID_EMAIL_FORMAT_ERROR;
  }

  // 5. Network / timeout errors
  if (
    lowerMessage.includes('network') ||
    lowerMessage.includes('fetch') ||
    lowerMessage.includes('timeout') ||
    lowerMessage.includes('connection')
  ) {
    return 'Bağlantı hatası oluştu. İnternet bağlantını kontrol edip tekrar dene.';
  }

  return DEFAULT_TURKISH_AUTH_ERROR;
}

/**
 * Strips all non-ASCII-digit characters and limits length to `OTP_LENGTH` (6).
 */
export function sanitizeOtpDigits(raw: string): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\D/g, '').slice(0, OTP_LENGTH);
}

/**
 * Creates a clean 6-slot digit array initialized to empty strings.
 */
export function createEmptyOtpDigits(): string[] {
  return Array.from({ length: OTP_LENGTH }, () => '');
}

/**
 * Joins a 6-slot OTP array into a clean numeric code string, returning the 6-digit code
 * only when every slot contains a single ASCII digit.
 */
export function getCompleteOtpCode(digits: readonly string[]): string | null {
  if (digits.length !== OTP_LENGTH) return null;
  const joined = digits.map((d) => sanitizeOtpDigits(d).slice(0, 1)).join('');
  return joined.length === OTP_LENGTH ? joined : null;
}

/**
 * Handles typing or OS one-time-code autofill into OTP box `index`.
 * - Single digit: sets `digits[index]`, advances focus to `min(index + 1, 5)`.
 * - Multi-digit string (e.g. mobile autofill or quick paste into onChange): fills
 *   sequentially from `index` (or from 0 when a full 6-digit code is supplied).
 * - Empty/non-digit input: clears `digits[index]` and keeps focus on `index`.
 */
export function applyOtpDigitInput(
  digits: readonly string[],
  index: number,
  rawInput: string
): {
  nextDigits: string[];
  nextFocusIndex: number;
  completedCode: string | null;
} {
  const safeIndex = Math.max(0, Math.min(OTP_LENGTH - 1, Math.floor(index)));
  const nextDigits = Array.from({ length: OTP_LENGTH }, (_, i) =>
    sanitizeOtpDigits(digits[i] ?? '').slice(0, 1)
  );
  const cleaned = sanitizeOtpDigits(rawInput);

  if (cleaned.length === 0) {
    nextDigits[safeIndex] = '';
    return {
      nextDigits,
      nextFocusIndex: safeIndex,
      completedCode: null,
    };
  }

  if (cleaned.length === 1) {
    nextDigits[safeIndex] = cleaned;
    const nextFocusIndex = Math.min(OTP_LENGTH - 1, safeIndex + 1);
    return {
      nextDigits,
      nextFocusIndex,
      completedCode: getCompleteOtpCode(nextDigits),
    };
  }

  // Multi-digit autofill/paste delivered through onChange
  const startAt = cleaned.length >= OTP_LENGTH ? 0 : safeIndex;
  let lastFilled = startAt;
  for (let offset = 0; offset < cleaned.length && startAt + offset < OTP_LENGTH; offset++) {
    nextDigits[startAt + offset] = cleaned[offset];
    lastFilled = startAt + offset;
  }

  return {
    nextDigits,
    nextFocusIndex: Math.min(OTP_LENGTH - 1, lastFilled + 1),
    completedCode: getCompleteOtpCode(nextDigits),
  };
}

/**
 * Handles Backspace on OTP box `index`:
 * - If current box has a digit, clears current box and keeps focus there.
 * - If current box is empty and `index > 0`, moves focus to `index - 1` and clears it.
 */
export function applyOtpBackspace(
  digits: readonly string[],
  index: number
): {
  nextDigits: string[];
  nextFocusIndex: number;
} {
  const safeIndex = Math.max(0, Math.min(OTP_LENGTH - 1, Math.floor(index)));
  const nextDigits = Array.from({ length: OTP_LENGTH }, (_, i) =>
    sanitizeOtpDigits(digits[i] ?? '').slice(0, 1)
  );

  if (nextDigits[safeIndex]) {
    nextDigits[safeIndex] = '';
    return { nextDigits, nextFocusIndex: safeIndex };
  }

  if (safeIndex > 0) {
    const prevIndex = safeIndex - 1;
    nextDigits[prevIndex] = '';
    return { nextDigits, nextFocusIndex: prevIndex };
  }

  return { nextDigits, nextFocusIndex: 0 };
}

/**
 * Handles pasting clipboard text into any OTP box.
 * Supports pasting a full 6-digit code (with or without spaces/hyphens) at once
 * or pasting a partial digit sequence starting from `startIndex`.
 */
export function applyOtpPaste(
  rawClipboard: string,
  startIndex: number = 0,
  currentDigits: readonly string[] = createEmptyOtpDigits()
): {
  nextDigits: string[];
  nextFocusIndex: number;
  completedCode: string | null;
} {
  const cleaned = sanitizeOtpDigits(rawClipboard);
  const safeStart = Math.max(0, Math.min(OTP_LENGTH - 1, Math.floor(startIndex)));
  const nextDigits = Array.from({ length: OTP_LENGTH }, (_, i) =>
    sanitizeOtpDigits(currentDigits[i] ?? '').slice(0, 1)
  );

  if (!cleaned) {
    return {
      nextDigits,
      nextFocusIndex: safeStart,
      completedCode: getCompleteOtpCode(nextDigits),
    };
  }

  // If pasting 6 digits (or from box 0), always fill cleanly from index 0
  const fillFrom = cleaned.length >= OTP_LENGTH ? 0 : safeStart;
  let lastFilled = fillFrom;
  for (let offset = 0; offset < cleaned.length && fillFrom + offset < OTP_LENGTH; offset++) {
    nextDigits[fillFrom + offset] = cleaned[offset];
    lastFilled = fillFrom + offset;
  }

  return {
    nextDigits,
    nextFocusIndex: Math.min(OTP_LENGTH - 1, lastFilled < OTP_LENGTH - 1 ? lastFilled + 1 : OTP_LENGTH - 1),
    completedCode: getCompleteOtpCode(nextDigits),
  };
}

/**
 * Strict Supabase Auth session check:
 * Returns true ONLY when an active session AND user exist AND `user.email_confirmed_at` is set.
 */
export function hasConfirmedEmailSession(
  session:
    | {
        user?: {
          id?: string | null;
          email_confirmed_at?: string | null;
        } | null;
      }
    | null
    | undefined
): boolean {
  if (!session || !session.user) return false;
  const uid = typeof session.user.id === 'string' ? session.user.id.trim() : '';
  const confirmedAt =
    typeof session.user.email_confirmed_at === 'string'
      ? session.user.email_confirmed_at.trim()
      : '';
  return uid.length > 0 && confirmedAt.length > 0;
}

/**
 * Strict app-level session gate for Profile Setup / Profile Photo Selection / Onboarding:
 * Blocks entry unless there is an active session with a non-empty `emailConfirmedAt`.
 */
export function canAccessProfileSetupWithSession(
  session:
    | {
        userId?: string | null;
        emailConfirmedAt?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!session) return false;
  const uid = typeof session.userId === 'string' ? session.userId.trim() : '';
  const confirmedAt =
    typeof session.emailConfirmedAt === 'string' ? session.emailConfirmedAt.trim() : '';
  return uid.length > 0 && confirmedAt.length > 0;
}
