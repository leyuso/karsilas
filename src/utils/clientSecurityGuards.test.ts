import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_PROFILE_EDITABLE_COLUMNS,
  CHAT_GAME_SELECT_COLUMNS,
  MAX_REALTIME_INBOX_MATCH_FILTER_IDS,
  OWN_PROFILE_SELECT_COLUMNS,
  RATE_LIMIT_COOLDOWN_MESSAGE,
  SAFE_QUERY_LIMITS,
  buildInboxMessagesMatchIdsFilter,
  canAutoCompleteOnboardingFromDbProfile,
  canInvokeUpdateUserLocation,
  createInFlightKeyLock,
  createMonotonicRequestTracker,
  extractRemovedOwnedStoragePaths,
  isFrozenOrForbiddenAccountError,
  isOnboardingRequiredRpcError,
  isRateLimitError,
  isSelfInteraction,
  sanitizeExternalHttpUrl,
  sanitizeProfileWritePayload,
} from './clientSecurityGuards';

describe('sanitizeProfileWritePayload', () => {
  const uid = '11111111-1111-4111-8111-111111111111';

  it('strips protected columns and id on update mode while keeping allowlisted editable fields', () => {
    const out = sanitizeProfileWritePayload('update', uid, {
      id: uid,
      display_name: 'Deniz',
      nickname: 'Deniz',
      bio: 'Kahveye varım',
      is_premium: true,
      premium_expires_at: '2099-01-01T00:00:00Z',
      is_test: true,
      is_tester: true,
      city: 'İstanbul',
      district: 'Kadıköy',
      latitude: 41.0,
      longitude: 29.0,
      is_frozen: false,
      is_online: true,
      last_seen: '2026-12-31T00:00:00Z',
      last_seen_at: '2026-12-31T00:00:00Z',
      kvkk_accepted_at: '2026-12-31T00:00:00Z',
      active_chat_match_id: '33333333-3333-4333-8333-333333333333',
      active_chat_at: '2026-12-31T00:00:00Z',
      birth_date: '1998-05-01',
      unknown_column: 'hack',
    });

    assert.deepEqual(out, {
      display_name: 'Deniz',
      nickname: 'Deniz',
      bio: 'Kahveye varım',
    });
    assert.equal('id' in out, false);
    assert.equal('is_premium' in out, false);
    assert.equal('premium_expires_at' in out, false);
    assert.equal('is_test' in out, false);
    assert.equal('is_tester' in out, false);
    assert.equal('city' in out, false);
    assert.equal('district' in out, false);
    assert.equal('is_online' in out, false);
    assert.equal('last_seen' in out, false);
    assert.equal('last_seen_at' in out, false);
    assert.equal('kvkk_accepted_at' in out, false);
    assert.equal('active_chat_match_id' in out, false);
    assert.equal('active_chat_at' in out, false);
    assert.equal('birth_date' in out, false);
    assert.equal('unknown_column' in out, false);
  });

  it('allows birth_date on update mode ONLY when allowInitialBirthDate is true', () => {
    const out = sanitizeProfileWritePayload(
      'update',
      uid,
      { birth_date: '1998-05-01', age: 27, is_premium: true },
      { allowInitialBirthDate: true }
    );
    assert.deepEqual(out, { birth_date: '1998-05-01', age: 27 });
  });

  it('sets id on upsert mode and still strips protected columns', () => {
    const out = sanitizeProfileWritePayload('upsert', uid, {
      id: '22222222-2222-4222-8222-222222222222',
      nickname: 'Mert',
      is_premium: true,
      is_tester: true,
    });
    assert.deepEqual(out, {
      id: uid,
      nickname: 'Mert',
    });
  });

  it('caps status_note to 90 chars and never emits null or empty category (DB-ALIGN-01)', () => {
    const longNote = 'x'.repeat(140);
    const updateOut = sanitizeProfileWritePayload('update', uid, {
      status_note: longNote,
      category: '',
    });
    assert.equal((updateOut.status_note as string).length, 90);
    assert.equal('category' in updateOut, false);

    const updateNullOut = sanitizeProfileWritePayload('update', uid, {
      category: null,
    });
    assert.equal('category' in updateNullOut, false);

    const upsertOut = sanitizeProfileWritePayload('upsert', uid, {
      nickname: 'Deniz',
      category: null,
      status_note: longNote,
    });
    assert.equal(upsertOut.category, 'coffee');
    assert.equal((upsertOut.status_note as string).length, 90);
  });
});

