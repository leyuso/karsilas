import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  CreateRadarInstantInput,
  DeleteRadarInstantInput,
  DeleteRadarInstantResult,
  GetRadarInstantsInput,
  InstantTextOverlayOptions,
  MarkRadarInstantViewedResult,
  ProcessedRadarInstantImage,
  RadarInstant,
  RadarInstantActivityData,
  RadarInstantActivityProfile,
  RadarInstantReactionEntry,
  RadarInstantScope,
  RadarInstantServiceResult,
  RadarInstantViewerEntry,
  RawRadarInstantRow,
  ReactToRadarInstantInput,
  ReactToRadarInstantResult,
  UploadRadarInstantPhotoResult,
} from '../types/radarInstant';
import { normalizeProfileGender, parseNumericField } from './radarDiscoveryService';
import {
  isMeetupRequestRejectedErrorText,
  parseMeetupRequestRpcPayload,
  resolveMeetupRequestRejectedMessage,
} from '../utils/meetupRequestProtection';
import { toSupabaseUuid } from '../utils/userId';

export const INSTANT_PHOTOS_BUCKET = 'instant-photos';
export const RADAR_INSTANT_PUBLIC_URL_BASE =
  'https://fcdexgbbrqczhtwgrnat.supabase.co/storage/v1/object/public/instant-photos';

export const MAX_INSTANT_CAPTION_LENGTH = 120;
export const MAX_INSTANT_LOCATION_LABEL_LENGTH = 80;
export const MAX_INSTANT_REACTION_NOTE_LENGTH = 100;

export const INSTANT_IMAGE_MAX_DIMENSION = 1080;
export const INSTANT_IMAGE_TARGET_MAX_BYTES = 220 * 1024; // ~100–220 KB lightweight ceiling
export const INSTANT_IMAGE_MAX_INPUT_BYTES = 20 * 1024 * 1024; // 20 MB input safety limit
export const INSTANT_JPEG_QUALITY_STEPS = [0.72, 0.66, 0.62, 0.58] as const;

export const INSTANT_OVERLAY_MIN_Y_PERCENT = 0.15;
export const INSTANT_OVERLAY_MAX_Y_PERCENT = 0.85;
export const INSTANT_OVERLAY_FONT_WIDTH_RATIO = 0.048;

export const SAFE_INSTANT_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;
const IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]+/g;

// Matches raw coordinate pairs such as "41.0082, 28.9784", "-33.8688 / 151.2093",
// "lat: 36.81 lng: 34.64", or DMS notation like "41°00'N".
const RAW_COORDINATE_PAIR_RE =
  /(?:^|[\s(,;:/])[-+]?(?:[0-8]?\d\.\d{2,}|90\.0+)\s*[,/;:\s]\s*[-+]?(?:1[0-7]\d\.\d{2,}|0?\d?\d\.\d{2,}|180\.0+)(?:$|[\s),;:])/;
const LABELED_COORDINATE_RE = /\b(?:lat|latitude|enlem|lng|lon|longitude|boylam)\s*[:=]\s*[-+]?\d+(?:\.\d+)?/i;
const DMS_COORDINATE_RE = /\d{1,3}\s*°\s*\d{1,2}\s*['′]/;

const VALID_SCOPES: ReadonlySet<RadarInstantScope> = new Set<RadarInstantScope>([
  'near_500m',
  'near_5km',
  'turkey',
]);

/** Session-scoped deduplication cache for `mark_radar_instant_viewed` */
const viewedInstantIdsSessionCache = new Set<string>();

export interface RadarInstantRpcClientLike {
  rpc: (
    fn: string,
    params?: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: { message?: string; code?: string; details?: string } | null }>;
  auth?: {
    getUser: () => Promise<{ data: { user: { id: string } | null }; error?: unknown }>;
  };
  storage?: {
    from: (bucket: string) => {
      upload: (
        path: string,
        body: Blob,
        options?: { contentType?: string; cacheControl?: string; upsert?: boolean }
      ) => Promise<{ data: { path?: string } | null; error: { message?: string } | null }>;
      getPublicUrl: (path: string) => { data: { publicUrl: string } };
      remove: (paths: string[]) => Promise<{ data: unknown; error: { message?: string } | null }>;
    };
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeWhitespace(raw: string): string {
  return raw.replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim();
}

export function isValidRadarInstantScope(scope: unknown): scope is RadarInstantScope {
  return typeof scope === 'string' && VALID_SCOPES.has(scope as RadarInstantScope);
}

/**
 * Sanitizes caption text for `create_radar_instant` (trimmed, max 120 chars).
 */
export function sanitizeInstantCaption(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = normalizeWhitespace(raw);
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_INSTANT_CAPTION_LENGTH).trim() || null;
}

/**
 * Detects raw latitude/longitude strings so exact coordinates are never stored in `p_location_label`.
 */
export function containsRawCoordinates(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return (
    RAW_COORDINATE_PAIR_RE.test(trimmed) ||
    LABELED_COORDINATE_RE.test(trimmed) ||
    DMS_COORDINATE_RE.test(trimmed)
  );
}

/**
 * Sanitizes human-readable location labels for `create_radar_instant` (trimmed, max 80 chars).
 * Rejects raw lat/lng coordinates and returns `null` if detected or empty.
 */
export function sanitizeInstantLocationLabel(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = normalizeWhitespace(raw);
  if (!cleaned) return null;
  if (containsRawCoordinates(cleaned)) return null;
  return cleaned.slice(0, MAX_INSTANT_LOCATION_LABEL_LENGTH).trim() || null;
}

/**
 * Sanitizes reaction note text for `react_to_radar_instant` (trimmed, max 100 chars).
 */
export function sanitizeInstantReactionNote(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = normalizeWhitespace(raw);
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_INSTANT_REACTION_NOTE_LENGTH).trim() || null;
}

/**
 * Generates a flat, safe JPEG filename matching `^[a-zA-Z0-9._-]+$` (no subfolders).
 */
export function generateSafeInstantFilename(nowMs = Date.now(), randomHexOverride?: string): string {
  const safeTs = Number.isFinite(nowMs) && nowMs > 0 ? Math.floor(nowMs) : Date.now();
  let hex = (randomHexOverride ?? '').replace(/[^a-fA-F0-9]/g, '').toLowerCase();

  if (!hex) {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    } else {
      hex = `${Math.random().toString(16).slice(2, 10)}${Math.random().toString(16).slice(2, 10)}`.replace(
        /[^a-f0-9]/g,
        '0'
      );
    }
  }

  const filename = `${safeTs}_${hex || '00000000'}.jpg`;
  if (!SAFE_INSTANT_FILENAME_RE.test(filename)) {
    return `${safeTs}_instant.jpg`;
  }
  return filename;
}

