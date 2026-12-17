import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INSTANT_IMAGE_TARGET_MAX_BYTES,
  INSTANT_JPEG_QUALITY_STEPS,
  INSTANT_PHOTOS_BUCKET,
  MAX_INSTANT_CAPTION_LENGTH,
  MAX_INSTANT_LOCATION_LABEL_LENGTH,
  MAX_INSTANT_REACTION_NOTE_LENGTH,
  RADAR_INSTANT_PUBLIC_URL_BASE,
  SAFE_INSTANT_FILENAME_RE,
  clampInstantOverlayYPercent,
  computeInstantConstrainedDimensions,
  containsRawCoordinates,
  createRadarInstant,
  deleteRadarInstant,
  extractInstantStoragePath,
  generateSafeInstantFilename,
  getMyRadarInstantActivity,
  getRadarInstants,
  hasMarkedRadarInstantViewedInSession,
  isValidRadarInstantPublicUrl,
  mapRawRadarInstantActivityPayload,
  mapRawRadarInstantRow,
  markRadarInstantViewed,
  normalizeAndValidateRadarInstantUrl,
  normalizeRadarInstantRpcError,
  reactToRadarInstant,
  resetViewedRadarInstantsSessionCache,
  sanitizeInstantCaption,
  sanitizeInstantLocationLabel,
  sanitizeInstantReactionNote,
  stripQueryFromUrl,
  uploadRadarInstantPhoto,
  validateRadarInstantImageFile,
  wrapInstantOverlayText,
  type RadarInstantRpcClientLike,
} from './radarInstantService';

const TEST_USER_ID = '11111111-2222-3333-4444-555555555555';
const OTHER_USER_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const VALID_PUBLIC_URL = `${RADAR_INSTANT_PUBLIC_URL_BASE}/${TEST_USER_ID}/1710000000000_abcd1234.jpg`;

test('generateSafeInstantFilename produces flat safe JPEG filenames matching strict regex', () => {
  const filename = generateSafeInstantFilename(1710000000123, 'a1b2c3d4');
  assert.equal(filename, '1710000000123_a1b2c3d4.jpg');
  assert.equal(SAFE_INSTANT_FILENAME_RE.test(filename), true);
  assert.equal(filename.includes('/'), false);

  const randomName = generateSafeInstantFilename();
  assert.equal(SAFE_INSTANT_FILENAME_RE.test(randomName), true);
  assert.equal(randomName.endsWith('.jpg'), true);
  assert.equal(randomName.includes('/'), false);
});

test('stripQueryFromUrl removes query strings and hash fragments', () => {
  assert.equal(
    stripQueryFromUrl(`${VALID_PUBLIC_URL}?t=12345&token=abc#top`),
    VALID_PUBLIC_URL
  );
  assert.equal(stripQueryFromUrl(`  ${VALID_PUBLIC_URL}  `), VALID_PUBLIC_URL);
});

test('isValidRadarInstantPublicUrl enforces exact bucket, host, userId, and flat filename', () => {
  assert.equal(isValidRadarInstantPublicUrl(VALID_PUBLIC_URL, TEST_USER_ID), true);

  // Rejects query string unless stripped first
  assert.equal(
    isValidRadarInstantPublicUrl(`${VALID_PUBLIC_URL}?v=1`, TEST_USER_ID),
    false
  );

  // Rejects base64 data URLs and blob URLs
  assert.equal(
    isValidRadarInstantPublicUrl('data:image/jpeg;base64,/9j/4AAQ', TEST_USER_ID),
    false
  );
  assert.equal(
    isValidRadarInstantPublicUrl('blob:https://karsilas.vercel.app/123', TEST_USER_ID),
    false
  );

  // Rejects subfolders, traversal, wrong bucket, wrong host, and other user IDs
  assert.equal(
    isValidRadarInstantPublicUrl(
      `${RADAR_INSTANT_PUBLIC_URL_BASE}/${TEST_USER_ID}/sub/photo.jpg`,
      TEST_USER_ID
    ),
    false
  );
  assert.equal(
    isValidRadarInstantPublicUrl(
      `${RADAR_INSTANT_PUBLIC_URL_BASE}/${OTHER_USER_ID}/1710000000000_abcd.jpg`,
      TEST_USER_ID
    ),
    false
  );
  assert.equal(
    isValidRadarInstantPublicUrl(
      `https://evil.example.com/storage/v1/object/public/instant-photos/${TEST_USER_ID}/a.jpg`,
      TEST_USER_ID
    ),
    false
  );
  assert.equal(
    isValidRadarInstantPublicUrl(
      `https://fcdexgbbrqczhtwgrnat.supabase.co/storage/v1/object/public/profile-photos/${TEST_USER_ID}/a.jpg`,
      TEST_USER_ID
    ),
    false
  );
});

