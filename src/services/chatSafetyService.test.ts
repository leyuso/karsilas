import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_LAST_5_MIN_WARNING_TEXT,
  CHAT_REPORT_REASONS,
  CHAT_SAFETY_REMINDERS,
  LAST_FIVE_MINUTES_MS,
  formatReportReasonPayload,
  isWithinLastFiveMinutes,
  resolveAccountDisplayAge,
} from './chatSafetyService.ts';

test('isWithinLastFiveMinutes returns true strictly for (0, 120000] ms (last 2 minutes)', () => {
  assert.equal(isWithinLastFiveMinutes(LAST_FIVE_MINUTES_MS), true);
  assert.equal(isWithinLastFiveMinutes(1 * 60 * 1000 + 59 * 1000), true);
  assert.equal(isWithinLastFiveMinutes(1000), true);
  assert.equal(isWithinLastFiveMinutes(LAST_FIVE_MINUTES_MS + 1), false);
  assert.equal(isWithinLastFiveMinutes(8 * 60 * 1000), false);
  assert.equal(isWithinLastFiveMinutes(0), false);
  assert.equal(isWithinLastFiveMinutes(-5000), false);
  assert.equal(isWithinLastFiveMinutes(Number.NaN), false);
});

test('resolveAccountDisplayAge calculates exact age from birthDate and falls back gracefully', () => {
  const ref = new Date('2026-06-15T12:00:00Z');
  assert.equal(resolveAccountDisplayAge('2000-05-10', null, ref), '26');
  assert.equal(resolveAccountDisplayAge('2000-08-10', null, ref), '25');
  assert.equal(resolveAccountDisplayAge('', 29, ref), '29');
  assert.equal(resolveAccountDisplayAge(undefined, undefined, ref), 'Belirtilmedi');
  assert.equal(resolveAccountDisplayAge('invalid-date', null, ref), 'Belirtilmedi');
  assert.equal(resolveAccountDisplayAge('2015-01-01', null, ref), 'Belirtilmedi');
});

test('formatReportReasonPayload formats reason label with optional trimmed note', () => {
  assert.equal(formatReportReasonPayload('harassment'), 'Rahatsız edici davranış');
  assert.equal(
    formatReportReasonPayload('spam_fake', '  Sahte hesap linki gönderdi  '),
    'Spam / Sahte profil — Sahte hesap linki gönderdi'
  );
  assert.equal(formatReportReasonPayload('other', '   '), 'Diğer');
});

test('safety reminders and warning copy match exact Turkish specifications', () => {
  assert.equal(CHAT_SAFETY_REMINDERS.length, 4);
  assert.equal(CHAT_REPORT_REASONS.length, 4);
  assert.equal(
    CHAT_LAST_5_MIN_WARNING_TEXT,
    'Sohbetin bitmesine son 2 dakika kaldı. İstersen +10 dakika uzatma isteği gönderebilirsin; süre dolduğunda sohbet yazışmaya kapanır.'
  );
});
