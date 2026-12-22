export interface AppConfig {
  signups_enabled: boolean;
  nationwide_feed_enabled: boolean;
  chat_enabled: boolean;
  maintenance_message: string | null;
}

export interface LiveCommunityStats {
  online_now: number;
  matches_7d: number;
}

export const DEFAULT_APP_CONFIG: Readonly<AppConfig> = {
  signups_enabled: true,
  nationwide_feed_enabled: true,
  chat_enabled: true,
  maintenance_message: null,
};

export const DEFAULT_SIGNUPS_DISABLED_MESSAGE = 'Yeni kayıtlar kısa süreliğine durduruldu.';
export const DEFAULT_NATIONWIDE_DISABLED_MESSAGE =
  'Türkiye genelinde akışı kısa süreliğine bakımda.';
export const DEFAULT_CHAT_DISABLED_MESSAGE = 'Sohbet servisi kısa süreliğine bakımda.';

export const COMMUNITY_STATS_MIN_ONLINE = 10;
export const COMMUNITY_STATS_MIN_MATCHES_7D = 5;

/**
 * Fail-open parser for `public.app_config`. Any missing/invalid fields default to `true`.
 */
export function normalizeAppConfig(raw: unknown): AppConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_APP_CONFIG };
  }
  const rec = raw as Record<string, unknown>;
  const msg =
    typeof rec.maintenance_message === 'string' && rec.maintenance_message.trim().length > 0
      ? rec.maintenance_message.trim()
      : null;

  return {
    signups_enabled: typeof rec.signups_enabled === 'boolean' ? rec.signups_enabled : true,
    nationwide_feed_enabled:
      typeof rec.nationwide_feed_enabled === 'boolean' ? rec.nationwide_feed_enabled : true,
    chat_enabled: typeof rec.chat_enabled === 'boolean' ? rec.chat_enabled : true,
    maintenance_message: msg,
  };
}

function toNonNegativeInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.floor(value));
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return Math.max(0, Math.floor(parsed));
    }
  }
  return 0;
}

export function normalizeLiveCommunityStats(raw: unknown): LiveCommunityStats | null {
  const row = Array.isArray(raw) ? raw[0] : raw;
  if (!row || typeof row !== 'object') return null;
  const rec = row as Record<string, unknown>;
  return {
    online_now: toNonNegativeInt(rec.online_now),
    matches_7d: toNonNegativeInt(rec.matches_7d),
  };
}

/**
 * Formats the subtle live community stats pill label ONLY when real metrics meet thresholds:
 * `online_now >= 10` OR `matches_7d >= 5`. Returns `null` below threshold so UI renders nothing.
 */
export function formatLiveCommunityStatsPill(stats: LiveCommunityStats | null): string | null {
  if (!stats) return null;
  const parts: string[] = [];
  if (stats.online_now >= COMMUNITY_STATS_MIN_ONLINE) {
    parts.push(`Şu an ${stats.online_now} kişi çevrimiçi`);
  }
  if (stats.matches_7d >= COMMUNITY_STATS_MIN_MATCHES_7D) {
    parts.push(`Bu hafta ${stats.matches_7d} eşleşme`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}
