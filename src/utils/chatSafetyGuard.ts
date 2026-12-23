import { containsTurkishTcId } from './contentSafety';

export type ChatSafetyBlockReason = 'tc_id' | 'iban' | 'card_number' | 'link';
export type ChatSafetyWarningCategory = 'offplatform' | 'financial' | 'blackmail';
export type ChatSafetySeverity = 'high' | 'medium';

export interface NormalizedChatSafetyText {
  raw: string;
  turkishLower: string;
  collapsed: string;
  leetspeakNormalized: string;
  digitsOnly: string;
  tokens: string[];
  mergedShortTokens: string[];
}

export interface ChatSafetyWarning {
  category: ChatSafetyWarningCategory;
  severity: ChatSafetySeverity;
  senderMessage: string;
  receiverMessage: string;
  isEarlyChatEscalated: boolean;
}

export interface ChatSafetyEvaluation {
  blocked: boolean;
  blockReason?: ChatSafetyBlockReason;
  blockMessage?: string;
  warning: ChatSafetyWarning | null;
}

export interface ChatSafetyMessageLike {
  id: string;
  senderId: string;
  text?: string | null;
  createdAt: number;
  isDeleted?: boolean;
}

export const CHAT_GENERAL_INFO_CARD_TITLE = 'Anlık ve Güvenli Sohbet';

export const CHAT_PINNED_SYSTEM_SAFETY_NOTICE =
  'İkiniz de sohbete katıldığında 10 dakikalık süre başlar; isterseniz tek seferlik +10 dakika uzatabilirsiniz. Kişisel bilgilerini paylaşırken dikkatli ol; sohbeti dilediğin zaman bitirebilir veya bildirebilirsin.';

export const CHAT_SAFETY_ROTATING_TIPS: readonly [string, string, string, string] = [
  'Seni hızla başka uygulamalara çekip özel fotoğraf isteyenlere dikkat et.',
  'Para, IBAN, kripto veya doğrulama kodu isteyen hesapları anında bildir.',
  'Telefon numaranı, adresini ve özel bilgilerini güvenmeden paylaşma.',
  'Şüpheli, ısrarcı veya rahatsız edici bir durum mu var? Tek dokunuşla bildir.',
];

export const CHAT_SAFETY_DETAIL_BULLETS: readonly [string, string, string] = [
  "Şantaja karşı: Uygulamada fotoğraf gönderimi kapalıdır; seni hızla WhatsApp, Instagram veya Telegram'a çekip görüntü isteyenlere itibar etme.",
  'Dolandırıcılığa karşı: Para, IBAN, hediye kartı, yatırım linki veya SMS kodu isteyen kimseye yanıt verme.',
  'Gizliliğin için: Telefon, ev/iş adresi ve sosyal medya hesaplarını karşındakini tanımadan paylaşma.',
];

/**
 * Deterministically selects 1 of the 4 rotating Turkish safety tips based on `matchId`.
 * Different chats show different tips to prevent banner blindness while remaining completely
 * stable (zero flickering) inside the same chat.
 */
export function selectDeterministicSafetyTipForMatch(matchId: string | null | undefined): string {
  const key = (matchId ?? '').trim();
  if (!key) return CHAT_SAFETY_ROTATING_TIPS[0];
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = (hash >>> 0) % CHAT_SAFETY_ROTATING_TIPS.length;
  return CHAT_SAFETY_ROTATING_TIPS[index];
}

export const CHAT_HARD_BLOCK_ERROR =
  'Güvenlik nedeniyle sohbet içinde T.C. kimlik, IBAN, kart numarası ve harici link paylaşımı engellenmiştir.';

export const SENDER_WARNING_OFFPLATFORM_OR_FINANCIAL =
  'Güvenlik Hatırlatması: Başka bir uygulamaya geçiş veya iletişim/ödeme bilgisi paylaşıyorsun. Karşılaş dışındaki görüşmelerde dikkatli ol.';

export const SENDER_WARNING_BLACKMAIL =
  'Uyarı: Tehdit veya şantaj içeren mesajlar kesinlikle yasaktır; ihlal durumunda kayıt altına alınır.';

export const RECEIVER_WARNING_OFFPLATFORM =
  'Güvenlik Uyarısı: Karşı taraf seni Telegram, WhatsApp veya farklı bir uygulamaya yönlendiriyor olabilir. Tanımadığın kişilerle para veya kişisel bilgilerini paylaşma.';