test('normalizeAndValidateRadarInstantUrl strips query strings before validating', () => {
  const res = normalizeAndValidateRadarInstantUrl(
    `${VALID_PUBLIC_URL}?download=1&cache=0`,
    TEST_USER_ID
  );
  assert.equal(res.valid, true);
  assert.equal(res.url, VALID_PUBLIC_URL);

  const bad = normalizeAndValidateRadarInstantUrl('data:image/png;base64,AAAA', TEST_USER_ID);
  assert.equal(bad.valid, false);
});

test('extractInstantStoragePath extracts flat storage path and blocks traversal', () => {
  assert.equal(
    extractInstantStoragePath(`${VALID_PUBLIC_URL}?t=99`, TEST_USER_ID),
    `${TEST_USER_ID}/1710000000000_abcd1234.jpg`
  );
  assert.equal(
    extractInstantStoragePath(`${TEST_USER_ID}/photo_1.jpg`, TEST_USER_ID),
    `${TEST_USER_ID}/photo_1.jpg`
  );
  assert.equal(extractInstantStoragePath(`${TEST_USER_ID}/../secret.jpg`, TEST_USER_ID), null);
  assert.equal(extractInstantStoragePath(`${OTHER_USER_ID}/photo_1.jpg`, TEST_USER_ID), null);
  assert.equal(extractInstantStoragePath('data:image/jpeg;base64,abc', TEST_USER_ID), null);
});

test('sanitizers trim, clamp max lengths, and reject raw lat/lng in location labels', () => {
  assert.equal(sanitizeInstantCaption('   Moda sahilde kahve molası  '), 'Moda sahilde kahve molası');
  assert.equal(sanitizeInstantCaption('a'.repeat(200))?.length, MAX_INSTANT_CAPTION_LENGTH);
  assert.equal(sanitizeInstantCaption('   '), null);

  assert.equal(sanitizeInstantReactionNote('  Selam! Ben de yakınlardayım  '), 'Selam! Ben de yakınlardayım');
  assert.equal(sanitizeInstantReactionNote('x'.repeat(160))?.length, MAX_INSTANT_REACTION_NOTE_LENGTH);

  assert.equal(sanitizeInstantLocationLabel('Kadıköy, İstanbul'), 'Kadıköy, İstanbul');
  assert.equal(
    sanitizeInstantLocationLabel('b'.repeat(120))?.length,
    MAX_INSTANT_LOCATION_LABEL_LENGTH
  );

  // Raw coordinates must be rejected
  assert.equal(containsRawCoordinates('41.0082, 28.9784'), true);
  assert.equal(containsRawCoordinates('36.8123 / 34.6412'), true);
  assert.equal(containsRawCoordinates('lat: 41.0082 lng: 28.9784'), true);
  assert.equal(containsRawCoordinates("41°00'N 28°58'E"), true);
  assert.equal(sanitizeInstantLocationLabel('41.0082, 28.9784'), null);
  assert.equal(sanitizeInstantLocationLabel('lat=40.99 lng=29.02'), null);
  assert.equal(containsRawCoordinates('Kadıköy · 500 m'), false);
});

test('computeInstantConstrainedDimensions caps longest side at 1080px while preserving aspect ratio', () => {
  assert.deepEqual(computeInstantConstrainedDimensions(4032, 3024), { width: 1080, height: 810 });
  assert.deepEqual(computeInstantConstrainedDimensions(1200, 2400), { width: 540, height: 1080 });
  assert.deepEqual(computeInstantConstrainedDimensions(800, 600), { width: 800, height: 600 });
});

