import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ABSTRACT_AVATARS,
  FEMALE_SILHOUETTE_AVATAR,
  LEGAL_HUB_URLS,
  MALE_SILHOUETTE_AVATAR,
  NEUTRAL_SILHOUETTE_AVATAR,
  OFFICIAL_SOCIAL_LINKS,
  OFFICIAL_WEB_URL,
  SUPPORT_EMAIL,
  checkProfanityOrAbuse,
  formatPostgisPointWkt,
  getDefaultAvatarForGender,
  isDefaultSilhouetteAvatar,
  isValidNickname,
  validateBetaInviteCode,
  validateFeedbackInput,
} from './complianceService';

describe('complianceService — Closed Beta moderation, invite code & WKT helpers', () => {
  it('provides 6 unique minimalist abstract avatars including male, female, and neutral silhouettes', () => {
    assert.equal(ABSTRACT_AVATARS.length, 6);
    const ids = new Set(ABSTRACT_AVATARS.map((a) => a.id));
    assert.equal(ids.size, 6);
    for (const avatar of ABSTRACT_AVATARS) {
      assert.ok(avatar.src.startsWith('data:image/svg+xml'));
    }
    assert.equal(ABSTRACT_AVATARS[0].id, MALE_SILHOUETTE_AVATAR.id);
    assert.equal(ABSTRACT_AVATARS[1].id, FEMALE_SILHOUETTE_AVATAR.id);
    assert.equal(ABSTRACT_AVATARS[2].id, NEUTRAL_SILHOUETTE_AVATAR.id);
    assert.ok(decodeURIComponent(MALE_SILHOUETTE_AVATAR.src).includes('#10B981'));
    assert.ok(decodeURIComponent(FEMALE_SILHOUETTE_AVATAR.src).includes('#EC4899'));
    assert.ok(decodeURIComponent(NEUTRAL_SILHOUETTE_AVATAR.src).includes('#8B5CF6'));
    assert.equal(getDefaultAvatarForGender('male').id, MALE_SILHOUETTE_AVATAR.id);
    assert.equal(getDefaultAvatarForGender('female').id, FEMALE_SILHOUETTE_AVATAR.id);
    assert.equal(getDefaultAvatarForGender('prefer_not_to_say').id, NEUTRAL_SILHOUETTE_AVATAR.id);
    assert.equal(getDefaultAvatarForGender(undefined).id, NEUTRAL_SILHOUETTE_AVATAR.id);
    assert.equal(isDefaultSilhouetteAvatar(MALE_SILHOUETTE_AVATAR.src), true);
    assert.equal(isDefaultSilhouetteAvatar(FEMALE_SILHOUETTE_AVATAR.src), true);
    assert.equal(isDefaultSilhouetteAvatar(NEUTRAL_SILHOUETTE_AVATAR.src), true);
    assert.equal(isDefaultSilhouetteAvatar(ABSTRACT_AVATARS[3].src), false);
  });

  it('validates beta invite code case-insensitively', () => {
    assert.equal(validateBetaInviteCode('karsilas2026', 'KARSILAS2026').valid, true);
    assert.equal(validateBetaInviteCode('  KARSILAS2026 ', 'KARSILAS2026').valid, true);
    assert.equal(validateBetaInviteCode('WRONG', 'KARSILAS2026').valid, false);
    assert.equal(validateBetaInviteCode('', 'KARSILAS2026').valid, false);
  });

  it('blocks profanity and threats in nicknames, notes, and chat messages', () => {
    assert.equal(checkProfanityOrAbuse('Selam, kahve içer miyiz?').blocked, false);
    assert.equal(checkProfanityOrAbuse('siktir git').blocked, true);
    assert.equal(checkProfanityOrAbuse('seni öldürürüm').blocked, true);
    assert.equal(isValidNickname('Defne_m').valid, true);
    assert.equal(isValidNickname('a').valid, false);
    assert.equal(isValidNickname('amk_user').valid, false);
  });

  it('formats PostGIS EWKT Point with lng then lat', () => {
    assert.equal(
      formatPostgisPointWkt(40.9869, 29.0258),
      'SRID=4326;POINT(29.0258 40.9869)'
    );
  });

  it('validates beta feedback and safety report input', () => {
    assert.equal(
      validateFeedbackInput({
        contactEmail: 'test@karsilas.com',
        description: 'Radar filtresi çok hızlı çalışıyor, teşekkürler.',
      }).valid,
      true
    );
    assert.equal(
      validateFeedbackInput({
        contactEmail: 'invalid-email',
        description: 'Yeterince uzun bir açıklama metni.',
      }).valid,
      false
    );
    assert.equal(
      validateFeedbackInput({
        contactEmail: 'test@karsilas.com',
        description: 'kısa',
      }).valid,
      false
    );
  });

  it('exposes official karsilas.vercel.app legal URLs, contact email, and social links', () => {
    assert.equal(OFFICIAL_WEB_URL, 'https://karsilas.vercel.app');
    assert.equal(SUPPORT_EMAIL, 'karsilasapp@gmail.com');
    assert.equal(LEGAL_HUB_URLS.kvkk, 'https://karsilas.vercel.app/kvkk.html');
    assert.equal(LEGAL_HUB_URLS.privacy5651, 'https://karsilas.vercel.app/gizlilik.html');
    assert.equal(LEGAL_HUB_URLS.terms, 'https://karsilas.vercel.app/kosullar.html');
    assert.equal(LEGAL_HUB_URLS.imprint, 'https://karsilas.vercel.app/kvkk.html');
    assert.equal(LEGAL_HUB_URLS.childSafety, 'https://karsilas.vercel.app/cocuk-guvenligi.html');
    assert.equal(OFFICIAL_SOCIAL_LINKS.length, 4);
    assert.equal(OFFICIAL_SOCIAL_LINKS[0].url, 'https://x.com/karsilasapp');
    assert.equal(OFFICIAL_SOCIAL_LINKS[1].url, 'https://instagram.com/karsilasapp');
    assert.equal(OFFICIAL_SOCIAL_LINKS[2].url, 'https://youtube.com/@Karsilasapp');
    assert.equal(OFFICIAL_SOCIAL_LINKS[3].url, 'https://tiktok.com/@karsilasapp');
    for (const social of OFFICIAL_SOCIAL_LINKS) {
      assert.equal(social.handle, '@KarsilasApp');
    }
  });
});
