export const RECOVERY_LINK_EXPIRED_ERROR =
  'Şifre sıfırlama bağlantısının süresi dolmuş veya geçersiz. Lütfen yeni bir bağlantı isteyin.';

export const PASSWORD_UPDATED_SUCCESS_MESSAGE = 'Şifren başarıyla güncellendi!';

export const MIN_RECOVERY_PASSWORD_LENGTH = 6;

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
  if (error || errorCode) {
    return {
      status: 'error',
      errorCode: errorCode || error || 'invalid_recovery_link',
      errorMessage: RECOVERY_LINK_EXPIRED_ERROR,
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
      error: `Yeni şifre en az ${MIN_RECOVERY_PASSWORD_LENGTH} karakter olmalıdır.`,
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