test('strong compression constants target <= 220KB with 0.72->0.58 quality ladder and overlay helpers clamp/wrap cleanly', () => {
  assert.equal(INSTANT_IMAGE_TARGET_MAX_BYTES, 220 * 1024);
  assert.equal(INSTANT_JPEG_QUALITY_STEPS[0], 0.72);
  assert.equal(INSTANT_JPEG_QUALITY_STEPS[INSTANT_JPEG_QUALITY_STEPS.length - 1], 0.58);

  assert.equal(clampInstantOverlayYPercent(0.02), 0.16);
  assert.equal(clampInstantOverlayYPercent(0.99), 0.84);
  assert.equal(clampInstantOverlayYPercent(0.5), 0.5);
  assert.equal(clampInstantOverlayYPercent(Number.NaN), 0.5);

  assert.deepEqual(wrapInstantOverlayText('   '), []);
  assert.deepEqual(wrapInstantOverlayText('Moda sahilde kahve molası', 14), [
    'Moda sahilde',
    'kahve molası',
  ]);
  const longLines = wrapInstantOverlayText('a'.repeat(160), 24);
  assert.ok(longLines.length >= 1 && longLines.length <= 6);
  assert.ok(longLines.join('').length <= MAX_INSTANT_CAPTION_LENGTH);
});

test('validateRadarInstantImageFile accepts images and rejects non-images or empty files', () => {
  assert.equal(validateRadarInstantImageFile({ type: 'image/jpeg', name: 'a.jpg', size: 1024 }).valid, true);
  assert.equal(validateRadarInstantImageFile({ type: '', name: 'IMG_001.HEIC', size: 2048 }).valid, true);
  assert.equal(validateRadarInstantImageFile({ type: 'application/pdf', name: 'doc.pdf', size: 1024 }).valid, false);
  assert.equal(validateRadarInstantImageFile({ type: 'image/png', name: 'empty.png', size: 0 }).valid, false);
});

test('normalizeRadarInstantRpcError maps all expected backend error states to clear Turkish', () => {
  assert.match(normalizeRadarInstantRpcError({ message: 'daily limit 5 instants per 24h' }), /24 saat.*5 anlık/);
  assert.match(normalizeRadarInstantRpcError({ message: 'cooldown 3 seconds rate limit' }), /birkaç saniye/);
  assert.match(normalizeRadarInstantRpcError({ message: 'instant_expired' }), /süresi dolmuş/);
  assert.match(normalizeRadarInstantRpcError({ message: 'missing location coordinates required' }), /konum bilgin gerekli/);
  assert.match(normalizeRadarInstantRpcError({ message: 'incomplete_profile onboarding required' }), /profil bilgilerini tamamlamalısın/);
  assert.match(normalizeRadarInstantRpcError({ message: 'Failed to fetch' }), /İnternet bağlantını/);
  assert.equal(
    normalizeRadarInstantRpcError({ message: 'Özel sunucu uyarısı geçici olarak aktif.' }),
    'Özel sunucu uyarısı geçici olarak aktif.'
  );
});

