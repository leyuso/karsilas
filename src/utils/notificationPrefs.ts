export type ProfileSettingsModalId =
  | null
  | 'blocked'
  | 'muted_requests'
  | 'password'
  | 'notifications'
  | 'help'
  | 'privacy'
  | 'delete';

export interface BlockedUserSummary {
  id: string;
  displayName: string;
  areaLabel: string;
  avatarUrl?: string | null;
}

export interface NotificationPrefs {
  enabled: boolean;
  soundEnabled: boolean;
  newMatches: boolean;
  messages: boolean;
  radarTimerReminder: boolean;
}

export const NOTIF_STORAGE_KEY = 'karsilas_notif_prefs_v2';

export function loadNotificationPrefs(): NotificationPrefs {
  const defaults: NotificationPrefs = {
    enabled: true,
    soundEnabled: true,
    newMatches: true,
    messages: true,
    radarTimerReminder: true,
  };
  try {
    if (typeof window === 'undefined') return defaults;
    const raw = window.localStorage.getItem(NOTIF_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<NotificationPrefs>;
    return {
      enabled: parsed.enabled ?? true,
      soundEnabled: parsed.soundEnabled ?? true,
      newMatches: parsed.newMatches ?? true,
      messages: parsed.messages ?? true,
      radarTimerReminder: parsed.radarTimerReminder ?? true,
    };
  } catch {
    return defaults;
  }
}

export function saveNotificationPrefs(prefs: NotificationPrefs): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(prefs));
    }
  } catch {
    // ignore storage errors
  }
}
