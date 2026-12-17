/**
 * Crash-safe PWA App Badging utility (`navigator.setAppBadge` / `navigator.clearAppBadge`).
 * Compatible with iOS Safari PWA 16.4+, Android Chrome, desktop PWAs, and browsers
 * that do not implement the Badging API.
 */

export interface BadgingNavigator {
  setAppBadge?: (contents?: number) => Promise<void> | void;
  clearAppBadge?: () => Promise<void> | void;
}

export type AppBadgeSyncResult = 'set' | 'cleared' | 'unsupported';

/**
 * Computes a safe, non-negative integer badge count combining unread in-app
 * notifications and unread chat messages.
 */
export function computeTotalUnreadBadgeCount(
  unreadNotificationsCount: number,
  unreadChatMessagesCount: number
): number {
  const safeNotifs =
    Number.isFinite(unreadNotificationsCount) && unreadNotificationsCount > 0
      ? Math.floor(unreadNotificationsCount)
      : 0;
  const safeChats =
    Number.isFinite(unreadChatMessagesCount) && unreadChatMessagesCount > 0
      ? Math.floor(unreadChatMessagesCount)
      : 0;
  return safeNotifs + safeChats;
}

/**
 * Synchronizes the OS-level PWA icon badge with the live unread count.
 * - `totalUnread > 0` -> calls `navigator.setAppBadge(totalUnread)`
 * - `totalUnread <= 0` -> calls `navigator.clearAppBadge()`
 */
export async function syncAppBadge(
  totalUnread: number,
  nav?: BadgingNavigator | null
): Promise<AppBadgeSyncResult> {
  const targetNav: BadgingNavigator | null =
    nav !== undefined
      ? nav
      : typeof navigator !== 'undefined'
        ? (navigator as unknown as BadgingNavigator)
        : null;

  if (!targetNav) {
    return 'unsupported';
  }

  const normalized =
    Number.isFinite(totalUnread) && totalUnread > 0 ? Math.floor(totalUnread) : 0;

  if (normalized > 0) {
    if ('setAppBadge' in targetNav && typeof targetNav.setAppBadge === 'function') {
      try {
        await targetNav.setAppBadge(normalized);
        return 'set';
      } catch {
        return 'unsupported';
      }
    }
    return 'unsupported';
  }

  if ('clearAppBadge' in targetNav && typeof targetNav.clearAppBadge === 'function') {
    try {
      await targetNav.clearAppBadge();
      return 'cleared';
    } catch {
      return 'unsupported';
    }
  }

  if ('setAppBadge' in targetNav && typeof targetNav.setAppBadge === 'function') {
    try {
      await targetNav.setAppBadge(0);
      return 'cleared';
    } catch {
      return 'unsupported';
    }
  }

  return 'unsupported';
}

/**
 * Immediately clears the OS-level PWA icon badge (e.g., on logout or all-read state).
 */
export async function clearAppBadge(nav?: BadgingNavigator | null): Promise<AppBadgeSyncResult> {
  return syncAppBadge(0, nav);
}