test('createRadarInstant calls create_radar_instant RPC with sanitized payload and blocks base64/raw coords', async () => {
  const rpcCalls: Array<{ fn: string; params?: Record<string, unknown> }> = [];
  const mockClient: RadarInstantRpcClientLike = {
    rpc: async (fn, params) => {
      rpcCalls.push({ fn, params });
      return {
        data: {
          id: 'inst_1',
          user_id: TEST_USER_ID,
          image_url: VALID_PUBLIC_URL,
          caption: 'Kahve keyfi',
          scope: 'near_5km',
          location_label: 'Moda, Kadıköy',
          is_live_capture: true,
          created_at: '2026-12-17T08:00:00Z',
          expires_at: '2026-12-17T12:00:00Z',
        },
        error: null,
      };
    },
  };

  // Blocks base64 URL before touching RPC
  const base64Res = await createRadarInstant(
    {
      imageUrl: 'data:image/jpeg;base64,/9j/4AAQ',
      scope: 'turkey',
      userId: TEST_USER_ID,
    },
    mockClient
  );
  assert.equal(base64Res.ok, false);
  assert.equal(rpcCalls.length, 0);

  // Blocks raw lat/lng in locationLabel before touching RPC
  const rawCoordRes = await createRadarInstant(
    {
      imageUrl: VALID_PUBLIC_URL,
      scope: 'near_5km',
      lat: 40.985,
      lng: 29.025,
      locationLabel: '40.9850, 29.0250',
      userId: TEST_USER_ID,
    },
    mockClient
  );
  assert.equal(rawCoordRes.ok, false);
  assert.equal(rpcCalls.length, 0);

  // Blocks nearby scope without coordinates
  const missingCoordsRes = await createRadarInstant(
    {
      imageUrl: VALID_PUBLIC_URL,
      scope: 'near_500m',
      userId: TEST_USER_ID,
    },
    mockClient
  );
  assert.equal(missingCoordsRes.ok, false);
  assert.equal(rpcCalls.length, 0);

  // Valid call strips query string from URL and invokes exact RPC
  const okRes = await createRadarInstant(
    {
      imageUrl: `${VALID_PUBLIC_URL}?t=1234`,
      caption: '  Kahve keyfi  ',
      scope: 'near_5km',
      lat: 40.985,
      lng: 29.025,
      locationLabel: '  Moda, Kadıköy  ',
      isLiveCapture: true,
      userId: TEST_USER_ID,
    },
    mockClient
  );

  assert.equal(okRes.ok, true);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].fn, 'create_radar_instant');
  assert.deepEqual(rpcCalls[0].params, {
    p_image_url: VALID_PUBLIC_URL,
    p_caption: 'Kahve keyfi',
    p_scope: 'near_5km',
    p_lat: 40.985,
    p_lng: 29.025,
    p_location_label: 'Moda, Kadıköy',
    p_is_live_capture: true,
  });
});

test('getRadarInstants calls get_radar_instants RPC and maps rows cleanly', async () => {
  const rpcCalls: Array<{ fn: string; params?: Record<string, unknown> }> = [];
  const mockClient: RadarInstantRpcClientLike = {
    rpc: async (fn, params) => {
      rpcCalls.push({ fn, params });
      return {
        data: [
          {
            id: 'inst_1',
            user_id: TEST_USER_ID,
            image_url: `${VALID_PUBLIC_URL}?cache=1`,
            caption: 'Akşam yürüyüşü',
            scope: 'turkey',
            location_label: 'Kadıköy, İstanbul',
            is_live_capture: true,
            view_count: 14,
            has_viewed: false,
            display_name: 'Deniz',
            age: 27,
            gender: 'female',
            avatar_id: 'avatar_neon_wave',
          },
        ],
        error: null,
      };
    },
  };

  const res = await getRadarInstants(
    { scope: 'turkey', currentUserId: TEST_USER_ID },
    mockClient
  );
  assert.equal(res.ok, true);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].fn, 'get_radar_instants');
  assert.deepEqual(rpcCalls[0].params, {
    p_scope: 'turkey',
    p_lat: null,
    p_lng: null,
  });
  assert.equal(res.data?.length, 1);
  assert.equal(res.data?.[0].imageUrl, VALID_PUBLIC_URL);
  assert.equal(res.data?.[0].isMine, true);
  assert.equal(res.data?.[0].authorAvatarId, 'avatar_neon_wave');
});

test('markRadarInstantViewed deduplicates per session and rolls back on RPC error', async () => {
  resetViewedRadarInstantsSessionCache();
  let callCount = 0;
  let shouldFail = false;

  const mockClient: RadarInstantRpcClientLike = {
    rpc: async (fn, params) => {
      callCount += 1;
      assert.equal(fn, 'mark_radar_instant_viewed');
      assert.deepEqual(params, { p_instant_id: 'inst_99' });
      if (shouldFail) {
        return { data: null, error: { message: 'network timeout' } };
      }
      return { data: { ok: true }, error: null };
    },
  };

  // First call fails -> should NOT stay cached
  shouldFail = true;
  const failRes = await markRadarInstantViewed('inst_99', mockClient);
  assert.equal(failRes.ok, false);
  assert.equal(hasMarkedRadarInstantViewedInSession('inst_99'), false);
  assert.equal(callCount, 1);

  // Retry succeeds -> caches in session Set
  shouldFail = false;
  const okFirst = await markRadarInstantViewed('inst_99', mockClient);
  assert.equal(okFirst.ok, true);
  assert.equal(okFirst.data?.deduplicated, false);
  assert.equal(hasMarkedRadarInstantViewedInSession('inst_99'), true);
  assert.equal(callCount, 2);

  // Subsequent calls are deduplicated without hitting RPC
  const okSecond = await markRadarInstantViewed('inst_99', mockClient);
  assert.equal(okSecond.ok, true);
  assert.equal(okSecond.data?.deduplicated, true);
  assert.equal(callCount, 2);

  resetViewedRadarInstantsSessionCache();
});

