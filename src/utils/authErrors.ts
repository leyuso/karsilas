/**
 * Centralized Turkish Auth Error Translation, Email Validation & Birth Date Display Helpers.
 *
 * Ensures users NEVER see raw English Supabase/Auth error messages across
 * Katıl (Sign Up), Giriş Yap (Sign In), Şifremi Unuttum, and Şifre Değiştir screens.
 */

export const TURKISH_EMAIL_CHARS_REGEX = /[çğıİöşüÇĞÖŞÜ]/;

export const TURKISH_EMAIL_CHAR_ERROR =
  'E-posta adresinde Türkçe karakter (ı, ş, ğ, ü, ö, ç) kullanılamaz. Lütfen geçerli bir e-posta adresi gir.';

export const INVALID_EMAIL_FORMAT_ERROR =
  'Geçersiz e-posta adresi. Türkçe karakter kullanmadan geçerli bir e-posta gir.';

export const DEFAULT_TURKISH_AUTH_ERROR =
  'İşlem sırasında bir hata oluştu. Lütfen bilgilerini kontrol edip tekrar dene.';

export const TURNSTILE_REQUIRED_ERROR = 'Lütfen güvenlik doğrulamasını tamamla.';

export const TURNSTILE_LOAD_ERROR =
  'Güvenlik doğrulaması yüklenemedi. Sayfayı yenileyip tekrar dene.';

export function isTurnstileAuthError(message: string | null | undefined): boolean {
  if (typeof message !== 'string') return false;
  const trimmed = message.trim();
  return trimmed === TURNSTILE_REQUIRED_ERROR || trimmed === TURNSTILE_LOAD_ERROR;
}

/**
 * Only clears the active auth error banner on a Turnstile token callback when
 * the currently shown error was caused by Turnstile itself. Preserves OAuth
 * redirect warnings (`initialError`) and form submission errors.
 */
export function resolveErrorAfterTurnstileToken(
  currentError: string | null,
  token: string | null,
  wasTurnstileError: boolean = false
): string | null {
  if (!token || !currentError) return currentError;
  if (wasTurnstileError || isTurnstileAuthError(currentError)) {
    return null;
  }
  return currentError;
}

/**
 * Prevents a background Turnstile load/widget failure from overwriting an already
 * visible OAuth/redirect warning (`initialError`) or form submission error.
 */
export function resolveErrorAfterTurnstileError(currentError: string | null): string {
  if (currentError && !isTurnstileAuthError(currentError)) {
    return currentError;
  }
  return TURNSTILE_LOAD_ERROR;
}

export function hasTurkishEmailCharacters(email?: string | null): boolean {
  if (typeof email !== 'string') return false;
  return TURKISH_EMAIL_CHARS_REGEX.test(email.trim());
}

/**
 * Formats an ISO `YYYY-MM-DD` date string strictly as `DD.MM.YYYY` (e.g. `2001-11-09` -> `09.11.2001`).
 * Used on the Birth Date field so iOS Safari/PWA renders consistent Turkish formatting
 * instead of locale-dependent English month abbreviations (`9 Nov 2001`).
 */
export function formatBirthDateDDMMYYYY(isoDate?: string | null): string {
  if (typeof isoDate !== 'string') return '';
  const trimmed = isoDate.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return '';
  const [, year, month, day] = match;
  return `${day}.${month}.${year}`;
}

function extractRawErrorMessage(error: unknown): string {
  if (typeof error === 'string') return error.trim();
  if (error && typeof error === 'object') {
    const candidate = error as { message?: unknown; error_description?: unknown; error?: unknown };
    if (typeof candidate.message === 'string' && candidate.message.trim()) {
      return candidate.message.trim();
    }
    if (typeof candidate.error_description === 'string' && candidate.error_description.trim()) {
      return candidate.error_description.trim();
    }
    if (typeof candidate.error === 'string' && candidate.error.trim()) {
      return candidate.error.trim();
    }
  }
  return '';
}

