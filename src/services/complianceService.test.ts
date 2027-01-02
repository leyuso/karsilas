import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ABSTRACT_AVATARS,
  FEMALE_SILHOUETTE_AVATAR,
  LEGAL_HUB_URLS,
  MALE_SILHOUETTE_AVATAR,
  MAX_SUPPORT_MAILTO_URL_LENGTH,
  NEUTRAL_SILHOUETTE_AVATAR,
  OFFICIAL_SOCIAL_LINKS,
  OFFICIAL_WEB_URL,
  SUPPORT_EMAIL,
  buildSupportMailtoPayload,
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

  it('builds a pre-filled bounded mailto: URL and copyText fallback for support and safety appeals', () => {
    const invalid = buildSupportMailtoPayload({
      topic: 'safety_appeal',
      contactEmail: 'invalid',
      description: 'Hesabımla ilgili acil güvenlik bildirimi.',
    });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.draft, undefined);

    const res = buildSupportMailtoPayload({
      topic: 'safety_appeal',
      contactEmail: 'user@example.com',
      description: 'Hesabımın yanlışlıkla kısıtlandığını düşünüyorum, inceler misiniz?',
    });
    assert.equal(res.ok, true);
    assert.ok(res.draft);
    assert.equal(res.draft.recipient, SUPPORT_EMAIL);
    assert.ok(res.draft.mailtoUrl.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`));
    assert.ok(res.draft.mailtoUrl.includes('&body='));
    assert.ok(res.draft.mailtoUrl.length <= MAX_SUPPORT_MAILTO_URL_LENGTH);

    const parsed = new URL(res.draft.mailtoUrl);
    assert.equal(parsed.pathname, SUPPORT_EMAIL);
    assert.equal(parsed.searchParams.get('subject'), '[Karşılaş] Güvenlik Bildirimi / Hesap İtirazı');
    const decodedBody = parsed.searchParams.get('body') ?? '';
    assert.ok(decodedBody.includes('Konu: Güvenlik Bildirimi / Hesap İtirazı'));
    assert.ok(decodedBody.includes('İletişim E-postası: user@example.com'));
    assert.ok(
      decodedBody.includes('Hesabımın yanlışlıkla kısıtlandığını düşünüyorum, inceler misiniz?')
    );

    assert.ok(res.draft.copyText.includes(`Alıcı: ${SUPPORT_EMAIL}`));
    assert.ok(res.draft.copyText.includes('user@example.com'));

    // Multi-byte Turkish max-length description must remain bounded under MAX_SUPPORT_MAILTO_URL_LENGTH
    const longTurkish = buildSupportMailtoPayload({
      topic: 'bug_report',
      contactEmail: 'uzun.adres@example.com',
      description: 'ŞĞÜÖÇİşığüöç '.repeat(35).slice(0, 400),
    });
    assert.equal(longTurkish.ok, true);
    assert.ok(longTurkish.draft);
    assert.ok(longTurkish.draft.mailtoUrl.length <= MAX_SUPPORT_MAILTO_URL_LENGTH);
  });

  it('exposes official karsilas.app legal URLs, contact email, and social links', () => {
    assert.equal(OFFICIAL_WEB_URL, 'https://karsilas.app');
    assert.equal(SUPPORT_EMAIL, 'karsilasapp@gmail.com');
    assert.equal(LEGAL_HUB_URLS.kvkk, 'https://karsilas.app/kvkk.html');
    assert.equal(LEGAL_HUB_URLS.privacy5651, 'https://karsilas.app/gizlilik.html');
    assert.equal(LEGAL_HUB_URLS.terms, 'https://karsilas.app/kosullar.html');
    assert.equal(LEGAL_HUB_URLS.imprint, 'https://karsilas.app/kvkk.html');
    assert.equal(LEGAL_HUB_URLS.childSafety, 'https://karsilas.app/cocuk-guvenligi.html');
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
