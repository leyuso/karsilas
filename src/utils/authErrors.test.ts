import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TURKISH_AUTH_ERROR,
  INVALID_EMAIL_FORMAT_ERROR,
  TURKISH_EMAIL_CHAR_ERROR,
  TURNSTILE_LOAD_ERROR,
  TURNSTILE_REQUIRED_ERROR,
  formatBirthDateDDMMYYYY,
  hasTurkishEmailCharacters,
  isTurnstileAuthError,
  resolveErrorAfterTurnstileError,
  resolveErrorAfterTurnstileToken,
  translateAuthError,
} from './authErrors.ts';

test('hasTurkishEmailCharacters detects Turkish letters in email addresses', () => {
  assert.equal(hasTurkishEmailCharacters('aslı@gmail.com'), true);
  assert.equal(hasTurkishEmailCharacters('şule@example.com'), true);
  assert.equal(hasTurkishEmailCharacters('İREM@example.com'), true);
  assert.equal(hasTurkishEmailCharacters('çiğdem.öztürk@mail.com'), true);
  assert.equal(hasTurkishEmailCharacters('asli@gmail.com'), false);
  assert.equal(hasTurkishEmailCharacters('  user.name+1@domain.co  '), false);
});

test('formatBirthDateDDMMYYYY strictly formats ISO dates as DD.MM.YYYY', () => {
  assert.equal(formatBirthDateDDMMYYYY('2001-11-09'), '09.11.2001');
  assert.equal(formatBirthDateDDMMYYYY('1995-03-21'), '21.03.1995');
  assert.equal(formatBirthDateDDMMYYYY(''), '');
  assert.equal(formatBirthDateDDMMYYYY('invalid'), '');
});

test('translateAuthError maps every Supabase/Auth error to natural Turkish with zero English leaks', () => {
  // Pre-submit Turkish email character detection takes precedence
  assert.equal(
    translateAuthError('Unable to validate email address: invalid format', 'aslı@gmail.com'),
    TURKISH_EMAIL_CHAR_ERROR
  );

  // Explicit Supabase error translations
  assert.equal(
    translateAuthError('Unable to validate email address: invalid format'),
    INVALID_EMAIL_FORMAT_ERROR
  );
  assert.equal(
    translateAuthError({ message: 'User already registered' }),
    'Kayıt işlemi tamamlanamadı. Bu e-posta ile zaten bir hesabın varsa giriş ekranından devam edebilirsin.'
  );
  assert.equal(
    translateAuthError('Invalid login credentials'),
    'E-posta adresi veya şifre hatalı.'
  );
  assert.equal(
    translateAuthError('Email not confirmed'),
    'E-posta adresin henüz doğrulanmamış. Gelen kutunu kontrol et.'
  );
  assert.equal(
    translateAuthError('Password should be at least 8 characters'),
    'Şifren güvenlik kriterlerini karşılamıyor.'
  );
  assert.equal(
    translateAuthError('New password should be different from the old password'),
    'Yeni şifren mevcut şifrenden farklı olmalıdır.'
  );
  assert.equal(
    translateAuthError('For security purposes, you can only request this after 60 seconds'),
    'Çok fazla deneme yaptın. Lütfen kısa bir süre bekleyip tekrar dene.'
  );
  assert.equal(
    translateAuthError('Failed to fetch'),
    'Bağlantı hatası oluştu. İnternet bağlantını kontrol edip tekrar dene.'
  );

  // Unknown raw English error falls back to Turkish default
  assert.equal(
    translateAuthError('Unexpected internal auth gateway failure xyz'),
    DEFAULT_TURKISH_AUTH_ERROR
  );
  assert.equal(translateAuthError(null), DEFAULT_TURKISH_AUTH_ERROR);
});

test('resolveErrorAfterTurnstileToken never clears initialError or non-Turnstile warnings on auto-solve', () => {
  const unregisteredGoogleWarning =
    "Bu Google hesabıyla kayıtlı bir üyelik bulunamadı. Önce 'Katıl' sekmesinden üye olmalısın.";
  const cancelledOAuthWarning = 'Google giriş işlemi iptal edildi.';

  assert.equal(isTurnstileAuthError(TURNSTILE_REQUIRED_ERROR), true);
  assert.equal(isTurnstileAuthError(TURNSTILE_LOAD_ERROR), true);
  assert.equal(isTurnstileAuthError(unregisteredGoogleWarning), false);

  // Turnstile auto-solve MUST preserve OAuth/unregistered-login initialError and form errors
  assert.equal(
    resolveErrorAfterTurnstileToken(unregisteredGoogleWarning, 'cf-token-123', false),
    unregisteredGoogleWarning
  );
  assert.equal(
    resolveErrorAfterTurnstileToken(cancelledOAuthWarning, 'cf-token-123', false),
    cancelledOAuthWarning
  );
  assert.equal(
    resolveErrorAfterTurnstileToken('E-posta adresi veya şifre hatalı.', 'cf-token-123', false),
    'E-posta adresi veya şifre hatalı.'
  );

  // Turnstile auto-solve DOES clear Turnstile-specific errors
  assert.equal(
    resolveErrorAfterTurnstileToken(TURNSTILE_REQUIRED_ERROR, 'cf-token-123', true),
    null
  );
  assert.equal(
    resolveErrorAfterTurnstileToken(TURNSTILE_LOAD_ERROR, 'cf-token-123', false),
    null
  );

  // Null/empty token never clears anything
  assert.equal(
    resolveErrorAfterTurnstileToken(TURNSTILE_REQUIRED_ERROR, null, true),
    TURNSTILE_REQUIRED_ERROR
  );

  // Background Turnstile widget error must not overwrite an active OAuth/initialError warning
  assert.equal(
    resolveErrorAfterTurnstileError(unregisteredGoogleWarning),
    unregisteredGoogleWarning
  );
  assert.equal(
    resolveErrorAfterTurnstileError(cancelledOAuthWarning),
    cancelledOAuthWarning
  );
  assert.equal(resolveErrorAfterTurnstileError(null), TURNSTILE_LOAD_ERROR);
  assert.equal(resolveErrorAfterTurnstileError(TURNSTILE_REQUIRED_ERROR), TURNSTILE_LOAD_ERROR);
});
