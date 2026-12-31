/**
 * Pure parser and state mappers for the single-roundtrip `get_app_bootstrap()` RPC.
 * Validates every field defensively so an unexpected payload shape safely triggers
 * fallback to legacy startup queries.
 */

import type { MatchThread } from '../types/radar';
import { DEFAULT_APP_CONFIG, normalizeAppConfig, type AppConfig } from './appConfig';
import { parseNullableTimestampMs } from './acceptMeetupFlow';
import { resolveAvatarUrl } from '../services/avatarUrlService';
import { findPresetAvatar, getDefaultAvatarForGender } from '../services/complianceService';
import { MATCH_TTL_MS } from '../services/radarService';
import type { RawSupabaseProfileRow } from '../services/radarDiscoveryService';

export interface BootstrapProfilePayload {
  id: string;
  nickname?: string | null;
  display_name?: string | null;
  username?: string | null;
  profession?: string | null;
  category?: string | null;
  status_note?: string | null;
  avatar_url?: string | null;
  avatar_id?: string | null;
  photos?: string[] | string | null;
  age?: number | null;
  gender?: string | null;
  bio?: string | null;
  city?: string | null;
  district?: string | null;
  neighborhood?: string | null;
  is_visible?: boolean | null;
  visible_until?: string | null;
  radius_meters?: number | string | null;
  radar_radius?: number | string | null;
  radar_scope?: string | null;
  selective_visibility?: boolean | null;
  show_in_nationwide?: boolean | null;
  theme?: string | null;
  notifications_enabled?: boolean | null;
  onboarding_completed?: boolean | null;
  is_frozen?: boolean | null;
  is_premium?: boolean | null;
  premium_expires_at?: string | null;
  kvkk_accepted_at?: string | null;
  kvkk_version?: string | null;
  explicit_consent_at?: string | null;
  active_chat_match_id?: string | null;
}

export interface BootstrapLocationPayload {
  grid_lat?: number | null;
  grid_lng?: number | null;
  visible_until?: string | null;
  district?: string | null;
  neighborhood?: string | null;
  venue_name?: string | null;
  radar_visible?: boolean | null;
  radar_expires_at?: string | null;
  updated_at?: string | null;
}

export interface BootstrapCountsPayload {
  unread_notifications: number;
  pending_meetup_requests: number;
  unread_messages: number;
}

export interface BootstrapActiveMatchPayload {
  match_id: string;
  peer_id: string;
  peer_name?: string | null;
  peer_avatar_url?: string | null;
  peer_is_online?: boolean | null;
  status?: string | null;
  expires_at?: string | null;
  ended_at?: string | null;
  last_message?: string | null;
  last_message_has_image?: boolean | null;
  last_message_at?: string | null;
  unread_count?: number | null;
}

export interface AppBootstrapData {
  server_time: string;
  app_config: AppConfig;
  profile: BootstrapProfilePayload | null;
  location: BootstrapLocationPayload | null;
  counts: BootstrapCountsPayload;
  active_matches: BootstrapActiveMatchPayload[];
}

function asNonNegativeInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.floor(parsed);
    }
  }
  return 0;
}

function asNullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function asNullableNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function asNullableBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

/**
 * Parses and validates the raw response from `supabase.rpc('get_app_bootstrap')`.
 * Returns `null` if the payload is null, malformed, or missing required top-level structure
 * so callers seamlessly fall back to legacy startup queries.
 */
