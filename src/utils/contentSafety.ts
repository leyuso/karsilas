import { detectImageMagicBytes, type SupportedImageMagicMime } from '../../lib/imageMagicBytes';

export { detectImageMagicBytes, type SupportedImageMagicMime };

export const TC_ID_BLOCK_ERROR = 'Güvenliğin için T.C. kimlik numarası paylaşamazsın.';
export const PROFANITY_BLOCK_ERROR = 'Küfür, argo veya saygısız ifadeler kullanılamaz.';
export const INVALID_PHOTO_ERROR =
  'Desteklenmeyen veya bozuk görsel formatı. Lütfen geçerli bir JPEG, PNG veya WebP fotoğrafı seç.';
export const USERNAME_REGEX = /^[a-z0-9._]{3,24}$/;

const BIDI_OVERRIDE_CONTROL_REGEX = /[\u202A-\u202E\u2066-\u2069]/g;
const INVISIBLE_ZERO_WIDTH_REGEX = /[\u200B-\u200F\uFEFF]/g;
const EXCESSIVE_COMBINING_MARKS_REGEX = /(\p{M}{2})\p{M}+/gu;

/**
 * Sanitizes untrusted user-supplied display strings against BiDi text-spoofing
 * controls, invisible zero-width characters, and Zalgo combining-mark flooding
 * while preserving normal Turkish diacritics, punctuation, and standard text.
 */
export function sanitizeDisplayUnicode(text: string): string {
  if (typeof text !== 'string' || !text) return '';
  return text
    .replace(BIDI_OVERRIDE_CONTROL_REGEX, '')
    .replace(INVISIBLE_ZERO_WIDTH_REGEX, '')
    .replace(EXCESSIVE_COMBINING_MARKS_REGEX, '$1');
}

/**
 * Strips spaces, dots, dashes, slashes, and underscores between digits so obfuscated
 * Turkish National ID numbers (e.g., "123 456 789 01", "123-456-789-01", "123.456.789/01")
 * are detected accurately while never blocking Turkish mobile numbers starting with "05"
 * (or "+90 5..." / "90 5...").
 */
export function containsTurkishTcId(text: string): boolean {
  if (!text) return false;

  // Replace separator characters that appear between digits.
  let collapsed = text;
  let prev = '';
  while (collapsed !== prev) {
    prev = collapsed;
    collapsed = collapsed.replace(/(\d)[\s.\-_/]+(\d)/g, '$1$2');
  }

  // Extract contiguous digit sequences (keep preceding + to recognize +90 5xx phones).
  const matches = collapsed.matchAll(/(^|[^\d])(\+?)(\d{11,})/g);
  for (const m of matches) {
    const hasPlus = m[2] === '+';
    const digits = m[3];

    // Skip Turkish phone numbers: 05XXXXXXXXX (11 digits), 905XXXXXXXXX (12 digits), +905XXXXXXXXX.
    if (digits.startsWith('05') && digits.length === 11) {
      continue;
    }
    if ((hasPlus || digits.length === 12) && /^905\d{9}$/.test(digits)) {
      continue;
    }
    if (digits.length === 13 && /^00905\d{9}$/.test(digits)) {
      continue;
    }

    // Any exact 11-digit sequence starting with 1-9 (standard T.C. Kimlik format).
    if (digits.length === 11 && /^[1-9]\d{10}$/.test(digits)) {
      return true;
    }
  }

  return false;
}

const LEET_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  '$': 's',
  '!': 'i',
};

const TR_CHAR_MAP: Record<string, string> = {
  'ç': 'c',
  'ğ': 'g',
  'ı': 'i',
  'İ': 'i',
  'I': 'i',
  'ö': 'o',
  'ş': 's',
  'ü': 'u',
};

function normalizeTurkishForProfanity(input: string): string {
  const lowered = input
    .replace(/[İIÇĞÖŞÜçğıöşü]/g, (ch) => TR_CHAR_MAP[ch] ?? ch.toLowerCase())
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  const deLeeted = lowered.replace(/[013457@$!]/g, (ch) => LEET_MAP[ch] ?? ch);

  // Collapse 3+ repeated letters (e.g. "siiiik" -> "siik", "orrrrospu" -> "orrospu")
  // and also double repeats in a second pass for compact comparison.
  return deLeeted.replace(/([a-z])\1{2,}/g, '$1');
}

function collapseAllRepeats(input: string): string {
  return input.replace(/([a-z])\1+/g, '$1');
}

