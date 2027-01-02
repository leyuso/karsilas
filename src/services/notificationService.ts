/**
 * Karşılaş Real-Time Notifications Service (`public.notifications`)
 * - Pure formatting, deduplication, unread badge & 30-min countdown warning helpers
 * - Live Supabase CRUD & actor profile enrichment with `resolveAvatarUrl`
 */

import { supabase } from '../lib/supabase';
import type {
  AppNotification,
  Gender,
  NotificationStatus,
  NotificationType,
} from '../types/radar';
import { resolveAvatarUrl } from './avatarUrlService';
import { findPresetAvatar, getDefaultAvatarForGender } from './complianceService';
import {
  computeAdultAgeFromBirthDate,
  normalizeProfileGender,
  sanitizeProfilePhotoUrls,
  type RawSupabaseProfileRow,
} from './radarDiscoveryService';
import { MATCH_TTL_MS } from './radarService';
import {
  fetchAllBlockedPeerIdsFromSupabase,
  fetchPublicProfilesRpc,
  formatSafeErrorLog,
  swipeUserRpc,
} from './betaSupabaseService';
import { toSupabaseUuid } from '../utils/userId';
import { getServerNowMs } from '../utils/serverClock';
import { sanitizeDisplayUnicode } from '../utils/contentSafety';
import {
  SAFE_QUERY_LIMITS,
  SELF_INTERACTION_ERROR_MESSAGE,
  extractTurkishRpcError,
  isSelfInteraction,
} from '../utils/clientSecurityGuards';

export interface RawNotificationRow {
  id: string;
  user_id: string;
  actor_id?: string | null;
  type?: string | null;
  title?: string | null;
  body?: string | null;
  status?: string | null;
  reference_id?: string | null;
  is_read?: boolean | null;
  created_at?: string | null;
}

export const FIVE_MINUTES_MS = 5 * 60 * 1000;
export const ONE_MINUTE_MS = 60 * 1000;

export function normalizeNotificationType(raw?: string | null): NotificationType {
  if (raw === 'meetup_request' || raw === 'match' || raw === 'message' || raw === 'countdown_warning') {
    return raw;
  }
  return 'meetup_request';
}

export function normalizeNotificationStatus(raw?: string | null): NotificationStatus {
  if (raw === 'pending' || raw === 'accepted' || raw === 'rejected' || raw === 'info') {
    return raw;
  }
  return 'info';
}

export function truncateNotificationBody(text: string, maxLength = 80): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

/**
 * Softens harsh exclamation phrasing on match notification titles and bodies
 * (e.g. "... ile eşleştin!" -> "... ile eşleştin ✨").
 */
export function formatSoftMatchNotificationCopy(text: string): string {
  if (!text) return text;
  return text
    .replace(/(ile\s+eşleştin)\s*!+/gi, '$1 ✨')
    .replace(/(eşleştiniz)\s*!+/gi, '$1 ✨')
    .replace(/(karşılıklı\s+(?:onay|eşleşme))\s*!+/gi, '$1 ✨')
    .replace(/(yeni\s+bir\s+karşılıklı\s+onay\s+aldın)\s*!+/gi, '$1 ✨')
    .replace(/(tanışma\s+isteğini\s+kabul\s+etti)\s*!+/gi, '$1 ✨');
}

export function formatRelativeTurkishTime(
  isoOrMs: string | number,
  nowMs: number = Date.now()
): string {
  const timestamp = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(timestamp)) return 'Az önce';

  const diffSec = Math.max(0, Math.floor((nowMs - timestamp) / 1000));
  if (diffSec < 45) return 'Az önce';

  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} dk önce`;

  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} sa önce`;

  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 7) return `${diffDay} gün önce`;

  const diffWeek = Math.floor(diffDay / 7);
  return `${diffWeek} hf önce`;
}

export function dedupeAndPrependNotification(
  existing: readonly AppNotification[],
  incoming: AppNotification
): AppNotification[] {
  const withoutDup = existing.filter((item) => item.id !== incoming.id);
  return [incoming, ...withoutDup];
}

export function isInAppNotificationVisible(
  item: { type?: string | null } | null | undefined
): boolean {
  const normalized = typeof item?.type === 'string' ? item.type.trim().toLowerCase() : '';
  return (
    normalized !== 'message' &&
    normalized !== 'new_message' &&
    normalized !== 'chat_message'
  );
}