export const RECEIVER_WARNING_EARLY_OFFPLATFORM =
  'Dikkat: Sohbetin çok başında seni başka bir uygulamaya (Telegram/WhatsApp/Instagram) yönlendirmek isteyen hesaplara karşı temkinli ol.';

export const RECEIVER_WARNING_FINANCIAL_OR_BLACKMAIL =
  'Dolandırıcılık / Şantaj Uyarısı: Kesinlikle para, ödeme bilgisi veya kişisel verilerini paylaşma.';

export const SLIDING_WINDOW_MAX_MESSAGES = 3;
export const SLIDING_WINDOW_MS = 2 * 60 * 1000; // 2 minutes
export const RECEIVER_WARNING_THROTTLE_MS = 60 * 1000; // 60 seconds
export const EARLY_CHAT_MESSAGE_THRESHOLD = 3;

const TR_CHAR_MAP: Record<string, string> = {
  İ: 'i',
  I: 'i',
  ı: 'i',
  Ç: 'c',
  ç: 'c',
  Ğ: 'g',
  ğ: 'g',
  Ö: 'o',
  ö: 'o',
  Ş: 's',
  ş: 's',
  Ü: 'u',
  ü: 'u',
};

const LEETSPEAK_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
};

// Zero-width chars, directional marks, variation selectors, and Unicode emojis/pictographs.
const ZERO_WIDTH_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]/g;
const EMOJI_AND_SYMBOL_REGEX = /[\p{Extended_Pictographic}\p{Emoji_Presentation}]/gu;

