import test from 'node:test';
import assert from 'node:assert/strict';
import { SwipeBackCoordinator } from './swipeBackStack';
import { buildTabRouteUrl } from './acceptMeetupFlow';
import {
  TYPING_BROADCAST_DEBOUNCE_MS,
  applyProfileUpdateToMatchesIfChanged,
} from '../services/chatRealtimeService';

test('SwipeBackCoordinator unwinds nested Profile -> Settings -> Modal strictly in LIFO order without invoking fallback', () => {
  const coordinator = new SwipeBackCoordinator();
  const events: string[] = [];

  coordinator.setFallbackHandler(() => events.push('fallback'));

  coordinator.pushEntry('profile-settings', () => events.push('close-settings'));
  coordinator.pushEntry('profile-modal-privacy', () => events.push('close-privacy-modal'));

  assert.deepEqual(coordinator.getStackScreens(), ['profile-settings', 'profile-modal-privacy']);

  // First back (e.g. iOS Safari edge-swipe): closes modal only, stays in Settings
  assert.equal(coordinator.handlePopState(), 'popped_entry');
  assert.deepEqual(events, ['close-privacy-modal']);
  assert.deepEqual(coordinator.getStackScreens(), ['profile-settings']);

  // Second back: closes Settings, returns to Profile (never triggers fallback!)
  assert.equal(coordinator.handlePopState(), 'popped_entry');
  assert.deepEqual(events, ['close-privacy-modal', 'close-settings']);
  assert.deepEqual(coordinator.getStackScreens(), []);

  // Third back (empty stack): invokes fallback handler
  assert.equal(coordinator.handlePopState(), 'fallback');
  assert.deepEqual(events, ['close-privacy-modal', 'close-settings', 'fallback']);
});

test('SwipeBackCoordinator suppresses synthetic popstate after programmatic < Geri close so fallback never jumps to Chats', () => {
  const coordinator = new SwipeBackCoordinator();
  const events: string[] = [];

  coordinator.setFallbackHandler(() => events.push('fallback-ran'));

  const settingsId = coordinator.pushEntry('profile-settings', () => events.push('pop-settings'));

  // Simulate user tapping `< Geri` in Ayarlar: entry removed + suppressNextPop before window.history.back()
  assert.equal(coordinator.removeEntry(settingsId), true);
  coordinator.suppressNextPop();

  // Browser fires synthetic popstate from history.back(): MUST be swallowed, never calling fallback
  assert.equal(coordinator.handlePopState(), 'suppressed');
  assert.deepEqual(events, []);
  assert.deepEqual(coordinator.getStackScreens(), []);
});

test('SwipeBackCoordinator pops active chat room back to Chats list cleanly', () => {
  const coordinator = new SwipeBackCoordinator();
  let activeMatchId: string | null = 'match-123';
  let fallbackCalls = 0;

  coordinator.setFallbackHandler(() => {
    fallbackCalls += 1;
  });

  coordinator.pushEntry('chat-room-match-123', () => {
    activeMatchId = null;
  });

  assert.equal(coordinator.handlePopState(), 'popped_entry');
  assert.equal(activeMatchId, null);
  assert.equal(fallbackCalls, 0);
});

test('buildTabRouteUrl strips stale ?tab=chat&match=... when switching to profile, radar, or notifications', () => {
  assert.equal(buildTabRouteUrl('https://karsilas.app/?tab=chat&match=m1', 'profile'), '/');
  assert.equal(buildTabRouteUrl('https://karsilas.app/?tab=chat', 'radar'), '/');
  assert.equal(buildTabRouteUrl('https://karsilas.app/?tab=chat&chat=m1&foo=1', 'notifications'), '/?foo=1');
  assert.equal(buildTabRouteUrl('https://karsilas.app/', 'chat'), '/?tab=chat');
  assert.equal(buildTabRouteUrl('https://karsilas.app/', 'chat', 'm9'), '/?tab=chat&match=m9');
});

test('TYPING_BROADCAST_DEBOUNCE_MS stays within 400-600ms window', () => {
  assert.ok(
    TYPING_BROADCAST_DEBOUNCE_MS >= 400 && TYPING_BROADCAST_DEBOUNCE_MS <= 600,
    `Expected typing debounce in 400-600ms, got ${TYPING_BROADCAST_DEBOUNCE_MS}`
  );
});

test('applyProfileUpdateToMatchesIfChanged returns identical array reference on presence-only heartbeat ticks', () => {
  const matches = [
    {
      id: 'm1',
      profileId: 'u-peer',
      displayName: 'Deniz',
      avatarSrc: 'https://cdn.example/a.jpg',
      quotedLiveNote: 'Kahve?',
      intent: 'coffee',
      partnerIsOnline: true,
    },
  ];

  // Unrelated user presence ping
  const afterOther = applyProfileUpdateToMatchesIfChanged(matches, 'u-other', {
    partnerIsOnline: true,
  });
  assert.strictEqual(afterOther, matches);

  // Same user presence heartbeat where visible fields are unchanged
  const afterSame = applyProfileUpdateToMatchesIfChanged(matches, 'u-peer', {
    displayName: 'Deniz',
    avatarSrc: 'https://cdn.example/a.jpg',
    quotedLiveNote: 'Kahve?',
    intent: 'coffee',
    partnerIsOnline: true,
  });
  assert.strictEqual(afterSame, matches);

  // Actual visible displayName change creates a patched array
  const afterRename = applyProfileUpdateToMatchesIfChanged(matches, 'u-peer', {
    displayName: 'Deniz K.',
  });
  assert.notStrictEqual(afterRename, matches);
  assert.equal(afterRename[0].displayName, 'Deniz K.');
  assert.equal(afterRename[0].avatarSrc, 'https://cdn.example/a.jpg');
});
