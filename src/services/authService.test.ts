import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculateAgeFromBirthDate,
  checkPasswordStrength,
  normalizeEmail,
  validateBetaSignIn,
  validateBetaSignUp,
  validateBirthDate,
  validateFullName,
  validateGender,
  validatePassword,
  validatePasswordChange,
  validateProfession,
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
});
