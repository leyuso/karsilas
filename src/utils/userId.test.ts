import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { STANDARD_UUID_REGEX, isValidUuid, toSupabaseUuid } from './userId';

describe('toSupabaseUuid — deterministic Firebase UID -> RFC-4122 UUID conversion', () => {
  it('returns existing valid UUIDs lowercased without modification', () => {
    const existing = 'A1B2C3D4-E5F6-4789-ABCD-0123456789EF';
    assert.equal(isValidUuid(existing), true);
    assert.equal(toSupabaseUuid(existing), existing.toLowerCase());
    assert.equal(toSupabaseUuid(`  ${existing}  `), existing.toLowerCase());
  });

  it('deterministically converts Firebase Auth UIDs into valid RFC-4122 v5/variant-8 UUIDs', () => {
    const firebaseUid = 'emQK7tSwHLcyDNbcGEcVdAYTwba2';
    assert.equal(isValidUuid(firebaseUid), false);

    const uuid1 = toSupabaseUuid(firebaseUid);
    const uuid2 = toSupabaseUuid(firebaseUid);

    assert.equal(uuid1, uuid2);
    assert.match(uuid1, STANDARD_UUID_REGEX);
    assert.equal(uuid1.charAt(14), '5', 'version nibble must be 5');
    assert.equal(uuid1.charAt(19), '8', 'variant nibble must be 8');
    assert.equal(toSupabaseUuid(uuid1), uuid1, 'conversion must be idempotent');
  });

  it('produces distinct UUIDs for distinct Firebase UIDs (including single-char differences)', () => {
    const a = toSupabaseUuid('emQK7tSwHLcyDNbcGEcVdAYTwba2');
    const b = toSupabaseUuid('emQK7tSwHLcyDNbcGEcVdAYTwba3');
    const c = toSupabaseUuid('anotherFirebaseUser999999999');

    assert.notEqual(a, b);
    assert.notEqual(a, c);
    assert.notEqual(b, c);
    assert.match(a, STANDARD_UUID_REGEX);
    assert.match(b, STANDARD_UUID_REGEX);
    assert.match(c, STANDARD_UUID_REGEX);
  });

  it('handles empty or whitespace-only inputs safely', () => {
    assert.equal(toSupabaseUuid(''), '');
    assert.equal(toSupabaseUuid('   '), '');
    assert.equal(isValidUuid(''), false);
    assert.equal(isValidUuid(null), false);
  });
});