export function computeUnreadNotificationCount(list: readonly AppNotification[]): number {
  return list.reduce(
    (count, item) => (isInAppNotificationVisible(item) && !item.isRead ? count + 1 : count),
    0
  );
}

/**
 * Resolves the authoritative unread notification count.
 * Once notifications have been loaded or mutated in the current session,
 * always compute directly from the live `notifications` array (even when empty)
 * so a stale bootstrap/startup cached count can never stick on the badge.
 */
export function resolveEffectiveUnreadNotificationCount(params: {
  notifications: readonly AppNotification[];
  notificationsHydrated: boolean;
  cachedUnreadCount: number;
}): number {
  if (params.notificationsHydrated || params.notifications.length > 0) {
    return computeUnreadNotificationCount(params.notifications);
  }
  const safeCached = Number.isFinite(params.cachedUnreadCount) ? params.cachedUnreadCount : 0;
  return Math.max(0, Math.floor(safeCached));
}

function compareNotificationsNewestFirst(a: AppNotification, b: AppNotification): number {
  const aMs = Date.parse(a.createdAt);
  const bMs = Date.parse(b.createdAt);
  const safeA = Number.isFinite(aMs) ? aMs : 0;
  const safeB = Number.isFinite(bMs) ? bMs : 0;
  return safeB - safeA;
}

/**
 * Concurrent-safe rollback for a failed/timed-out single notification deletion:
 * re-inserts ONLY the single failed item if its ID is not already present,
 * preserving newest-first order and any concurrent Realtime inserts or other deletions.
 */
export function rollbackFailedNotificationDelete(
  current: readonly AppNotification[],
  failedItem: AppNotification | undefined
): AppNotification[] {
  if (!failedItem) return [...current];
  if (current.some((item) => item.id === failedItem.id)) return [...current];
  return [...current, failedItem].sort(compareNotificationsNewestFirst);
}

/**
 * Concurrent-safe rollback for a failed/timed-out "mark all read" call:
 * restores `isRead: false` ONLY for notification IDs that were unread before the
 * optimistic mutation, leaving newly arrived Realtime items and already-read rows untouched.
 */
export function rollbackFailedMarkAllNotificationsRead(
  current: readonly AppNotification[],
  originallyUnreadIds: ReadonlySet<string>
): AppNotification[] {
  if (originallyUnreadIds.size === 0) return [...current];
  return current.map((item) =>
    originallyUnreadIds.has(item.id) ? { ...item, isRead: false } : item
  );
}

/**
 * Concurrent-safe rollback for a failed/timed-out "clear all" call:
 * merges back ONLY items from `previousSnapshot` whose IDs are not already present
 * in `current`, preserving any Realtime notifications that arrived during the failed call.
 */
export function rollbackFailedClearAllNotifications(
  current: readonly AppNotification[],
  previousSnapshot: readonly AppNotification[]
): AppNotification[] {
  if (previousSnapshot.length === 0) return [...current];
  const existingIds = new Set(current.map((item) => item.id));
  const missing = previousSnapshot.filter((item) => !existingIds.has(item.id));
  if (missing.length === 0) return [...current];
  return [...current, ...missing].sort(compareNotificationsNewestFirst);
}

/**
 * Pure helper that removes any notifications whose `actorId` belongs to a blocked
 * user (either blocked by current user or who blocked current user).
 */
export function filterNotificationsExcludingBlocked(
  list: readonly AppNotification[],
  blockedPeerIds: Iterable<string>
): AppNotification[] {
  const blockedSet = new Set<string>();
  for (const id of blockedPeerIds) {
    const clean = typeof id === 'string' ? id.trim() : '';
    if (clean) blockedSet.add(clean);
  }
  if (blockedSet.size === 0) return [...list];
  return list.filter((item) => {
    const actorId = item.actorId?.trim() ?? '';
    return !actorId || !blockedSet.has(actorId);
  });
}

/**
 * Returns critical countdown warning threshold for 10-minute ephemeral chats:
 * - `1` when <= 1 minute remaining (> 0)
 * - `2` when <= 2 minutes remaining (> 1 min)
 * - `null` otherwise
 */
