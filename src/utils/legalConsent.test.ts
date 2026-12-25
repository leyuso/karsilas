import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CHAT_RETENTION_DAYS,
  CURRENT_KVKK_VERSION,
  KUNYE_FIELDS,
  KVKK_SECTIONS,
  KVKK_UPDATED_AT,
  KVKK_VERSION_BADGE,
  LEGAL_ADDRESS,
  LEGAL_CONTROLLER_NAME,
  LEGAL_EMAIL,
  LEGAL_HUB_URLS,
  LEGAL_PAGE_PATHS,
} from '../constants/legal';
import {
  evaluatePostAuthConsentState,
  hasScrolledToBottom,
  parseLegalHashRoute,
  parsePendingConsentPayload,
} from './legalConsent';

describe('legal constants & legalConsent pure helpers', () => {
  it('exposes centralized legal constants without visible v1.1 labels and with static HTML paths', () => {
    assert.equal(CURRENT_KVKK_VERSION, 'v1.1');
    assert.equal(KVKK_UPDATED_AT, '23.12.2026');
    assert.equal(KVKK_VERSION_BADGE, 'Son güncelleme: 23.12.2026');
    assert.equal(KVKK_VERSION_BADGE.includes('v1.1'), false);
    assert.equal(KVKK_VERSION_BADGE.includes('Sürüm'), false);
    assert.equal(LEGAL_PAGE_PATHS.privacy, '/gizlilik.html');
    assert.equal(LEGAL_PAGE_PATHS.terms, '/kosullar.html');
    assert.equal(LEGAL_PAGE_PATHS.kvkk, '/kvkk.html');
    assert.equal(LEGAL_PAGE_PATHS.childSafety, '/cocuk-guvenligi.html');
    assert.equal(LEGAL_CONTROLLER_NAME, 'İbrahim Kılıç');
    assert.equal(LEGAL_ADDRESS, 'Mersin, Türkiye');
    assert.equal(LEGAL_EMAIL, 'karsilasapp@gmail.com');
    assert.equal(CHAT_RETENTION_DAYS, 30);
    assert.equal(KVKK_SECTIONS.length, 7);
    assert.ok(KVKK_SECTIONS[0].body.includes('İbrahim Kılıç'));
    assert.ok(KVKK_SECTIONS[0].body.includes('Mersin, Türkiye'));
    assert.ok(KVKK_SECTIONS[3].body.includes('30 gün'));
    assert.ok(KVKK_SECTIONS[3].body.includes('+10 dakika'));
    assert.ok(KVKK_SECTIONS[4].body.includes('2024 değişikliği'));
    assert.ok(KVKK_SECTIONS[4].body.includes('Sentry'));
    assert.equal(KVKK_SECTIONS[4].body.includes('Aktifse'), false);
    assert.ok(KVKK_SECTIONS[6].body.includes(LEGAL_HUB_URLS.kvkk));
    assert.equal(KUNYE_FIELDS.length, 5);
    for (const field of KUNYE_FIELDS) {
      assert.equal(field.value.includes('v1.1'), false);
    }
    for (const section of KVKK_SECTIONS) {
      assert.equal(/ASLA|KESİN|kesinlikle|Aktifse|güvenlik ekibi/u.test(section.body), false);
    }
  });

  it('parses public legal hash routes without catching auth/recovery hashes', () => {
    assert.equal(parseLegalHashRoute('#kvkk'), 'kvkk');
    assert.equal(parseLegalHashRoute('#KVKK'), 'kvkk');
    assert.equal(parseLegalHashRoute('#kunye'), 'imprint');
    assert.equal(parseLegalHashRoute('#kosullar'), 'terms');
    assert.equal(parseLegalHashRoute('#gizlilik'), 'privacy');
    assert.equal(parseLegalHashRoute('#access_token=abc&type=recovery'), null);
    assert.equal(parseLegalHashRoute('#error=access_denied'), null);
    assert.equal(parseLegalHashRoute(''), null);
    assert.equal(parseLegalHashRoute(null), null);
  });

  it('detects when a scrollable KVKK container reaches the bottom', () => {
    assert.equal(
      hasScrolledToBottom({ scrollTop: 0, clientHeight: 400, scrollHeight: 1200 }),
      false
    );
    assert.equal(
      hasScrolledToBottom({ scrollTop: 775, clientHeight: 400, scrollHeight: 1200 }),
      false
    );
    assert.equal(
      hasScrolledToBottom({ scrollTop: 780, clientHeight: 400, scrollHeight: 1200 }),
      true
    );
    assert.equal(
      hasScrolledToBottom({ scrollTop: 0, clientHeight: 900, scrollHeight: 880 }),
      true
    );
  });

  it('validates pending sessionStorage OAuth consent payloads and enforces TTL', () => {
    const now = 1_750_000_000_000;
    assert.equal(
      parsePendingConsentPayload(JSON.stringify({ kvkkVersion: 'v1.1', ts: now - 60_000 }), now),
      'v1.1'
    );
    assert.equal(
      parsePendingConsentPayload(
        JSON.stringify({ kvkkVersion: 'v1.1', ts: now - 20 * 60_000 }),
        now
      ),
      null
    );
    assert.equal(
      parsePendingConsentPayload(JSON.stringify({ kvkkVersion: 'v1.0', ts: now - 60_000 }), now),
      null
    );
    assert.equal(
      parsePendingConsentPayload(
        JSON.stringify({ kvkkVersion: 'arbitrary-version', ts: now - 60_000 }),
        now
      ),
      null
    );
    assert.equal(parsePendingConsentPayload('invalid-json', now), null);
    assert.equal(parsePendingConsentPayload(null, now), null);
  });

  it('gates onboarding/new users missing consent without locking out legacy completed users', () => {
    // 1. Legacy completed user with null DB consent timestamps -> NEVER locked out
    const legacy = evaluatePostAuthConsentState({
      hasProfileRow: true,
      kvkkAcceptedAt: null,
      explicitConsentAt: null,
      isOnboardingOrNew: false,
      pendingSessionConsentVersion: null,
    });
    assert.equal(legacy.needsOnboardingConsentCheckboxes, false);
    assert.equal(legacy.shouldAutoRecordRpc, false);

    // 2. Brand-new Google user who checked both boxes BEFORE OAuth and profile row exists -> auto RPC
    const preCheckedOAuth = evaluatePostAuthConsentState({
      hasProfileRow: true,
      kvkkAcceptedAt: null,
      explicitConsentAt: null,
      isOnboardingOrNew: true,
      pendingSessionConsentVersion: 'v1.1',
    });
    assert.equal(preCheckedOAuth.shouldAutoRecordRpc, true);
    assert.equal(preCheckedOAuth.kvkkVersionToRecord, 'v1.1');
    assert.equal(preCheckedOAuth.needsOnboardingConsentCheckboxes, false);

    // 3. Brand-new Google user who bypassed boxes (no pending flag, null DB timestamps) -> gated in onboarding
    const unconsentedOAuth = evaluatePostAuthConsentState({
      hasProfileRow: true,
      kvkkAcceptedAt: null,
      explicitConsentAt: null,
      isOnboardingOrNew: true,
      pendingSessionConsentVersion: null,
    });
    assert.equal(unconsentedOAuth.shouldAutoRecordRpc, false);
    assert.equal(unconsentedOAuth.needsOnboardingConsentCheckboxes, true);

    // 4. User whose DB already has both timestamps -> nothing required
    const alreadyRecorded = evaluatePostAuthConsentState({
      hasProfileRow: true,
      kvkkAcceptedAt: '2026-12-22T10:00:00Z',
      explicitConsentAt: '2026-12-22T10:00:00Z',
      isOnboardingOrNew: true,
      pendingSessionConsentVersion: 'v1.1',
    });
    assert.equal(alreadyRecorded.hasDbConsents, true);
    assert.equal(alreadyRecorded.shouldAutoRecordRpc, false);
    assert.equal(alreadyRecorded.needsOnboardingConsentCheckboxes, false);
  });
});