test('reactToRadarInstant sends trimmed note (max 100 chars) via RPC without push call', async () => {
  const rpcCalls: Array<{ fn: string; params?: Record<string, unknown> }> = [];
  const mockClient: RadarInstantRpcClientLike = {
    rpc: async (fn, params) => {
      rpcCalls.push({ fn, params });
      return { data: { matched: true, match_id: 'match_42' }, error: null };
    },
  };

  const longNote = `  ${'a'.repeat(130)}  `;
  const res = await reactToRadarInstant(
    { instantId: 'inst_7', note: longNote },
    mockClient
  );

  assert.equal(res.ok, true);
  assert.equal(res.data?.matched, true);
  assert.equal(res.data?.matchId, 'match_42');
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].fn, 'react_to_radar_instant');
  assert.equal(rpcCalls[0].params?.p_instant_id, 'inst_7');
  assert.equal(String(rpcCalls[0].params?.p_note).length, MAX_INSTANT_REACTION_NOTE_LENGTH);
});

test('deleteRadarInstant deletes via RPC and performs best-effort instant-photos storage cleanup', async () => {
  const removedPaths: string[][] = [];
  let storageShouldThrow = false;

  const mockClient: RadarInstantRpcClientLike = {
    rpc: async (fn, params) => {
      assert.equal(fn, 'delete_radar_instant');
      assert.deepEqual(params, { p_instant_id: 'inst_del' });
      return { data: { ok: true }, error: null };
    },
    storage: {
      from: (bucket) => {
        assert.equal(bucket, INSTANT_PHOTOS_BUCKET);
        return {
          upload: async () => ({ data: null, error: null }),
          getPublicUrl: (p) => ({ data: { publicUrl: `${RADAR_INSTANT_PUBLIC_URL_BASE}/${p}` } }),
          remove: async (paths) => {
            removedPaths.push(paths);
            if (storageShouldThrow) throw new Error('storage down');
            return { data: [], error: null };
          },
        };
      },
    },
  };

  const okRes = await deleteRadarInstant(
    { instantId: 'inst_del', imageUrl: VALID_PUBLIC_URL, userId: TEST_USER_ID },
    mockClient
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.data?.storageRemoved, true);
  assert.deepEqual(removedPaths[0], [`${TEST_USER_ID}/1710000000000_abcd1234.jpg`]);

  // Storage failure must NEVER fail the delete flow
  storageShouldThrow = true;
  const bestEffortRes = await deleteRadarInstant(
    { instantId: 'inst_del', imageUrl: VALID_PUBLIC_URL, userId: TEST_USER_ID },
    mockClient
  );
  assert.equal(bestEffortRes.ok, true);
  assert.equal(bestEffortRes.data?.storageRemoved, false);
});

test('uploadRadarInstantPhoto uploads to exact flat instant-photos path and validates clean public URL', async () => {
  const uploads: Array<{ bucket: string; path: string; contentType?: string }> = [];
  const mockClient: RadarInstantRpcClientLike = {
    rpc: async () => ({ data: null, error: null }),
    storage: {
      from: (bucket) => ({
        upload: async (path, _body, options) => {
          uploads.push({ bucket, path, contentType: options?.contentType });
          return { data: { path }, error: null };
        },
        getPublicUrl: (path) => ({
          data: { publicUrl: `${RADAR_INSTANT_PUBLIC_URL_BASE}/${path}?v=999` },
        }),
        remove: async () => ({ data: [], error: null }),
      }),
    },
  };

  const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
  const res = await uploadRadarInstantPhoto(blob, {
    userId: TEST_USER_ID,
    skipProcessing: true,
    client: mockClient,
    filenameOverride: '1710000000000_deadbeef.jpg',
  });

  assert.equal(res.ok, true);
  assert.equal(res.storagePath, `${TEST_USER_ID}/1710000000000_deadbeef.jpg`);
  assert.equal(
    res.publicUrl,
    `${RADAR_INSTANT_PUBLIC_URL_BASE}/${TEST_USER_ID}/1710000000000_deadbeef.jpg`
  );
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].bucket, INSTANT_PHOTOS_BUCKET);
  assert.equal(uploads[0].path, `${TEST_USER_ID}/1710000000000_deadbeef.jpg`);
  assert.equal(uploads[0].contentType, 'image/jpeg');
});

