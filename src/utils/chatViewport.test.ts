import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeChatViewportState,
  parsePublicProfilesRpcRows,
  resolveMatchPeerDisplayName,
  resolveProfileDisplayName,
} from './chatViewport';

describe('chatViewport — iOS visualViewport geometry & peer display name resolution', () => {
  it('locks fixed full-viewport height and offsetTop on mobile when iOS keyboard opens', () => {
    const closed = computeChatViewportState({
      innerWidth: 390,
      innerHeight: 844,
      visualViewportHeight: 844,
      visualViewportOffsetTop: 0,
      baselineHeight: 844,
    });
    assert.deepEqual(closed, {
      isMobileFixed: true,
      topPx: 0,
      heightPx: 844,
      isKeyboardOpen: false,
    });

    const keyboardOpen = computeChatViewportState({
      innerWidth: 390,
      innerHeight: 844,
      visualViewportHeight: 492,
      visualViewportOffsetTop: 118,
      baselineHeight: 844,
    });
    assert.deepEqual(keyboardOpen, {
      isMobileFixed: true,
      topPx: 118,
      heightPx: 492,
      isKeyboardOpen: true,
    });
  });

  it('falls back cleanly to 100dvh (heightPx: null) when visualViewport is unavailable on mobile', () => {
    const fallback = computeChatViewportState({
      innerWidth: 390,
      innerHeight: 844,
      visualViewportHeight: null,
      visualViewportOffsetTop: null,
      baselineHeight: 844,
    });
    assert.deepEqual(fallback, {
      isMobileFixed: true,
      topPx: 0,
      heightPx: null,
      isKeyboardOpen: false,
    });
  });

  it('keeps desktop/tablet shell layout untouched (>= 640px)', () => {
    const desktop = computeChatViewportState({
      innerWidth: 1440,
      innerHeight: 900,
      visualViewportHeight: 900,
      visualViewportOffsetTop: 0,
      baselineHeight: 900,
    });
    assert.deepEqual(desktop, {
      isMobileFixed: false,
      topPx: 0,
      heightPx: null,
      isKeyboardOpen: false,
    });
  });

  it('resolves peer display names from display_name, nickname, or full_name without Karşılaşma fallback', () => {
    assert.equal(resolveProfileDisplayName({ nickname: null, display_name: 'Deniz' }), 'Deniz');
    assert.equal(resolveProfileDisplayName({ nickname: '', full_name: 'Mert Kaya' }), 'Mert Kaya');
    assert.equal(resolveProfileDisplayName({ nickname: 'Selin', display_name: 'Selin K.' }), 'Selin');
    assert.equal(resolveProfileDisplayName({ display_name: 'Karşılaşma', full_name: 'Ayşe' }), 'Ayşe');
    assert.equal(resolveProfileDisplayName(null), 'Kullanıcı');

    assert.equal(
      resolveMatchPeerDisplayName('Karşılaşma', { firstName: 'Ece' }),
      'Ece'
    );
    assert.equal(
      resolveMatchPeerDisplayName('Kaan', { firstName: 'Diğer' }),
      'Kaan'
    );
    assert.equal(
      resolveMatchPeerDisplayName('Karşılaşma', null),
      'Kullanıcı'
    );
  });

  it('parses get_public_profiles RPC rows from array, JSON string, or user_id keys', () => {
    const fromArray = parsePublicProfilesRpcRows([
      { user_id: 'u-1', display_name: 'Zeynep' },
      { id: 'u-2', nickname: 'Emre' },
    ]);
    assert.equal(fromArray.length, 2);
    assert.equal(fromArray[0].id, 'u-1');
    assert.equal(fromArray[1].id, 'u-2');

    const fromJsonString = parsePublicProfilesRpcRows(
      JSON.stringify([{ id: 'u-3', display_name: 'Burak' }])
    );
    assert.equal(fromJsonString.length, 1);
    assert.equal(fromJsonString[0].id, 'u-3');
  });
});