/**
 * Strips query strings and hash fragments from a URL string.
 */
export function stripQueryFromUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const queryIdx = trimmed.indexOf('?');
  const hashIdx = trimmed.indexOf('#');
  let cutIdx = trimmed.length;
  if (queryIdx !== -1 && queryIdx < cutIdx) cutIdx = queryIdx;
  if (hashIdx !== -1 && hashIdx < cutIdx) cutIdx = hashIdx;
  return trimmed.slice(0, cutIdx);
}

/**
 * Builds the strict validation RegExp for `instant-photos` public URLs belonging to `userId`:
 * `^https://fcdexgbbrqczhtwgrnat\.supabase\.co/storage/v1/object/public/instant-photos/${userId}/[a-zA-Z0-9._-]+$`
 */
export function buildRadarInstantPublicUrlRegex(userId: string): RegExp | null {
  const cleanUserId = toSupabaseUuid(userId);
  if (!cleanUserId) return null;
  return new RegExp(
    `^https://fcdexgbbrqczhtwgrnat\\.supabase\\.co/storage/v1/object/public/instant-photos/${escapeRegExp(
      cleanUserId
    )}/[a-zA-Z0-9._-]+$`
  );
}

/**
 * Strictly validates that `url` is a clean `instant-photos` public URL for `userId`
 * (no query strings, no base64 `data:` URLs, no path traversal, no subfolders).
 */
export function isValidRadarInstantPublicUrl(url: unknown, userId: string): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase().startsWith('data:') || trimmed.toLowerCase().startsWith('blob:')) {
    return false;
  }
  const regex = buildRadarInstantPublicUrlRegex(userId);
  if (!regex) return false;
  return regex.test(trimmed);
}

/**
 * Strips query strings from a raw public URL and validates it against the strict `instant-photos` pattern.
 */
export function normalizeAndValidateRadarInstantUrl(
  rawUrl: unknown,
  userId: string
): { valid: true; url: string } | { valid: false; url: null } {
  if (typeof rawUrl !== 'string') return { valid: false, url: null };
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.toLowerCase().startsWith('data:') || trimmed.toLowerCase().startsWith('blob:')) {
    return { valid: false, url: null };
  }
  const cleanUrl = stripQueryFromUrl(trimmed);
  if (!isValidRadarInstantPublicUrl(cleanUrl, userId)) {
    return { valid: false, url: null };
  }
  return { valid: true, url: cleanUrl };
}

/**
 * Extracts the flat `${userId}/${safeFilename}` storage object path from a validated public URL
 * or raw flat storage path for best-effort cleanup on deletion.
 */
export function extractInstantStoragePath(
  imageUrlOrPath: string | null | undefined,
  userId?: string | null
): string | null {
  if (typeof imageUrlOrPath !== 'string') return null;
  const trimmed = stripQueryFromUrl(imageUrlOrPath);
  if (!trimmed) return null;

  const prefix = `${RADAR_INSTANT_PUBLIC_URL_BASE}/`;
  let relative = trimmed;
  if (trimmed.startsWith(prefix)) {
    relative = trimmed.slice(prefix.length);
  } else if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('data:')) {
    return null;
  }

  const segments = relative.split('/');
  if (segments.length !== 2) return null;
  const [ownerSegment, filenameSegment] = segments;
  const validOwner = toSupabaseUuid(ownerSegment);
  if (!validOwner) return null;
  if (userId) {
    const expectedOwner = toSupabaseUuid(userId);
    if (!expectedOwner || expectedOwner !== validOwner) return null;
  }
  if (!SAFE_INSTANT_FILENAME_RE.test(filenameSegment)) return null;
  if (filenameSegment === '.' || filenameSegment === '..' || filenameSegment.includes('..')) {
    return null;
  }
  return `${validOwner}/${filenameSegment}`;
}

/**
 * Pure aspect-ratio preserving dimension limiter (max 1080px longest side).
 */
