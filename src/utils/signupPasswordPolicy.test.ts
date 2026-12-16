import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  STRONG_SIGNUP_PASSWORD_ERROR,
  evaluateStrongSignupPassword,
} from './signupPasswordPolicy';

describe('signupPasswordPolicy', () => {
  it('accepts a strong password satisfying all 5 criteria including Turkish letters', () => {
    const standard = evaluateStrongSignupPassword('Karsilas2026!');
    assert.equal(standard.valid, true);
    assert.equal(standard.rules.every((r) => r.met), true);

    const turkish = evaluateStrongSignupPassword('Şifre123?');
    assert.equal(turkish.valid, true);
    assert.equal(turkish.rules.every((r) => r.met), true);
  });

  it('rejects passwords missing any single criterion and flags exact unmet rule', () => {
    const shortPw = evaluateStrongSignupPassword('Ab1!xyz');
    assert.equal(shortPw.valid, false);
    assert.equal(shortPw.rules.find((r) => r.id === 'minLength')?.met, false);

    const noUpper = evaluateStrongSignupPassword('karsilas1!');
    assert.equal(noUpper.valid, false);
    assert.equal(noUpper.rules.find((r) => r.id === 'hasUppercase')?.met, false);

    const noLower = evaluateStrongSignupPassword('KARSILAS1!');
    assert.equal(noLower.valid, false);
    assert.equal(noLower.rules.find((r) => r.id === 'hasLowercase')?.met, false);

    const noNumber = evaluateStrongSignupPassword('Karsilas!@#');
    assert.equal(noNumber.valid, false);
    assert.equal(noNumber.rules.find((r) => r.id === 'hasNumber')?.met, false);

    const noSymbol = evaluateStrongSignupPassword('Karsilas123');
    assert.equal(noSymbol.valid, false);
    assert.equal(noSymbol.rules.find((r) => r.id === 'hasSymbol')?.met, false);
  });

  it('exposes the exact Turkish validation error message and concise inline labels', () => {
    assert.equal(
      STRONG_SIGNUP_PASSWORD_ERROR,
      'Şifren en az 8 karakter olmalı; büyük harf, küçük harf, rakam ve sembol içermelidir.'
    );
    const evaluated = evaluateStrongSignupPassword('a');
    assert.deepEqual(
      evaluated.rules.map((r) => r.label),
      ['8+ karakter', 'Büyük harf', 'Küçük harf', 'Rakam', 'Sembol']
    );
  });
});
