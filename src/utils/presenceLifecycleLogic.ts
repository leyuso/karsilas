/**
 * Pure presence heartbeat throttling & ended-chat error detection helpers.
 *
 * Backend `heartbeat_my_presence` enforces 15 calls / 300s.
 * Throttling online (`true`) heartbeats to at most once every 30s guarantees
 * <= 10 calls / 300s even across rapid mobile lock/unlock cycles, while
 * offline (`false`) signals on `visibilitychange(hidden)` / `pagehide` / logout
 * are ALWAYS dispatched immediately without throttling so push notifications
 * are never falsely suppressed.
 */

export const PRESENCE_ONLINE_THROTTLE_MS = 30_000;

/**
 * Returns true if an online (`heartbeat_my_presence(true)`) call is permitted
 * under the 30-second client-side throttle window.
 */
export function shouldSendOnlinePresenceHeartbeat(
  lastOnlineSentAtMs: number | null | undefined,
  nowMs: number,
  throttleMs: number = PRESENCE_ONLINE_THROTTLE_MS
): boolean {
  if (lastOnlineSentAtMs === null || lastOnlineSentAtMs === undefined) {
    return true;
  }
  if (!Number.isFinite(lastOnlineSentAtMs) || !Number.isFinite(nowMs)) {
    return true;
  }
  return nowMs - lastOnlineSentAtMs >= Math.max(0, throttleMs);
}

/**
 * Returns true when a backend error message indicates the chat/match has already
 * expired or been ended/deleted by the partner.
 */
export function isEndedMatchErrorText(message: string | null | undefined): boolean {
  if (!message) return false;
  const lower = message.toLocaleLowerCase('tr-TR');
  return (
    lower.includes('expired') ||
    lower.includes('sona erdi') ||
    lower.includes('süresi doldu') ||
    lower.includes('sonlandırıldı') ||
    lower.includes('match not found') ||
    lower.includes('sohbet bulunamadı')
  );
}