describe('isSelfInteraction', () => {
  it('detects matching UUIDs case-insensitively and ignores blanks', () => {
    assert.equal(
      isSelfInteraction(
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'
      ),
      true
    );
    assert.equal(
      isSelfInteraction(
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
      ),
      false
    );
    assert.equal(isSelfInteraction('', ''), false);
    assert.equal(isSelfInteraction(null, 'abc'), false);
  });
});

describe('isRateLimitError', () => {
  it('detects HTTP 429 status, code 429, P0001 throttle exceptions, and rate-limit RPC error messages', () => {
    assert.equal(isRateLimitError({ status: 429, message: 'Error' }), true);
    assert.equal(isRateLimitError({ code: '429', message: 'Limit' }), true);
    assert.equal(isRateLimitError({ code: 'P0001', message: 'Lütfen 30 saniye bekle.' }), true);
    assert.equal(isRateLimitError({ code: 'P0001', message: 'Çok sık istek gönderdin.' }), true);
    assert.equal(isRateLimitError({ code: 'P0001', message: 'İşlem limiti aşıldı.' }), true);
    assert.equal(isRateLimitError({ code: 'P0001', message: 'Profil bulunamadı.' }), false);
    assert.equal(isRateLimitError({ message: 'Too many requests, please slow down' }), true);
    assert.equal(isRateLimitError({ message: 'rate_limit_exceeded' }), true);
    assert.equal(isRateLimitError('HTTP 429 rate limit'), true);
    assert.equal(isRateLimitError({ message: 'Permission denied' }), false);
    assert.equal(isRateLimitError(null), false);
    assert.ok(RATE_LIMIT_COOLDOWN_MESSAGE.length > 10);
  });
});

describe('createMonotonicRequestTracker', () => {
  it('invalidates stale chat load responses when switching matches rapidly', () => {
    const tracker = createMonotonicRequestTracker();
    const chatAReq = tracker.next();
    const chatBReq = tracker.next();
    assert.equal(tracker.isLatest(chatAReq), false);
    assert.equal(tracker.isLatest(chatBReq), true);

    tracker.invalidate();
    assert.equal(tracker.isLatest(chatBReq), false);
  });
});

describe('createInFlightKeyLock', () => {
  it('blocks duplicate rapid taps until released', () => {
    const lock = createInFlightKeyLock();
    assert.equal(lock.acquire('wave:user-1'), true);
    assert.equal(lock.acquire('wave:user-1'), false);
    assert.equal(lock.acquire('wave:user-2'), true);
    assert.equal(lock.isLocked('wave:user-1'), true);

    lock.release('wave:user-1');
    assert.equal(lock.isLocked('wave:user-1'), false);
    assert.equal(lock.acquire('wave:user-1'), true);
  });
});