// Heavy Turkish/English profanity roots detected even across obfuscated spacing/punctuation.
const HEAVY_PROFANITY_ROOTS = [
  'orospu',
  'oruspu',
  'orospc',
  'kahpe',
  'pezevenk',
  'siktir',
  'sikerim',
  'sikeyim',
  'sikem',
  'sikis',
  'sikik',
  'sikeym',
  'sikim',
  'amcik',
  'amcık',
  'amina',
  'aminakoy',
  'amkoyim',
  'amkoyum',
  'yarrak',
  'yarak',
  'yavsak',
  'ibne',
  'gavat',
  'gotveren',
  'gotunu',
  'gotelek',
  'puşt',
  'pust',
  'surtuk',
  'kevase',
  'dalyarak',
  'tasak',
  'tassak',
  'ocoglu',
  'picoglu',
  'ananisik',
  'ananinami',
  'fuck',
  'motherfucker',
  'bitch',
  'asshole',
  'whore',
];

// Short slurs checked ONLY at word boundaries so benign words like
// "klasik", "bisiklet", "sıkıntı", "şikayet", "piknik", "fizik" are NEVER blocked.
const WORD_BOUNDARY_SLURS = [
  'amk',
  'aq',
  'amq',
  'mk',
  'mq',
  'oc',
  'o.c',
  'sg',
  's.g',
  'sik',
  'siki',
  'got',
  'pic',
  'mal',
  'salak',
  'aptal',
  'gerizekali',
  'gerizekalı',
  'dangalak',
  'ahmak',
  'embesil',
  'haysiyetsiz',
  'serefsiz',
  'namussuz',
  'alcak',
  'pislik',
  'itoglu',
  'kopek',
  'fahise',
  'cunt',
  'slut',
  'dick',
];

// Known safe words that could superficially resemble short sequences.
const SAFE_WORD_WHITELIST = new Set([
  'klasik',
  'bisiklet',
  'sikinti',
  'sikayet',
  'fizik',
  'muzik',
  'piknik',
  'eksik',
  'kesik',
  'esik',
  'besik',
  'asik',
  'kasik',
  'isik',
  'kisik',
  'alisk',
  'aliskanlik',
  'gotur',
  'goturmek',
  'goturdum',
  'gotureyim',
  'picasso',
  'malzeme',
  'maliyet',
  'malatya',
  'normal',
  'resmal',
  'formal',
  'termal',
  'minimal',
  'optimal',
  'imalat',
  'kemal',
  'cemal',
  'ihmal',
  'istimal',
  'amca',
  'amac',
  'amaci',
  'amblem',
  'ambulans',
  'sokak',
  'soguk',
  'sogan',
  'mektup',
  'mekan',
]);

