import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_PHOTO_MAX_BYTES,
  CHAT_PHOTO_MAX_DIMENSION,
  buildChatPhotoStoragePath,
  computeConstrainedImageDimensions,
  formatChatListLastMessagePreview,
  sanitizeChatImageUrl,
  validateChatImageFile,
} from './chatPhotoService';

test('validateChatImageFile accepts standard images up to 15 MB', () => {
  assert.deepEqual(
    validateChatImageFile({ type: 'image/jpeg', name: 'photo.jpg', size: 1024 * 500 }),
    { valid: true }
  );
  assert.deepEqual(
    validateChatImageFile({ type: 'image/webp', name: 'snap.webp', size: CHAT_PHOTO_MAX_BYTES }),
    { valid: true }
  );
  // Some mobile browsers leave MIME empty on camera capture; extension fallback should accept it
  assert.deepEqual(
    validateChatImageFile({ type: '', name: 'IMG_2026.HEIC', size: 2048 }),
    { valid: true }
  );
});

test('validateChatImageFile rejects non-image files, empty files, and > 15 MB files', () => {
  const nonImage = validateChatImageFile({
    type: 'application/pdf',
    name: 'doc.pdf',
    size: 5000,
  });
  assert.equal(nonImage.valid, false);
  assert.ok(nonImage.error?.includes('fotoğraf'));

  const emptyFile = validateChatImageFile({
    type: 'image/png',
    name: 'empty.png',
    size: 0,
  });
  assert.equal(emptyFile.valid, false);

  const oversized = validateChatImageFile({
    type: 'image/jpeg',
    name: 'huge.jpg',
    size: CHAT_PHOTO_MAX_BYTES + 1,
  });
  assert.equal(oversized.valid, false);
  assert.ok(oversized.error?.includes('sohbet içinde fotoğraf'));
});

test('computeConstrainedImageDimensions scales longest side to 1280px while preserving ratio', () => {
  assert.deepEqual(computeConstrainedImageDimensions(4000, 3000), {
    width: CHAT_PHOTO_MAX_DIMENSION,
    height: 960,
  });
  assert.deepEqual(computeConstrainedImageDimensions(1500, 3000), {
    width: 640,
    height: CHAT_PHOTO_MAX_DIMENSION,
  });
  assert.deepEqual(computeConstrainedImageDimensions(800, 600), {
    width: 800,
    height: 600,
  });
});

test('buildChatPhotoStoragePath sanitizes identifiers and creates expected path format', () => {
  const path = buildChatPhotoStoragePath(
    'match-123/..',
    'user_456!',
    1700000000000,
    'abc-def'
  );
  assert.equal(path, 'match-123/user_456-1700000000000-abc-def.jpg');
});

test('sanitizeChatImageUrl allows ONLY https URLs matching configured VITE_SUPABASE_URL origin', () => {
  const configuredUrl = 'https://example.supabase.co';
  assert.equal(
    sanitizeChatImageUrl(
      'https://example.supabase.co/storage/v1/object/public/chat-photos/a/b.jpg',
      configuredUrl
    ),
    'https://example.supabase.co/storage/v1/object/public/chat-photos/a/b.jpg'
  );
  // Reject non-HTTPS, external origins, embedded credentials, and unsafe schemes
  assert.equal(
    sanitizeChatImageUrl(
      'http://example.supabase.co/storage/v1/object/public/chat-photos/a/b.jpg',
      configuredUrl
    ),
    null
  );
  assert.equal(
    sanitizeChatImageUrl('https://evil.example/tracker.jpg', configuredUrl),
    null
  );
  assert.equal(
    sanitizeChatImageUrl('https://user:pass@example.supabase.co/storage/v1/a.jpg', configuredUrl),
    null
  );
  assert.equal(sanitizeChatImageUrl('javascript:alert(1)', configuredUrl), null);
  assert.equal(sanitizeChatImageUrl('data:image/png;base64,abc', configuredUrl), null);
  assert.equal(sanitizeChatImageUrl('blob:http://localhost:3000/123', configuredUrl), null);
  assert.equal(sanitizeChatImageUrl('   ', configuredUrl), null);
  assert.equal(sanitizeChatImageUrl(null, configuredUrl), null);
  // Fails closed when Supabase URL is absent or non-HTTPS
  assert.equal(
    sanitizeChatImageUrl('https://example.supabase.co/storage/v1/a.jpg', ''),
    null
  );
  assert.equal(
    sanitizeChatImageUrl('http://example.supabase.co/storage/v1/a.jpg', 'http://example.supabase.co'),
    null
  );
});

test('formatChatListLastMessagePreview formats photo-only, photo+caption, and text-only previews', () => {
  assert.equal(
    formatChatListLastMessagePreview({
      text: '',
      imageUrl: 'https://example.com/photo.jpg',
    }),
    '📷 Fotoğraf'
  );
  assert.equal(
    formatChatListLastMessagePreview({
      text: '   ',
      imageUrl: 'https://example.com/photo.jpg',
    }),
    '📷 Fotoğraf'
  );
  assert.equal(
    formatChatListLastMessagePreview({
      text: 'Kahve hazır!',
      imageUrl: 'https://example.com/photo.jpg',
    }),
    '📷 Kahve hazır!'
  );
  assert.equal(
    formatChatListLastMessagePreview({
      text: 'Selam, buradayım',
      imageUrl: null,
    }),
    'Selam, buradayım'
  );
});
