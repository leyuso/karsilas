/**
 * Karşılaş Kapalı Beta Compliance, Moderation & Pseudonymity Helpers
 *
 * Covers:
 * - Closed Beta invite code verification (default: KARSILAS2026)
 * - 6 minimalist abstract SVG avatars ("Avatar Kullan") for zero-biometric pseudonymity
 * - Pre-post profanity / hate / abuse filter for Nicknames, Status Notes, and Chat Messages
 * - Beta Feedback, Bug Report & Safety Appeal submission store
 * - PostGIS WKT point formatting helper for Blind Zones
 * - Intro walkthrough seen persistence
 */

import type { Gender } from '../types/radar';
import {
  LEGAL_EMAIL,
  LEGAL_HUB_BASE_URL as CENTRAL_LEGAL_HUB_BASE_URL,
  LEGAL_HUB_URLS as CENTRAL_LEGAL_HUB_URLS,
} from '../constants/legal';
import { sanitizeDisplayUnicode } from '../utils/contentSafety';
import { isValidLatLng } from './locationService';

export const MAX_FEEDBACK_DESCRIPTION_LENGTH = 400;
export const MAX_FEEDBACK_EMAIL_LENGTH = 254;
export const MAX_SUPPORT_MAILTO_URL_LENGTH = 1800;

export interface AbstractAvatarOption {
  id: string;
  label: string;
  src: string;
}

export type FeedbackTopicId = 'beta_feedback' | 'bug_report' | 'safety_appeal';

export interface SupportMailtoDraft {
  recipient: string;
  topic: FeedbackTopicId;
  topicLabel: string;
  contactEmail: string;
  description: string;
  subject: string;
  body: string;
  mailtoUrl: string;
  copyText: string;
}

export const FEEDBACK_STORAGE_KEY = 'karsilas_beta_feedback_v1';
export const INTRO_SEEN_STORAGE_KEY = 'karsilas_intro_seen_v1';
export const SELECTIVE_VISIBILITY_STORAGE_KEY = 'karsilas_selective_visibility_v1';

export const DEFAULT_BETA_INVITE_CODE = 'KARSILAS2026';

export const OFFICIAL_WEB_URL = CENTRAL_LEGAL_HUB_BASE_URL;
export const SUPPORT_EMAIL = LEGAL_EMAIL;

export const LEGAL_HUB_BASE_URL = CENTRAL_LEGAL_HUB_BASE_URL;

export const LEGAL_HUB_URLS = CENTRAL_LEGAL_HUB_URLS;

export const OFFICIAL_SOCIAL_LINKS = [
  {
    id: 'x',
    label: 'X',
    handle: '@KarsilasApp',
    url: 'https://x.com/karsilasapp',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    handle: '@KarsilasApp',
    url: 'https://instagram.com/karsilasapp',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    handle: '@KarsilasApp',
    url: 'https://youtube.com/@Karsilasapp',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    handle: '@KarsilasApp',
    url: 'https://tiktok.com/@karsilasapp',
  },
] as const;

export const FEEDBACK_TOPICS: readonly { id: FeedbackTopicId; label: string }[] = [
  { id: 'beta_feedback', label: 'Geri Bildirim / Öneri' },
  { id: 'bug_report', label: 'Hata / Teknik Sorun Bildirimi' },
  { id: 'safety_appeal', label: 'Güvenlik Bildirimi / Hesap İtirazı' },
];

function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** Teal / emerald-blue glowing glassmorphic person silhouette (Default for Erkek) */
export const MALE_SILHOUETTE_AVATAR: AbstractAvatarOption = {
  id: 'avatar_silhouette_male',
  label: 'Erkek Silüet',
  src: svgToDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" fill="#0A1320"/><rect x="48" y="48" width="144" height="144" rx="36" fill="#10B981" fill-opacity="0.14" stroke="#10B981" stroke-width="4"/><circle cx="120" cy="98" r="24" fill="#00E5FF"/><path d="M76 168 C84 136, 156 136, 164 168" fill="none" stroke="#F8FAFC" stroke-width="10" stroke-linecap="round"/></svg>`
  ),
};