export function parseAppBootstrapPayload(raw: unknown): AppBootstrapData | null {
  const unwrapped = Array.isArray(raw) ? raw[0] : raw;
  if (!unwrapped || typeof unwrapped !== 'object') return null;

  const record = unwrapped as Record<string, unknown>;
  const serverTime = asNullableString(record.server_time);
  if (!serverTime || !Number.isFinite(Date.parse(serverTime))) {
    return null;
  }

  // Require at least one of `app_config`, `profile`, `counts`, or `active_matches` to confirm shape
  const hasExpectedContract =
    'app_config' in record &&
    'profile' in record &&
    'counts' in record &&
    'active_matches' in record;
  if (!hasExpectedContract) {
    return null;
  }

  const appConfig =
    record.app_config && typeof record.app_config === 'object'
      ? normalizeAppConfig(record.app_config)
      : { ...DEFAULT_APP_CONFIG };

  let profile: BootstrapProfilePayload | null = null;
  if (record.profile && typeof record.profile === 'object') {
    const p = record.profile as Record<string, unknown>;
    const profileId = asNullableString(p.id);
    if (profileId) {
      profile = {
        id: profileId,
        nickname: asNullableString(p.nickname),
        display_name: asNullableString(p.display_name),
        username: asNullableString(p.username),
        profession: asNullableString(p.profession),
        category: asNullableString(p.category),
        status_note: asNullableString(p.status_note),
        avatar_url: asNullableString(p.avatar_url),
        avatar_id: asNullableString(p.avatar_id),
        photos:
          Array.isArray(p.photos) || typeof p.photos === 'string'
            ? (p.photos as string[] | string)
            : null,
        age: asNullableNumber(p.age),
        gender: asNullableString(p.gender),
        bio: asNullableString(p.bio),
        city: asNullableString(p.city),
        district: asNullableString(p.district),
        neighborhood: asNullableString(p.neighborhood),
        is_visible: asNullableBoolean(p.is_visible),
        visible_until: asNullableString(p.visible_until),
        radius_meters: asNullableNumber(p.radius_meters),
        radar_radius: asNullableNumber(p.radar_radius),
        radar_scope: asNullableString(p.radar_scope),
        selective_visibility: asNullableBoolean(p.selective_visibility),
        show_in_nationwide: asNullableBoolean(p.show_in_nationwide),
        theme: asNullableString(p.theme),
        notifications_enabled: asNullableBoolean(p.notifications_enabled),
        onboarding_completed: asNullableBoolean(p.onboarding_completed),
        is_frozen: asNullableBoolean(p.is_frozen),
        is_premium: asNullableBoolean(p.is_premium),
        premium_expires_at: asNullableString(p.premium_expires_at),
        kvkk_accepted_at: asNullableString(p.kvkk_accepted_at),
        kvkk_version: asNullableString(p.kvkk_version),
        explicit_consent_at: asNullableString(p.explicit_consent_at),
        active_chat_match_id: asNullableString(p.active_chat_match_id),
      };
    }
  }

  let location: BootstrapLocationPayload | null = null;
  if (record.location && typeof record.location === 'object') {
    const loc = record.location as Record<string, unknown>;
    location = {
      grid_lat: asNullableNumber(loc.grid_lat),
      grid_lng: asNullableNumber(loc.grid_lng),
      visible_until: asNullableString(loc.visible_until),
      district: asNullableString(loc.district),
      neighborhood: asNullableString(loc.neighborhood),
      venue_name: asNullableString(loc.venue_name),
      radar_visible: asNullableBoolean(loc.radar_visible),
      radar_expires_at: asNullableString(loc.radar_expires_at),
      updated_at: asNullableString(loc.updated_at),
    };
  }

  const rawCounts =
    record.counts && typeof record.counts === 'object'
      ? (record.counts as Record<string, unknown>)
      : {};
  const counts: BootstrapCountsPayload = {
    unread_notifications: asNonNegativeInt(rawCounts.unread_notifications),
    pending_meetup_requests: asNonNegativeInt(rawCounts.pending_meetup_requests),
    unread_messages: asNonNegativeInt(rawCounts.unread_messages),
  };

  const activeMatches: BootstrapActiveMatchPayload[] = Array.isArray(record.active_matches)
    ? record.active_matches
        .map((entry): BootstrapActiveMatchPayload | null => {
          if (!entry || typeof entry !== 'object') return null;
          const m = entry as Record<string, unknown>;
          const matchId = asNullableString(m.match_id);
          const peerId = asNullableString(m.peer_id);
          if (!matchId || !peerId) return null;
          return {
            match_id: matchId,
            peer_id: peerId,
            peer_name: asNullableString(m.peer_name),
            peer_avatar_url: asNullableString(m.peer_avatar_url),
            peer_is_online: asNullableBoolean(m.peer_is_online),
            status: asNullableString(m.status),
            expires_at: asNullableString(m.expires_at),
            ended_at: asNullableString(m.ended_at),
            last_message: typeof m.last_message === 'string' ? m.last_message : null,
            last_message_has_image: asNullableBoolean(m.last_message_has_image),
            last_message_at: asNullableString(m.last_message_at),
            unread_count: asNonNegativeInt(m.unread_count),
          };
        })
        .filter((item): item is BootstrapActiveMatchPayload => item !== null)
    : [];

  return {
    server_time: serverTime,
    app_config: appConfig,
    profile,
    location,
    counts,
    active_matches: activeMatches,
  };
}

/**
 * Converts the `profile` + `location` sections of `get_app_bootstrap()` into the app's
 * standard `RawSupabaseProfileRow` shape so existing profile hydration logic is reused 1:1.
 */
