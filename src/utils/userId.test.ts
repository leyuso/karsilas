import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FALLBACK_NICKNAME,
  cacheUserNickname,
  getCachedUserNickname,
  isValidUuid,
  resolveNonEmptyNickname,
  toSupabaseUuid,
} from './userId';

describe('toSupabaseUuid — Native Supabase Auth UUID validation & normalization', () => {
  it('returns valid Supabase UUIDs trimmed and lowercased', () => {
    const existing = 'A1B2C3D4-E5F6-4789-ABCD-0123456789EF';
    assert.equal(isValidUuid(existing), true);
    assert.equal(toSupabaseUuid(existing), existing.toLowerCase());
    assert.equal(toSupabaseUuid(`  ${existing}  `), existing.toLowerCase());
  });

  it('rejects non-UUID identifiers and empty values safely', () => {
    assert.equal(isValidUuid('not-a-uuid'), false);
    assert.equal(toSupabaseUuid('not-a-uuid'), '');
    assert.equal(toSupabaseUuid(''), '');
    assert.equal(toSupabaseUuid('   '), '');
    assert.equal(isValidUuid(''), false);
    assert.equal(isValidUuid(null), false);
  });
});

describe('resolveNonEmptyNickname — guaranteed non-null nickname chain', () => {
  it('respects exact priority order and trims whitespace', () => {
    assert.equal(
      resolveNonEmptyNickname({
        formNickname: '  Deniz  ',
        profileNickname: 'EskiAd',
        authDisplayName: 'GoogleAd',
      }),
      'Deniz'
    );
    assert.equal(
      resolveNonEmptyNickname({
        formNickname: '   ',
        profileNickname: null,
        fullName: 'Ece Yılmaz',
        displayName: 'Ece',
      }),
      'Ece Yılmaz'
    );
    assert.equal(
      resolveNonEmptyNickname({
        formNickname: '',
        profileNickname: undefined,
        authDisplayName: 'Mert Kaya',
      }),
      'Mert Kaya'
    );
    assert.equal(
      resolveNonEmptyNickname({
        formNickname: null,
        profileNickname: '',
        cachedNickname: 'Selin',
      }),
      'Selin'
    );
  });

  it('always falls back to Kullanıcı when all inputs are empty or null', () => {
    assert.equal(resolveNonEmptyNickname({}), DEFAULT_FALLBACK_NICKNAME);
    assert.equal(
      resolveNonEmptyNickname({
        formNickname: '   ',
        profileNickname: null,
        fullName: '',
        displayName: null,
        authDisplayName: ' ',
        cachedNickname: null,
      }),
      'Kullanıcı'
    );
  });

  it('caches and retrieves nickname consistently for Supabase UUIDs regardless of casing', () => {
    const upperUuid = 'B2C3D4E5-F6A7-4890-BCDE-1234567890AB';
    const lowerUuid = upperUuid.toLowerCase();
    cacheUserNickname(upperUuid, '  Burak  ');
    assert.equal(getCachedUserNickname(upperUuid), 'Burak');
    assert.equal(getCachedUserNickname(lowerUuid), 'Burak');
  });
});