describe('explicit query columns and limits', () => {
  it('includes only real public.profiles non-coordinate columns and excludes invalid/coordinate columns', () => {
    const REAL_PROFILES_COLUMNS = new Set([
      'active_chat_at',
      'active_chat_match_id',
      'age',
      'avatar_id',
      'avatar_url',
      'bio',
      'birth_date',
      'category',
      'city',
      'cookie_consent',
      'country_code',
      'display_name',
      'district',
      'explicit_consent_at',
      'frozen_at',
      'full_name',
      'gender',
      'id',
      'is_frozen',
      'is_online',
      'is_premium',
      'is_test',
      'is_tester',
      'is_visible',
      'kvkk_accepted_at',
      'kvkk_version',
      'last_seen',
      'last_seen_at',
      'neighborhood',
      'nickname',
      'notifications_enabled',
      'onboarding_completed',
      'photos',
      'premium_expires_at',
      'profession',
      'radar_radius',
      'radar_scope',
      'radius_meters',
      'referred_by_code',
      'selective_visibility',
      'show_in_nationwide',
      'status_note',
      'theme',
      'updated_at',
      'username',
      'utm_campaign',
      'utm_medium',
      'utm_source',
      'visible_until',
    ]);

    for (const col of OWN_PROFILE_SELECT_COLUMNS) {
      assert.ok(REAL_PROFILES_COLUMNS.has(col), `Invalid profiles select column: ${col}`);
    }
    for (const col of ALLOWED_PROFILE_EDITABLE_COLUMNS) {
      assert.ok(REAL_PROFILES_COLUMNS.has(col), `Invalid profiles editable column: ${col}`);
    }
    assert.ok(OWN_PROFILE_SELECT_COLUMNS.includes('id'));
    assert.ok(OWN_PROFILE_SELECT_COLUMNS.includes('show_in_nationwide'));
    assert.ok(OWN_PROFILE_SELECT_COLUMNS.includes('kvkk_accepted_at'));
    assert.equal(OWN_PROFILE_SELECT_COLUMNS.includes('distance_band'), false);
    assert.equal(OWN_PROFILE_SELECT_COLUMNS.includes('created_at'), false);
    assert.equal(OWN_PROFILE_SELECT_COLUMNS.includes('latitude'), false);
    assert.equal(OWN_PROFILE_SELECT_COLUMNS.includes('longitude'), false);
    assert.equal(OWN_PROFILE_SELECT_COLUMNS.includes('location'), false);
  });

  it('gates update_user_location strictly on isVisible + onboardingCompleted + ACTIVE state', () => {
    assert.equal(
      canInvokeUpdateUserLocation({
        isVisible: true,
        onboardingCompleted: true,
        accountGateState: 'ACTIVE',
        pendingPhotoSetup: false,
      }),
      true
    );
    assert.equal(
      canInvokeUpdateUserLocation({
        isVisible: false,
        onboardingCompleted: true,
        accountGateState: 'ACTIVE',
      }),
      false
    );
    assert.equal(
      canInvokeUpdateUserLocation({
        isVisible: true,
        onboardingCompleted: false,
        accountGateState: 'ACTIVE',
      }),
      false
    );
    assert.equal(
      canInvokeUpdateUserLocation({
        isVisible: true,
        onboardingCompleted: true,
        accountGateState: 'ONBOARDING_REQUIRED',
      }),
      false
    );
    assert.equal(
      canInvokeUpdateUserLocation({
        isVisible: true,
        onboardingCompleted: true,
        accountGateState: 'ACTIVE',
        pendingPhotoSetup: true,
      }),
      false
    );
  });

  it('defines explicit chat_games columns and finite query limits', () => {
    assert.ok(CHAT_GAME_SELECT_COLUMNS.includes('id'));
    assert.ok(CHAT_GAME_SELECT_COLUMNS.includes('a_submitted'));
    assert.ok(CHAT_GAME_SELECT_COLUMNS.includes('b_submitted'));
    assert.ok(CHAT_GAME_SELECT_COLUMNS.includes('result'));
    assert.ok(SAFE_QUERY_LIMITS.matches > 0 && SAFE_QUERY_LIMITS.matches <= 200);
    assert.ok(SAFE_QUERY_LIMITS.matchMessages > 0 && SAFE_QUERY_LIMITS.matchMessages <= 500);
    assert.ok(SAFE_QUERY_LIMITS.inboxMessages > 0 && SAFE_QUERY_LIMITS.inboxMessages <= 1000);
  });
});

