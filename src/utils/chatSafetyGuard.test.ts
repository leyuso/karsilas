import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CHAT_HARD_BLOCK_ERROR,
  RECEIVER_WARNING_EARLY_OFFPLATFORM,
  RECEIVER_WARNING_FINANCIAL_OR_BLACKMAIL,
  RECEIVER_WARNING_OFFPLATFORM,
  SENDER_WARNING_BLACKMAIL,
  SENDER_WARNING_OFFPLATFORM_OR_FINANCIAL,
  buildSenderSlidingWindowText,
  computeReceiverSafetyWarnings,
  detectHardBlock,
  detectSoftWarning,
  evaluateOutgoingChatSafety,
  normalizeChatSafetyText,
  type ChatSafetyMessageLike,
} from './chatSafetyGuard';

describe('chatSafetyGuard — anti-obfuscation normalizer, hard blocks & dual warnings', () => {
  it('normalizes Turkish characters, spacing, punctuation, emojis, zero-width chars, and leetspeak', () => {
    const norm1 = normalizeChatSafetyText('T\u200be l e-g_r.a/m 🔥');
    assert.equal(norm1.collapsed, 'telegram');
    assert.equal(norm1.leetspeakNormalized, 'telegram');

    const norm2 = normalizeChatSafetyText('İ.B.A.N: TR 12 3456 7890 1234');
    assert.equal(norm2.collapsed, 'ibantr12345678901234');
    assert.equal(norm2.digitsOnly, '12345678901234');

    const norm3 = normalizeChatSafetyText('W4t5@pp 73l3gr4m Ş@nt4j');
    assert.ok(norm3.leetspeakNormalized.includes('watsapp'));
    assert.ok(norm3.leetspeakNormalized.includes('telegram'));
    assert.ok(norm3.leetspeakNormalized.includes('santaj'));
  });

  it('hard blocks T.C. Kimlik numbers (normal, spaced, emoji-obfuscated, and split across messages) while allowing Turkish phone numbers', () => {
    assert.equal(detectHardBlock('TC kimlik numaram 12345678901'), 'tc_id');
    assert.equal(detectHardBlock('123 456 789 01'), 'tc_id');
    assert.equal(detectHardBlock('123😀456😀789😀01'), 'tc_id');

    // Turkish mobile phone numbers must NOT be hard-blocked as T.C. ID
    assert.equal(detectHardBlock('0532 123 45 67'), null);
    assert.equal(detectHardBlock('+90 532 123 45 67'), null);
    assert.equal(detectHardBlock('532 123 45 67'), null);
  });

  it('hard blocks IBANs (standard, spaced, punctuated, and split across messages)', () => {
    assert.equal(detectHardBlock('TR12 3456 7890 1234 5678 9012 34'), 'iban');
    assert.equal(detectHardBlock('t r 1 2 3 4 5 6 7 8 9 0 1 2'), 'iban');
    assert.equal(detectHardBlock('i.b.a.n: 1234 5678'), 'iban');
    assert.equal(detectHardBlock('1b4n numaram 99887766'), 'iban');

    // Split across 3 messages within 2 minutes
    const now = 1_750_000_000_000;
    const history: ChatSafetyMessageLike[] = [
      { id: 'm1', senderId: 'u1', text: 'TR 12 34', createdAt: now - 30_000 },
      { id: 'm2', senderId: 'u1', text: '56 78 90', createdAt: now - 15_000 },
    ];
    const evalRes = evaluateOutgoingChatSafety({
      text: '12 34 56',
      history,
      senderId: 'u1',
      nowMs: now,
    });
    assert.equal(evalRes.blocked, true);
    assert.equal(evalRes.blockReason, 'iban');
    assert.equal(evalRes.blockMessage, CHAT_HARD_BLOCK_ERROR);
  });

  it('hard blocks 16-digit credit/debit card numbers (single or split) without false positives on two phone numbers', () => {
    assert.equal(detectHardBlock('4543 6012 3456 7890'), 'card_number');
    assert.equal(detectHardBlock('5400-1234-5678-9012'), 'card_number');

    const now = 1_750_000_000_000;
    const splitCardHistory: ChatSafetyMessageLike[] = [
      { id: 'm1', senderId: 'u1', text: '4543 6012', createdAt: now - 20_000 },
      { id: 'm2', senderId: 'u1', text: '3456', createdAt: now - 10_000 },
    ];
    const cardEval = evaluateOutgoingChatSafety({
      text: '7890',
      history: splitCardHistory,
      senderId: 'u1',
      nowMs: now,
    });
    assert.equal(cardEval.blocked, true);
    assert.equal(cardEval.blockReason, 'card_number');

    // Two separate phone numbers must NOT trigger card_number hard block
    const twoPhoneHistory: ChatSafetyMessageLike[] = [
      { id: 'p1', senderId: 'u1', text: '0532 111 22 33', createdAt: now - 20_000 },
    ];
    const phoneEval = evaluateOutgoingChatSafety({
      text: '0533 444 55 66',
      history: twoPhoneHistory,
      senderId: 'u1',
      nowMs: now,
    });
    assert.equal(phoneEval.blocked, false);
    assert.equal(phoneEval.warning?.category, 'offplatform');
  });

  it('hard blocks links and obfuscated URLs without false positives on normal Turkish sentences', () => {
    assert.equal(detectHardBlock('https://example.com/test'), 'link');
    assert.equal(detectHardBlock('http://test.xyz'), 'link');
    assert.equal(detectHardBlock('www.sahtebanka.com'), 'link');
    assert.equal(detectHardBlock('t.me/kullanici'), 'link');
    assert.equal(detectHardBlock('wa.me/905321234567'), 'link');
    assert.equal(detectHardBlock('bit.ly/3xYz'), 'link');
    assert.equal(detectHardBlock('linktr.ee/profil'), 'link');
    assert.equal(detectHardBlock('buraya bak site.net'), 'link');
    assert.equal(detectHardBlock('h t t p s : / / fake . com'), 'link');
    assert.equal(detectHardBlock('t . m e / ali'), 'link');
    assert.equal(detectHardBlock('site . com'), 'link');

    // Normal Turkish sentences & punctuation MUST NOT be blocked
    assert.equal(detectHardBlock('Geldim. Net konuşalım mı?'), null);
    assert.equal(detectHardBlock('Bitti. Link atma lütfen.'), null);
    assert.equal(detectHardBlock('Saat 10.30 gibi kahve içelim mi?'), null);
    assert.equal(detectHardBlock('İyi geceler... Yarın görüşürüz.'), null);
  });

  it('triggers soft warnings for obfuscated off-platform, financial, and blackmail cues without false positives', () => {
    const off1 = detectSoftWarning('t e l e g r a m dan yaz');
    assert.equal(off1?.category, 'offplatform');
    assert.equal(off1?.severity, 'medium');
    assert.equal(off1?.senderMessage, SENDER_WARNING_OFFPLATFORM_OR_FINANCIAL);
    assert.equal(off1?.receiverMessage, RECEIVER_WARNING_OFFPLATFORM);

    assert.equal(detectSoftWarning('w-p den yazsana')?.category, 'offplatform');
    assert.equal(detectSoftWarning('i.g. ver')?.category, 'offplatform');
    assert.equal(detectSoftWarning('t g gel')?.category, 'offplatform');
    assert.equal(detectSoftWarning('0 5 3 2 1 2 3 4 5 6 7')?.category, 'offplatform');
    assert.equal(detectSoftWarning('5321234567')?.category, 'offplatform');
    assert.equal(detectSoftWarning('k4m3r4y4 geçelim')?.category, 'offplatform');

    const fin1 = detectSoftWarning('p.a.p.a.r.a atar mısın');
    assert.equal(fin1?.category, 'financial');
    assert.equal(fin1?.severity, 'high');
    assert.equal(fin1?.receiverMessage, RECEIVER_WARNING_FINANCIAL_OR_BLACKMAIL);
    assert.equal(detectSoftWarning('e.f.t yapar mısın')?.category, 'financial');
    assert.equal(detectSoftWarning('f a s t ile yolla')?.category, 'financial');
    assert.equal(detectSoftWarning('iban atar mısın')?.category, 'financial');

    const bm1 = detectSoftWarning('fotoğraflarını a i l e n e yollarım');
    assert.equal(bm1?.category, 'blackmail');
    assert.equal(bm1?.severity, 'high');
    assert.equal(bm1?.senderMessage, SENDER_WARNING_BLACKMAIL);
    assert.equal(detectSoftWarning('54nt4j yaparım')?.category, 'blackmail');

    // Benign Turkish words containing "ig", "tg", "eft", "borc" substrings MUST NOT trigger!
    assert.equal(detectSoftWarning('Diğer kafeye geçelim mi?'), null);
    assert.equal(detectSoftWarning('Hava gitgide güzelleşiyor.'), null);
    assert.equal(detectSoftWarning('Şeftali suyu ve defter aldım.'), null);
    assert.equal(detectSoftWarning('Sigara içmiyorum, kahve severim.'), null);
    assert.equal(detectSoftWarning('Selam, nasılsın? Bugün günün nasıl geçti?'), null);
  });

  it('catches split phone numbers & platform names across last 3 consecutive messages within 2 minutes', () => {
    const now = 1_750_000_000_000;
    const history: ChatSafetyMessageLike[] = [
      { id: 'm1', senderId: 'peer', text: '0532', createdAt: now - 40_000 },
      { id: 'm2', senderId: 'peer', text: '123 45', createdAt: now - 20_000 },
    ];
    const combined = buildSenderSlidingWindowText(history, 'peer', '67', now);
    assert.equal(combined, '0532 123 45 67');
    assert.equal(detectSoftWarning(combined)?.category, 'offplatform');

    // Messages older than 2 minutes are NOT combined
    const oldHistory: ChatSafetyMessageLike[] = [
      { id: 'm1', senderId: 'peer', text: '0532', createdAt: now - 180_000 },
    ];
    assert.equal(buildSenderSlidingWindowText(oldHistory, 'peer', '123 45 67', now), '123 45 67');
  });

  it('escalates early-chat offplatform warnings in the first 3 messages and throttles duplicates within 60s', () => {
    const t0 = 1_750_000_000_000;
    const messages: ChatSafetyMessageLike[] = [
      { id: '1', senderId: 'me', text: 'Selam!', createdAt: t0 },
      { id: '2', senderId: 'peer', text: 'Selam, telegram gel', createdAt: t0 + 5_000 },
      // Same category within 60s -> throttled!
      { id: '3', senderId: 'peer', text: 'insta da olur', createdAt: t0 + 15_000 },
      // Different category (financial) within 60s -> still shown!
      { id: '4', senderId: 'peer', text: 'papara var mı', createdAt: t0 + 25_000 },
      // Same category (offplatform) after 60s AND after message 3 -> normal severity!
      { id: '5', senderId: 'peer', text: 'whatsapp geçelim', createdAt: t0 + 70_000 },
      // Outgoing message from me must NEVER get a receiver card
      { id: '6', senderId: 'me', text: 'telegram kullanmıyorum', createdAt: t0 + 75_000 },
    ];

    const warnings = computeReceiverSafetyWarnings(messages, 'me');
    assert.equal(warnings['1'], undefined);
    assert.equal(warnings['2']?.category, 'offplatform');
    assert.equal(warnings['2']?.severity, 'high');
    assert.equal(warnings['2']?.isEarlyChatEscalated, true);
    assert.equal(warnings['2']?.receiverMessage, RECEIVER_WARNING_EARLY_OFFPLATFORM);

    assert.equal(warnings['3'], undefined); // Throttled within 60s

    assert.equal(warnings['4']?.category, 'financial');
    assert.equal(warnings['4']?.severity, 'high');

    assert.equal(warnings['5']?.category, 'offplatform');
    assert.equal(warnings['5']?.severity, 'medium');
    assert.equal(warnings['5']?.isEarlyChatEscalated, false);
    assert.equal(warnings['5']?.receiverMessage, RECEIVER_WARNING_OFFPLATFORM);

    assert.equal(warnings['6'], undefined); // Own message
  });
});