export function mapBootstrapProfileToRow(
  profile: BootstrapProfilePayload | null,
  location: BootstrapLocationPayload | null
): RawSupabaseProfileRow | null {
  if (!profile) return null;
  return {
    id: profile.id,
    username: profile.username ?? null,
    nickname: profile.nickname ?? null,
    display_name: profile.display_name ?? null,
    full_name: profile.display_name ?? profile.nickname ?? null,
    profession: profile.profession ?? null,
    category: profile.category ?? null,
    status_note: profile.status_note ?? null,
    avatar_url: profile.avatar_url ?? null,
    avatar_id: profile.avatar_id ?? null,
    photos: profile.photos ?? null,
    age: profile.age ?? null,
    gender: profile.gender ?? null,
    bio: profile.bio ?? null,
    city: profile.city ?? null,
    district: profile.district ?? location?.district ?? null,
    neighborhood: profile.neighborhood ?? location?.neighborhood ?? null,
    is_visible:
      typeof profile.is_visible === 'boolean'
        ? profile.is_visible
        : typeof location?.radar_visible === 'boolean'
          ? location.radar_visible
          : null,
    visible_until: profile.visible_until ?? location?.visible_until ?? null,
    radius_meters: profile.radius_meters ?? null,
    radar_radius: profile.radar_radius ?? null,
    radar_scope: profile.radar_scope ?? null,
    selective_visibility: profile.selective_visibility ?? null,
    show_in_nationwide: profile.show_in_nationwide ?? null,
    theme: profile.theme ?? null,
    onboarding_completed: profile.onboarding_completed ?? null,
    is_frozen: profile.is_frozen ?? null,
    kvkk_accepted_at: profile.kvkk_accepted_at ?? null,
    kvkk_version: profile.kvkk_version ?? null,
    explicit_consent_at: profile.explicit_consent_at ?? null,
  };
}

/**
 * Converts `active_matches` from `get_app_bootstrap()` into the app's `MatchThread[]`
 * contract while preserving waiting-for-partner (`expires_at === null`) vs ticking
 * (`expires_at !== null`) countdown semantics.
 */
export function mapBootstrapMatchesToThreads(
  activeMatches: readonly BootstrapActiveMatchPayload[],
  serverNowMs: number
): MatchThread[] {
  return activeMatches.map((row) => {
    const parsedExpires = parseNullableTimestampMs(row.expires_at) ?? null;
    const parsedEndedAt = parseNullableTimestampMs(row.ended_at) ?? null;
    const parsedLastMsgAt = parseNullableTimestampMs(row.last_message_at) ?? null;

    const rawStatus = (row.status ?? '').trim().toLowerCase();
    const isEnded = rawStatus === 'ended' || parsedEndedAt !== null;
    const isExpired =
      !isEnded &&
      (rawStatus === 'expired' ||
        (parsedExpires !== null && parsedExpires <= serverNowMs));

    const resolvedStatus = isEnded
      ? 'ended'
      : isExpired
        ? 'expired'
        : rawStatus || 'active';

    // When expires_at is present, the match timer has started on the server;
    // when expires_at is null, keep timerStartedAt null (waiting for partner).
    const derivedTimerStartedAt =
      parsedExpires !== null ? Math.max(0, parsedExpires - MATCH_TTL_MS) : null;

    const presetAvatar = findPresetAvatar(row.peer_avatar_url);
    const resolvedAvatarSrc = presetAvatar
      ? presetAvatar.src
      : resolveAvatarUrl(row.peer_avatar_url) || getDefaultAvatarForGender().src;

    const cleanLastText = typeof row.last_message === 'string' ? row.last_message.trim() : '';
    const hasPreview = Boolean(cleanLastText || row.last_message_has_image);
    const previewText = cleanLastText || (row.last_message_has_image ? '📷 Fotoğraf' : '');

    return {
      id: row.match_id,
      profileId: row.peer_id,
      displayName: row.peer_name?.trim() || 'Kullanıcı',
      peerAvatarId: presetAvatar?.id ?? null,
      intent: 'coffee',
      quotedLiveNote: '',
      avatarSrc: resolvedAvatarSrc,
      createdAt: parsedLastMsgAt ?? derivedTimerStartedAt ?? serverNowMs,
      status: resolvedStatus,
      timerStartedAt: derivedTimerStartedAt,
      expiresAt: parsedExpires,
      extendedOnce: false,
      extensionRequestedBy: null,
      endedAt: parsedEndedAt,
      endedBy: null,
      unreadCount: asNonNegativeInt(row.unread_count),
      partnerIsOnline: typeof row.peer_is_online === 'boolean' ? row.peer_is_online : undefined,
      anomalyWarningActive: false,
      isSupabaseMatch: true,
      messages: hasPreview
        ? [
            {
              id: `bootstrap_preview_${row.match_id}`,
              senderId: row.peer_id,
              text: previewText,
              createdAt: parsedLastMsgAt ?? serverNowMs,
            },
          ]
        : [],
    };
  });
}

/**
 * Extracts online peer IDs reported by `get_app_bootstrap().active_matches`.
 */
export function extractBootstrapOnlinePeerIds(
  activeMatches: readonly BootstrapActiveMatchPayload[]
): string[] {
  return activeMatches
    .filter((m) => m.peer_is_online === true && Boolean(m.peer_id))
    .map((m) => m.peer_id);
}