describe('buildInboxMessagesMatchIdsFilter', () => {
  it('returns null when empty or containing only non-UUID values', () => {
    assert.equal(buildInboxMessagesMatchIdsFilter([]), null);
    assert.equal(buildInboxMessagesMatchIdsFilter(['not-a-uuid', 'match_123', '']), null);
  });

  it('deduplicates, sorts deterministically, and caps match IDs safely', () => {
    const idA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const idB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    assert.equal(
      buildInboxMessagesMatchIdsFilter([idB.toUpperCase(), idA, idB, 'invalid']),
      `match_id=in.(${idA},${idB})`
    );

    const many = Array.from({ length: 65 }, (_, idx) => {
      const hex = idx.toString(16).padStart(12, '0');
      return `11111111-1111-4111-8111-${hex}`;
    });
    const filter = buildInboxMessagesMatchIdsFilter(many);
    assert.ok(filter?.startsWith('match_id=in.('));
    const listedIds = filter!.slice('match_id=in.('.length, -1).split(',');
    assert.equal(listedIds.length, MAX_REALTIME_INBOX_MATCH_FILTER_IDS);
  });

  it('prioritizes the 50 most recently active matches and keeps filter string stable within top 50', () => {
    const candidates = Array.from({ length: 60 }, (_, idx) => {
      const hex = idx.toString(16).padStart(12, '0');
      // Make lexicographically HIGHER UUIDs (idx 10..59) have MORE recent timestamps
      return {
        id: `11111111-1111-4111-8111-${hex}`,
        lastActivityAt: 1_700_000_000_000 + idx * 1000,
      };
    });

    const filter1 = buildInboxMessagesMatchIdsFilter(candidates, 50);
    assert.ok(filter1);
    const listed1 = filter1!.slice('match_id=in.('.length, -1).split(',');
    assert.equal(listed1.length, 50);
    // Oldest 10 (idx 0..9) must be excluded; newest 50 (idx 10..59) must be included
    assert.equal(listed1.includes('11111111-1111-4111-8111-000000000000'), false);
    assert.equal(listed1.includes('11111111-1111-4111-8111-000000000009'), false);
    assert.equal(listed1.includes('11111111-1111-4111-8111-00000000000a'), true);
    assert.equal(listed1.includes('11111111-1111-4111-8111-00000000003b'), true);

    // Updating a timestamp inside the same top-50 set must produce the EXACT same serialized string
    const updated = candidates.map((c, idx) =>
      idx === 12 ? { ...c, lastActivityAt: 1_800_000_000_000 } : c
    );
    assert.equal(buildInboxMessagesMatchIdsFilter(updated, 50), filter1);
  });
});

describe('isFrozenOrForbiddenAccountError', () => {
  it('detects 42501 RLS violations and Turkish/English frozen account messages', () => {
    assert.equal(isFrozenOrForbiddenAccountError({ code: '42501', message: 'denied' }), true);
    assert.equal(isFrozenOrForbiddenAccountError({ error: 'Hesabın donduruldu.' }), true);
    assert.equal(isFrozenOrForbiddenAccountError({ message: 'new row violates row-level security policy' }), true);
    assert.equal(isFrozenOrForbiddenAccountError('account_frozen'), true);
    assert.equal(isFrozenOrForbiddenAccountError({ error: 'Bağlantı zaman aşımı' }), false);
    assert.equal(isFrozenOrForbiddenAccountError(null), false);
  });
});

describe('extractRemovedOwnedStoragePaths', () => {
  const uid = '11111111-1111-4111-8111-111111111111';
  const otherUid = '22222222-2222-4222-8222-222222222222';

  it('returns only removed paths strictly owned by userId in avatars and profile-photos', () => {
    const removed = extractRemovedOwnedStoragePaths({
      userId: uid,
      previousUrls: [
        `https://demo.supabase.co/storage/v1/object/public/profile-photos/${uid}/old-1.jpg?t=123`,
        `https://demo.supabase.co/storage/v1/object/public/profile-photos/${uid}/kept.jpg`,
        `https://demo.supabase.co/storage/v1/object/public/avatars/${uid}/old-avatar.webp`,
        // Must NEVER delete another user's photo, wrong bucket, preset, or traversal path
        `https://demo.supabase.co/storage/v1/object/public/profile-photos/${otherUid}/victim.jpg`,
        `https://demo.supabase.co/storage/v1/object/public/chat-photos/${uid}/chat-1.jpg`,
        `https://demo.supabase.co/storage/v1/object/public/profile-photos/${uid}/../${otherUid}/escape.jpg`,
        'preset:aurora',
      ],
      nextUrls: [
        `https://demo.supabase.co/storage/v1/object/public/profile-photos/${uid}/kept.jpg?v=2`,
        `https://demo.supabase.co/storage/v1/object/public/profile-photos/${uid}/new-2.jpg`,
      ],
    });

    assert.deepEqual(removed, {
      avatars: [`${uid}/old-avatar.webp`],
      'profile-photos': [`${uid}/old-1.jpg`],
    });
  });
});