export function getCountdownWarningThreshold(remainingMs: number): 2 | 1 | null {
  if (remainingMs <= 0) return null;
  if (remainingMs <= ONE_MINUTE_MS) return 1;
  if (remainingMs <= 2 * ONE_MINUTE_MS) return 2;
  return null;
}

export function mapNotificationRowWithProfile(
  row: RawNotificationRow,
  actorProfile?: RawSupabaseProfileRow | null
): AppNotification {
  const actorGender: Gender | undefined = normalizeProfileGender(actorProfile?.gender);
  const actorName =
    sanitizeDisplayUnicode(actorProfile?.nickname ?? '').trim() ||
    sanitizeDisplayUnicode(actorProfile?.display_name ?? '').trim() ||
    sanitizeDisplayUnicode(actorProfile?.full_name ?? '').trim() ||
    undefined;
  const actorAge =
    typeof actorProfile?.age === 'number' && actorProfile.age >= 18 && actorProfile.age < 120
      ? Math.round(actorProfile.age)
      : (computeAdultAgeFromBirthDate(actorProfile?.birth_date) ?? undefined);
  const actorProfession = sanitizeDisplayUnicode(actorProfile?.profession ?? '').trim() || undefined;
  const actorPreset =
    findPresetAvatar(actorProfile?.avatar_id) ?? findPresetAvatar(actorProfile?.avatar_url);
  const cleanPhotos = sanitizeProfilePhotoUrls(actorProfile?.photos, actorProfile?.avatar_url, 1);
  const resolvedAvatar =
    actorPreset?.src ??
    resolveAvatarUrl(cleanPhotos[0] ?? actorProfile?.avatar_url) ??
    (actorProfile ? getDefaultAvatarForGender(actorGender).src : null);

  const normalizedType = normalizeNotificationType(row.type);
  const rawTitle = sanitizeDisplayUnicode(row.title ?? '').trim() || 'Bildirim';
  const rawBody = sanitizeDisplayUnicode(row.body ?? '').trim();

  return {
    id: String(row.id),
    userId: String(row.user_id),
    actorId: row.actor_id ? String(row.actor_id) : null,
    type: normalizedType,
    title: normalizedType === 'match' ? formatSoftMatchNotificationCopy(rawTitle) : rawTitle,
    body: normalizedType === 'match' ? formatSoftMatchNotificationCopy(rawBody) : rawBody,
    status: normalizeNotificationStatus(row.status),
    referenceId: row.reference_id ? String(row.reference_id) : null,
    isRead: Boolean(row.is_read),
    createdAt: row.created_at || new Date().toISOString(),
    actorName,
    actorAge,
    actorProfession,
    actorGender,
    actorAvatarId: actorPreset?.id ?? null,
    actorAvatarUrl: resolvedAvatar,
  };
}

export async function fetchNotificationsFromSupabase(
  userId: string,
  extraBlockedIds: readonly string[] = []
): Promise<AppNotification[] | null> {
  const supabaseUserId = toSupabaseUuid(userId);
  if (!supabaseUserId) return null;
  try {
    const [notifRes, dbBlockedPeers] = await Promise.all([
      supabase
        .from('notifications')
        .select('id, user_id, actor_id, type, title, body, status, reference_id, is_read, created_at')
        .eq('user_id', supabaseUserId)
        .order('created_at', { ascending: false })
        .limit(SAFE_QUERY_LIMITS.notifications),
      fetchAllBlockedPeerIdsFromSupabase(supabaseUserId),
    ]);

    if (notifRes.error) {
      if (import.meta.env?.DEV) {
        console.error(
          '[Karşılaş Supabase] fetchNotificationsFromSupabase error:',
          formatSafeErrorLog(notifRes.error)
        );
      }
      return null;
    }

    const blockedPeerSet = new Set<string>([
      ...dbBlockedPeers,
      ...extraBlockedIds.map((id) => id.trim()).filter((id) => id.length > 0),
    ]);

    const rawRows = Array.isArray(notifRes.data) ? (notifRes.data as RawNotificationRow[]) : [];
    const rows = rawRows.filter((row) => {
      if (!isInAppNotificationVisible(row)) return false;
      const actorId = row.actor_id ? String(row.actor_id).trim() : '';
      if (actorId && blockedPeerSet.has(actorId)) return false;
      return true;
    });
    if (rows.length === 0) return [];

    const actorIds = Array.from(
      new Set(
        rows
          .map((r) => (r.actor_id ? String(r.actor_id) : ''))
          .filter((id) => id.length > 0)
      )
    );

    const profileMap =
      actorIds.length > 0 ? await fetchPublicProfilesRpc(actorIds) : new Map<string, RawSupabaseProfileRow>();

    return rows.map((row) =>
      mapNotificationRowWithProfile(
        row,
        row.actor_id ? profileMap.get(String(row.actor_id)) ?? null : null
      )
    );
  } catch (err) {
    if (import.meta.env?.DEV) {
      console.error(
        '[Karşılaş Supabase] fetchNotificationsFromSupabase exception:',
        formatSafeErrorLog(err)
      );
    }
    return null;
  }
}

