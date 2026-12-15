import { supabase } from '../lib/supabase';
import { toSupabaseUuid } from '../utils/userId';

export const CHAT_PHOTO_BUCKET = 'chat-photos';
export const CHAT_PHOTO_MAX_BYTES = 15 * 1024 * 1024; // 15 MB
export const CHAT_PHOTO_MAX_DIMENSION = 1280;
export const CHAT_PHOTO_JPEG_QUALITY = 0.78;

const IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i;

export interface ChatPhotoValidationResult {
  valid: boolean;
  error?: string;
}

export interface CompressedChatPhoto {
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

/**
 * Pure validator for selected chat photo files (image MIME type + <= 15 MB limit).
 */
export function validateChatImageFile(file: {
  type?: string;
  name?: string;
  size: number;
}): ChatPhotoValidationResult {
  const mime = (file.type ?? '').trim().toLowerCase();
  const name = (file.name ?? '').trim();

  const isImageMime = mime.startsWith('image/');
  const hasImageExtension = IMAGE_EXTENSION_RE.test(name);

  if (!isImageMime && !(mime === '' && hasImageExtension)) {
    return {
      valid: false,
      error: 'Yalnızca fotoğraf dosyaları gönderilebilir.',
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      error: 'Seçilen dosya boş veya okunamadı.',
    };
  }

  if (file.size > CHAT_PHOTO_MAX_BYTES) {
    return {
      valid: false,
      error: 'Fotoğraf boyutu en fazla 15 MB olabilir.',
    };
  }

  return { valid: true };
}

/**
 * Pure aspect-ratio preserving dimension limiter (max 1280px on longest side).
 */
export function computeConstrainedImageDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxDimension = CHAT_PHOTO_MAX_DIMENSION
): { width: number; height: number } {
  const safeW = Number.isFinite(sourceWidth) && sourceWidth > 0 ? sourceWidth : maxDimension;
  const safeH = Number.isFinite(sourceHeight) && sourceHeight > 0 ? sourceHeight : maxDimension;
  const longest = Math.max(safeW, safeH);
  if (longest <= maxDimension) {
    return { width: Math.round(safeW), height: Math.round(safeH) };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

/**
 * Generates a unique, safe Storage object path inside the `chat-photos` bucket:
 * `${chatId}/${currentUserId}-${timestamp}-${uuid}.jpg`
 */
export function buildChatPhotoStoragePath(
  chatId: string,
  currentUserId: string,
  timestamp = Date.now(),
  uuid?: string
): string {
  const cleanChatId = chatId.replace(/[^a-zA-Z0-9_-]/g, '');
  const cleanUserId = currentUserId.replace(/[^a-zA-Z0-9_-]/g, '');
  const uniqueId =
    uuid ??
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`);
  return `${cleanChatId}/${cleanUserId}-${timestamp}-${uniqueId}.jpg`;
}

/**
 * Validates remote persisted chat photo URLs, blocking javascript:/data:/blob: schemes.
 */
export function sanitizeChatImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return null;
}

/**
 * Formats the conversation list preview for a chat's latest message:
 * - Image with no caption -> "📷 Fotoğraf"
 * - Image with caption -> "📷 <caption text>"
 * - Text only -> "<text>"
 */
export function formatChatListLastMessagePreview(message: {
  text?: string | null;
  imageUrl?: string | null;
  isDeleted?: boolean | null;
}): string {
  if (message.isDeleted) {
    return 'Bu mesaj silindi';
  }
  const trimmedText = (message.text ?? '').trim();
  if (message.imageUrl) {
    return trimmedText ? `📷 ${trimmedText}` : '📷 Fotoğraf';
  }
  return trimmedText;
}

/**
 * Compresses and resizes an image File on an offscreen HTML5 <canvas>
 * (max 1280px, JPEG quality 0.78) for fast, reliable mobile uploads.
 */
export async function compressChatImageFile(file: File): Promise<CompressedChatPhoto> {
  const validation = validateChatImageFile(file);
  if (!validation.valid) {
    throw new Error(validation.error ?? 'Geçersiz fotoğraf dosyası.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Fotoğraf işlenemedi. Lütfen başka bir görsel dene.'));
      el.src = objectUrl;
    });

    const naturalW = img.naturalWidth || img.width || CHAT_PHOTO_MAX_DIMENSION;
    const naturalH = img.naturalHeight || img.height || CHAT_PHOTO_MAX_DIMENSION;
    const { width, height } = computeConstrainedImageDimensions(
      naturalW,
      naturalH,
      CHAT_PHOTO_MAX_DIMENSION
    );

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Fotoğraf sıkıştırma başlatılamadı.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (result) => {
          if (result) resolve(result);
          else reject(new Error('Fotoğraf sıkıştırılamadı.'));
        },
        'image/jpeg',
        CHAT_PHOTO_JPEG_QUALITY
      );
    });

    const previewUrl = URL.createObjectURL(blob);
    return {
      blob,
      previewUrl,
      width,
      height,
      sizeBytes: blob.size,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Uploads a compressed JPEG Blob to the Supabase Storage `chat-photos` bucket
 * and returns its permanent public URL.
 */
export async function uploadChatPhotoToSupabase(params: {
  chatId: string;
  currentUserId: string;
  blob: Blob;
}): Promise<{ ok: boolean; publicUrl?: string; error?: string }> {
  const supabaseUserId = toSupabaseUuid(params.currentUserId);
  if (!params.chatId || !supabaseUserId) {
    return { ok: false, error: 'Oturum veya sohbet bilgisi eksik.' };
  }

  try {
    const filePath = buildChatPhotoStoragePath(params.chatId, supabaseUserId);
    const { error: uploadError } = await supabase.storage
      .from(CHAT_PHOTO_BUCKET)
      .upload(filePath, params.blob, {
        contentType: 'image/jpeg',
        upsert: false,
      });

    if (uploadError) {
      console.error('[Karşılaş Supabase] chat-photos upload error:', uploadError);
      return {
        ok: false,
        error: 'Fotoğraf yüklenemedi. Lütfen bağlantını kontrol edip tekrar dene.',
      };
    }

    const { data } = supabase.storage.from(CHAT_PHOTO_BUCKET).getPublicUrl(filePath);
    const publicUrl = sanitizeChatImageUrl(data?.publicUrl);
    if (!publicUrl) {
      console.error('[Karşılaş Supabase] chat-photos getPublicUrl returned empty URL:', filePath);
      return {
        ok: false,
        error: 'Fotoğraf bağlantısı oluşturulamadı.',
      };
    }

    return { ok: true, publicUrl };
  } catch (err) {
    console.error('[Karşılaş Supabase] uploadChatPhotoToSupabase exception:', err);
    return {
      ok: false,
      error: 'Fotoğraf yüklenirken bir hata oluştu. Lütfen tekrar dene.',
    };
  }
}