describe('sanitizeExternalHttpUrl', () => {
  it('permits only http and https URLs and rejects unsafe schemes', () => {
    assert.equal(sanitizeExternalHttpUrl('https://karsilas.app/test?a=1'), 'https://karsilas.app/test?a=1');
    assert.equal(sanitizeExternalHttpUrl('http://example.com'), 'http://example.com/');
    assert.equal(sanitizeExternalHttpUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeExternalHttpUrl('JAVASCRIPT:alert(1)'), null);
    assert.equal(sanitizeExternalHttpUrl('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(sanitizeExternalHttpUrl('vbscript:msgbox(1)'), null);
    assert.equal(sanitizeExternalHttpUrl('file:///etc/passwd'), null);
    assert.equal(sanitizeExternalHttpUrl('not a url'), null);
    assert.equal(sanitizeExternalHttpUrl(''), null);
    assert.equal(sanitizeExternalHttpUrl(null), null);
  });
});

describe('canAutoCompleteOnboardingFromDbProfile', () => {
  const fixedNow = new Date('2026-06-15T12:00:00Z');

  it('returns true when onboarding_completed is false and required fields & consents exist even without city', () => {
    assert.equal(
      canAutoCompleteOnboardingFromDbProfile(
        {
          onboarding_completed: false,
          display_name: 'Deniz',
          birth_date: '1998-05-10',
          city: 'İstanbul',
          kvkk_accepted_at: '2026-01-01T10:00:00Z',
          explicit_consent_at: '2026-01-01T10:00:00Z',
        },
        fixedNow
      ),
      true
    );

    assert.equal(
      canAutoCompleteOnboardingFromDbProfile(
        {
          onboarding_completed: false,
          display_name: 'Mert',
          age: 26,
          city: null,
          kvkk_accepted_at: '2026-01-01T10:00:00Z',
          explicit_consent_at: '2026-01-01T10:00:00Z',
        },
        fixedNow
      ),
      true
    );

    assert.equal(
      canAutoCompleteOnboardingFromDbProfile(
        {
          onboarding_completed: false,
          display_name: 'Deniz',
          age: 25,
          city: '',
          kvkk_accepted_at: '2026-01-01T10:00:00Z',
          explicit_consent_at: '2026-01-01T10:00:00Z',
        },
        fixedNow
      ),
      true
    );
  });

  it('returns false when display_name, adult age, or consent is missing or onboarding_completed is not false', () => {
    assert.equal(canAutoCompleteOnboardingFromDbProfile(null, fixedNow), false);
    assert.equal(
      canAutoCompleteOnboardingFromDbProfile(
        {
          onboarding_completed: true,
          display_name: 'Deniz',
          age: 25,
          city: 'İstanbul',
          kvkk_accepted_at: '2026-01-01T10:00:00Z',
          explicit_consent_at: '2026-01-01T10:00:00Z',
        },
        fixedNow
      ),
      false
    );
    assert.equal(
      canAutoCompleteOnboardingFromDbProfile(
        {
          onboarding_completed: false,
          display_name: 'A',
          age: 25,
          city: 'İstanbul',
          kvkk_accepted_at: '2026-01-01T10:00:00Z',
          explicit_consent_at: '2026-01-01T10:00:00Z',
        },
        fixedNow
      ),
      false
    );
    assert.equal(
      canAutoCompleteOnboardingFromDbProfile(
        {
          onboarding_completed: false,
          display_name: 'Deniz',
          birth_date: '2012-05-10',
          age: 14,
          city: 'İstanbul',
          kvkk_accepted_at: '2026-01-01T10:00:00Z',
          explicit_consent_at: '2026-01-01T10:00:00Z',
        },
        fixedNow
      ),
      false
    );
    assert.equal(
      canAutoCompleteOnboardingFromDbProfile(
        {
          onboarding_completed: false,
          display_name: 'Deniz',
          age: 25,
          city: 'Ankara',
          kvkk_accepted_at: '2026-01-01T10:00:00Z',
          explicit_consent_at: null,
        },
        fixedNow
      ),
      false
    );
  });
});

describe('isOnboardingRequiredRpcError', () => {
  it('detects onboarding-related RPC errors and flags', () => {
    assert.equal(isOnboardingRequiredRpcError({ ok: false, error: 'onboarding_required' }), true);
    assert.equal(isOnboardingRequiredRpcError({ ok: false, onboarding_completed: false }), true);
    assert.equal(isOnboardingRequiredRpcError({ message: 'Önce profil kurulumunu tamamla' }), true);
    assert.equal(isOnboardingRequiredRpcError({ ok: false, error: 'rate_limit' }), false);
    assert.equal(isOnboardingRequiredRpcError(null), false);
  });
});