/** Pink / rose-magenta glowing glassmorphic person silhouette (Default for Kadın) */
export const FEMALE_SILHOUETTE_AVATAR: AbstractAvatarOption = {
  id: 'avatar_silhouette_female',
  label: 'Kadın Silüet',
  src: svgToDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" fill="#160B1E"/><rect x="48" y="48" width="144" height="144" rx="36" fill="#EC4899" fill-opacity="0.16" stroke="#EC4899" stroke-width="4"/><circle cx="120" cy="98" r="24" fill="#F472B6"/><path d="M76 168 C84 136, 156 136, 164 168" fill="none" stroke="#FDF2F8" stroke-width="10" stroke-linecap="round"/></svg>`
  ),
};

/** Neutral slate / violet glowing glassmorphic person silhouette (Default for Belirtmek istemiyorum) */
export const NEUTRAL_SILHOUETTE_AVATAR: AbstractAvatarOption = {
  id: 'avatar_silhouette_neutral',
  label: 'Nötr Silüet',
  src: svgToDataUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" fill="#0E0D1D"/><rect x="48" y="48" width="144" height="144" rx="36" fill="#8B5CF6" fill-opacity="0.16" stroke="#8B5CF6" stroke-width="4"/><circle cx="120" cy="98" r="24" fill="#A78BFA"/><path d="M76 168 C84 136, 156 136, 164 168" fill="none" stroke="#E2E8F0" stroke-width="10" stroke-linecap="round"/></svg>`
  ),
};

export function getDefaultAvatarForGender(gender?: Gender | string | null): AbstractAvatarOption {
  if (typeof gender === 'string') {
    const normalized = gender.trim().toLocaleLowerCase('tr-TR');
    if (normalized === 'male' || normalized === 'erkek' || normalized === 'm') {
      return MALE_SILHOUETTE_AVATAR;
    }
    if (
      normalized === 'female' ||
      normalized === 'kadın' ||
      normalized === 'kadin' ||
      normalized === 'f'
    ) {
      return FEMALE_SILHOUETTE_AVATAR;
    }
  }
  return NEUTRAL_SILHOUETTE_AVATAR;
}

export function isDefaultSilhouetteAvatar(src?: string | null): boolean {
  if (!src) return true;
  return (
    src === MALE_SILHOUETTE_AVATAR.src ||
    src === FEMALE_SILHOUETTE_AVATAR.src ||
    src === NEUTRAL_SILHOUETTE_AVATAR.src
  );
}

export const ABSTRACT_AVATARS: readonly AbstractAvatarOption[] = [
  MALE_SILHOUETTE_AVATAR,
  FEMALE_SILHOUETTE_AVATAR,
  NEUTRAL_SILHOUETTE_AVATAR,
  {
    id: 'avatar_neon_wave',
    label: 'Neon Dalga',
    src: svgToDataUri(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#061428"/><stop offset="100%" stop-color="#1E1038"/></linearGradient><linearGradient id="l1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#00E5FF"/><stop offset="100%" stop-color="#EC4899"/></linearGradient></defs><rect width="240" height="240" fill="url(#g1)"/><circle cx="120" cy="120" r="82" fill="none" stroke="url(#l1)" stroke-width="6" opacity="0.85"/><path d="M24 138 Q72 86 120 128 T216 112" fill="none" stroke="#00E5FF" stroke-width="8" stroke-linecap="round"/><path d="M24 162 Q78 118 126 154 T216 140" fill="none" stroke="#EC4899" stroke-width="6" stroke-linecap="round" opacity="0.85"/><circle cx="166" cy="76" r="10" fill="#00E5FF"/></svg>`
    ),
  },
  {
    id: 'avatar_night_compass',
    label: 'Gece Pusulası',
    src: svgToDataUri(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><defs><linearGradient id="g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#081C24"/><stop offset="100%" stop-color="#0D142B"/></linearGradient></defs><rect width="240" height="240" fill="url(#g2)"/><circle cx="120" cy="120" r="76" fill="none" stroke="#10B981" stroke-width="3" stroke-dasharray="8 8" opacity="0.7"/><circle cx="120" cy="120" r="52" fill="#10B981" fill-opacity="0.12" stroke="#00E5FF" stroke-width="3"/><polygon points="120,46 140,120 120,194 100,120" fill="#00E5FF" opacity="0.88"/><polygon points="120,46 140,120 120,120" fill="#10B981"/><circle cx="120" cy="120" r="10" fill="#070913" stroke="#FFFFFF" stroke-width="3"/></svg>`
    ),
  },
  {
    id: 'avatar_aura_ring',
    label: 'Aura Halka',
    src: svgToDataUri(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><defs><radialGradient id="g4" cx="50%" cy="45%" r="60%"><stop offset="0%" stop-color="#311B5C"/><stop offset="100%" stop-color="#070913"/></radialGradient></defs><rect width="240" height="240" fill="url(#g4)"/><circle cx="96" cy="112" r="52" fill="#00E5FF" fill-opacity="0.22" stroke="#00E5FF" stroke-width="4"/><circle cx="144" cy="128" r="52" fill="#EC4899" fill-opacity="0.22" stroke="#EC4899" stroke-width="4"/><circle cx="120" cy="120" r="14" fill="#F8FAFC"/></svg>`
    ),
  },
];

