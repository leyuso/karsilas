import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PROFANITY_BLOCK_ERROR,
  TC_ID_BLOCK_ERROR,
  classifyLinkRisk,
  containsTurkishProfanity,
  containsTurkishTcId,
  detectImageMagicBytes,
  extractMessageLinkSegments,
  isFilenameInappropriate,
  normalizeUsername,
  sanitizeDisplayUnicode,
  validateUserTextSafety,
  validateUsername,
} from './contentSafety';

describe('contentSafety — TC ID, Turkish profanity, usernames, links, and photo magic bytes', () => {
  it('blocks plain and obfuscated 11-digit Turkish TC IDs while allowing Turkish mobile numbers', () => {
    assert.equal(containsTurkishTcId('12345678901'), true);
    assert.equal(containsTurkishTcId('TC: 123 456 789 01'), true);
    assert.equal(containsTurkishTcId('Numaram 123-456-789-01 olur'), true);
    assert.equal(containsTurkishTcId('123.456.789.01'), true);
    assert.equal(containsTurkishTcId('123_456/789 01'), true);

    // Allowed Turkish mobile numbers and normal numbers
    assert.equal(containsTurkishTcId('05321234567'), false);
    assert.equal(containsTurkishTcId('0532 123 45 67'), false);
    assert.equal(containsTurkishTcId('+90 532 123 45 67'), false);
    assert.equal(containsTurkishTcId('905321234567'), false);
    assert.equal(containsTurkishTcId('0090 532 123 45 67'), false);
    assert.equal(containsTurkishTcId('1234567890'), false);
    assert.equal(containsTurkishTcId('Selam, saat 19:30 gibi buluşalım mı?'), false);
  });

  it('blocks Turkish profanity including leetspeak, spacing, and repeated chars while allowing benign Turkish words', () => {
    assert.equal(containsTurkishProfanity('siktir git'), true);
    assert.equal(containsTurkishProfanity('s1kt1r'), true);
    assert.equal(containsTurkishProfanity('0r0spu'), true);
    assert.equal(containsTurkishProfanity('s i k t i r'), true);
    assert.equal(containsTurkishProfanity('siiiktirrr'), true);
    assert.equal(containsTurkishProfanity('ne diyorsun amk'), true);
    assert.equal(containsTurkishProfanity('a m k'), true);
    assert.equal(containsTurkishProfanity('o.c'), true);

    // Benign Turkish words must NEVER be falsely flagged
    assert.equal(containsTurkishProfanity('Klasik müzik dinliyorum'), false);
    assert.equal(containsTurkishProfanity('Sahilde bisiklet sürüyorum'), false);
    assert.equal(containsTurkishProfanity('Hiç sıkıntı yok, şikayet etmiyorum'), false);
    assert.equal(containsTurkishProfanity('Amcamla piknik yaptık'), false);
    assert.equal(containsTurkishProfanity('Amacımız güzel bir kahve içmek'), false);
    assert.equal(containsTurkishProfanity('Malatya kayısısı normal mi?'), false);
    assert.equal(containsTurkishProfanity('Fizik ve müzik çalışıyorum'), false);
  });

  it('returns exact Turkish error messages from validateUserTextSafety', () => {
    const tcRes = validateUserTextSafety('Kimlik 23456789012');
    assert.equal(tcRes.ok, false);
    assert.equal(tcRes.error, TC_ID_BLOCK_ERROR);

    const profRes = validateUserTextSafety('Çok s1kt1r bir gün');
    assert.equal(profRes.ok, false);
    assert.equal(profRes.error, PROFANITY_BLOCK_ERROR);

    assert.deepEqual(validateUserTextSafety('Kadıköy sahilde kahve içelim mi?'), { ok: true });
  });

  it('validates and normalizes KVKK usernames cleanly', () => {
    assert.equal(normalizeUsername('  Ece.K_34  '), 'ece.k_34');
    assert.equal(validateUsername('ece.k').ok, true);
    assert.equal(validateUsername('mert_34').ok, true);
    assert.equal(validateUsername('Ece.K').ok, true); // normalized to lowercase

    assert.equal(validateUsername('ab').ok, false);
    assert.equal(validateUsername('a'.repeat(25)).ok, false);
    assert.equal(validateUsername('.ece').ok, false);
    assert.equal(validateUsername('ece.').ok, false);
    assert.equal(validateUsername('ece..k').ok, false);
    assert.equal(validateUsername('ece kaya').ok, false);
    assert.equal(validateUsername('çağrı_34').ok, false);
    assert.equal(validateUsername('siktir_12').ok, false);
  });

  it('extracts clickable links from messages and classifies high-risk URLs accurately', () => {
    const segs = extractMessageLinkSegments(
      'Buradan bak: https://example.com/cafe, ayrıca www.karsilas.app ve bit.ly/abc123!'
    );
    const links = segs.filter((s) => s.type === 'link');
    assert.equal(links.length, 3);
    assert.equal(links[0].href, 'https://example.com/cafe');
    assert.equal(links[1].href, 'https://www.karsilas.app');
    assert.equal(links[2].href, 'https://bit.ly/abc123');

    // Emails must not be extracted as links
    const emailSegs = extractMessageLinkSegments('Bana test@gmail.com yaz');
    assert.equal(emailSegs.filter((s) => s.type === 'link').length, 0);

    // Risk classification
    assert.equal(classifyLinkRisk('https://maps.google.com/cafe').isHighRisk, false);
    assert.equal(classifyLinkRisk('https://bit.ly/3xAbc').isHighRisk, true);
    assert.equal(classifyLinkRisk('https://cdn.example.com/app.apk').isHighRisk, true);
    assert.equal(classifyLinkRisk('https://ziraat-giris-onay.xyz/login').isHighRisk, true);
    assert.equal(classifyLinkRisk('https://edevlet-dogrula.com').isHighRisk, true);
  });

  it('detects real JPEG/PNG/WebP magic bytes, rejects spoofed binaries, and blocks explicit filenames', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const fakeSvg = new Uint8Array(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'));
    const tooShort = new Uint8Array([0xff, 0xd8, 0xff]);

    assert.equal(detectImageMagicBytes(jpeg), 'image/jpeg');
    assert.equal(detectImageMagicBytes(png), 'image/png');
    assert.equal(detectImageMagicBytes(webp), 'image/webp');
    assert.equal(detectImageMagicBytes(fakeSvg), null);
    assert.equal(detectImageMagicBytes(tooShort), null);

    assert.equal(isFilenameInappropriate('nsfw_photo.jpg'), true);
    assert.equal(isFilenameInappropriate('porno_selfie.png'), true);
    assert.equal(isFilenameInappropriate('siktir.jpg'), true);
    assert.equal(isFilenameInappropriate('IMG_20260615_coffee.jpg'), false);
  });

  it('strips BiDi controls, zero-width chars, and collapses Zalgo marks while preserving Turkish text', () => {
    // BiDi override & isolate controls stripped
    assert.equal(sanitizeDisplayUnicode('Selam\u202Egpj.elif\u202C \u2066test\u2069'), 'Selamgpj.elif test');
    // Zero-width invisible chars stripped
    assert.equal(sanitizeDisplayUnicode('\uFEFFKa\u200Bfe\u200C \u200Dsoh\u200Ebet\u200F'), 'Kafe sohbet');
    // Zalgo combining-mark flood collapsed to at most 2 marks
    const zalgo = `A${'\u0301'.repeat(12)}b`;
    assert.equal(sanitizeDisplayUnicode(zalgo), 'A\u0301\u0301b');
    // Standard Turkish characters and normal diacritics untouched
    assert.equal(
      sanitizeDisplayUnicode('Çağrı, İstanbul Kadıköy sahilinde kahve içiyor!'),
      'Çağrı, İstanbul Kadıköy sahilinde kahve içiyor!'
    );
  });
});