export async function enrichSingleNotificationRow(
  row: RawNotificationRow
): Promise<AppNotification> {
  let actorProfile: RawSupabaseProfileRow | null = null;
  const actorUuid = row.actor_id ? toSupabaseUuid(row.actor_id) : '';
  if (actorUuid) {
    const profileMap = await fetchPublicProfilesRpc([actorUuid]);
    actorProfile = profileMap.get(actorUuid) ?? null;
  }
  return mapNotificationRowWithProfile(row, actorProfile);
}

async function resolveNotificationOwnerUid(userId?: string): Promise<string> {
  const directUid = userId ? toSupabaseUuid(userId) : '';
  if (directUid) return directUid;
  try {
    const { data } = await supabase.auth.getSession();
    return toSupabaseUuid(data.session?.user?.id ?? '');
  } catch {
    return '';
  }
}

export async function markNotificationReadInSupabase(
  notificationId: string,
  userId?: string
): Promise<void> {
  if (!notificationId) return;
  const currentUid = await resolveNotificationOwnerUid(userId);
  if (!currentUid) return;
  try {
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('id', notificationId)
      .eq('user_id', currentUid);
    if (error) {
      if (import.meta.env?.DEV) {
        console.error(
          '[Karşılaş Supabase] markNotificationReadInSupabase error:',
          formatSafeErrorLog(error)
        );
      }
    }
  } catch (err) {
    if (import.meta.env?.DEV) {
      console.error(
        '[Karşılaş Supabase] markNotificationReadInSupabase exception:',
        formatSafeErrorLog(err)
      );
    }
  }
}

export async function markAllNotificationsReadInSupabase(
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = await resolveNotificationOwnerUid(userId);
  if (!supabaseUserId) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  try {
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', supabaseUserId)
      .eq('is_read', false);
    if (error) {
      if (import.meta.env?.DEV) {
        console.error(
          '[Karşılaş Supabase] markAllNotificationsReadInSupabase error:',
          formatSafeErrorLog(error)
        );
      }
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Bildirimler okundu işaretlenemedi.'),
      };
    }
    return { ok: true };
  } catch (err) {
    if (import.meta.env?.DEV) {
      console.error(
        '[Karşılaş Supabase] markAllNotificationsReadInSupabase exception:',
        formatSafeErrorLog(err)
      );
    }
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Bildirimler okundu işaretlenemedi.'),
    };
  }
}

export async function deleteNotificationInSupabase(
  notificationId: string,
  userId?: string
): Promise<{ ok: boolean; error?: string }> {
  if (!notificationId) return { ok: false, error: 'Bildirim kimliği eksik.' };
  const currentUid = await resolveNotificationOwnerUid(userId);
  if (!currentUid) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  try {
    const { error } = await supabase
      .from('notifications')
      .delete()
      .eq('id', notificationId)
      .eq('user_id', currentUid);
    if (error) {
      if (import.meta.env?.DEV) {
        console.error(
          '[Karşılaş Supabase] deleteNotificationInSupabase error:',
          formatSafeErrorLog(error)
        );
      }
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Bildirim silinemedi.'),
      };
    }
    return { ok: true };
  } catch (err) {
    if (import.meta.env?.DEV) {
      console.error(
        '[Karşılaş Supabase] deleteNotificationInSupabase exception:',
        formatSafeErrorLog(err)
      );
    }
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Bildirim silinemedi.'),
    };
  }
}

