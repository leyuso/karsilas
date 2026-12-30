import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildStartupCacheSnapshot,
  clearStartupCache,
  createSingleFlightSessionGate,
  evaluateLongIdleResume,
  hydrateCachedMatches,
  hydrateCachedSessionStub,
  hydrateCachedUserProfile,
  LONG_IDLE_THRESHOLD_MS,
  readStartupCache,
  STARTUP_CACHE_MAX_AGE_MS,
  STARTUP_CACHE_STORAGE_KEY,
  type StorageLike,
  withTimeout,
  writeStartupCache,
} from './startupPerformance';
import type { CurrentUserProfile, MatchThread } from '../types/radar';

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

describe('startupPerformance — SWR startup cache, single-flight auth gate, timeout & long-idle resume', () => {
  it('writes, reads, hydrates, and clears karsilas_cache_v1 without storing sensitive tokens or coordinates', () => {
    const storage = createMemoryStorage();
    const now = 1_750_000_000_000;

    const user: CurrentUserProfile = {
      id: 'user-123',
      firstName: 'Selin',
      lastInitial: '',
      age: 27,
      gender: 'female',
      occupation: 'Mimar',
      city: 'İstanbul',
      district: 'Kadıköy',
      neighborhood: 'Moda',
      countryCode: 'TR',
      intent: 'coffee',
      liveNote: 'Kahve molası',
      selectedAvatarId: 'preset_woman_1',
      photos: [
        {
          id: 'primary_avatar',
          src: 'https://cdn.example.com/p1.jpg',
          alt: 'Selin',
        },
      ],
      isVerified: false,
      locationPermissionGranted: false,
      showInNationwide: true,
      onboardingCompleted: true,
    };

    const matches: MatchThread[] = [
      {
        id: 'match-1',
        profileId: 'peer-1',
        displayName: 'Ege',
        peerGender: 'male',
        peerAvatarId: null,
        intent: 'coffee',
        quotedLiveNote: 'Kahve',
        avatarSrc: 'https://cdn.example.com/ege.jpg',
        createdAt: now - 60_000,
        status: 'active',
        timerStartedAt: now - 60_000,
        expiresAt: now + 540_000,
        extendedOnce: false,
        endedAt: null,
        endedBy: null,
        isCurrentUserA: true,
        unreadCount: 2,
        anomalyWarningActive: false,
        messages: [
          {
            id: 'msg-1',
            senderId: 'peer-1',
            text: 'Selam!',
            createdAt: now - 30_000,
          },
        ],
      },
    ];

    const snapshot = buildStartupCacheSnapshot({
      userId: 'user-123',
      user,
      isVisible: true,
      matches,
      unreadNotificationCount: 3,
      nowMs: now,
    });
    assert.ok(snapshot);
    assert.equal(writeStartupCache(snapshot, storage), true);

    const rawJson = storage.getItem(STARTUP_CACHE_STORAGE_KEY);
    assert.ok(rawJson);
    assert.equal(rawJson.includes('access_token'), false);
    assert.equal(rawJson.includes('refresh_token'), false);
    assert.equal(rawJson.includes('password'), false);
    assert.equal(rawJson.includes('"lat"'), false);
    assert.equal(rawJson.includes('"lng"'), false);
    // PRIV-05: Never persist plaintext chat message previews in localStorage startup cache
    assert.equal(rawJson.includes('Selam!'), false);

    const restored = readStartupCache(storage, now + 10_000);
    assert.ok(restored);
    assert.equal(restored.userId, 'user-123');
    assert.equal(restored.profile.firstName, 'Selin');
    assert.equal(restored.profile.isVisible, true);
    assert.equal(restored.unreadNotificationCount, 3);
    assert.equal(restored.recentMatches.length, 1);
    assert.equal(restored.recentMatches[0].unreadCount, 2);
    assert.equal(restored.recentMatches[0].lastMessageText, null);

    const stubSession = hydrateCachedSessionStub(restored);
    assert.equal(stubSession.userId, 'user-123');
    assert.equal(stubSession.email, '');

    const hydratedUser = hydrateCachedUserProfile(restored);
    assert.equal(hydratedUser.firstName, 'Selin');
    assert.equal(hydratedUser.onboardingCompleted, true);

    const hydratedMatches = hydrateCachedMatches(restored);
    assert.equal(hydratedMatches.length, 1);
    assert.equal(hydratedMatches[0].messages.length, 0);

    // Expired cache returns null
    assert.equal(readStartupCache(storage, now + STARTUP_CACHE_MAX_AGE_MS + 1), null);

    // Clearing removes karsilas_cache_v1 completely
    clearStartupCache(storage);
    assert.equal(storage.getItem(STARTUP_CACHE_STORAGE_KEY), null);
    assert.equal(readStartupCache(storage, now + 10_000), null);
  });

  it('dedupes concurrent getSession calls through createSingleFlightSessionGate and supports force refresh', async () => {
    let calls = 0;
    let currentTime = 1_000;
    const gate = createSingleFlightSessionGate(
      async () => {
        calls += 1;
        await new Promise((r) => setTimeout(r, 20));
        return { sessionToken: `tok-${calls}` };
      },
      { sessionToken: null as string | null },
      { coalesceWindowMs: 1_500, defaultTimeoutMs: 500, nowFn: () => currentTime }
    );

    const [a, b, c] = await Promise.all([
      gate.getSession(),
      gate.getSession(),
      gate.getSession(),
    ]);
    assert.equal(calls, 1);
    assert.deepEqual(a, { sessionToken: 'tok-1' });
    assert.deepEqual(b, { sessionToken: 'tok-1' });
    assert.deepEqual(c, { sessionToken: 'tok-1' });

    // Within coalesce window -> still 1 call
    currentTime += 500;
    const d = await gate.getSession();
    assert.equal(calls, 1);
    assert.deepEqual(d, { sessionToken: 'tok-1' });

    // Force refresh -> invokes underlying getSession again
    const e = await gate.getSession({ force: true });
    assert.equal(calls, 2);
    assert.deepEqual(e, { sessionToken: 'tok-2' });
  });

  it('rejects stalled promises cleanly after timeout via withTimeout', async () => {
    const fast = await withTimeout(Promise.resolve('ok'), 200, 'fast');
    assert.equal(fast, 'ok');

    await assert.rejects(
      () => withTimeout(new Promise(() => {}), 30, 'stalled'),
      /Timeout after 30ms \(stalled\)/
    );
  });

  it('detects long-idle foreground resume strictly above 120000ms threshold', () => {
    const base = 1_750_000_000_000;

    // Hidden -> should not run
    assert.deepEqual(
      evaluateLongIdleResume({
        lastHiddenAt: base,
        nowMs: base + LONG_IDLE_THRESHOLD_MS + 5_000,
        isHidden: true,
        isOnline: true,
      }),
      { shouldRun: false, isLongIdle: false, hiddenDurationMs: 0 }
    );

    // Offline -> should not run
    assert.deepEqual(
      evaluateLongIdleResume({
        lastHiddenAt: base,
        nowMs: base + LONG_IDLE_THRESHOLD_MS + 5_000,
        isHidden: false,
        isOnline: false,
      }),
      { shouldRun: false, isLongIdle: false, hiddenDurationMs: 0 }
    );

    // Short background (45s) -> not long idle
    const shortRes = evaluateLongIdleResume({
      lastHiddenAt: base,
      nowMs: base + 45_000,
      isHidden: false,
      isOnline: true,
    });
    assert.equal(shortRes.shouldRun, true);
    assert.equal(shortRes.isLongIdle, false);

    // Long background (> 120000ms) -> triggers long-idle recovery
    const longRes = evaluateLongIdleResume({
      lastHiddenAt: base,
      nowMs: base + LONG_IDLE_THRESHOLD_MS + 1,
      isHidden: false,
      isOnline: true,
    });
    assert.equal(longRes.shouldRun, true);
    assert.equal(longRes.isLongIdle, true);
    assert.equal(longRes.hiddenDurationMs, LONG_IDLE_THRESHOLD_MS + 1);
  });
});