export function containsTurkishProfanity(text: string): boolean {
  if (!text || !text.trim()) return false;

  const normalized = normalizeTurkishForProfanity(text);

  // 1) Tokenized word-boundary check (protects benign words like "klasik", "bisiklet", "sıkıntı").
  const rawTokens = normalized
    .replace(/[^a-z.]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  for (const rawToken of rawTokens) {
    const cleanToken = rawToken.replace(/\./g, '');
    const collapsedToken = collapseAllRepeats(cleanToken);
    if (SAFE_WORD_WHITELIST.has(cleanToken) || SAFE_WORD_WHITELIST.has(collapsedToken)) {
      continue;
    }

    if (
      WORD_BOUNDARY_SLURS.includes(rawToken) ||
      WORD_BOUNDARY_SLURS.includes(cleanToken) ||
      WORD_BOUNDARY_SLURS.includes(collapsedToken)
    ) {
      return true;
    }
  }

  // 2) Heavy roots across obfuscated spacing/punctuation (e.g., "o r o s p u", "s.i.k.t.i.r").
  // Strip safe whitelisted words first so concatenated neighbors can't trigger false positives.
  const filteredTokens = rawTokens.filter((tok) => {
    const clean = tok.replace(/\./g, '');
    return !SAFE_WORD_WHITELIST.has(clean) && !SAFE_WORD_WHITELIST.has(collapseAllRepeats(clean));
  });
  const compact = collapseAllRepeats(filteredTokens.join('').replace(/[^a-z]/g, ''));

  for (const root of HEAVY_PROFANITY_ROOTS) {
    const normalizedRoot = collapseAllRepeats(normalizeTurkishForProfanity(root));
    if (normalizedRoot.length >= 4 && compact.includes(normalizedRoot)) {
      return true;
    }
  }

  // 3) Check spaced-out short abbreviations like "a m k", "o c", "a q" when standalone single letters.
  const singleLetterMerged = normalized.replace(/(^|\s)([a-z])(?:\s+([a-z])){1,3}(?=\s|$)/g, (m) =>
    m.replace(/\s+/g, '')
  );
  const mergedTokens = singleLetterMerged.replace(/[^a-z]+/g, ' ').trim().split(/\s+/);
  for (const tok of mergedTokens) {
    if (['amk', 'amq', 'aq', 'oc', 'sg', 'sik'].includes(tok)) {
      return true;
    }
  }

  return false;
}

export interface TextSafetyResult {
  ok: boolean;
  error?: string;
}

export function validateUserTextSafety(text: string): TextSafetyResult {
  if (containsTurkishTcId(text)) {
    return { ok: false, error: TC_ID_BLOCK_ERROR };
  }
  if (containsTurkishProfanity(text)) {
    return { ok: false, error: PROFANITY_BLOCK_ERROR };
  }
  return { ok: true };
}

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateUsername(raw: string): TextSafetyResult {
  const normalized = normalizeUsername(raw);
  if (!USERNAME_REGEX.test(normalized)) {
    return {
      ok: false,
      error: 'Kullanıcı adı 3-24 karakter olmalı; yalnızca küçük harf, rakam, nokta ve alt çizgi içerebilir.',
    };
  }
  if (normalized.startsWith('.') || normalized.endsWith('.') || normalized.includes('..')) {
    return {
      ok: false,
      error: 'Kullanıcı adı nokta ile başlayıp bitemez veya arka arkaya nokta içeremez.',
    };
  }
  if (containsTurkishProfanity(normalized.replace(/[._]/g, ' '))) {
    return { ok: false, error: PROFANITY_BLOCK_ERROR };
  }
  return { ok: true };
}

// ============================================================================
// In-App Link Detection & Risk Classification
// ============================================================================

export interface MessageSegment {
  type: 'text' | 'link';
  text: string;
  href?: string;
}

// Matches https://..., http://..., www...., or bare domain.tld(/path)? while avoiding emails.
const MESSAGE_LINK_REGEX =
  /(?:https?:\/\/[^\s<>()]+|www\.[^\s<>()]+|(?<![@\w.-])(?:[a-zA-Z0-9-]+\.)+(?:com|net|org|io|app|co|me|tr|com\.tr|gov\.tr|edu\.tr|xyz|ly|gg|tv|info|biz|site|online|shop|link|click|top|ru|tk|ml|ga|cf|de|uk|fr|es|it|nl|ai|dev)(?:\/[^\s<>()]*)?)/gi;

const TRAILING_PUNCT_REGEX = /[),.;:!?]+$/;

export function extractMessageLinkSegments(text: string): MessageSegment[] {
  if (!text) return [];
  const segments: MessageSegment[] = [];
  let lastIndex = 0;

  MESSAGE_LINK_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MESSAGE_LINK_REGEX.exec(text)) !== null) {
    const rawMatch = match[0];
    const start = match.index;

    // Skip if part of an email address (e.g., user@gmail.com)
    if (start > 0 && text[start - 1] === '@') {
      continue;
    }

    // Trim trailing sentence punctuation like "." or "," or ")"
    const trimmed = rawMatch.replace(TRAILING_PUNCT_REGEX, '');
    if (!trimmed) continue;

    if (start > lastIndex) {
      segments.push({ type: 'text', text: text.slice(lastIndex, start) });
    }

    const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    segments.push({ type: 'link', text: trimmed, href });
    lastIndex = start + trimmed.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', text: text.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ type: 'text', text }];
}

const SHORTENER_HOSTS = new Set([
  'bit.ly',
  'tinyurl.com',
  't.co',
  'goo.gl',
  'ow.ly',
  'is.gd',
  'rb.gy',
  'cutt.ly',
  'buff.ly',
  'shorturl.at',
  'tiny.cc',
  'rebrand.ly',
  's.id',
  'kisa.link',
]);

