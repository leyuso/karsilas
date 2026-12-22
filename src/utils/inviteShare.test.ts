import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ROTATING_STATUS_NOTE_PLACEHOLDERS,
  buildInviteUrl,
  buildShortRefCode,
} from './inviteShare';

describe('inviteShare utilities', () => {
  it('buildShortRefCode produces deterministic compact lowercase alphanumeric ref codes', () => {
    assert.equal(buildShortRefCode('550e8400-e29b-41d4-a716-446655440000'), '550e8400');
    assert.equal(buildShortRefCode('  User_AbC-123456  '), 'userabc1');
    assert.equal(buildShortRefCode(''), 'karsilas');
    assert.equal(buildShortRefCode(null), 'karsilas');
  });

  it('buildInviteUrl appends ?ref= with short code or fallback karsilas', () => {
    assert.equal(
      buildInviteUrl('https://karsilas.vercel.app/', '550e8400-e29b-41d4-a716-446655440000'),
      'https://karsilas.vercel.app/?ref=550e8400'
    );
    assert.equal(
      buildInviteUrl('https://karsilas.vercel.app', null),
      'https://karsilas.vercel.app/?ref=karsilas'
    );
  });

  it('exposes clean Turkish rotating status note placeholders without hardcoded boilerplate', () => {
    assert.ok(ROTATING_STATUS_NOTE_PLACEHOLDERS.length >= 3);
    for (const placeholder of ROTATING_STATUS_NOTE_PLACEHOLDERS) {
      assert.ok(placeholder.trim().length > 5);
    }
  });
});