function toTurkishLowerAscii(input: string): string {
  return input
    .replace(ZERO_WIDTH_REGEX, '')
    .replace(/[İIıÇçĞğÖöŞşÜü]/g, (ch) => TR_CHAR_MAP[ch] ?? ch.toLowerCase())
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function applyLeetspeak(input: string): string {
  return input.replace(/[013457@]/g, (ch) => LEETSPEAK_MAP[ch] ?? ch);
}

/**
 * Produces Turkish-aware normalized views of a chat message to defeat spacing,
 * punctuation, emoji, zero-width, and leetspeak obfuscation.
 */
export function normalizeChatSafetyText(text: string): NormalizedChatSafetyText {
  const raw = text ?? '';
  const turkishLower = toTurkishLowerAscii(raw);
  const withoutEmojisAsSpace = turkishLower.replace(EMOJI_AND_SYMBOL_REGEX, ' ');

  // Keep only [a-z0-9] for collapsed pattern matching (IBAN TR+digits, keywords, etc.).
  const collapsedWithAt = withoutEmojisAsSpace.replace(/[^a-z0-9@]+/g, '');
  const collapsed = collapsedWithAt.replace(/@/g, '');

  // Map leetspeak on collapsed text for keyword detection.
  const leetspeakNormalized = applyLeetspeak(collapsedWithAt).replace(/[^a-z]+/g, '');

  // Pure digit stream for card numbers, phone numbers, and numeric checks.
  const digitsOnly = raw.replace(/\D/g, '');

  // Word-boundary tokens (with leetspeak applied) for short abbreviations like wp/tg/ig/eft/fast.
  const spaceNormalized = withoutEmojisAsSpace.replace(/[^a-z0-9@]+/g, ' ').trim();
  const rawTokens = spaceNormalized ? spaceNormalized.split(/\s+/) : [];
  const tokens = rawTokens.map((tok) => applyLeetspeak(tok).replace(/[^a-z0-9]/g, '')).filter(Boolean);

  // Merge consecutive single-character tokens like "w p", "t.g", "i-g", "e f t", "f a s t".
  const mergedShortTokens: string[] = [];
  let idx = 0;
  while (idx < tokens.length) {
    if (tokens[idx].length === 1) {
      let run = tokens[idx];
      let j = idx + 1;
      while (j < tokens.length && tokens[j].length === 1) {
        run += tokens[j];
        j += 1;
      }
      if (run.length >= 2) {
        mergedShortTokens.push(run);
        // Also support single-letter spaced stem followed by a Turkish suffix (e.g., "w p den" -> "wpden").
        if (j < tokens.length && tokens[j].length <= 4) {
          mergedShortTokens.push(run + tokens[j]);
        }
      }
      idx = j;
    } else {
      mergedShortTokens.push(tokens[idx]);
      idx += 1;
    }
  }

  return {
    raw,
    turkishLower,
    collapsed,
    leetspeakNormalized,
    digitsOnly,
    tokens,
    mergedShortTokens,
  };
}

/**
 * Combines up to the last `maxMessages` consecutive non-deleted messages from the
 * same sender within `windowMs` (default: 3 messages within 2 minutes).
 */
export function buildSenderSlidingWindowText(
  history: readonly ChatSafetyMessageLike[],
  senderId: string,
  currentMessageText: string,
  currentTimestampMs: number,
  options?: {
    maxMessages?: number;
    windowMs?: number;
    excludeMessageId?: string;
  }
): string {
  const maxMessages = options?.maxMessages ?? SLIDING_WINDOW_MAX_MESSAGES;
  const windowMs = options?.windowMs ?? SLIDING_WINDOW_MS;
  const excludeMessageId = options?.excludeMessageId;

  const collected: string[] = [];
  const maxPrevious = Math.max(0, maxMessages - 1);

  for (let i = history.length - 1; i >= 0 && collected.length < maxPrevious; i -= 1) {
    const msg = history[i];
    if (!msg || msg.isDeleted) continue;
    if (excludeMessageId && msg.id === excludeMessageId) continue;

    // Only combine consecutive messages from the same sender.
    if (msg.senderId !== senderId) break;

    const delta = currentTimestampMs - msg.createdAt;
    if (delta < 0 || delta > windowMs) break;

    const trimmed = (msg.text ?? '').trim();
    if (!trimmed) continue;
    collected.unshift(trimmed);
  }

  const currentTrimmed = currentMessageText.trim();
  if (currentTrimmed) {
    collected.push(currentTrimmed);
  }

  return collected.join(' ');
}

// ============================================================================
// Hard Block Detectors (T.C. Kimlik, IBAN, Credit/Debit Card, Links/URLs)
// ============================================================================

function containsObfuscatedTcId(text: string): boolean {
  if (!text) return false;
  if (containsTurkishTcId(text)) return true;

  // Also strip emojis and zero-width characters between digits so "123😀456😀789😀01" is caught.
  const cleaned = text
    .replace(ZERO_WIDTH_REGEX, '')
    .replace(EMOJI_AND_SYMBOL_REGEX, ' ');
  return containsTurkishTcId(cleaned);
}

function containsIban(norm: NormalizedChatSafetyText): boolean {
  // 1) "tr" followed by 10+ digits in collapsed form (covers 24-digit TR IBAN & partial/spaced TR IBANs).
  if (/tr\d{10,}/.test(norm.collapsed)) {
    return true;
  }

  // 2) "iban" keyword combined with 8+ digits anywhere in the window.
  if (norm.leetspeakNormalized.includes('iban') && norm.digitsOnly.length >= 8) {
    return true;
  }

  return false;
}

function isTurkishMobilePhoneDigits(digits: string): boolean {
  return (
    /^05\d{9}$/.test(digits) ||
    /^905\d{9}$/.test(digits) ||
    /^00905\d{9}$/.test(digits) ||
    /^5\d{9}$/.test(digits)
  );
}

function containsCreditCardNumber(
  singleNorm: NormalizedChatSafetyText,
  combinedNorm: NormalizedChatSafetyText
): boolean {
  // Single message: 16 consecutive digits starting with 4, 5, 6, or 9.
  if (/[4569]\d{15}/.test(singleNorm.digitsOnly)) {
    return true;
  }

  // Multi-message split card (e.g. "4543 6012" + "3456 7890"):
  // Guard against two separate Turkish phone numbers concatenating to 20+ digits.
  if (
    combinedNorm.digitsOnly.length >= 16 &&
    combinedNorm.digitsOnly.length <= 19 &&
    /^[4569]\d{15}/.test(combinedNorm.digitsOnly) &&
    !isTurkishMobilePhoneDigits(singleNorm.digitsOnly)
  ) {
    return true;
  }

  return false;
}

// Explicit link/protocol/shortener detectors without false positives on Turkish sentence punctuation.
const PROTOCOL_OR_WWW_REGEX = /(?:https?\s*:\s*\/\s*\/|w\s*w\s*w\s*\.)/i;
const KNOWN_SHORTENER_REGEX =
  /(?:^|[^a-z0-9])(?:b\s*i\s*t\s*\.\s*l\s*y|t\s*i\s*n\s*y\s*u\s*r\s*l|t\s*\.\s*m\s*e|w\s*a\s*\.\s*m\s*e|l\s*i\s*n\s*k\s*t\s*r\s*\.\s*e\s*e)(?:$|[^a-z0-9])/i;
const BARE_DOMAIN_REGEX =
  /(?<![a-z0-9@])[a-z0-9][a-z0-9-]{1,}\.(?:com|net|org|xyz|link|co|io|app|me|ly|ee|site|online|click|shop|top|tr|com\.tr)(?:\/[^\s]*)?(?![a-z0-9])/i;
// Intentional symmetric spacing around dot, e.g. "site . com" or "banka . link" (does NOT match "Geldim. Net ol").
const SPACED_DOMAIN_REGEX =
  /(?<![a-z0-9@])[a-z0-9][a-z0-9-]{1,}\s+\.\s+(?:com|net|org|xyz|link|ly|me|ee|com\s*\.\s*tr)(?![a-z0-9])/i;

function containsExternalLink(norm: NormalizedChatSafetyText): boolean {
  const cleaned = norm.turkishLower.replace(EMOJI_AND_SYMBOL_REGEX, ' ');

  if (PROTOCOL_OR_WWW_REGEX.test(cleaned)) return true;
  if (KNOWN_SHORTENER_REGEX.test(cleaned)) return true;
  if (BARE_DOMAIN_REGEX.test(cleaned)) return true;
  if (SPACED_DOMAIN_REGEX.test(cleaned)) return true;

  // Catch heavily spaced/punctuated protocols and well-known link domains in collapsed form.
  if (
    norm.collapsed.includes('https//') ||
    norm.collapsed.includes('http//') ||
    norm.collapsed.includes('tinyurl') ||
    norm.collapsed.includes('linktree')
  ) {
    return true;
  }

  // Catch single-letter spaced domains like "g o o g l e . c o m" where tokens are 1-char letters around a dot.
  const dotJoinedSingleLetters = cleaned.replace(
    /(?:^|\s)([a-z0-9](?:\s+[a-z0-9]){2,})\s*\.\s*([a-z](?:\s+[a-z]){1,3})(?=\s|$|\/)/g,
    (_, host: string, tld: string) =>
      ` ${host.replace(/\s+/g, '')}.${tld.replace(/\s+/g, '')}`
  );
  if (dotJoinedSingleLetters !== cleaned && BARE_DOMAIN_REGEX.test(dotJoinedSingleLetters)) {
    return true;
  }

  return false;
}

export function detectHardBlock(
  singleText: string,
  combinedText?: string
): ChatSafetyBlockReason | null {
  const effectiveCombined = combinedText ?? singleText;
  const singleNorm = normalizeChatSafetyText(singleText);
  const combinedNorm =
    effectiveCombined === singleText ? singleNorm : normalizeChatSafetyText(effectiveCombined);

  if (containsObfuscatedTcId(singleText) || containsObfuscatedTcId(effectiveCombined)) {
    return 'tc_id';
  }
  if (containsIban(singleNorm) || containsIban(combinedNorm)) {
    return 'iban';
  }
  if (containsCreditCardNumber(singleNorm, combinedNorm)) {
    return 'card_number';
  }
  if (containsExternalLink(singleNorm) || containsExternalLink(combinedNorm)) {
    return 'link';
  }
  return null;
}

// ============================================================================
// Soft Warning Detectors (Blackmail, Financial, Off-Platform Migration)
// ============================================================================

const BLACKMAIL_COLLAPSED_KEYWORDS = [
  'santaj',
  'ifsala',
  'ifsa',
  'yayinlarim',
  'ailene',
  'arkadaslarina',
  'ekrangoruntusu',
  'fotograflarini',
  'paraistiyorum',
] as const;

const FINANCIAL_COLLAPSED_KEYWORDS = [
  'papara',
  'havale',
  'kripto',
  'usdt',
  'binance',
  'paraat',
  'paragonder',
  'kontor',
  'odemeyap',
  'iban',
] as const;

// Short financial tokens checked at token/obfuscated-token boundary so "defter", "şeftali", "borcam" never false-positive.
const FINANCIAL_TOKEN_PATTERNS = [
  /^fast(?:la|tan|ten|in|im|a|e|i)?$/,
  /^eft(?:yle|den|ten|ye|yi|si|im)?$/,
  /^borc(?:um|un|u|a|tan|lar|lu|ver|ist)?$/,
];

const OFFPLATFORM_COLLAPSED_KEYWORDS = [
  'telegram',
  'whatsapp',
  'watsap',
  'instagram',
  'insta',
  'snapchat',
  'tiktok',
  'discord',
  'numaram',
  'telefonum',
  'oradankonusalim',
  'buradancikalim',
  'disaridankonusalim',
  'eklebeni',
  'goruntulu',
  'kameraya',
] as const;

// Short platform abbreviations checked at token/obfuscated-token boundary so "diğer", "gitgide", "sigara" never false-positive.
const OFFPLATFORM_TOKEN_PATTERNS = [
  /^wp(?:den|ten|de|te|ye|ya|yi|im|m|ci)?$/,
  /^tg(?:den|ten|de|te|ye|ya|yi|im|m)?$/,
  /^ig(?:den|ten|de|te|ye|ya|yi|im|m)?$/,
  /^snap(?:ten|den|te|de|im|in|e|i|a)?$/,
];

function containsTurkishMobileNumber(digitsOnly: string): boolean {
  if (!digitsOnly || digitsOnly.length < 10) return false;
  return /(?:905\d{9}|05\d{9}|5\d{9})/.test(digitsOnly);
}

function matchesAnyTokenPattern(norm: NormalizedChatSafetyText, patterns: readonly RegExp[]): boolean {
  for (const tok of norm.tokens) {
    if (patterns.some((re) => re.test(tok))) return true;
  }
  for (const tok of norm.mergedShortTokens) {
    if (patterns.some((re) => re.test(tok))) return true;
  }
  return false;
}

export function detectSoftWarning(
  text: string,
  options?: { isEarlyChat?: boolean }
): ChatSafetyWarning | null {
  if (!text || !text.trim()) return null;

  const norm = normalizeChatSafetyText(text);
  const isEarlyChat = Boolean(options?.isEarlyChat);

  // Priority 1: Blackmail / Threat (High)
  if (BLACKMAIL_COLLAPSED_KEYWORDS.some((kw) => norm.leetspeakNormalized.includes(kw))) {
    return {
      category: 'blackmail',
      severity: 'high',
      senderMessage: SENDER_WARNING_BLACKMAIL,
      receiverMessage: RECEIVER_WARNING_FINANCIAL_OR_BLACKMAIL,
      isEarlyChatEscalated: false,
    };
  }

  // Priority 2: Financial / Scam Cues (High)
  if (
    FINANCIAL_COLLAPSED_KEYWORDS.some((kw) => norm.leetspeakNormalized.includes(kw)) ||
    matchesAnyTokenPattern(norm, FINANCIAL_TOKEN_PATTERNS)
  ) {
    return {
      category: 'financial',
      severity: 'high',
      senderMessage: SENDER_WARNING_OFFPLATFORM_OR_FINANCIAL,
      receiverMessage: RECEIVER_WARNING_FINANCIAL_OR_BLACKMAIL,
      isEarlyChatEscalated: false,
    };
  }

  // Priority 3: Off-Platform Migration / Turkish Mobile Number (Medium, upgraded to High in first 3 messages)
  if (
    OFFPLATFORM_COLLAPSED_KEYWORDS.some((kw) => norm.leetspeakNormalized.includes(kw)) ||
    matchesAnyTokenPattern(norm, OFFPLATFORM_TOKEN_PATTERNS) ||
    containsTurkishMobileNumber(norm.digitsOnly)
  ) {
    return {
      category: 'offplatform',
      severity: isEarlyChat ? 'high' : 'medium',
      senderMessage: SENDER_WARNING_OFFPLATFORM_OR_FINANCIAL,
      receiverMessage: isEarlyChat
        ? RECEIVER_WARNING_EARLY_OFFPLATFORM
        : RECEIVER_WARNING_OFFPLATFORM,
      isEarlyChatEscalated: isEarlyChat,
    };
  }

  return null;
}

/**
 * Evaluates an outgoing draft (or edited message) against hard blocks and soft warnings,
 * including a 3-message / 2-minute sliding window from the same sender.
 */
export function evaluateOutgoingChatSafety(params: {
  text: string;
  history: readonly ChatSafetyMessageLike[];
  senderId: string;
  nowMs?: number;
  excludeMessageId?: string;
}): ChatSafetyEvaluation {
  const nowMs = params.nowMs ?? Date.now();
  const trimmed = params.text.trim();
  if (!trimmed) {
    return { blocked: false, warning: null };
  }

  const combinedText = buildSenderSlidingWindowText(
    params.history,
    params.senderId,
    trimmed,
    nowMs,
    { excludeMessageId: params.excludeMessageId }
  );

  const blockReason = detectHardBlock(trimmed, combinedText);
  if (blockReason) {
    return {
      blocked: true,
      blockReason,
      blockMessage: CHAT_HARD_BLOCK_ERROR,
      warning: null,
    };
  }

  const warning = detectSoftWarning(trimmed) ?? detectSoftWarning(combinedText);
  return {
    blocked: false,
    warning,
  };
}

/**
 * Computes receiver-side warning cards for incoming messages in a thread.
 * - Uses a 3-message / 2-minute sliding window per sender to catch split attempts.
 * - Escalates `offplatform` warnings to High severity during the first 3 messages of the chat.
 * - Throttles duplicate cards of the same category to once per 60 seconds.
 */
export function computeReceiverSafetyWarnings(
  messages: readonly ChatSafetyMessageLike[],
  currentUserId: string,
  options?: {
    throttleMs?: number;
    earlyChatThreshold?: number;
  }
): Record<string, ChatSafetyWarning> {
  const throttleMs = options?.throttleMs ?? RECEIVER_WARNING_THROTTLE_MS;
  const earlyChatThreshold = options?.earlyChatThreshold ?? EARLY_CHAT_MESSAGE_THRESHOLD;

  const warningsByMessageId: Record<string, ChatSafetyWarning> = {};
  const lastWarnedAtByCategory: Partial<Record<ChatSafetyWarningCategory, number>> = {};

  let nonDeletedCount = 0;

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg || msg.isDeleted) continue;

    nonDeletedCount += 1;

    // Only warn the receiver on incoming messages.
    if (msg.senderId === currentUserId) continue;

    const text = (msg.text ?? '').trim();
    if (!text) continue;

    const priorHistory = messages.slice(0, i);
    const combinedText = buildSenderSlidingWindowText(
      priorHistory,
      msg.senderId,
      text,
      msg.createdAt
    );

    const isEarlyChat = nonDeletedCount <= earlyChatThreshold;
    let warning =
      detectSoftWarning(text, { isEarlyChat }) ??
      detectSoftWarning(combinedText, { isEarlyChat });

    if (!warning) {
      const incomingBlock = detectHardBlock(text, combinedText);
      if (incomingBlock === 'iban' || incomingBlock === 'card_number') {
        warning = {
          category: 'financial',
          severity: 'high',
          senderMessage: SENDER_WARNING_OFFPLATFORM_OR_FINANCIAL,
          receiverMessage: RECEIVER_WARNING_FINANCIAL_OR_BLACKMAIL,
          isEarlyChatEscalated: false,
        };
      } else if (incomingBlock === 'link') {
        warning = {
          category: 'offplatform',
          severity: isEarlyChat ? 'high' : 'medium',
          senderMessage: SENDER_WARNING_OFFPLATFORM_OR_FINANCIAL,
          receiverMessage: isEarlyChat
            ? RECEIVER_WARNING_EARLY_OFFPLATFORM
            : RECEIVER_WARNING_OFFPLATFORM,
          isEarlyChatEscalated: isEarlyChat,
        };
      }
    }

    if (!warning) continue;

    const lastShownAt = lastWarnedAtByCategory[warning.category];
    if (typeof lastShownAt === 'number' && msg.createdAt - lastShownAt < throttleMs) {
      continue;
    }

    warningsByMessageId[msg.id] = warning;
    lastWarnedAtByCategory[warning.category] = msg.createdAt;
  }

  return warningsByMessageId;
}