export function computeInstantConstrainedDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxDimension = INSTANT_IMAGE_MAX_DIMENSION
): { width: number; height: number } {
  const safeW = Number.isFinite(sourceWidth) && sourceWidth > 0 ? sourceWidth : maxDimension;
  const safeH = Number.isFinite(sourceHeight) && sourceHeight > 0 ? sourceHeight : maxDimension;
  const longest = Math.max(safeW, safeH);
  if (longest <= maxDimension) {
    return { width: Math.max(1, Math.round(safeW)), height: Math.max(1, Math.round(safeH)) };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

/**
 * Validates input image file metadata before `<canvas>` processing.
 */
export function validateRadarInstantImageFile(file: {
  type?: string;
  name?: string;
  size: number;
}): { valid: boolean; error?: string } {
  const mime = (file.type ?? '').trim().toLowerCase();
  const name = (file.name ?? '').trim();

  const isImageMime = mime.startsWith('image/');
  const hasImageExtension = IMAGE_EXTENSION_RE.test(name);

  if (!isImageMime && !(mime === '' && hasImageExtension)) {
    return {
      valid: false,
      error: 'Yalnızca fotoğraf dosyaları yüklenebilir.',
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      error: 'Seçilen fotoğraf boş veya okunamadı.',
    };
  }

  if (file.size > INSTANT_IMAGE_MAX_INPUT_BYTES) {
    return {
      valid: false,
      error: 'Fotoğraf boyutu en fazla 20 MB olabilir.',
    };
  }

  return { valid: true };
}

/**
 * Normalizes all Supabase RPC / Storage / Network errors for Radar Instants into clear Turkish copy.
 */
export function normalizeRadarInstantRpcError(
  error: unknown,
  fallback = 'İşlem şu an tamamlanamadı. Lütfen tekrar dene.'
): string {
  const rawMessage =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object'
        ? [
            'message' in error ? String((error as { message?: unknown }).message ?? '') : '',
            'details' in error ? String((error as { details?: unknown }).details ?? '') : '',
            'code' in error ? String((error as { code?: unknown }).code ?? '') : '',
          ]
            .filter(Boolean)
            .join(' ')
        : '';

  const msg = rawMessage.trim();
  if (!msg) return fallback;

  const lower = msg.toLocaleLowerCase('tr-TR');

  // 5 / 24h quota limit
  if (
    lower.includes('instant_quota') ||
    lower.includes('quota') ||
    lower.includes('24 hour') ||
    lower.includes('24h') ||
    lower.includes('5 instant') ||
    lower.includes('daily limit') ||
    lower.includes('daily_limit') ||
    lower.includes('limit_reached') ||
    lower.includes('max_instants') ||
    (lower.includes('24 saat') && lower.includes('limit'))
  ) {
    return '24 saat içinde en fazla 5 anlık paylaşabilirsin. Süre dolunca tekrar deneyebilirsin.';
  }

  // 3-second cooldown / rate limit
  if (
    lower.includes('cooldown') ||
    lower.includes('3 second') ||
    lower.includes('3s') ||
    lower.includes('too fast') ||
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('too many') ||
    lower.includes('429')
  ) {
    return 'Çok hızlı işlem yaptın. Lütfen birkaç saniye bekleyip tekrar dene.';
  }

  // Expired or deleted instant
  if (
    lower.includes('expired') ||
    lower.includes('instant_not_found') ||
    lower.includes('not found') ||
    lower.includes('no longer active') ||
    lower.includes('süresi dol') ||
    lower.includes('suresi dol')
  ) {
    return 'Bu anlığın süresi dolmuş veya kaldırılmış.';
  }

  // Missing location for nearby scopes
  if (
    lower.includes('location_required') ||
    lower.includes('location required') ||
    lower.includes('missing location') ||
    lower.includes('coordinates required') ||
    lower.includes('invalid coordinates') ||
    lower.includes('p_lat') ||
    lower.includes('p_lng') ||
    lower.includes('konum gerekli') ||
    lower.includes('konum eksik')
  ) {
    return 'Yakın çevre anlıkları için konum bilgin gerekli.';
  }

  // Incomplete profile / onboarding not finished
  if (
    lower.includes('incomplete_profile') ||
    lower.includes('incomplete profile') ||
    lower.includes('onboarding') ||
    lower.includes('profile_incomplete') ||
    lower.includes('profilini tamamla') ||
    lower.includes('profil eksik')
  ) {
    return 'Anlık paylaşmadan önce profil bilgilerini tamamlamalısın.';
  }

  // Invalid image URL / bucket restriction
  if (
    lower.includes('invalid_image_url') ||
    lower.includes('invalid image url') ||
    lower.includes('base64') ||
    lower.includes('instant-photos')
  ) {
    return 'Geçersiz fotoğraf bağlantısı. Lütfen fotoğrafı yeniden seçip dene.';
  }

  // Muted / rejected meetup requests (must run before generic blocked check)
  if (isMeetupRequestRejectedErrorText(msg)) {
    return resolveMeetupRequestRejectedMessage(msg);
  }

  // Frozen / blocked / self reaction
  if (lower.includes('frozen') || lower.includes('dondur')) {
    return 'Hesabın şu an dondurulmuş durumda.';
  }
  if (lower.includes('cannot react to own') || lower.includes('own_instant') || lower.includes('kendi anlığ')) {
    return 'Kendi anlığına tepki veremezsin.';
  }
  if (lower.includes('blocked') || lower.includes('engell')) {
    return 'Bu kullanıcı ile etkileşim kurulamaz.';
  }

  // Auth / permission errors
  if (
    lower.includes('not authenticated') ||
    lower.includes('unauthorized') ||
    lower.includes('jwt') ||
    lower.includes('auth') ||
    lower.includes('401')
  ) {
    return 'Oturumun doğrulanamadı. Lütfen yeniden giriş yap.';
  }
  if (
    lower.includes('permission denied') ||
    lower.includes('row-level security') ||
    lower.includes('rls') ||
    lower.includes('forbidden') ||
    lower.includes('403')
  ) {
    return 'Bu işlem için yetkin bulunmuyor.';
  }

  // Network / timeout errors
  if (
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('abort') ||
    lower.includes('offline')
  ) {
    return 'İnternet bağlantını kontrol edip tekrar dene.';
  }

  // Preserve clear Turkish backend messages when already localized
  if (/[çğıöşüÇĞİÖŞÜ]/.test(msg) && !lower.includes('pgrst') && !lower.includes('postgres')) {
    return msg;
  }

  return fallback;
}

/**
 * Maps a raw `get_radar_instants` RPC row into a clean `RadarInstant` object.
 */
export function mapRawRadarInstantRow(
  row: RawRadarInstantRow,
  currentUserId?: string | null
): RadarInstant | null {
  if (!row || typeof row !== 'object') return null;
  const id = String(row.id ?? row.instant_id ?? '').trim();
  const userId = String(row.user_id ?? row.author_id ?? '').trim();
  const imageUrl = typeof row.image_url === 'string' ? stripQueryFromUrl(row.image_url) : '';
  if (!id || !userId || !imageUrl || imageUrl.toLowerCase().startsWith('data:')) {
    return null;
  }

  const scope: RadarInstantScope = isValidRadarInstantScope(row.scope) ? row.scope : 'turkey';
  const viewCountRaw = parseNumericField(row.view_count ?? row.views_count);
  const reactionCountRaw = parseNumericField(row.reaction_count);
  const distanceMetersRaw = parseNumericField(row.distance_meters);
  const ageRaw = parseNumericField(row.author_age ?? row.age);

  const normalizedCurrentUid = currentUserId ? toSupabaseUuid(currentUserId) : null;
  const normalizedOwnerUid = toSupabaseUuid(userId);
  const isMine =
    typeof row.is_mine === 'boolean'
      ? row.is_mine
      : typeof row.is_own === 'boolean'
        ? row.is_own
        : Boolean(normalizedCurrentUid && normalizedOwnerUid && normalizedCurrentUid === normalizedOwnerUid);

  const authorName =
    (row.author_name ?? '').trim() ||
    (row.display_name ?? '').trim() ||
    (row.full_name ?? '').trim() ||
    (row.nickname ?? '').trim() ||
    'Kullanıcı';

  return {
    id,
    userId,
    imageUrl,
    caption: sanitizeInstantCaption(row.caption),
    scope,
    locationLabel: sanitizeInstantLocationLabel(row.location_label),
    isLiveCapture: Boolean(row.is_live_capture),
    createdAt: typeof row.created_at === 'string' && row.created_at.trim() ? row.created_at : new Date().toISOString(),
    expiresAt: typeof row.expires_at === 'string' && row.expires_at.trim() ? row.expires_at : new Date().toISOString(),
    viewCount: viewCountRaw !== null && viewCountRaw >= 0 ? Math.floor(viewCountRaw) : 0,
    reactionCount: reactionCountRaw !== null && reactionCountRaw >= 0 ? Math.floor(reactionCountRaw) : 0,
    hasViewed: Boolean(row.has_viewed ?? row.is_viewed ?? row.viewed_by_me),
    hasReacted: Boolean(row.has_reacted ?? row.reacted_by_me),
    isMine,
    distanceMeters: distanceMetersRaw !== null && distanceMetersRaw >= 0 ? distanceMetersRaw : null,
    authorName,
    authorAge: ageRaw !== null && ageRaw >= 18 && ageRaw < 120 ? Math.round(ageRaw) : undefined,
    authorGender: normalizeProfileGender(row.author_gender ?? row.gender),
    authorAvatarUrl:
      typeof (row.author_avatar_url ?? row.avatar_url) === 'string' &&
      String(row.author_avatar_url ?? row.avatar_url).trim()
        ? String(row.author_avatar_url ?? row.avatar_url).trim()
        : null,
    authorAvatarId:
      typeof (row.author_avatar_id ?? row.avatar_id) === 'string' &&
      String(row.author_avatar_id ?? row.avatar_id).trim()
        ? String(row.author_avatar_id ?? row.avatar_id).trim()
        : null,
    authorProfession:
      (row.author_profession ?? row.profession ?? '').trim() || undefined,
    city: (row.city ?? '').trim() || null,
    district: (row.district ?? '').trim() || null,
    neighborhood: (row.neighborhood ?? '').trim() || null,
  };
}

/**
 * Clamps vertical text-overlay ratio to safe viewport bounds so burned-in text never collides
 * with the top author/progress bar or bottom reaction bar inside the Instant Viewer.
 */
export function clampInstantOverlayYPercent(rawY: number): number {
  if (!Number.isFinite(rawY)) return 0.5;
  return Math.max(INSTANT_OVERLAY_MIN_Y_PERCENT, Math.min(INSTANT_OVERLAY_MAX_Y_PERCENT, rawY));
}

/**
 * Pure text line-wrapping helper for overlay text (respects explicit newlines and max chars/line).
 */
export function wrapInstantOverlayText(rawText: string, maxCharsPerLine = 24): string[] {
  const cleaned = rawText
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]+/g, '')
    .trim()
    .slice(0, MAX_INSTANT_CAPTION_LENGTH);

  if (!cleaned) return [];

  const safeLimit = Math.max(8, Math.floor(maxCharsPerLine));
  const paragraphs = cleaned.split('\n');
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = '';
    for (const word of words) {
      if (!current) {
        if (word.length <= safeLimit) {
          current = word;
        } else {
          // Break exceptionally long unbroken words cleanly
          for (let i = 0; i < word.length; i += safeLimit) {
            const chunk = word.slice(i, i + safeLimit);
            if (i + safeLimit < word.length) {
              lines.push(chunk);
            } else {
              current = chunk;
            }
          }
        }
      } else if (`${current} ${word}`.length <= safeLimit) {
        current = `${current} ${word}`;
      } else {
        lines.push(current);
        if (word.length <= safeLimit) {
          current = word;
        } else {
          current = '';
          for (let i = 0; i < word.length; i += safeLimit) {
            const chunk = word.slice(i, i + safeLimit);
            if (i + safeLimit < word.length) {
              lines.push(chunk);
            } else {
              current = chunk;
            }
          }
        }
      }
    }
    if (current) lines.push(current);
  }

  return lines.slice(0, 6);
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapCanvasLinesByWidth(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  maxWidthPx: number
): string[] {
  const cleaned = rawText
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]+/g, '')
    .trim()
    .slice(0, MAX_INSTANT_CAPTION_LENGTH);

  if (!cleaned) return [];

  const paragraphs = cleaned.split('\n');
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidthPx) {
        current = candidate;
      } else if (current) {
        lines.push(current);
        current = word;
      } else {
        // Word wider than maxWidthPx -> slice by chars
        let piece = '';
        for (const ch of word) {
          if (ctx.measureText(piece + ch).width <= maxWidthPx || !piece) {
            piece += ch;
          } else {
            lines.push(piece);
            piece = ch;
          }
        }
        current = piece;
      }
    }
    if (current) lines.push(current);
  }

  return lines.slice(0, 6);
}

