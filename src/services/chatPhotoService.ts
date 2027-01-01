export const CHAT_PHOTO_BUCKET = 'chat-photos';
export const CHAT_PHOTO_MAX_BYTES = 15 * 1024 * 1024; // 15 MB
export const CHAT_PHOTO_MAX_DIMENSION = 1280;
export const CHAT_PHOTO_JPEG_QUALITY = 0.78;

const IMAGE_EXTENSION_RE = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i;

export interface ChatPhotoValidationResult {
  valid: boolean;
  error?: string;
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
      error: 'Güvenlik nedeniyle sohbet içinde fotoğraf ve medya gönderimi kapalıdır.',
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
      error: 'Güvenlik nedeniyle sohbet içinde fotoğraf ve medya gönderimi kapalıdır.',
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

function readConfiguredSupabaseUrl(): string {
  const viteEnv =
    typeof import.meta !== 'undefined' &&
    (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      ? (import.meta as unknown as { env: Record<string, string | undefined> }).env
      : undefined;
  const fromVite = (viteEnv?.VITE_SUPABASE_URL ?? '').trim();
  if (fromVite) return fromVite;
  if (typeof process !== 'undefined' && process.env) {
    return (process.env.VITE_SUPABASE_URL ?? '').trim();
  }
  return '';
}

export function resolveAllowedChatPhotoOrigin(supabaseUrl?: string): string | null {
  const candidate = (supabaseUrl ?? readConfiguredSupabaseUrl()).trim();
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Validates remote persisted chat photo URLs strictly against HTTPS URLs
 * matching the configured `VITE_SUPABASE_URL` origin, blocking `http:`,
 * external hosts, credentials, and unsafe schemes (`javascript:`, `data:`, `blob:`).
 */
export function sanitizeChatImageUrl(raw: unknown, allowedSupabaseUrl?: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return null;

  const expectedOrigin = resolveAllowedChatPhotoOrigin(allowedSupabaseUrl);
  if (!expectedOrigin) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.origin.toLowerCase() !== expectedOrigin) return null;
    return parsed.href;
  } catch {
    return null;
  }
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
