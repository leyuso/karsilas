import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  parseChatExtensionPayload,
  parseRedeemPremiumCodePayload,
} from './betaSupabaseService';

describe('EC-02 RPC payload validation', () => {
  describe('parseRedeemPremiumCodePayload', () => {
    it('rejects null, undefined, empty array, empty object, and non-boolean success values', () => {
      for (const invalid of [
        null,
        undefined,
        [],
        {},
        { success: false },
        { success: false, message: 'Kod süresi dolmuş.' },
        { success: 'true' },
        { success: 1 },
        'ok',
      ]) {
        const res = parseRedeemPremiumCodePayload(invalid);
        assert.equal(res.ok, false);
        assert.ok(res.message.length > 0);
      }

      const customMsg = parseRedeemPremiumCodePayload({
        success: false,
        message: 'Kod zaten kullanılmış.',
      });
      assert.equal(customMsg.ok, false);
      assert.equal(customMsg.message, 'Kod zaten kullanılmış.');
    });

    it('accepts only explicit success === true (single object or single-row array)', () => {
      const single = parseRedeemPremiumCodePayload({
        success: true,
        message: 'Premium aktif edildi.',
      });
      assert.deepEqual(single, { ok: true, message: 'Premium aktif edildi.' });

      const fromArray = parseRedeemPremiumCodePayload([{ success: true }]);
      assert.equal(fromArray.ok, true);
      assert.equal(fromArray.message, 'Kod başarıyla tanımlandı.');
    });
  });

  describe('parseChatExtensionPayload', () => {
    it('rejects null, undefined, empty array, empty object, and unrelated shapes', () => {
      for (const invalid of [
        null,
        undefined,
        [],
        [null],
        {},
        { foo: 'bar' },
        'extended',
        [[]],
      ]) {
        const res = parseChatExtensionPayload(invalid);
        assert.equal(res.ok, false);
        assert.ok(res.error && res.error.length > 0);
      }
    });

    it('parses valid extension request and confirmation rows accurately', () => {
      const requested = parseChatExtensionPayload({
        extended: false,
        extended_once: false,
        expires_at: '2026-06-01T12:10:00.000Z',
        extension_requested_by: 'user-a',
      });
      assert.equal(requested.ok, true);
      assert.equal(requested.extended, false);
      assert.equal(requested.extendedOnce, false);
      assert.equal(requested.extensionRequestedBy, 'user-a');
      assert.equal(requested.expiresAt, Date.parse('2026-06-01T12:10:00.000Z'));

      const confirmed = parseChatExtensionPayload([
        {
          extended: true,
          extended_once: true,
          expires_at: '2026-06-01T12:20:00.000Z',
          extension_requested_by: null,
        },
      ]);
      assert.equal(confirmed.ok, true);
      assert.equal(confirmed.extended, true);
      assert.equal(confirmed.extendedOnce, true);
      assert.equal(confirmed.extensionRequestedBy, null);
      assert.equal(confirmed.expiresAt, Date.parse('2026-06-01T12:20:00.000Z'));
    });
  });
});