/**
 * Burns Instagram-story-style overlay text directly onto the `<canvas>` before JPEG upload
 * so it looks identical on iOS, Android, and Web without duplicating bottom captions.
 */
export function drawInstantTextOverlayOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  overlay: InstantTextOverlayOptions
): void {
  const trimmed = overlay.text.trim();
  if (!trimmed) return;

  // Scale font size strictly proportionally to canvas.width so preview & uploaded JPEG match 1:1
  const fontSize = Math.round(Math.max(16, width * INSTANT_OVERLAY_FONT_WIDTH_RATIO));
  const lineHeight = Math.round(fontSize * 1.3);
  const maxTextWidth = Math.round(width * 0.82);

  ctx.save();
  ctx.font = `700 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lines = wrapCanvasLinesByWidth(ctx, trimmed, maxTextWidth);
  if (lines.length === 0) {
    ctx.restore();
    return;
  }

  const totalTextHeight = lines.length * lineHeight;
  const maxMeasuredLineWidth = Math.max(...lines.map((line) => ctx.measureText(line).width));
  const clampedY = clampInstantOverlayYPercent(overlay.yPercent);
  const centerX = width / 2;
  const centerY = Math.round(height * clampedY);
  const firstLineY = centerY - totalTextHeight / 2 + lineHeight / 2;

  if (overlay.style === 'dark_pill' || overlay.style === 'neon_emerald') {
    const padX = Math.round(fontSize * 0.72);
    const padY = Math.round(fontSize * 0.44);
    const boxW = Math.min(width * 0.9, maxMeasuredLineWidth + padX * 2);
    const boxH = totalTextHeight + padY * 2;
    const boxX = centerX - boxW / 2;
    const boxY = centerY - boxH / 2;
    const radius = Math.round(fontSize * 0.62);

    if (overlay.style === 'dark_pill') {
      // Koyu: dark translucent rounded pill with crisp pure white text
      ctx.fillStyle = 'rgba(15, 17, 21, 0.78)';
      drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, radius);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.lineWidth = Math.max(1.5, Math.round(fontSize * 0.045));
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      lines.forEach((line, idx) => {
        ctx.fillText(line, centerX, firstLineY + idx * lineHeight);
      });
    } else {
      // Neon: vibrant emerald-teal pill with crisp #0F1115 dark text
      ctx.shadowColor = 'rgba(16, 185, 129, 0.42)';
      ctx.shadowBlur = Math.round(fontSize * 0.45);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.92)';
      drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, radius);
      ctx.fill();

      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#0F1115';
      lines.forEach((line, idx) => {
        ctx.fillText(line, centerX, firstLineY + idx * lineHeight);
      });
    }
  } else {
    // Temiz: crisp white bold text with clean dark drop shadow
    ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
    ctx.shadowBlur = Math.round(fontSize * 0.32);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(2, Math.round(fontSize * 0.07));
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1.5, Math.round(fontSize * 0.08));
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.fillStyle = '#FFFFFF';

    lines.forEach((line, idx) => {
      const y = firstLineY + idx * lineHeight;
      ctx.strokeText(line, centerX, y);
      ctx.fillText(line, centerX, y);
    });
  }

  ctx.restore();
}

/**
 * Resizes an image on an offscreen HTML5 `<canvas>` to max 1080px longest side (never upscaling),
 * optionally burns in on-photo story text, and compresses strongly as JPEG (`0.72` -> `0.58`,
 * targeting <= 220 KB) while stripping all EXIF GPS metadata.
 * Compatible with iOS Safari PWA and Android Chrome.
 */
export async function processRadarInstantImage(
  file: File | Blob,
  options?: {
    textOverlay?: InstantTextOverlayOptions | null;
  }
): Promise<ProcessedRadarInstantImage> {
  const fileMeta = {
    type: file.type,
    name: 'name' in file && typeof file.name === 'string' ? file.name : 'instant.jpg',
    size: file.size,
  };
  const validation = validateRadarInstantImageFile(fileMeta);
  if (!validation.valid) {
    throw new Error(validation.error ?? 'Geçersiz fotoğraf dosyası.');
  }

  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    throw new Error('Fotoğraf işleme bu ortamda desteklenmiyor.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Fotoğraf okunamadı. Lütfen başka bir görsel dene.'));
      el.src = objectUrl;
    });

    const naturalW = img.naturalWidth || img.width || INSTANT_IMAGE_MAX_DIMENSION;
    const naturalH = img.naturalHeight || img.height || INSTANT_IMAGE_MAX_DIMENSION;
    const { width, height } = computeInstantConstrainedDimensions(
      naturalW,
      naturalH,
      INSTANT_IMAGE_MAX_DIMENSION
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Fotoğraf sıkıştırma başlatılamadı.');
    }

    // Re-encoding on canvas strips all EXIF metadata (including GPS coordinates)
    ctx.fillStyle = '#0F1115';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    if (options?.textOverlay && options.textOverlay.text.trim()) {
      drawInstantTextOverlayOnCanvas(ctx, width, height, options.textOverlay);
    }

    const encodeAtQuality = (quality: number): Promise<Blob> =>
      new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (result) => {
            if (result) resolve(result);
            else reject(new Error('Fotoğraf JPEG formatına dönüştürülemedi.'));
          },
          'image/jpeg',
          quality
        );
      });

    let selectedBlob: Blob | null = null;
    let qualityUsed: number = INSTANT_JPEG_QUALITY_STEPS[0];

    for (const quality of INSTANT_JPEG_QUALITY_STEPS) {
      const candidate = await encodeAtQuality(quality);
      selectedBlob = candidate;
      qualityUsed = quality;
      if (candidate.size <= INSTANT_IMAGE_TARGET_MAX_BYTES) {
        break;
      }
    }

    if (!selectedBlob) {
      throw new Error('Fotoğraf sıkıştırılamadı.');
    }

    return {
      blob: selectedBlob,
      width,
      height,
      sizeBytes: selectedBlob.size,
      qualityUsed,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function resolveAuthenticatedUserId(
  explicitUserId: string | null | undefined,
  client: RadarInstantRpcClientLike
): Promise<string | null> {
  if (explicitUserId) {
    const validExplicit = toSupabaseUuid(explicitUserId);
    if (validExplicit) return validExplicit;
  }
  if (client.auth?.getUser) {
    try {
      const { data } = await client.auth.getUser();
      const uid = data?.user?.id;
      if (uid) {
        return toSupabaseUuid(uid);
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Processes (canvas resize <= 1080px, JPEG ~300–500 KB, EXIF-stripped) and uploads
 * an instant photo to Supabase Storage bucket `instant-photos` at `${userId}/${safeFilename}`.
 */
export async function uploadRadarInstantPhoto(
  file: File | Blob,
  options?: {
    userId?: string | null;
    textOverlay?: InstantTextOverlayOptions | null;
    skipProcessing?: boolean;
    client?: RadarInstantRpcClientLike;
    filenameOverride?: string;
  }
): Promise<UploadRadarInstantPhotoResult> {
  const client = options?.client ?? (supabase as unknown as RadarInstantRpcClientLike);
  if (!options?.client && !isSupabaseConfigured) {
    return { ok: false, error: 'Sunucu bağlantısı yapılandırılmamış.' };
  }

  const userId = await resolveAuthenticatedUserId(options?.userId, client);
  if (!userId) {
    return { ok: false, error: 'Oturumun doğrulanamadı. Lütfen yeniden giriş yap.' };
  }

  let uploadBlob: Blob;
  let width: number | undefined;
  let height: number | undefined;

  try {
    if (options?.skipProcessing) {
      if (!Number.isFinite(file.size) || file.size <= 0) {
        return { ok: false, error: 'Seçilen fotoğraf boş veya okunamadı.' };
      }
      uploadBlob = file;
    } else {
      const processed = await processRadarInstantImage(file, {
        textOverlay: options?.textOverlay ?? null,
      });
      uploadBlob = processed.blob;
      width = processed.width;
      height = processed.height;
    }
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Fotoğraf işlenemedi. Lütfen tekrar dene.',
    };
  }

  const safeFilename =
    options?.filenameOverride && SAFE_INSTANT_FILENAME_RE.test(options.filenameOverride)
      ? options.filenameOverride
      : generateSafeInstantFilename();
  const storagePath = `${userId}/${safeFilename}`;

  if (!client.storage) {
    return { ok: false, error: 'Fotoğraf depolama servisi kullanılamıyor.' };
  }

  try {
    const bucket = client.storage.from(INSTANT_PHOTOS_BUCKET);
    const { error: uploadError } = await bucket.upload(storagePath, uploadBlob, {
      contentType: 'image/jpeg',
      cacheControl: '3600',
      upsert: false,
    });

    if (uploadError) {
      return {
        ok: false,
        error: normalizeRadarInstantRpcError(
          uploadError,
          'Fotoğraf yüklenemedi. Lütfen bağlantını kontrol edip tekrar dene.'
        ),
      };
    }

    const { data: publicUrlData } = bucket.getPublicUrl(storagePath);
    const validated = normalizeAndValidateRadarInstantUrl(publicUrlData?.publicUrl, userId);
    if (!validated.valid) {
      return {
        ok: false,
        error: 'Fotoğraf bağlantısı doğrulanamadı. Lütfen tekrar dene.',
      };
    }

    return {
      ok: true,
      publicUrl: validated.url,
      storagePath,
      width,
      height,
      sizeBytes: uploadBlob.size,
    };
  } catch (err) {
    return {
      ok: false,
      error: normalizeRadarInstantRpcError(
        err,
        'Fotoğraf yüklenemedi. Lütfen bağlantını kontrol edip tekrar dene.'
      ),
    };
  }
}

/**
 * RPC 1: `create_radar_instant`
 * Strictly validates the `instant-photos` public URL (never allows base64 `data:` URLs),
 * sanitizes caption (<= 120 chars) and location label (<= 80 chars, never raw lat/lng).
 */
export async function createRadarInstant(
  input: CreateRadarInstantInput,
  client: RadarInstantRpcClientLike = supabase as unknown as RadarInstantRpcClientLike
): Promise<RadarInstantServiceResult<RadarInstant | Record<string, unknown>>> {
  if (client === (supabase as unknown as RadarInstantRpcClientLike) && !isSupabaseConfigured) {
    return { ok: false, error: 'Sunucu bağlantısı yapılandırılmamış.' };
  }

  if (!isValidRadarInstantScope(input.scope)) {
    return { ok: false, error: 'Geçersiz radar kapsamı seçildi.' };
  }

  const userId = await resolveAuthenticatedUserId(input.userId, client);
  if (!userId) {
    return { ok: false, error: 'Oturumun doğrulanamadı. Lütfen yeniden giriş yap.' };
  }

  const validatedUrl = normalizeAndValidateRadarInstantUrl(input.imageUrl, userId);
  if (!validatedUrl.valid) {
    return {
      ok: false,
      error: 'Geçersiz fotoğraf bağlantısı. Lütfen fotoğrafı yeniden yükle.',
    };
  }

  const hasValidCoords =
    typeof input.lat === 'number' &&
    Number.isFinite(input.lat) &&
    input.lat >= -90 &&
    input.lat <= 90 &&
    typeof input.lng === 'number' &&
    Number.isFinite(input.lng) &&
    input.lng >= -180 &&
    input.lng <= 180;

  if ((input.scope === 'near_500m' || input.scope === 'near_5km') && !hasValidCoords) {
    return {
      ok: false,
      error: 'Yakın çevre anlıkları için konum bilgin gerekli.',
    };
  }

  const rawLabel = typeof input.locationLabel === 'string' ? input.locationLabel.trim() : '';
  if (rawLabel && containsRawCoordinates(rawLabel)) {
    return {
      ok: false,
      error: 'Konum etiketinde ham koordinat paylaşılamaz.',
    };
  }

  const pCaption = sanitizeInstantCaption(input.caption);
  const pLocationLabel = sanitizeInstantLocationLabel(input.locationLabel);

  try {
    const { data, error } = await client.rpc('create_radar_instant', {
      p_image_url: validatedUrl.url,
      p_caption: pCaption,
      p_scope: input.scope,
      p_lat: hasValidCoords ? input.lat : null,
      p_lng: hasValidCoords ? input.lng : null,
      p_location_label: pLocationLabel,
      p_is_live_capture: Boolean(input.isLiveCapture),
    });

    if (error) {
      return {
        ok: false,
        error: normalizeRadarInstantRpcError(
          error,
          'Anlık paylaşılamadı. Lütfen tekrar dene.'
        ),
        errorCode: error.code,
      };
    }

    const row = Array.isArray(data) ? data[0] : data;
    const mapped =
      row && typeof row === 'object'
        ? mapRawRadarInstantRow(row as RawRadarInstantRow, userId)
        : null;

    return {
      ok: true,
      data: mapped ?? (row && typeof row === 'object' ? (row as Record<string, unknown>) : { id: String(row ?? '') }),
    };
  } catch (err) {
    return {
      ok: false,
      error: normalizeRadarInstantRpcError(err, 'Anlık paylaşılamadı. Lütfen tekrar dene.'),
    };
  }
}

/**
 * RPC 2: `get_radar_instants`
 */
export async function getRadarInstants(
  input: GetRadarInstantsInput,
  client: RadarInstantRpcClientLike = supabase as unknown as RadarInstantRpcClientLike
): Promise<RadarInstantServiceResult<RadarInstant[]>> {
  if (client === (supabase as unknown as RadarInstantRpcClientLike) && !isSupabaseConfigured) {
    return { ok: false, error: 'Sunucu bağlantısı yapılandırılmamış.' };
  }

  if (!isValidRadarInstantScope(input.scope)) {
    return { ok: false, error: 'Geçersiz radar kapsamı seçildi.' };
  }

  const hasValidCoords =
    typeof input.lat === 'number' &&
    Number.isFinite(input.lat) &&
    input.lat >= -90 &&
    input.lat <= 90 &&
    typeof input.lng === 'number' &&
    Number.isFinite(input.lng) &&
    input.lng >= -180 &&
    input.lng <= 180;

  if ((input.scope === 'near_500m' || input.scope === 'near_5km') && !hasValidCoords) {
    return {
      ok: false,
      error: 'Yakın çevre anlıkları için konum bilgin gerekli.',
    };
  }

  try {
    const { data, error } = await client.rpc('get_radar_instants', {
      p_scope: input.scope,
      p_lat: hasValidCoords ? input.lat : null,
      p_lng: hasValidCoords ? input.lng : null,
    });

    if (error) {
      return {
        ok: false,
        error: normalizeRadarInstantRpcError(
          error,
          'Anlıklar şu an yüklenemedi. Lütfen tekrar dene.'
        ),
        errorCode: error.code,
      };
    }

    let rawRows: RawRadarInstantRow[] = [];
    if (Array.isArray(data)) {
      rawRows = data as RawRadarInstantRow[];
    } else if (typeof data === 'string' && data.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed)) rawRows = parsed as RawRadarInstantRow[];
      } catch {
        rawRows = [];
      }
    }

    const mapped = rawRows
      .map((row) => mapRawRadarInstantRow(row, input.currentUserId))
      .filter((item): item is RadarInstant => item !== null);

    return { ok: true, data: mapped };
  } catch (err) {
    return {
      ok: false,
      error: normalizeRadarInstantRpcError(
        err,
        'Anlıklar şu an yüklenemedi. Lütfen tekrar dene.'
      ),
    };
  }
}

/**
 * Clears the in-memory viewed-instants session cache (useful on sign-out and unit tests).
 */
export function resetViewedRadarInstantsSessionCache(): void {
  viewedInstantIdsSessionCache.clear();
}

export function hasMarkedRadarInstantViewedInSession(instantId: string): boolean {
  return viewedInstantIdsSessionCache.has(instantId.trim());
}

/**
 * RPC 3: `mark_radar_instant_viewed`
 * Deduplicates per session using an in-memory `Set<string>` so repeated opens of the
 * same instant never fire redundant RPC writes.
 */
export async function markRadarInstantViewed(
  instantId: string,
  client: RadarInstantRpcClientLike = supabase as unknown as RadarInstantRpcClientLike
): Promise<RadarInstantServiceResult<MarkRadarInstantViewedResult>> {
  const cleanId = (instantId ?? '').trim();
  if (!cleanId) {
    return { ok: false, error: 'Geçersiz anlık kimliği.' };
  }

  if (viewedInstantIdsSessionCache.has(cleanId)) {
    return { ok: true, data: { instantId: cleanId, deduplicated: true } };
  }

  if (client === (supabase as unknown as RadarInstantRpcClientLike) && !isSupabaseConfigured) {
    return { ok: false, error: 'Sunucu bağlantısı yapılandırılmamış.' };
  }

  // Reserve immediately to block concurrent duplicate calls for the same instant
  viewedInstantIdsSessionCache.add(cleanId);

  try {
    const { error } = await client.rpc('mark_radar_instant_viewed', {
      p_instant_id: cleanId,
    });

    if (error) {
      viewedInstantIdsSessionCache.delete(cleanId);
      return {
        ok: false,
        error: normalizeRadarInstantRpcError(error, 'Görüntüleme kaydedilemedi.'),
        errorCode: error.code,
      };
    }

    return { ok: true, data: { instantId: cleanId, deduplicated: false } };
  } catch (err) {
    viewedInstantIdsSessionCache.delete(cleanId);
    return {
      ok: false,
      error: normalizeRadarInstantRpcError(err, 'Görüntüleme kaydedilemedi.'),
    };
  }
}

/**
 * RPC 4: `react_to_radar_instant`
 * NOTE: This RPC already invokes `send_meetup_request` and triggers `notification_queue` push
 * notifications server-side. NEVER call `/api/send-push` from here.
 */
export async function reactToRadarInstant(
  input: ReactToRadarInstantInput,
  client: RadarInstantRpcClientLike = supabase as unknown as RadarInstantRpcClientLike
): Promise<RadarInstantServiceResult<ReactToRadarInstantResult>> {
  const cleanId = (input.instantId ?? '').trim();
  if (!cleanId) {
    return { ok: false, error: 'Geçersiz anlık kimliği.' };
  }

  if (client === (supabase as unknown as RadarInstantRpcClientLike) && !isSupabaseConfigured) {
    return { ok: false, error: 'Sunucu bağlantısı yapılandırılmamış.' };
  }

  const pNote = sanitizeInstantReactionNote(input.note);

  try {
    const { data, error } = await client.rpc('react_to_radar_instant', {
      p_instant_id: cleanId,
      p_note: pNote,
    });

    if (error) {
      return {
        ok: false,
        error: normalizeRadarInstantRpcError(
          error,
          'Anlığa tepki gönderilemedi. Lütfen tekrar dene.'
        ),
        errorCode: error.code,
      };
    }

    const parsed = parseMeetupRequestRpcPayload(data);
    if (parsed.isRejected) {
      return {
        ok: false,
        error: resolveMeetupRequestRejectedMessage(parsed.message),
      };
    }
    if (parsed.isLimitReached) {
      return {
        ok: false,
        error:
          parsed.message ||
          'Günlük tanışma isteği limitine ulaştın. Yarın tekrar deneyebilirsin.',
      };
    }
    if (parsed.isFailure) {
      return {
        ok: false,
        error: parsed.message || 'Anlığa tepki gönderilemedi. Lütfen tekrar dene.',
      };
    }

    return {
      ok: true,
      data: {
        instantId: cleanId,
        matched: parsed.matched,
        matchId: parsed.matchId ?? null,
        raw: data,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: normalizeRadarInstantRpcError(
        err,
        'Anlığa tepki gönderilemedi. Lütfen tekrar dene.'
      ),
    };
  }
}

/**
 * RPC 5: `delete_radar_instant`
 * After RPC succeeds, performs best-effort cleanup of the file in `instant-photos` bucket
 * without ever failing the deletion flow on storage error.
 */
export async function deleteRadarInstant(
  input: DeleteRadarInstantInput,
  client: RadarInstantRpcClientLike = supabase as unknown as RadarInstantRpcClientLike
): Promise<RadarInstantServiceResult<DeleteRadarInstantResult>> {
  const cleanId = (input.instantId ?? '').trim();
  if (!cleanId) {
    return { ok: false, error: 'Geçersiz anlık kimliği.' };
  }

  if (client === (supabase as unknown as RadarInstantRpcClientLike) && !isSupabaseConfigured) {
    return { ok: false, error: 'Sunucu bağlantısı yapılandırılmamış.' };
  }

  try {
    const { data, error } = await client.rpc('delete_radar_instant', {
      p_instant_id: cleanId,
    });

    if (error) {
      return {
        ok: false,
        error: normalizeRadarInstantRpcError(
          error,
          'Anlık silinemedi. Lütfen tekrar dene.'
        ),
        errorCode: error.code,
      };
    }

    viewedInstantIdsSessionCache.delete(cleanId);

    const row = Array.isArray(data) ? data[0] : data;
    const rpcReturnedImageUrl =
      row && typeof row === 'object' && 'image_url' in row
        ? String((row as { image_url?: unknown }).image_url ?? '')
        : null;

    const storagePath =
      extractInstantStoragePath(input.storagePath, input.userId) ??
      extractInstantStoragePath(input.imageUrl, input.userId) ??
      extractInstantStoragePath(rpcReturnedImageUrl, input.userId);

    let storageRemoved = false;
    if (storagePath && client.storage) {
      try {
        const { error: removeErr } = await client.storage
          .from(INSTANT_PHOTOS_BUCKET)
          .remove([storagePath]);
        storageRemoved = !removeErr;
      } catch {
        storageRemoved = false;
      }
    }

    return {
      ok: true,
      data: {
        instantId: cleanId,
        storageRemoved,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: normalizeRadarInstantRpcError(err, 'Anlık silinemedi. Lütfen tekrar dene.'),
    };
  }
}

function cleanOptionalActivityText(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'null' || lower === 'undefined' || lower === 'nan') return null;
  return trimmed;
}

function parseActivityPhotos(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => cleanOptionalActivityText(item))
      .filter((item): item is string => item !== null && !item.toLowerCase().startsWith('data:'));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parseActivityPhotos(parsed);
        }
      } catch {
        return [];
      }
    }
    return trimmed.toLowerCase().startsWith('data:') ? [] : [trimmed];
  }
  return [];
}

function mapRawActivityProfileBase(row: Record<string, unknown>): RadarInstantActivityProfile | null {
  const userId = cleanOptionalActivityText(row.user_id ?? row.id);
  if (!userId) return null;

  const displayName =
    cleanOptionalActivityText(row.display_name) ??
    cleanOptionalActivityText(row.nickname) ??
    cleanOptionalActivityText(row.full_name) ??
    'Kullanıcı';

  const ageInput =
    typeof row.age === 'number' || typeof row.age === 'string' ? row.age : null;
  const ageRaw = parseNumericField(ageInput);
  const age = ageRaw !== null && ageRaw >= 18 && ageRaw < 120 ? Math.round(ageRaw) : null;

  const avatarUrlRaw = cleanOptionalActivityText(row.avatar_url);
  const avatarUrl = avatarUrlRaw && !avatarUrlRaw.toLowerCase().startsWith('data:') ? avatarUrlRaw : null;

  return {
    user_id: userId,
    display_name: displayName,
    age,
    gender: normalizeProfileGender(typeof row.gender === 'string' ? row.gender : null) ?? null,
    avatar_url: avatarUrl,
    avatar_id: cleanOptionalActivityText(row.avatar_id),
    photos: parseActivityPhotos(row.photos),
    city: cleanOptionalActivityText(row.city),
    category: cleanOptionalActivityText(row.category),
    bio: cleanOptionalActivityText(row.bio),
    status_note: cleanOptionalActivityText(row.status_note),
    is_online: Boolean(row.is_online),
    active_match_id: cleanOptionalActivityText(row.active_match_id),
    has_pending_request: Boolean(row.has_pending_request),
    has_incoming_request: Boolean(row.has_incoming_request),
  };
}

/**
 * Normalizes the JSON payload returned by `get_my_radar_instant_activity`.
 */
export function mapRawRadarInstantActivityPayload(raw: unknown): RadarInstantActivityData {
  let payload: unknown = raw;
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload);
    } catch {
      payload = null;
    }
  }
  if (Array.isArray(payload)) {
    payload = payload[0] ?? null;
  }

  if (!payload || typeof payload !== 'object') {
    return {
      view_count: 0,
      reaction_count: 0,
      viewers: [],
      reactions: [],
    };
  }

  const record = payload as Record<string, unknown>;
  const rawViewers = Array.isArray(record.viewers) ? record.viewers : [];
  const rawReactions = Array.isArray(record.reactions) ? record.reactions : [];

  const viewers: RadarInstantViewerEntry[] = [];
  for (const item of rawViewers) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const base = mapRawActivityProfileBase(row);
    if (!base) continue;
    viewers.push({
      ...base,
      viewed_at: cleanOptionalActivityText(row.viewed_at) ?? '',
      has_reacted: Boolean(row.has_reacted),
      reaction_note: sanitizeInstantReactionNote(
        typeof row.reaction_note === 'string' ? row.reaction_note : null
      ),
    });
  }

  const reactions: RadarInstantReactionEntry[] = [];
  for (const item of rawReactions) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const base = mapRawActivityProfileBase(row);
    if (!base) continue;
    reactions.push({
      ...base,
      reacted_at: cleanOptionalActivityText(row.reacted_at) ?? '',
      note: sanitizeInstantReactionNote(typeof row.note === 'string' ? row.note : null),
    });
  }

  const rawViewCountInput =
    typeof record.view_count === 'number' || typeof record.view_count === 'string'
      ? record.view_count
      : null;
  const rawReactionCountInput =
    typeof record.reaction_count === 'number' || typeof record.reaction_count === 'string'
      ? record.reaction_count
      : null;
  const parsedViewCount = parseNumericField(rawViewCountInput);
  const parsedReactionCount = parseNumericField(rawReactionCountInput);

  return {
    view_count:
      parsedViewCount !== null && parsedViewCount >= 0
        ? Math.floor(parsedViewCount)
        : viewers.length,
    reaction_count:
      parsedReactionCount !== null && parsedReactionCount >= 0
        ? Math.floor(parsedReactionCount)
        : reactions.length,
    viewers,
    reactions,
  };
}

/**
 * RPC 6: `get_my_radar_instant_activity`
 * Fetches live viewer and reaction lists (with full profile preview & meetup status)
 * for an Instant owned by the authenticated user.
 */
export async function getMyRadarInstantActivity(
  instantId: string,
  client: RadarInstantRpcClientLike = supabase as unknown as RadarInstantRpcClientLike
): Promise<RadarInstantServiceResult<RadarInstantActivityData>> {
  const cleanId = (instantId ?? '').trim();
  if (!cleanId) {
    return { ok: false, error: 'Geçersiz anlık kimliği.' };
  }

  // Optimistic client-only IDs do not exist on server yet
  if (cleanId.startsWith('optimistic_')) {
    return {
      ok: true,
      data: {
        view_count: 0,
        reaction_count: 0,
        viewers: [],
        reactions: [],
      },
    };
  }

  if (client === (supabase as unknown as RadarInstantRpcClientLike) && !isSupabaseConfigured) {
    return { ok: false, error: 'Sunucu bağlantısı yapılandırılmamış.' };
  }

  try {
    const { data, error } = await client.rpc('get_my_radar_instant_activity', {
      p_instant_id: cleanId,
    });

    if (error) {
      return {
        ok: false,
        error: normalizeRadarInstantRpcError(
          error,
          'Anlık etkileşimleri şu an yüklenemedi. Lütfen tekrar dene.'
        ),
        errorCode: error.code,
      };
    }

    return {
      ok: true,
      data: mapRawRadarInstantActivityPayload(data),
    };
  } catch (err) {
    return {
      ok: false,
      error: normalizeRadarInstantRpcError(
        err,
        'Anlık etkileşimleri şu an yüklenemedi. Lütfen tekrar dene.'
      ),
    };
  }
}