export const PRESET_AVATAR_PREFIX = 'preset:';

export function formatPresetAvatarValue(avatarId: string): string {
  const cleanId = avatarId.startsWith(PRESET_AVATAR_PREFIX)
    ? avatarId.slice(PRESET_AVATAR_PREFIX.length).trim()
    : avatarId.trim();
  return `${PRESET_AVATAR_PREFIX}${cleanId}`;
}

export function findPresetAvatar(value: string | null | undefined): AbstractAvatarOption | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const normalizedId = trimmed.startsWith(PRESET_AVATAR_PREFIX)
    ? trimmed.slice(PRESET_AVATAR_PREFIX.length).trim()
    : trimmed;

  return (
    ABSTRACT_AVATARS.find(
      (option) => option.id === normalizedId || option.src === trimmed
    ) ?? null
  );
}

export function isPresetAvatarValue(value: string | null | undefined): boolean {
  return findPresetAvatar(value) !== null;
}

const PROFANITY_PATTERNS: readonly RegExp[] = [
  /\b(amk|aq|amq|mk|oç|oc|orospu|piç|pic|siktir|sikim|sikeyim|yarrak|yarak|göt|gotveren|pezevenk|kahpe|ibne|puşt|pust|şerefsiz|serefsiz|gerizekalı|gerizekali|salak|aptal|mal)\b/i,
  /\b(fuck|shit|bitch|asshole|cunt|whore|slut|retard)\b/i,
  /(öldürürüm|oldururum|gebertirim|tehdit ediyorum|evini basarım)/i,
];

function normalizeForModeration(text: string): string {
  return sanitizeDisplayUnicode(text)
    .toLocaleLowerCase('tr-TR')
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[_\-.]+/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
}

export function checkProfanityOrAbuse(text: string): { blocked: boolean; error?: string } {
  const normalized = normalizeForModeration(text);
  if (!normalized) return { blocked: false };

  for (const pattern of PROFANITY_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        blocked: true,
        error:
          'Topluluk güvenliği gereği küfür, hakaret veya tehdit içeren ifadeler kullanılamaz.',
      };
    }
  }
  return { blocked: false };
}

export function isValidNickname(raw: string): { valid: boolean; error?: string } {
  const trimmed = sanitizeDisplayUnicode(raw).trim();
  if (trimmed.length < 2) {
    return { valid: false, error: 'Takma ad en az 2 karakter olmalıdır.' };
  }
  if (trimmed.length > 50) {
    return { valid: false, error: 'Takma ad en fazla 50 karakter olabilir.' };
  }
  const mod = checkProfanityOrAbuse(trimmed);
  if (mod.blocked) {
    return { valid: false, error: mod.error };
  }
  return { valid: true };
}

export function getExpectedBetaInviteCode(
  env: Record<string, string | undefined> = (import.meta.env ?? {}) as Record<
    string,
    string | undefined
  >
): string {
  const fromEnv = (env.VITE_BETA_INVITE_CODE ?? '').trim();
  return (fromEnv || DEFAULT_BETA_INVITE_CODE).toUpperCase();
}