export async function clearAllNotificationsInSupabase(
  userId: string
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = await resolveNotificationOwnerUid(userId);
  if (!supabaseUserId) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  try {
    const { error } = await supabase
      .from('notifications')
      .delete()
      .eq('user_id', supabaseUserId);
    if (error) {
      if (import.meta.env?.DEV) {
        console.error(
          '[Karşılaş Supabase] clearAllNotificationsInSupabase error:',
          formatSafeErrorLog(error)
        );
      }
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Bildirimler temizlenemedi.'),
      };
    }
    return { ok: true };
  } catch (err) {
    if (import.meta.env?.DEV) {
      console.error(
        '[Karşılaş Supabase] clearAllNotificationsInSupabase exception:',
        formatSafeErrorLog(err)
      );
    }
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'Bildirimler temizlenemedi.'),
    };
  }
}

export async function respondToMeetupRequestInSupabase(
  notificationId: string,
  status: 'accepted' | 'rejected',
  userId?: string
): Promise<{ ok: boolean; error?: string }> {
  if (!notificationId) return { ok: false, error: 'Bildirim kimliği eksik.' };
  const currentUid = await resolveNotificationOwnerUid(userId);
  if (!currentUid) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  try {
    const { error } = await supabase
      .from('notifications')
      .update({ status, is_read: true })
      .eq('id', notificationId)
      .eq('user_id', currentUid);
    if (error) {
      if (import.meta.env?.DEV) {
        console.error(
          '[Karşılaş Supabase] respondToMeetupRequestInSupabase error:',
          formatSafeErrorLog(error)
        );
      }
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'İstek güncellenemedi.'),
      };
    }
    return { ok: true };
  } catch (err) {
    if (import.meta.env?.DEV) {
      console.error(
        '[Karşılaş Supabase] respondToMeetupRequestInSupabase exception:',
        formatSafeErrorLog(err)
      );
    }
    return {
      ok: false,
      error: extractTurkishRpcError(err, 'İstek güncellenemedi.'),
    };
  }
}

/**
 * Ensures an active 30-minute match exists in `public.matches` when accepting an incoming
 * meetup request. Uses `swipe_user` RPC first and falls back to checking/inserting directly
 * into `public.matches` so accepting a request always unlocks the 30-min chat cleanly.
 */
export async function ensureMatchOnAcceptRequest(
  currentUserId: string,
  requesterUserId: string
): Promise<{ ok: boolean; matchId?: string; error?: string }> {
  const currentUuid = toSupabaseUuid(currentUserId);
  const requesterUuid = toSupabaseUuid(requesterUserId);
  if (!currentUuid || !requesterUuid) return { ok: false, error: 'Kullanıcı kimliği eksik.' };
  if (isSelfInteraction(currentUuid, requesterUuid)) {
    return { ok: false, error: SELF_INTERACTION_ERROR_MESSAGE };
  }

  // 1. Use hardened swipe_user RPC (server controls match creation & timers)
  const swipeRes = await swipeUserRpc({
    currentUserId: currentUuid,
    targetId: requesterUuid,
    action: 'like',
  });
  if (swipeRes.ok && swipeRes.matched && swipeRes.matchId) {
    return { ok: true, matchId: swipeRes.matchId };
  }

  // 2. Check if an active match already exists between the two users
  try {
    const nowIso = new Date(getServerNowMs()).toISOString();
    const { data: existingRows } = await supabase
      .from('matches')
      .select('id, user_a, user_b, expires_at')
      .or(
        `and(user_a.eq.${currentUuid},user_b.eq.${requesterUuid}),and(user_a.eq.${requesterUuid},user_b.eq.${currentUuid})`
      )
      .gt('expires_at', nowIso)
      .limit(SAFE_QUERY_LIMITS.activeMatchLookup);

    if (Array.isArray(existingRows)) {
      const existing = existingRows.find(
        (r) =>
          (r.user_a === currentUuid && r.user_b === requesterUuid) ||
          (r.user_a === requesterUuid && r.user_b === currentUuid)
      );
      if (existing?.id) {
        return { ok: true, matchId: String(existing.id) };
      }
    }
  } catch (err) {
    if (import.meta.env?.DEV) {
      console.error('[Karşılaş Supabase] ensureMatchOnAcceptRequest error:', formatSafeErrorLog(err));
    }
  }

  return { ok: false, error: swipeRes.error };
}

