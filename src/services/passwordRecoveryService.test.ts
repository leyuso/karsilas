import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  RECOVERY_LINK_EXPIRED_ERROR,
  parseRecoveryUrlState,
  validateRecoveryNewPassword,
} from './passwordRecoveryService';

describe('passwordRecoveryService — URL parsing & new password validation', () => {
  test('detects otp_expired and access_denied errors in both query and hash params', () => {
    const queryErr = parseRecoveryUrlState(
      '?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid',
      ''
    );
    assert.equal(queryErr.status, 'error');
    if (queryErr.status === 'error') {
      assert.equal(queryErr.errorCode, 'otp_expired');
      assert.equal(queryErr.errorMessage, RECOVERY_LINK_EXPIRED_ERROR);
    }

    const hashErr = parseRecoveryUrlState(
      '',
      '#error=access_denied&error_code=otp_expired'
    );
    assert.equal(hashErr.status, 'error');
    if (hashErr.status === 'error') {
      assert.equal(hashErr.errorMessage, RECOVERY_LINK_EXPIRED_ERROR);
    }
  });

  test('maps cancelled OAuth access_denied errors to Google cancel copy instead of expired recovery link', () => {
    const queryCancel = parseRecoveryUrlState(
      '?error=access_denied&error_description=The+user+did+not+authorize+the+request',
      ''
    );
    assert.equal(queryCancel.status, 'error');
    if (queryCancel.status === 'error') {
      assert.equal(queryCancel.errorCode, 'access_denied');
      assert.equal(queryCancel.errorMessage, 'Google giriş işlemi iptal edildi.');
    }

    const hashCancel = parseRecoveryUrlState('', '#error=access_denied');
    assert.equal(hashCancel.status, 'error');
    if (hashCancel.status === 'error') {
      assert.equal(hashCancel.errorMessage, 'Google giriş işlemi iptal edildi.');
    }
  });

  test('detects PKCE code, token_hash recovery, and implicit hash recovery links', () => {
    const pkce = parseRecoveryUrlState('?code=abc-123-pkce', '');
    assert.equal(pkce.status, 'pkce_code');
    if (pkce.status === 'pkce_code') {
      assert.equal(pkce.code, 'abc-123-pkce');
    }

    const tokenHash = parseRecoveryUrlState('?token_hash=th_987&type=recovery', '');
    assert.equal(tokenHash.status, 'token_hash');
    if (tokenHash.status === 'token_hash') {
      assert.equal(tokenHash.tokenHash, 'th_987');
    }

    const implicit = parseRecoveryUrlState(
      '',
      '#access_token=jwt_abc&refresh_token=ref_xyz&type=recovery'
    );
    assert.equal(implicit.status, 'implicit_recovery');
    if (implicit.status === 'implicit_recovery') {
      assert.equal(implicit.accessToken, 'jwt_abc');
      assert.equal(implicit.refreshToken, 'ref_xyz');
    }

    assert.equal(parseRecoveryUrlState('', '').status, 'none');
  });

  test('enforces strong 8+ character password policy and matching confirmation on recovery', () => {
    assert.equal(validateRecoveryNewPassword('12345', '12345').valid, false);
    assert.equal(validateRecoveryNewPassword('123456', '123456').valid, false);
    assert.equal(validateRecoveryNewPassword('yeniSifre1', 'yeniSifre1').valid, false);
    assert.equal(validateRecoveryNewPassword('yenisifre1!', 'yenisifre1!').valid, false);
    assert.equal(validateRecoveryNewPassword('YENISIFRE1!', 'YENISIFRE1!').valid, false);
    assert.equal(validateRecoveryNewPassword('YeniSifre!', 'YeniSifre!').valid, false);
    assert.equal(validateRecoveryNewPassword('YeniSifre1!', 'FarkliSifre1!').valid, false);
    assert.equal(validateRecoveryNewPassword('YeniSifre1!', 'YeniSifre1!').valid, true);
  });
});
