import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractBootstrapOnlinePeerIds,
  mapBootstrapMatchesToThreads,
  mapBootstrapProfileToRow,
  parseAppBootstrapPayload,
} from './appBootstrap';

describe('appBootstrap — get_app_bootstrap() parser & mappers', () => {
  const validServerIso = '2026-12-24T12:00:00.000Z';
  const validPayload = {
    server_time: validServerIso,
    app_config: {
      signups_enabled: true,
      nationwide_feed_enabled: true,
      chat_enabled: true,
      maintenance_message: null,
    },
    profile: {
      id: '11111111-1111-4111-8111-111111111111',
      nickname: 'Deniz',
      display_name: 'Deniz',
      username: 'deniz34',
      profession: 'Mimar',
      category: 'coffee',
      status_note: 'Kahve zamanı',
      avatar_url: 'https://cdn.example.com/a.jpg',
      avatar_id: null,
      photos: ['https://cdn.example.com/a.jpg'],
      age: 27,
      gender: 'female',
      bio: 'Kahve zamanı',
      city: 'İstanbul',
      district: 'Kadıköy',
      neighborhood: 'Moda',
      is_visible: true,
      visible_until: null,
      radius_meters: 500,
      radar_radius: 500,
      radar_scope: 'near_500m',
      selective_visibility: false,
      show_in_nationwide: true,
      theme: 'dark',
      notifications_enabled: true,
      onboarding_completed: true,
      is_frozen: false,
      is_premium: false,
      premium_expires_at: null,
      kvkk_accepted_at: '2026-01-01T00:00:00Z',
      kvkk_version: 'v1',
      explicit_consent_at: '2026-01-01T00:00:00Z',
      active_chat_match_id: null,
    },
    location: {
      grid_lat: 40.987,
      grid_lng: 29.025,
      visible_until: null,
      district: 'Kadıköy',
      neighborhood: 'Moda',
      venue_name: 'Moda Sahil',
      radar_visible: true,
      radar_expires_at: null,
      updated_at: validServerIso,
    },
    counts: {
      unread_notifications: 3,
      pending_meetup_requests: 2,
      unread_messages: 4,
    },
    active_matches: [
      {
        match_id: 'match-1',
        peer_id: '22222222-2222-4222-8222-222222222222',
        peer_name: 'Ege',
        peer_avatar_url: 'https://cdn.example.com/ege.jpg',
        peer_is_online: true,
        status: 'active',
        expires_at: '2026-12-24T12:08:00.000Z',
        ended_at: null,
        last_message: 'Selam!',
        last_message_has_image: false,
        last_message_at: '2026-12-24T11:59:30.000Z',
        unread_count: 2,
      },
      {
        match_id: 'match-waiting',
        peer_id: '33333333-3333-4333-8333-333333333333',
        peer_name: 'Selin',
        peer_avatar_url: null,
        peer_is_online: false,
        status: 'active',
        expires_at: null,
        ended_at: null,
        last_message: null,
        last_message_has_image: false,
        last_message_at: null,
        unread_count: 0,
      },
    ],
  };

  it('parses a valid bootstrap payload (object or 1-element array) cleanly', () => {
    const parsed = parseAppBootstrapPayload([validPayload]);
    assert.ok(parsed);
    assert.equal(parsed.server_time, validServerIso);
    assert.equal(parsed.app_config.chat_enabled, true);
    assert.equal(parsed.profile?.id, validPayload.profile.id);
    assert.equal(parsed.location?.venue_name, 'Moda Sahil');
    assert.equal(parsed.counts.unread_notifications, 3);
    assert.equal(parsed.counts.pending_meetup_requests, 2);
    assert.equal(parsed.counts.unread_messages, 4);
    assert.equal(parsed.active_matches.length, 2);
  });

  it('returns null on malformed or unexpected shapes so fallback triggers cleanly', () => {
    assert.equal(parseAppBootstrapPayload(null), null);
    assert.equal(parseAppBootstrapPayload({}), null);
    assert.equal(parseAppBootstrapPayload({ server_time: 'invalid' }), null);
    assert.equal(parseAppBootstrapPayload({ server_time: validServerIso }), null);
  });

  it('maps profile + location to RawSupabaseProfileRow and preserves waiting vs active timers on matches', () => {
    const parsed = parseAppBootstrapPayload(validPayload)!;
    const row = mapBootstrapProfileToRow(parsed.profile, parsed.location);
    assert.ok(row);
    assert.equal(row.city, 'İstanbul');
    assert.equal(row.district, 'Kadıköy');
    assert.equal(row.neighborhood, 'Moda');
    assert.equal(row.is_visible, true);

    const serverNow = Date.parse(validServerIso);
    const threads = mapBootstrapMatchesToThreads(parsed.active_matches, serverNow);
    assert.equal(threads.length, 2);

    const active = threads[0];
    assert.equal(active.id, 'match-1');
    assert.equal(active.status, 'active');
    assert.equal(active.expiresAt, Date.parse('2026-12-24T12:08:00.000Z'));
    assert.ok(typeof active.timerStartedAt === 'number');
    assert.equal(active.unreadCount, 2);
    assert.equal(active.partnerIsOnline, true);
    assert.equal(active.messages[0]?.text, 'Selam!');

    const waiting = threads[1];
    assert.equal(waiting.id, 'match-waiting');
    assert.equal(waiting.status, 'active');
    assert.equal(waiting.expiresAt, null);
    assert.equal(waiting.timerStartedAt, null);
    assert.equal(waiting.partnerIsOnline, false);

    assert.deepEqual(extractBootstrapOnlinePeerIds(parsed.active_matches), [
      '22222222-2222-4222-8222-222222222222',
    ]);
  });
});