const DANGEROUS_EXT_REGEX = /\.(apk|exe|msi|zip|rar|7z|bat|cmd|scr|dmg|pkg|sh|jar)(?:$|[?#])/i;
const PHISHING_KEYWORD_REGEX =
  /(bank|banka|garanti|ziraat|isbank|akbank|yapikredi|qnb|enpara|papara|edevlet|e-devlet|turkiye-gov|login|signin|sign-in|giris|verify|dogrula|hesap-onay|password|sifre|wallet|kredi|kart-onay)/i;

export interface LinkRiskAssessment {
  href: string;
  hostname: string;
  isHighRisk: boolean;
  reasons: string[];
}

export function classifyLinkRisk(rawHref: string): LinkRiskAssessment {
  const safeHref = /^https?:\/\//i.test(rawHref) ? rawHref : `https://${rawHref}`;
  let hostname = '';
  let pathname = '';
  try {
    const parsed = new URL(safeHref);
    hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    pathname = `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    hostname = rawHref.toLowerCase();
    pathname = rawHref.toLowerCase();
  }

  const reasons: string[] = [];
  if (SHORTENER_HOSTS.has(hostname)) {
    reasons.push('Kısaltılmış bağlantı gerçek hedef adresi gizler.');
  }
  if (DANGEROUS_EXT_REGEX.test(pathname)) {
    reasons.push('Zararlı yazılım veya sıkıştırılmış dosya (.apk, .exe, .zip vb.) indirme riski taşır.');
  }
  if (PHISHING_KEYWORD_REGEX.test(`${hostname}${pathname}`)) {
    reasons.push('Sahte banka, e-Devlet veya giriş sayfası (kimlik avı) riski taşıyabilir.');
  }

  return {
    href: safeHref,
    hostname,
    isHighRisk: reasons.length > 0,
    reasons,
  };
}

// ============================================================================
// Photo Magic Bytes, Filename & Canvas EXIF-Strip Validation
// ============================================================================

const EXPLICIT_FILENAME_REGEX =
  /(porn|porno|xxx|nsfw|nude|nudes|naked|hentai|sex|seks|ciplak|çiplak|çıplak|erotic|erotik|fetish|fetis|penis|vagina|boobs|dickpic|onlyfans|escort|eskort)/i;

export function isFilenameInappropriate(fileName: string): boolean {
  if (!fileName) return false;
  const cleaned = fileName.replace(/[._-]+/g, ' ');
  return EXPLICIT_FILENAME_REGEX.test(fileName) || containsTurkishProfanity(cleaned);
}

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const ALLOWED_PHOTO_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

export interface PhotoSafetyResult {
  ok: boolean;
  error?: string;
  sanitizedFile?: File;
}

/**
 * Validates photo size (<= 5 MB), MIME type, filename safety, binary magic bytes
 * (JPEG/PNG/WebP), and re-encodes through an offscreen HTMLCanvasElement to strip EXIF
 * metadata and reject corrupted/unreadable files.
 */
export async function validatePhotoMagicBytesAndSafety(file: File): Promise<PhotoSafetyResult> {
  if (!file) {
    return { ok: false, error: INVALID_PHOTO_ERROR };
  }

  if (file.size === 0 || file.size > MAX_PHOTO_BYTES) {
    return {
      ok: false,
      error:
        file.size > MAX_PHOTO_BYTES
          ? 'Fotoğraf 5 MB sınırını aşıyor. Lütfen daha küçük bir görsel seç.'
          : INVALID_PHOTO_ERROR,
    };
  }

  if (file.type && !ALLOWED_PHOTO_MIMES.has(file.type.toLowerCase())) {
    return { ok: false, error: INVALID_PHOTO_ERROR };
  }

  if (isFilenameInappropriate(file.name)) {
    return { ok: false, error: INVALID_PHOTO_ERROR };
  }

  let headerBytes: Uint8Array;
  try {
    const slice = file.slice(0, 16);
    const buffer = await slice.arrayBuffer();
    headerBytes = new Uint8Array(buffer);
  } catch {
    return { ok: false, error: INVALID_PHOTO_ERROR };
  }

  const detectedMime = detectImageMagicBytes(headerBytes);
  if (!detectedMime) {
    return { ok: false, error: INVALID_PHOTO_ERROR };
  }

  // Decode & re-encode via Canvas in browser environments to strip EXIF & verify integrity.
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { ok: true, sanitizedFile: file };
  }

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('decode_failed'));
        el.src = objectUrl;
      });

      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (!width || !height || width < 32 || height < 32) {
        return { ok: false, error: INVALID_PHOTO_ERROR };
      }

      const maxEdge = 1600;
      const scale = Math.min(1, maxEdge / Math.max(width, height));
      const targetW = Math.max(1, Math.round(width * scale));
      const targetH = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { ok: false, error: INVALID_PHOTO_ERROR };
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
      );
      if (!blob || blob.size === 0 || blob.size > MAX_PHOTO_BYTES) {
        return { ok: false, error: INVALID_PHOTO_ERROR };
      }

      const sanitizedFile = new File([blob], 'photo.jpg', {
        type: 'image/jpeg',
        lastModified: Date.now(),
      });
      return { ok: true, sanitizedFile };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return { ok: false, error: INVALID_PHOTO_ERROR };
  }
}