function isAlreadyTurkishValidationMessage(message: string): boolean {
  if (!message) return false;
  const knownTurkishPrefixes = [
    'E-posta',
    'Geçersiz e-posta',
    'Bu e-posta',
    'Şifre',
    'Yeni şifre',
    'Ad Soyad',
    'Doğum tarihi',
    "Karşılaş'a katılabilmek",
    'Lütfen ',
    'Meslek ',
    'Çok fazla',
    'Bağlantı ',
    'Google ',
    'Sunucu',
    'Oturum ',
    'Hesap ',
    'İşlem ',
    'Kayıt ',
    'Giriş ',
    'Fotoğraf',
    'Bu şifre sıfırlama bağlantısı',
    'Bu alanda uygunsuz',
  ];
  return knownTurkishPrefixes.some((prefix) => message.startsWith(prefix));
}

/**
 * Translates any Supabase / Auth / validation error into natural, consistent Turkish copy.
 * Guarantees zero raw English error strings are ever surfaced to the user.
 */
export function translateAuthError(error: unknown, emailValue?: string | null): string {
  if (emailValue && hasTurkishEmailCharacters(emailValue)) {
    return TURKISH_EMAIL_CHAR_ERROR;
  }

  const raw = extractRawErrorMessage(error);
  if (!raw) {
    return DEFAULT_TURKISH_AUTH_ERROR;
  }

  const lower = raw.toLowerCase();

  // Check explicit English / Supabase error patterns first
  if (
    lower.includes('unable to validate email address') ||
    lower.includes('invalid format') ||
    lower.includes('invalid email') ||
    lower.includes('email_address_invalid') ||
    lower.includes('email address is invalid')
  ) {
    return INVALID_EMAIL_FORMAT_ERROR;
  }

  if (
    lower.includes('user already registered') ||
    lower.includes('already registered') ||
    lower.includes('already exists') ||
    lower.includes('user_already_exists')
  ) {
    return 'Kayıt işlemi tamamlanamadı. Bu e-posta ile zaten bir hesabın varsa giriş ekranından devam edebilirsin.';
  }

  if (
    lower.includes('invalid login credentials') ||
    lower.includes('invalid_credentials') ||
    lower.includes('invalid grant')
  ) {
    return 'E-posta adresi veya şifre hatalı.';
  }

  if (lower.includes('email not confirmed') || lower.includes('email_not_confirmed')) {
    return 'E-posta adresin henüz doğrulanmamış. Gelen kutunu kontrol et.';
  }

  if (
    lower.includes('password should be at least') ||
    lower.includes('weak password') ||
    lower.includes('weak_password')
  ) {
    return 'Şifren güvenlik kriterlerini karşılamıyor.';
  }

  if (
    lower.includes('same_password') ||
    lower.includes('same password') ||
    lower.includes('different from the old password')
  ) {
    return 'Yeni şifren mevcut şifrenden farklı olmalıdır.';
  }

  if (
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('for security purposes') ||
    lower.includes('over_email_send_rate_limit') ||
    lower.includes('over_request_rate_limit')
  ) {
    return 'Çok fazla deneme yaptın. Lütfen kısa bir süre bekleyip tekrar dene.';
  }

  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
    return 'Google ile giriş şu anda etkin değil. Lütfen e-posta ile devam et.';
  }

  if (
    lower.includes('access_denied') ||
    lower.includes('canceled') ||
    lower.includes('cancelled')
  ) {
    return 'Google giriş işlemi iptal edildi.';
  }

  if (
    lower.includes('network') ||
    lower.includes('fetch') ||
    lower.includes('timeout') ||
    lower.includes('connection')
  ) {
    return 'Bağlantı hatası oluştu. İnternet bağlantını kontrol edip tekrar dene.';
  }

  if (isAlreadyTurkishValidationMessage(raw)) {
    return raw;
  }

  return DEFAULT_TURKISH_AUTH_ERROR;
}
