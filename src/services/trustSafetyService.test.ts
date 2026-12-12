import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  detectScamOrOffPlatformContent,
  scanMessageForAnomaly,
  submitProfileReport,
} from './trustSafetyService';
import { createInitialDemoProfiles } from '../data/demoProfiles';

describe('trustSafetyService — Scam detector & priority reporting', () => {
  it('detects IBAN, crypto/money, phone numbers, and external links', () => {
    assert.equal(detectScamOrOffPlatformContent('TR12 0006 1000 0000 1234 5678 90').detected, true);
    assert.equal(detectScamOrOffPlatformContent('0532 123 45 67 ara beni').detected, true);
    assert.equal(detectScamOrOffPlatformContent('Telegram t.me/abc yaz').detected, true);
    assert.equal(detectScamOrOffPlatformContent('Filtre kahve harikaydı!').detected, false);
  });

  it('flags early venue trap messages cleanly', () => {
    const scan = scanMessageForAnomaly('Hemen gel bizim mekan giriş ücreti var', 1000, 5000);
    assert.equal(scan.triggered, true);
  });

  it('immediately suspends profile on urgent safety / underage suspicion report', () => {
    const profiles = createInitialDemoProfiles();
    const res = submitProfileReport(
      profiles,
      'demo_selin',
      'reporter_1',
      'underage_or_urgent_safety'
    );
    assert.equal(res.autoSuspended, true);
    const updated = res.profiles.find((p) => p.id === 'demo_selin');
    assert.equal(updated?.status, 'suspended');
  });
});
