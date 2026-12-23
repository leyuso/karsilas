import { copyTextToClipboard } from './inAppBrowser';

export const ROTATING_STATUS_NOTE_PLACEHOLDERS: readonly string[] = [
  'Bugün sahilde kahve içecek biri?',
  'Akşam yürüyüşü + sohbet',
  'Yeni bir mekan keşfetmeye var mısın?',
  'Kafede çalışıyorum, eşlik etmek ister misin?',
];

/**
 * Derives a compact, URL-safe referral code from a user's ID (no PII).
 */
export function buildShortRefCode(userId?: string | null): string {
  const cleaned = typeof userId === 'string' ? userId.replace(/[^a-zA-Z0-9]/g, '') : '';
  if (cleaned.length >= 8) {
    return cleaned.slice(0, 8).toLowerCase();
  }
  if (cleaned.length > 0) {
    return cleaned.toLowerCase();
  }
  return 'karsilas';
}

export function buildInviteUrl(origin: string, userId?: string | null): string {
  const safeOrigin = origin.replace(/\/+$/, '');
  const ref = buildShortRefCode(userId);
  return `${safeOrigin}/?ref=${encodeURIComponent(ref)}`;
}

export interface InviteShareOutcome {
  method: 'share' | 'copy' | 'cancelled' | 'failed';
  url: string;
}

/**
 * Shares an invite link `${origin}/?ref=${shortRefCode}` using Web Share API
 * with automatic clipboard fallback (no rewards promised).
 */
export async function shareInviteLink(userId?: string | null): Promise<InviteShareOutcome> {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://karsilas.app';
  const url = buildInviteUrl(origin, userId);

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: 'Karşılaş',
        text: 'Aynı anda, aynı ortamda anlık tanış! Sen de Karşılaş’a göz at:',
        url,
      });
      return { method: 'share', url };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { method: 'cancelled', url };
      }
    }
  }

  const copied = await copyTextToClipboard(url);
  return { method: copied ? 'copy' : 'failed', url };
}
