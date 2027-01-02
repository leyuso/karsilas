import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EMAIL_CONFIRMATION_NOTICE,
  OAUTH_INTENT_STORAGE_KEY,
  buildRegistrationProfilePayload,
  calculateAgeFromBirthDate,
  checkPasswordStrength,
  clearOAuthIntent,
  mapSupabaseAuthError,
  normalizeEmail,
  parseStoredOAuthIntent,
  readValidOAuthIntent,
  saveOAuthIntent,
  validateBetaSignIn,
  validateBetaSignUp,
  validateBirthDate,
  validateEmailSignUp,
  validateFullName,
  validateGender,
  validatePassword,
  validatePasswordChange,
  validateProfession,
  validateSignUpPassword,
} from './authService';

describe('authService — Katıl / Giriş Yap validation', () => {
  it('normalizes Turkish email strings', () => {
    assert.equal(normalizeEmail('  Test@Karsilas.com '), 'test@karsilas.com');
  });

  it('enforces strict 18+ age verification on birth date', () => {
    const refDate = new Date('2026-06-15T12:00:00Z');
    assert.equal(calculateAgeFromBirthDate('2008-06-15', refDate), 18);
    assert.equal(calculateAgeFromBirthDate('2008-06-16', refDate), 17);
    assert.equal(validateBirthDate('2008-06-15', refDate).valid, true);
    assert.equal(validateBirthDate('2008-06-16', refDate).valid, false);
    assert.equal(validateBirthDate('2012-01-01', refDate).valid, false);
    assert.equal(validateBirthDate('', refDate).valid, false);
  });

  it('enforces strong 5-rule password policy (8+ chars, upper, lower, number, special)', () => {
    assert.equal(checkPasswordStrength('Aa1!567').minLength, false);
    assert.equal(checkPasswordStrength('lowercase1!').hasUppercase, false);
    assert.equal(checkPasswordStrength('UPPERCASE1!').hasLowercase, false);
    assert.equal(checkPasswordStrength('NoNumberHere!').hasNumber, false);
    assert.equal(checkPasswordStrength('NoSpecial123').hasSpecial, false);
    assert.equal(checkPasswordStrength('Karsilas2026!').valid, true);
    assert.equal(checkPasswordStrength('Şifre_1234').valid, true);

    assert.equal(validatePassword('abcdef12!').valid, false);
    assert.equal(validatePassword('ABCDEF12!').valid, false);
    assert.equal(validatePassword('Abcdefgh!').valid, false);
    assert.equal(validatePassword('Abcdef12').valid, false);
    assert.equal(validatePassword('Ab1!567').valid, false);
    assert.equal(validatePassword('Abcdef1!').valid, true);
  });

  it('validates gender and profession fields', () => {
    assert.equal(validateGender('male').valid, true);
    assert.equal(validateGender('female').valid, true);
    assert.equal(validateGender('prefer_not_to_say').valid, true);
    assert.equal(validateGender('').valid, false);
    assert.equal(validateGender(undefined).valid, false);

    assert.equal(validateProfession('').valid, true);
    assert.equal(validateProfession('Ürün Tasarımcısı').valid, true);
    assert.equal(validateProfession('M').valid, false);
    assert.equal(validateProfession('siktir').valid, false);
  });

  it('validates direct sign-up with fullName, gender (incl. prefer_not_to_say), 18+ birthDate, email, and strong password', () => {
    const refDate = new Date('2026-06-15T12:00:00Z');
    const ok = validateBetaSignUp(
      {
        fullName: 'Deniz Yılmaz',
        gender: 'prefer_not_to_say',
        birthDate: '1998-05-14',
        email: 'deniz@karsilas.com',
        password: 'Password1!',
      },
      refDate
    );
    assert.equal(ok.valid, true);

    assert.equal(validateFullName('D').valid, false);
    assert.equal(validateFullName('Deniz Yılmaz').valid, true);
    assert.equal(
      validateBetaSignUp(
        {
          fullName: 'Deniz Yılmaz',
          gender: '',
          profession: 'Mimar',
          birthDate: '1998-05-14',
          email: 'deniz@karsilas.com',
          password: 'Password1!',
        },
        refDate
      ).valid,
      false
    );
    assert.equal(
      validateBetaSignUp(
        {
          fullName: 'Deniz Yılmaz',
          gender: 'male',
          birthDate: '2010-05-14',
          email: 'deniz@karsilas.com',
          password: 'Password1!',
        },
        refDate
      ).valid,
      false
    );
    assert.equal(
      validateBetaSignUp(
        {
          fullName: 'Deniz Yılmaz',
          gender: 'male',
          birthDate: '1998-05-14',
          email: 'deniz@karsilas.com',
          password: 'Password1',
        },
        refDate
      ).valid,
      false
    );
  });

  it('validates login and password change inputs', () => {
    assert.equal(
      validateBetaSignIn({ email: 'a@b.com', password: 'secret' }).valid,
      true
    );
    assert.equal(
      validateBetaSignIn({ email: 'a@b.com', password: '' }).valid,
      false
    );
    assert.equal(validatePasswordChange('StrongPass1!', 'StrongPass1!').valid, true);
    assert.equal(validatePasswordChange('StrongPass1!', 'StrongPass2!').valid, false);
    assert.equal(validatePasswordChange('weak1234', 'weak1234').valid, false);
  });

  it('builds registration profile payload with UUID, display_name, gender, YYYY-MM-DD birth_date, and kvkk_accepted_at', () => {
    const uid = '11111111-2222-4333-8444-555555555555';
    const kvkkTs = '2026-12-14T08:00:00.000Z';
    const payload = buildRegistrationProfilePayload({
      userId: uid,
      fullName: '  Deniz Yılmaz  ',
      gender: 'female',
      birthDate: '1998-05-14',
      kvkkAcceptedAt: kvkkTs,
    });

    assert.equal(payload.userId, uid);
    assert.equal(payload.displayName, 'Deniz Yılmaz');
    assert.equal(payload.nickname, 'Deniz Yılmaz');
    assert.equal(payload.gender, 'female');
    assert.equal(payload.birthDate, '1998-05-14');
    assert.equal(payload.kvkkAcceptedAt, kvkkTs);
    assert.ok(typeof payload.age === 'number' && payload.age >= 18);
  });

  it('maps Supabase Auth errors to natural Turkish user-facing copy', () => {
    assert.equal(
      mapSupabaseAuthError('Invalid login credentials'),
      'E-posta adresi veya şifre hatalı.'
    );
    assert.ok(mapSupabaseAuthError('User already registered').includes('Kayıt işlemi tamamlanamadı'));
    assert.ok(mapSupabaseAuthError('Unsupported provider: provider is not enabled').includes('Google'));
    assert.ok(mapSupabaseAuthError('access_denied').includes('iptal'));
    assert.ok(mapSupabaseAuthError('Email rate limit exceeded').includes('Çok fazla'));
  });

  it('parseStoredOAuthIntent validates intent values and enforces 5-minute TTL', () => {
    const now = 1_700_000_000_000;
    assert.equal(
      parseStoredOAuthIntent(JSON.stringify({ intent: 'login', ts: now - 60_000 }), now),
      'login'
    );
    assert.equal(
      parseStoredOAuthIntent(JSON.stringify({ intent: 'signup', ts: now - 10_000 }), now),
      'signup'
    );
    // Expired (> 5 minutes)
    assert.equal(
      parseStoredOAuthIntent(JSON.stringify({ intent: 'login', ts: now - 6 * 60_000 }), now),
      null
    );
    // Invalid intent or malformed JSON
    assert.equal(
      parseStoredOAuthIntent(JSON.stringify({ intent: 'other', ts: now }), now),
      null
    );
    assert.equal(parseStoredOAuthIntent('not-json', now), null);
    assert.equal(parseStoredOAuthIntent(null, now), null);
  });

  it('saveOAuthIntent/readValidOAuthIntent/clearOAuthIntent prefer sessionStorage with localStorage fallback', () => {
    const now = 1_700_000_000_000;
    const createMemoryStorage = () => {
      const store = new Map<string, string>();
      return {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };
    };

    const sessionStorage = createMemoryStorage();
    const localStorage = createMemoryStorage();
    const prevWindow = (globalThis as { window?: unknown }).window;

    try {
      (globalThis as { window?: unknown }).window = { sessionStorage, localStorage };

      saveOAuthIntent('login', now);
      assert.ok(sessionStorage.getItem(OAUTH_INTENT_STORAGE_KEY));
      assert.equal(localStorage.getItem(OAUTH_INTENT_STORAGE_KEY), null);
      assert.equal(readValidOAuthIntent(now + 1000), 'login');

      // sessionStorage takes precedence over stale localStorage from another tab
      localStorage.setItem(
        OAUTH_INTENT_STORAGE_KEY,
        JSON.stringify({ intent: 'signup', ts: now })
      );
      assert.equal(readValidOAuthIntent(now + 1000), 'login');

      // clearOAuthIntent removes from both storages
      clearOAuthIntent();
      assert.equal(sessionStorage.getItem(OAUTH_INTENT_STORAGE_KEY), null);
      assert.equal(localStorage.getItem(OAUTH_INTENT_STORAGE_KEY), null);

      // Falls back to localStorage when sessionStorage throws
      (globalThis as { window?: unknown }).window = {
        sessionStorage: {
          getItem: () => {
            throw new Error('blocked');
          },
          setItem: () => {
            throw new Error('blocked');
          },
          removeItem: () => {
            throw new Error('blocked');
          },
        },
        localStorage,
      };
      saveOAuthIntent('login', now);
      assert.equal(readValidOAuthIntent(now + 1000), 'login');
      clearOAuthIntent();
      assert.equal(localStorage.getItem(OAUTH_INTENT_STORAGE_KEY), null);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  it('validates native email sign-up with strong 8+ char password policy while keeping legacy 6-char login compatible', () => {
    const refDate = new Date('2026-06-15T12:00:00Z');
    assert.equal(validateSignUpPassword('12345').valid, false);
    assert.equal(validateSignUpPassword('123456').valid, false);
    assert.equal(validateSignUpPassword('weakpass').valid, false);
    assert.equal(validateSignUpPassword('Strong1!').valid, true);

    // Existing 6-char accounts remain able to sign in
    assert.equal(validateBetaSignIn({ email: 'deniz@karsilas.com', password: 'secret' }).valid, true);

    assert.equal(
      validateEmailSignUp(
        {
          email: 'deniz@karsilas.com',
          fullName: 'Deniz Yılmaz',
          gender: 'male',
          birthDate: '1998-05-14',
          password: 'Password1!',
        },
        refDate
      ).valid,
      true
    );

    assert.equal(
      validateEmailSignUp(
        {
          email: 'deniz@karsilas.com',
          fullName: 'Deniz Yılmaz',
          gender: 'male',
          birthDate: '1998-05-14',
          password: 'secret',
        },
        refDate
      ).valid,
      false
    );

    assert.equal(
      validateEmailSignUp(
        {
          email: 'denız@karsilas.com',
          fullName: 'Deniz Yılmaz',
          gender: 'male',
          birthDate: '1998-05-14',
          password: 'Password1!',
        },
        refDate
      ).valid,
      false
    );

    assert.equal(
      validateEmailSignUp(
        {
          email: 'deniz@karsilas.com',
          fullName: 'D',
          gender: 'female',
          birthDate: '1998-05-14',
          password: 'Password1!',
        },
        refDate
      ).valid,
      false
    );

    assert.equal(
      validateEmailSignUp(
        {
          email: 'deniz@karsilas.com',
          fullName: 'Deniz Yılmaz',
          gender: 'prefer_not_to_say',
          birthDate: '2010-05-14',
          password: 'Password1!',
        },
        refDate
      ).valid,
      false
    );

    assert.equal(
      EMAIL_CONFIRMATION_NOTICE,
      'Kayıt başarılı! Giriş yapmak için e-posta adresine gelen onay bağlantısına tıkla.'
    );
  });
});