test('mapRawRadarInstantRow ignores rows with base64 data URLs', () => {
  assert.equal(
    mapRawRadarInstantRow({
      id: 'inst_bad',
      user_id: TEST_USER_ID,
      image_url: 'data:image/jpeg;base64,AAA',
    }),
    null
  );
});

test('getMyRadarInstantActivity calls get_my_radar_instant_activity RPC and normalizes viewers and reactions', async () => {
  const rpcCalls: Array<{ fn: string; params?: Record<string, unknown> }> = [];
  const mockClient: RadarInstantRpcClientLike = {
    rpc: async (fn, params) => {
      rpcCalls.push({ fn, params });
      return {
        data: {
          view_count: 12,
          reaction_count: 3,
          viewers: [
            {
              user_id: OTHER_USER_ID,
              display_name: 'Selin',
              age: 26,
              gender: 'female',
              avatar_url: 'https://cdn.example.com/selin.jpg',
              avatar_id: null,
              photos: ['https://cdn.example.com/selin.jpg', 'data:image/png;base64,BAD'],
              city: 'İstanbul',
              category: 'coffee',
              bio: 'Kahve ve tasarım',
              status_note: 'Moda sahildeyim',
              is_online: true,
              viewed_at: '2026-12-17T09:30:00Z',
              has_reacted: true,
              reaction_note: '  Harika manzara!  ',
              active_match_id: null,
              has_pending_request: false,
              has_incoming_request: true,
            },
          ],
          reactions: [
            {
              user_id: OTHER_USER_ID,
              display_name: 'Selin',
              age: 26,
              gender: 'female',
              avatar_url: 'https://cdn.example.com/selin.jpg',
              avatar_id: null,
              photos: ['https://cdn.example.com/selin.jpg'],
              city: 'İstanbul',
              category: 'coffee',
              bio: 'Kahve ve tasarım',
              status_note: 'Moda sahildeyim',
              is_online: true,
              reacted_at: '2026-12-17T09:31:00Z',
              note: 'Harika manzara!',
              active_match_id: 'match_88',
              has_pending_request: false,
              has_incoming_request: false,
            },
          ],
        },
        error: null,
      };
    },
  };

  const res = await getMyRadarInstantActivity('inst_own_1', mockClient);
  assert.equal(res.ok, true);
  assert.equal(rpcCalls.length, 1);
  assert.equal(rpcCalls[0].fn, 'get_my_radar_instant_activity');
  assert.deepEqual(rpcCalls[0].params, { p_instant_id: 'inst_own_1' });
  assert.equal(res.data?.view_count, 12);
  assert.equal(res.data?.reaction_count, 3);
  assert.equal(res.data?.viewers.length, 1);
  assert.equal(res.data?.viewers[0].display_name, 'Selin');
  assert.deepEqual(res.data?.viewers[0].photos, ['https://cdn.example.com/selin.jpg']);
  assert.equal(res.data?.viewers[0].reaction_note, 'Harika manzara!');
  assert.equal(res.data?.viewers[0].has_incoming_request, true);
  assert.equal(res.data?.reactions[0].active_match_id, 'match_88');
  assert.equal(res.data?.reactions[0].note, 'Harika manzara!');

  // Optimistic IDs skip RPC cleanly
  const optRes = await getMyRadarInstantActivity('optimistic_123', mockClient);
  assert.equal(optRes.ok, true);
  assert.equal(rpcCalls.length, 1);
  assert.equal(optRes.data?.view_count, 0);

  // Malformed payload maps safely to empty activity
  const emptyMapped = mapRawRadarInstantActivityPayload(null);
  assert.deepEqual(emptyMapped, {
    view_count: 0,
    reaction_count: 0,
    viewers: [],
    reactions: [],
  });
});