export function validateBetaInviteCode(
  input: string,
  expectedCode = getExpectedBetaInviteCode()
): { valid: boolean; error?: string } {
  const normalized = input.trim().toUpperCase();
  if (!normalized) {
    return { valid: false, error: 'Kapalı Beta için geçerli bir davetiye kodu gir.' };
  }
  if (normalized !== expectedCode.trim().toUpperCase()) {
    return {
      valid: false,
      error: 'Davetiye kodu geçersiz. Kapalı Beta erişim kodunu kontrol et.',
    };
  }
  return { valid: true };
}

export function formatPostgisPointWkt(lat: number, lng: number): string {
  if (!isValidLatLng(lat, lng)) {
    throw new Error('Geçersiz konum koordinatları.');
  }
  return `SRID=4326;POINT(${lng} ${lat})`;
}

export function validateFeedbackInput(input: {
  contactEmail: string;
  description: string;
}): { valid: boolean; error?: string } {
  const email = sanitizeDisplayUnicode(input.contactEmail).trim();
  if (email.length > MAX_FEEDBACK_EMAIL_LENGTH) {
    return {
      valid: false,
      error: `E-posta adresi en fazla ${MAX_FEEDBACK_EMAIL_LENGTH} karakter olabilir.`,
    };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return { valid: false, error: 'Lütfen geçerli bir iletişim e-posta adresi gir.' };
  }
  const description = sanitizeDisplayUnicode(input.description).trim();
  if (description.length < 10) {
    return {
      valid: false,
      error: 'Açıklaman en az 10 karakter olmalıdır.',
    };
  }
  if (description.length > MAX_FEEDBACK_DESCRIPTION_LENGTH) {
    return {
      valid: false,
      error: `Açıklaman en fazla ${MAX_FEEDBACK_DESCRIPTION_LENGTH} karakter olabilir.`,
    };
  }
  return { valid: true };
}

export function buildSupportMailtoPayload(input: {
  topic: FeedbackTopicId;
  contactEmail: string;
  description: string;
}): { ok: boolean; error?: string; draft?: SupportMailtoDraft } {
  const check = validateFeedbackInput(input);
  if (!check.valid) {
    return { ok: false, error: check.error };
  }

  const topicMeta = FEEDBACK_TOPICS.find((t) => t.id === input.topic) ?? FEEDBACK_TOPICS[0];
  const contactEmail = sanitizeDisplayUnicode(input.contactEmail)
    .trim()
    .slice(0, MAX_FEEDBACK_EMAIL_LENGTH);
  const description = sanitizeDisplayUnicode(input.description)
    .trim()
    .slice(0, MAX_FEEDBACK_DESCRIPTION_LENGTH);

  const subject = `[Karşılaş] ${topicMeta.label}`.slice(0, 120);
  const buildBody = (descText: string) =>
    [
      `Konu: ${topicMeta.label}`,
      `İletişim E-postası: ${contactEmail}`,
      '',
      'Açıklama:',
      descText,
    ].join('\n');

  let boundedDescription = description;
  let body = buildBody(boundedDescription);
  let mailtoUrl = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  // Ensure the encoded mailto: URI remains safely bounded on mobile OSes and WebViews
  while (mailtoUrl.length > MAX_SUPPORT_MAILTO_URL_LENGTH && boundedDescription.length > 20) {
    boundedDescription = boundedDescription.slice(0, Math.max(20, boundedDescription.length - 40)).trimEnd();
    body = buildBody(`${boundedDescription}…`);
    mailtoUrl = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  const copyText = [`Alıcı: ${SUPPORT_EMAIL}`, `Konu: ${subject}`, '', buildBody(description)].join(
    '\n'
  );

  return {
    ok: true,
    draft: {
      recipient: SUPPORT_EMAIL,
      topic: topicMeta.id,
      topicLabel: topicMeta.label,
      contactEmail,
      description,
      subject,
      body,
      mailtoUrl,
      copyText,
    },
  };
}

export function hasSeenIntro(): boolean {
  try {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem(INTRO_SEEN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markIntroSeen(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(INTRO_SEEN_STORAGE_KEY, '1');
    }
  } catch {
    // ignore
  }
}

export function loadSelectiveVisibilityPref(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(SELECTIVE_VISIBILITY_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveSelectiveVisibilityPref(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(SELECTIVE_VISIBILITY_STORAGE_KEY, enabled ? '1' : '0');
    }
  } catch {
    // ignore
  }
}
