import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  OTP_INVALID_OR_EXPIRED_ERROR,
  OTP_LENGTH,
  OTP_RESEND_ALREADY_VERIFIED_ERROR,
  OTP_RESEND_CAPTCHA_ERROR,
  OTP_RESEND_COOLDOWN_SECONDS,
  OTP_RESEND_RATE_LIMIT_ERROR,
  OTP_RESEND_SUCCESS_MESSAGE,
  applyOtpBackspace,
  applyOtpDigitInput,
  applyOtpPaste,
  canAccessProfileSetupWithSession,
  createEmptyOtpDigits,
  formatResendCooldownLabel,
  getCompleteOtpCode,
  hasConfirmedEmailSession,
  mapResendOtpError,
  sanitizeOtpDigits,
} from './emailOtpLogic';
import { DEFAULT_TURKISH_AUTH_ERROR, TURKISH_EMAIL_CHAR_ERROR } from './authErrors';

describe('emailOtpLogic — 6-digit OTP input, paste, keyboard, and confirmation gates', () => {
  it('exposes standard 6-digit length, 60s resend cooldown, and Turkish copy', () => {
    assert.equal(OTP_LENGTH, 6);
    assert.equal(OTP_RESEND_COOLDOWN_SECONDS, 60);
    assert.equal(
      OTP_INVALID_OR_EXPIRED_ERROR,
      'Kod hatalı veya süresi dolmuş. Lütfen tekrar dene.'
    );
    assert.equal(OTP_RESEND_SUCCESS_MESSAGE, 'Yeni doğrulama kodu gönderildi.');
    assert.equal(formatResendCooldownLabel(60), 'Kodu tekrar gönder (60s)');
    assert.equal(formatResendCooldownLabel(7), 'Kodu tekrar gönder (7s)');
  });

  it('sanitizes non-numeric characters and caps at 6 digits', () => {
    assert.equal(sanitizeOtpDigits('12 34-56'), '123456');
    assert.equal(sanitizeOtpDigits('ab1c2d3e4f5g6789'), '123456');
    assert.equal(sanitizeOtpDigits('abc!@#'), '');
  });

  it('advances focus automatically as digits are typed and detects completion on the 6th digit', () => {
    let digits = createEmptyOtpDigits();

    const step1 = applyOtpDigitInput(digits, 0, '4');
    assert.deepEqual(step1.nextDigits, ['4', '', '', '', '', '']);
    assert.equal(step1.nextFocusIndex, 1);
    assert.equal(step1.completedCode, null);
    digits = step1.nextDigits;

    const step2 = applyOtpDigitInput(digits, 1, '8');
    assert.equal(step2.nextFocusIndex, 2);
    assert.equal(step2.completedCode, null);
    digits = step2.nextDigits;

    digits = applyOtpDigitInput(digits, 2, '2').nextDigits;
    digits = applyOtpDigitInput(digits, 3, '9').nextDigits;
    digits = applyOtpDigitInput(digits, 4, '1').nextDigits;

    const step6 = applyOtpDigitInput(digits, 5, '7');
    assert.deepEqual(step6.nextDigits, ['4', '8', '2', '9', '1', '7']);
    assert.equal(step6.nextFocusIndex, 5);
    assert.equal(step6.completedCode, '482917');
  });

  it('handles Backspace by clearing current box first, then stepping back to clear previous box', () => {
    const filled = ['1', '2', '3', '', '', ''];

    // On empty box 3 -> steps back to index 2 and clears '3'
    const back1 = applyOtpBackspace(filled, 3);
    assert.deepEqual(back1.nextDigits, ['1', '2', '', '', '', '']);
    assert.equal(back1.nextFocusIndex, 2);

    // On box 1 which has '2' -> clears '2' and keeps focus on index 1
    const back2 = applyOtpBackspace(back1.nextDigits, 1);
    assert.deepEqual(back2.nextDigits, ['1', '', '', '', '', '']);
    assert.equal(back2.nextFocusIndex, 1);

    // On empty box 0 -> stays safely at 0
    const backAtZero = applyOtpBackspace(createEmptyOtpDigits(), 0);
    assert.deepEqual(backAtZero.nextDigits, ['', '', '', '', '', '']);
    assert.equal(backAtZero.nextFocusIndex, 0);
  });

  it('supports pasting a full 6-digit code (even with spaces/dashes) from any box at once', () => {
    const pasted = applyOtpPaste('  905-123  ', 2, ['1', '', '', '', '', '']);
    assert.deepEqual(pasted.nextDigits, ['9', '0', '5', '1', '2', '3']);
    assert.equal(pasted.nextFocusIndex, 5);
    assert.equal(pasted.completedCode, '905123');
    assert.equal(getCompleteOtpCode(pasted.nextDigits), '905123');

    // Partial paste fills sequentially from current index
    const partial = applyOtpPaste('78', 2, ['1', '2', '', '', '', '']);
    assert.deepEqual(partial.nextDigits, ['1', '2', '7', '8', '', '']);
    assert.equal(partial.nextFocusIndex, 4);
    assert.equal(partial.completedCode, null);
  });

  it('strictly blocks profile setup unless session exists AND email_confirmed_at is set', () => {
    assert.equal(hasConfirmedEmailSession(null), false);
    assert.equal(hasConfirmedEmailSession({ user: null }), false);
    assert.equal(
      hasConfirmedEmailSession({
        user: { id: '11111111-1111-4111-8111-111111111111', email_confirmed_at: null },
      }),
      false
    );
    assert.equal(
      hasConfirmedEmailSession({
        user: { id: '11111111-1111-4111-8111-111111111111', email_confirmed_at: '   ' },
      }),
      false
    );
    assert.equal(
      hasConfirmedEmailSession({
        user: {
          id: '11111111-1111-4111-8111-111111111111',
          email_confirmed_at: '2026-12-31T10:00:00.000Z',
        },
      }),
      true
    );

    assert.equal(canAccessProfileSetupWithSession(null), false);
    assert.equal(
      canAccessProfileSetupWithSession({
        userId: '11111111-1111-4111-8111-111111111111',
        emailConfirmedAt: null,
      }),
      false
    );
    assert.equal(
      canAccessProfileSetupWithSession({
        userId: '',
        emailConfirmedAt: '2026-12-31T10:00:00.000Z',
      }),
      false
    );
    assert.equal(
      canAccessProfileSetupWithSession({
        userId: '11111111-1111-4111-8111-111111111111',
        emailConfirmedAt: '2026-12-31T10:00:00.000Z',
      }),
      true
    );
  });

  it('maps Supabase resend errors (status, code, message) to clear Turkish messages', () => {
    // 429 / rate limit / security cooldown
    assert.equal(
      mapResendOtpError({ status: 429, message: 'Too many requests' }),
      OTP_RESEND_RATE_LIMIT_ERROR
    );
    assert.equal(
      mapResendOtpError({
        status: 429,
        code: 'over_email_send_rate_limit',
        message: 'For security purposes, you can only request this after 48 seconds.',
      }),
      OTP_RESEND_RATE_LIMIT_ERROR
    );
    assert.equal(
      mapResendOtpError({ status: 400, message: 'Email rate limit exceeded' }),
      OTP_RESEND_RATE_LIMIT_ERROR
    );

    // Already verified / confirmed
    assert.equal(
      mapResendOtpError({ status: 400, message: 'Email already confirmed' }),
      OTP_RESEND_ALREADY_VERIFIED_ERROR
    );
    assert.equal(
      mapResendOtpError({ status: 400, message: 'User has already been confirmed' }),
      OTP_RESEND_ALREADY_VERIFIED_ERROR
    );
    assert.equal(
      mapResendOtpError({ status: 400, message: 'User is already verified' }),
      OTP_RESEND_ALREADY_VERIFIED_ERROR
    );

    // Captcha failure
    assert.equal(
      mapResendOtpError({
        status: 400,
        code: 'captcha_failed',
        message: 'captcha verification process failed',
      }),
      OTP_RESEND_CAPTCHA_ERROR
    );

    // Turkish email character error
    assert.equal(
      mapResendOtpError({ status: 400, message: 'Invalid email' }, 'ayşe@example.com'),
      TURKISH_EMAIL_CHAR_ERROR
    );

    // Unexpected error falls back to generic Turkish message
    assert.equal(
      mapResendOtpError({ status: 500, code: 'unexpected_failure', message: 'Internal failure' }),
      DEFAULT_TURKISH_AUTH_ERROR
    );
  });
});
