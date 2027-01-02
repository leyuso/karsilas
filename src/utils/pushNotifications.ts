import { supabase } from '../lib/supabase';
import { parseMissingColumnFromPostgrestError } from '../services/radarDiscoveryService';
import { extractTurkishRpcError } from './clientSecurityGuards';
import { toSupabaseUuid } from './userId';

export type PushSubscriptionStatus =
  | 'loading'
  | 'unsupported'
  | 'denied'
  | 'subscribed'
  | 'unsubscribed';

export interface PushStatusMeta {
  label: string;
  description: string;
  hint?: string;
  canToggle: boolean;
  checked: boolean;
}

export interface PushActionResult {
  ok: boolean;
  status: PushSubscriptionStatus;
  error?: string;
}

export interface SerializedPushSubscription {
  endpoint: string;
  p256dh: string | null;
  auth: string | null;
  subscription: PushSubscriptionJSON;
}

// PUSH-01: Per-session guard so silent granted-permission sync writes at most once per session
let syncedPushSessionUserId: string | null = null;
let inFlightPushSessionSync: {
  userId: string;
  promise: Promise<{ synced: boolean }>;
} | null = null;

export function resetPushSessionSyncFlag(): void {
  syncedPushSessionUserId = null;
  inFlightPushSessionSync = null;
}

export function hasSyncedPushForSession(userId: string): boolean {
  const normalized = toSupabaseUuid(userId);
  return Boolean(normalized && syncedPushSessionUserId === normalized);
}

/**
 * Pure, testable helper for multi-device push cleanup:
 * deletes ONLY the current device's `endpoint` row from `push_subscriptions`
 * and unsubscribes locally inside `try/catch` so other devices stay active
 * and sign-out / deactivation is never blocked by push errors.
 */
export async function unsubscribeCurrentDeviceSubscription(deps: {
  getSubscription: () => Promise<MinimalPushSubscription | null>;
  deleteEndpointRow: (endpoint: string) => Promise<{ error: unknown | null }>;
}): Promise<{
  ok: boolean;
  hadLocalSubscription: boolean;
  deletedEndpoint: string | null;
  error?: unknown;
}> {
  let subscription: MinimalPushSubscription | null = null;
  try {
    subscription = await deps.getSubscription();
  } catch (err) {
    return { ok: false, hadLocalSubscription: false, deletedEndpoint: null, error: err };
  }

  const endpoint =
    typeof subscription?.endpoint === 'string' ? subscription.endpoint.trim() : '';

  if (!subscription || !endpoint) {
    // PUSH-01: Never fall back to deleting all rows for `user_id` — keep other devices active!
    return { ok: true, hadLocalSubscription: false, deletedEndpoint: null };
  }

  let dbError: unknown = null;
  let localError: unknown = null;

  // Always unsubscribe browser PushManager locally first (endpoint string is already captured)
  // so slow or failing network deletes during sign-out never leave this device receiving pushes.
  try {
    await subscription.unsubscribe();
  } catch (err) {
    localError = err;
  }

  try {
    const res = await deps.deleteEndpointRow(endpoint);
    if (res?.error) {
      dbError = res.error;
    }
  } catch (err) {
    dbError = err;
  }

  if (dbError) {
    return {
      ok: false,
      hadLocalSubscription: true,
      deletedEndpoint: null,
      error: dbError,
    };
  }

  return {
    ok: !localError,
    hadLocalSubscription: true,
    deletedEndpoint: endpoint,
    ...(localError ? { error: localError } : {}),
  };
}

/**
 * Pure URL-safe Base64 -> Uint8Array converter required by `pushManager.subscribe({ applicationServerKey })`.
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64String.trim();
  const padding = '='.repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, '+').replace(/_/g, '/');

  const rawData =
    typeof atob === 'function'
      ? atob(base64)
      : Buffer.from(base64, 'base64').toString('binary');

  const output = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i += 1) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

/**
 * Normalizes a URL-safe or standard Base64 string into unpadded URL-safe Base64
 * for deterministic VAPID public key comparison across Android and iOS browsers.
 */
export function normalizeVapidKeyBase64Url(value: string): string {
  return value.trim().replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Converts an ArrayBuffer or ArrayBufferView (such as `subscription.options.applicationServerKey`)
 * into an unpadded URL-safe Base64 string.
 */
export function arrayBufferToUrlBase64(buffer: ArrayBuffer | ArrayBufferView): string {
  const bytes =
    buffer instanceof Uint8Array
      ? buffer
      : ArrayBuffer.isView(buffer)
        ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
        : new Uint8Array(buffer);

  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }

  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');

  return normalizeVapidKeyBase64Url(base64);
}

/**
 * Checks whether an existing browser PushSubscription was created with the exact
 * active `VITE_VAPID_PUBLIC_KEY`. Returns `false` if `applicationServerKey` is
 * missing or differs (e.g. after migrating domains or rotating VAPID keys).
 */
export function doesPushSubscriptionMatchVapidKey(
  subscription: { options?: { applicationServerKey?: ArrayBuffer | ArrayBufferView | null } | null } | null | undefined,
  expectedVapidPublicKey: string
): boolean {
  const expectedNormalized = normalizeVapidKeyBase64Url(expectedVapidPublicKey);
  if (!expectedNormalized) return false;

  const existingKey = subscription?.options?.applicationServerKey;
  if (!existingKey) return false;

  try {
    const expectedCanonical = arrayBufferToUrlBase64(urlBase64ToUint8Array(expectedNormalized));
    return arrayBufferToUrlBase64(existingKey) === expectedCanonical;
  } catch {
    return false;
  }
}

export interface MinimalPushSubscription {
  endpoint: string;
  options?: { applicationServerKey?: ArrayBuffer | ArrayBufferView | null } | null;
  unsubscribe: () => Promise<boolean>;
  toJSON: () => PushSubscriptionJSON;
}

export interface MinimalPushManager<TSub extends MinimalPushSubscription = PushSubscription> {
  getSubscription: () => Promise<TSub | null>;
  subscribe: (options: PushSubscriptionOptionsInit) => Promise<TSub>;
}

/**
 * Guarantees a browser PushSubscription bound to the exact active `vapidPublicKey`.
 * If an existing subscription has a missing or mismatched `applicationServerKey`,
 * unsubscribes it first and creates a fresh subscription.
 */
export async function ensureFreshPushSubscription<
  TSub extends MinimalPushSubscription = PushSubscription,
>(
  pushManager: MinimalPushManager<TSub>,
  vapidPublicKey: string
): Promise<{
  subscription: TSub;
  resubscribed: boolean;
  replacedEndpoint: string | null;
}> {
  const cleanedKey = vapidPublicKey.trim();
  if (!cleanedKey) {
    throw new Error('Missing VITE_VAPID_PUBLIC_KEY');
  }

  const existingSub = await pushManager.getSubscription();
  if (existingSub && doesPushSubscriptionMatchVapidKey(existingSub, cleanedKey)) {
    return {
      subscription: existingSub,
      resubscribed: false,
      replacedEndpoint: null,
    };
  }

  let replacedEndpoint: string | null = null;
  if (existingSub) {
    replacedEndpoint = existingSub.endpoint || null;
    try {
      await existingSub.unsubscribe();
    } catch (unsubErr) {
      if (import.meta.env?.DEV) {
        console.warn('[Karşılaş Push] Failed to unsubscribe mismatched push subscription:', unsubErr);
      }
    }
  }

  const applicationServerKey = urlBase64ToUint8Array(cleanedKey);
  const freshSubscription = await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });

  return {
    subscription: freshSubscription,
    resubscribed: Boolean(existingSub),
    replacedEndpoint:
      replacedEndpoint && replacedEndpoint !== freshSubscription.endpoint ? replacedEndpoint : null,
  };
}

/**
 * Extracts normalized endpoint, p256dh, auth, and full JSON subscription payload
 * from a browser PushSubscriptionJSON object.
 */
export function extractPushSubscriptionKeys(
  subJson: PushSubscriptionJSON | null | undefined
): SerializedPushSubscription | null {
  const endpoint = typeof subJson?.endpoint === 'string' ? subJson.endpoint.trim() : '';
  if (!endpoint) return null;

  const p256dh =
    typeof subJson?.keys?.p256dh === 'string' && subJson.keys.p256dh.trim()
      ? subJson.keys.p256dh.trim()
      : null;
  const auth =
    typeof subJson?.keys?.auth === 'string' && subJson.keys.auth.trim()
      ? subJson.keys.auth.trim()
      : null;

  return {
    endpoint,
    p256dh,
    auth,
    subscription: {
      endpoint,
      expirationTime: subJson?.expirationTime ?? null,
      keys: {
        ...(p256dh ? { p256dh } : {}),
        ...(auth ? { auth } : {}),
      },
    },
  };
}

/**
 * Maps internal push subscription status to clear Turkish Profile UI copy.
 */
export function getPushStatusMeta(status: PushSubscriptionStatus): PushStatusMeta {
  switch (status) {
    case 'subscribed':
      return {
        label: 'Açık',
        description: 'Karşılaşmalar, mesajlar ve gün içi bildirimler anlık iletilir.',
        canToggle: true,
        checked: true,
      };
    case 'denied':
      return {
        label: 'Tarayıcıdan Engellendi',
        description: 'Bildirim izni bu cihazda engellenmiş görünüyor.',
        hint: 'Tarayıcı veya cihaz ayarlarından bu site için bildirim iznini etkinleştirip sayfayı yenileyerek tekrar açabilirsin.',
        canToggle: false,
        checked: false,
      };
    case 'unsupported':
      return {
        label: 'Desteklenmiyor',
        description: 'Bu tarayıcı anlık bildirimleri desteklemiyor.',
        hint: 'iPhone kullanıyorsan uygulamayı Safari üzerinden Ana Ekrana Ekle diyerek bildirimleri açabilirsin.',
        canToggle: false,
        checked: false,
      };
    case 'loading':
      return {
        label: 'Kontrol ediliyor...',
        description: 'Bildirim durumu kontrol ediliyor.',
        canToggle: false,
        checked: false,
      };
    case 'unsubscribed':
    default:
      return {
        label: 'Kapalı',
        description: 'Anlık bildirimleri açarak çevrendeki hareketliliği kaçırma.',
        canToggle: true,
        checked: false,
      };
  }
}

export function isPushSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  );
}

export async function registerPushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  try {
    await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    return await navigator.serviceWorker.ready;
  } catch (err) {
    if (import.meta.env?.DEV) {
      console.error('[Karşılaş Push] Service Worker registration error:', err);
    }
    return null;
  }
}

export async function getCurrentPushState(): Promise<PushSubscriptionStatus> {
  if (!isPushSupported()) {
    return 'unsupported';
  }
  if (Notification.permission === 'denied') {
    return 'denied';
  }
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const readyReg = registration ?? (await registerPushServiceWorker());
    if (!readyReg) return 'unsubscribed';
    const existing = await readyReg.pushManager.getSubscription();
    return existing ? 'subscribed' : 'unsubscribed';
  } catch (err) {
    if (import.meta.env?.DEV) {
      console.error('[Karşılaş Push] getCurrentPushState error:', err);
    }
    return 'unsubscribed';
  }
}

async function resolvePushSupabaseUserId(explicitUserId?: string | null): Promise<string> {
  const explicit = typeof explicitUserId === 'string' ? toSupabaseUuid(explicitUserId) : '';
  if (explicit) return explicit;
  try {
    const { data } = await supabase.auth.getSession();
    return toSupabaseUuid(data.session?.user?.id ?? '');
  } catch {
    return '';
  }
}

export function isPushSubscriptionRlsConflictError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const rec = error as { code?: unknown; message?: unknown; details?: unknown };
  const code = typeof rec.code === 'string' ? rec.code.trim() : '';
  if (code === '42501') return true;
  const combined = `${typeof rec.message === 'string' ? rec.message : ''} ${
    typeof rec.details === 'string' ? rec.details : ''
  }`.toLowerCase();
  return (
    combined.includes('42501') ||
    combined.includes('row-level security') ||
    combined.includes('permission denied')
  );
}

export interface PushRlsResubscribeContext {
  subscription: MinimalPushSubscription;
  pushManager: MinimalPushManager<MinimalPushSubscription>;
  vapidPublicKey: string;
}

/**
 * Unsubscribes a shared-browser PushSubscription that collided with another user's row
 * under RLS (42501) and creates a single fresh PushSubscription with a new endpoint.
 */
export async function resubscribeAfterPushRlsConflict(
  ctx: PushRlsResubscribeContext
): Promise<SerializedPushSubscription | null> {
  const cleanedKey = ctx.vapidPublicKey.trim();
  if (!cleanedKey) return null;
  try {
    await ctx.subscription.unsubscribe();
  } catch (unsubErr) {
    if (import.meta.env?.DEV) {
      console.warn('[Karşılaş Push] Failed to unsubscribe conflicted push subscription:', unsubErr);
    }
  }
  const applicationServerKey = urlBase64ToUint8Array(cleanedKey);
  const freshSubscription = await ctx.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });
  return extractPushSubscriptionKeys(freshSubscription.toJSON());
}

async function upsertPushSubscriptionRecord(
  userId: string,
  serialized: SerializedPushSubscription,
  resubscribeContext?: PushRlsResubscribeContext,
  hasRetriedRlsConflict = false
): Promise<{ ok: boolean; error?: string }> {
  const supabaseUserId = await resolvePushSupabaseUserId(userId);
  if (!supabaseUserId) {
    return { ok: false, error: 'Bildirim aboneliği için kullanıcı kimliği bulunamadı.' };
  }

  const payload: Record<string, unknown> = {
    user_id: supabaseUserId,
    endpoint: serialized.endpoint,
    p256dh: serialized.p256dh,
    auth: serialized.auth,
    subscription: serialized.subscription,
    updated_at: new Date().toISOString(),
  };

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const { error } = await supabase
      .from('push_subscriptions')
      .upsert(payload, { onConflict: 'endpoint' });

    if (!error) {
      return { ok: true };
    }

    if (import.meta.env?.DEV) {
      console.error('[Karşılaş Push] push_subscriptions upsert error:', error);
    }

    // RLS-02: Shared-browser endpoint collision (42501) -> unsubscribe & re-subscribe once
    if (
      !hasRetriedRlsConflict &&
      resubscribeContext &&
      isPushSubscriptionRlsConflictError(error)
    ) {
      try {
        const freshSerialized = await resubscribeAfterPushRlsConflict(resubscribeContext);
        if (freshSerialized && freshSerialized.endpoint !== serialized.endpoint) {
          return upsertPushSubscriptionRecord(supabaseUserId, freshSerialized, undefined, true);
        }
      } catch (resubErr) {
        if (import.meta.env?.DEV) {
          console.error('[Karşılaş Push] RLS conflict re-subscribe failed:', resubErr);
        }
      }
      return {
        ok: false,
        error: extractTurkishRpcError(error, 'Bildirim aboneliği kaydedilemedi.'),
      };
    }

    const missingCol = parseMissingColumnFromPostgrestError(error.message);
    if (missingCol && missingCol in payload && missingCol !== 'endpoint' && missingCol !== 'user_id') {
      delete payload[missingCol];
      continue;
    }

    return {
      ok: false,
      error: extractTurkishRpcError(error, 'Bildirim aboneliği kaydedilemedi.'),
    };
  }

  return { ok: false, error: 'Bildirim aboneliği kaydedilemedi.' };
}

/**
 * Requests permission, subscribes via PushManager with `VITE_VAPID_PUBLIC_KEY`,
 * and upserts the subscription into Supabase `push_subscriptions` (keyed on `endpoint`).
 */
export async function subscribeToPushNotifications(userId?: string): Promise<PushActionResult> {
  if (!isPushSupported()) {
    return {
      ok: false,
      status: 'unsupported',
      error: 'Bu tarayıcı anlık bildirimleri desteklemiyor.',
    };
  }

  const vapidPublicKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY ?? '').trim();
  if (!vapidPublicKey) {
    if (import.meta.env?.DEV) {
      console.error('[Karşılaş Push] Missing VITE_VAPID_PUBLIC_KEY environment variable.');
    }
    return {
      ok: false,
      status: 'unsubscribed',
      error: 'Bildirim anahtarı yapılandırılmamış. Lütfen daha sonra tekrar dene.',
    };
  }

  const supabaseUserId = await resolvePushSupabaseUserId(userId);
  if (!supabaseUserId) {
    return {
      ok: false,
      status: 'unsubscribed',
      error: 'Bildirimleri açmak için oturumun açık olmalıdır.',
    };
  }

  try {
    let permission = Notification.permission;
    if (permission === 'default') {
      permission = await Notification.requestPermission();
    }

    if (permission === 'denied') {
      return {
        ok: false,
        status: 'denied',
        error: 'Bildirim izni tarayıcı tarafından engellendi.',
      };
    }

    if (permission !== 'granted') {
      return {
        ok: false,
        status: 'unsubscribed',
        error: 'Bildirim izni onaylanmadı.',
      };
    }

    const registration = await registerPushServiceWorker();
    if (!registration) {
      return {
        ok: false,
        status: 'unsubscribed',
        error: 'Bildirim servisi başlatılamadı. Lütfen tekrar dene.',
      };
    }

    const { subscription, replacedEndpoint } = await ensureFreshPushSubscription(
      registration.pushManager,
      vapidPublicKey
    );

    const serialized = extractPushSubscriptionKeys(subscription.toJSON());
    if (!serialized) {
      return {
        ok: false,
        status: 'unsubscribed',
        error: 'Abonelik bilgisi alınamadı.',
      };
    }

    const dbRes = await upsertPushSubscriptionRecord(supabaseUserId, serialized, {
      subscription,
      pushManager: registration.pushManager,
      vapidPublicKey,
    });
    if (!dbRes.ok) {
      return {
        ok: false,
        status: 'unsubscribed',
        error:
          dbRes.error || 'Bildirim aboneliği sunucuya kaydedilemedi. Lütfen tekrar dene.',
      };
    }

    if (replacedEndpoint) {
      const { error: cleanupError } = await supabase
        .from('push_subscriptions')
        .delete()
        .eq('endpoint', replacedEndpoint)
        .eq('user_id', supabaseUserId);
      if (cleanupError) {
        if (import.meta.env?.DEV) {
          console.error(
            '[Karşılaş Push] Failed to delete replaced push subscription endpoint:',
            cleanupError
          );
        }
      }
    }

    syncedPushSessionUserId = supabaseUserId;
    return { ok: true, status: 'subscribed' };
  } catch (err) {
    if (import.meta.env?.DEV) {
      console.error('[Karşılaş Push] subscribeToPushNotifications exception:', err);
    }
    return {
      ok: false,
      status: Notification.permission === 'denied' ? 'denied' : 'unsubscribed',
      error: 'Bildirimler açılamadı. Lütfen tekrar dene.',
    };
  }
}

/**
 * Unsubscribes ONLY the active device's PushSubscription and deletes ONLY that
 * device's `endpoint` row from `push_subscriptions` (preserving user's other devices).
 */
export async function unsubscribeFromPushNotifications(userId?: string): Promise<PushActionResult> {
  resetPushSessionSyncFlag();

  if (!isPushSupported()) {
    return { ok: true, status: 'unsupported' };
  }

  try {
    const registration =
      (await navigator.serviceWorker.getRegistration('/')) ?? null;
    if (!registration) {
      return {
        ok: true,
        status: Notification.permission === 'denied' ? 'denied' : 'unsubscribed',
      };
    }

    let supabaseUserId = '';
    try {
      supabaseUserId = await resolvePushSupabaseUserId(userId);
    } catch {
      supabaseUserId = '';
    }
    const cleanupRes = await unsubscribeCurrentDeviceSubscription({
      getSubscription: () => registration.pushManager.getSubscription(),
      deleteEndpointRow: async (endpoint) => {
        if (!supabaseUserId) {
          return { error: null };
        }
        const { error } = await supabase
          .from('push_subscriptions')
          .delete()
          .eq('endpoint', endpoint)
          .eq('user_id', supabaseUserId);
        return { error: error ?? null };
      },
    });

    if (!cleanupRes.ok && cleanupRes.error) {
      if (import.meta.env?.DEV) {
        console.error('[Karşılaş Push] push_subscriptions delete error:', cleanupRes.error);
      }
      return {
        ok: false,
        status: Notification.permission === 'denied' ? 'denied' : 'unsubscribed',
        error: extractTurkishRpcError(
          cleanupRes.error,
          'Bildirim aboneliği kapatılamadı. Lütfen tekrar dene.'
        ),
      };
    }

    return {
      ok: true,
      status: Notification.permission === 'denied' ? 'denied' : 'unsubscribed',
    };
  } catch (err) {
    if (import.meta.env?.DEV) {
      console.error('[Karşılaş Push] unsubscribeFromPushNotifications exception:', err);
    }
    return {
      ok: false,
      status: Notification.permission === 'denied' ? 'denied' : 'unsubscribed',
      error: 'Bildirim aboneliği kapatılamadı. Lütfen tekrar dene.',
    };
  }
}

/**
 * Multi-device subscription sync for iOS PWA + Android Chrome simultaneously.
 * Runs silently at most ONCE per session when browser notification permission
 * is already `granted`, upserting only the active device's `endpoint` without
 * deleting any other devices for the same user.
 */
export async function syncPushSubscriptionIfGranted(
  userId?: string
): Promise<{ synced: boolean }> {
  if (!isPushSupported() || Notification.permission !== 'granted') {
    return { synced: false };
  }

  const supabaseUserId = await resolvePushSupabaseUserId(userId);
  if (!supabaseUserId) {
    return { synced: false };
  }

  // PUSH-01: Guard with a per-session flag so we never write on every render or heartbeat
  if (syncedPushSessionUserId === supabaseUserId) {
    return { synced: false };
  }

  if (inFlightPushSessionSync && inFlightPushSessionSync.userId === supabaseUserId) {
    return inFlightPushSessionSync.promise;
  }

  const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY?.trim() ?? '';
  if (!vapidPublicKey) {
    if (import.meta.env?.DEV) {
      console.error('[Karşılaş Push] Missing VITE_VAPID_PUBLIC_KEY environment variable.');
    }
    return { synced: false };
  }

  const runSync = (async (): Promise<{ synced: boolean }> => {
    try {
      const registration = await registerPushServiceWorker();
      if (!registration) {
        return { synced: false };
      }

      const { subscription, replacedEndpoint } = await ensureFreshPushSubscription(
        registration.pushManager,
        vapidPublicKey
      );

      const serialized = extractPushSubscriptionKeys(subscription.toJSON());
      if (!serialized) {
        return { synced: false };
      }

      const dbRes = await upsertPushSubscriptionRecord(supabaseUserId, serialized, {
        subscription,
        pushManager: registration.pushManager,
        vapidPublicKey,
      });
      if (dbRes.ok) {
        syncedPushSessionUserId = supabaseUserId;
        if (replacedEndpoint) {
          const { error: cleanupError } = await supabase
            .from('push_subscriptions')
            .delete()
            .eq('endpoint', replacedEndpoint)
            .eq('user_id', supabaseUserId);
          if (cleanupError) {
            if (import.meta.env?.DEV) {
              console.error(
                '[Karşılaş Push] Failed to delete replaced push subscription endpoint during sync:',
                cleanupError
              );
            }
          }
        }
      }
      return { synced: dbRes.ok };
    } catch (err) {
      if (import.meta.env?.DEV) {
        console.error('[Karşılaş Push] syncPushSubscriptionIfGranted error:', err);
      }
      return { synced: false };
    } finally {
      if (inFlightPushSessionSync?.userId === supabaseUserId) {
        inFlightPushSessionSync = null;
      }
    }
  })();

  inFlightPushSessionSync = { userId: supabaseUserId, promise: runSync };
  return runSync;
}

export type ServerPushEventType = 'request' | 'match' | 'message' | 'test';

export interface TriggerServerPushParams {
  recipientId: string;
  type: ServerPushEventType;
  title: string;
  body: string;
  url?: string;
  messageId?: string;
  senderName?: string;
}

export interface ServerPushDeliveryResponse {
  ok: boolean;
  total?: number;
  sent?: number;
  failed?: number;
  reason?: string;
  error?: string;
  errors?: Array<{ statusCode: number; message: string }>;
}

/**
 * Invokes the authenticated Vercel server-side Web Push sender (`/api/push/send`)
 * for diagnostic / non-DB-trigger push use cases only.
 *
 * IMPORTANT: Do NOT call this after inserting rows into `messages`, `matches`, or
 * `meetup_requests` — Supabase DB triggers (`trg_queue_new_message_notification`,
 * `trg_queue_new_match_notification`, `trg_queue_meetup_request_notification`)
 * already queue and dispatch Web Push via the `send-push` Edge Function.
 */
export async function triggerServerPushNotification(
  params: TriggerServerPushParams
): Promise<ServerPushDeliveryResponse> {
  const recipientUuid = toSupabaseUuid(params.recipientId);
  if (!recipientUuid) {
    return { ok: false, error: 'Geçersiz alıcı kimliği.' };
  }

  try {
    const { data } = await supabase.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) {
      return { ok: false, error: 'Oturum jetonu bulunamadı. Lütfen yeniden giriş yap.' };
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? setTimeout(() => {
          controller.abort();
        }, 10_000)
      : null;

    let response: Response;
    try {
      response = await fetch('/api/push/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          recipientId: recipientUuid,
          type: params.type,
          title: params.title,
          body: params.body,
          url: params.url,
          messageId: params.messageId,
          senderName: params.senderName,
        }),
        keepalive: true,
        signal: controller?.signal,
      });
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    }

    const parsed = (await response.json().catch(() => null)) as ServerPushDeliveryResponse | null;
    if (!response.ok) {
      const errMsg = parsed?.error || `HTTP ${response.status}`;
      if (import.meta.env?.DEV) {
        console.error('[Karşılaş Push] /api/push/send error:', response.status, errMsg);
      }
      return {
        ok: false,
        error: errMsg,
        errors: parsed?.errors,
      };
    }

    return parsed ?? { ok: true, sent: 0, total: 0, failed: 0 };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const message = isAbort
      ? 'Bildirim isteği zaman aşımına uğradı.'
      : err instanceof Error
        ? err.message
        : 'Ağ hatası oluştu.';
    if (import.meta.env?.DEV) {
      console.error('[Karşılaş Push] triggerServerPushNotification error:', message);
    }
    return { ok: false, error: message };
  }
}

export function formatPushTestResultMessage(res: ServerPushDeliveryResponse): string {
  if (!res.ok) {
    return `Hata: ${res.error || 'Bildirim gönderilemedi'}`;
  }
  if (res.reason === 'no_subscriptions' || (res.total ?? 0) === 0) {
    return 'Abonelik bulunamadı (push_subscriptions boş). Önce Anlık Bildirimler anahtarını aç.';
  }
  const sent = res.sent ?? 0;
  const failed = res.failed ?? 0;
  if (sent > 0 && failed === 0) {
    return `Gönderildi (${sent} cihaz)`;
  }
  if (sent > 0 && failed > 0) {
    const firstErr = res.errors?.[0];
    const suffix = firstErr
      ? ` — ${firstErr.statusCode ? `HTTP ${firstErr.statusCode}: ` : ''}${firstErr.message}`
      : '';
    return `Kısmen gönderildi (${sent} başarılı, ${failed} başarısız${suffix})`;
  }
  const firstErr = res.errors?.[0];
  if (firstErr) {
    return `Gönderilemedi (${firstErr.statusCode ? `HTTP ${firstErr.statusCode}: ` : ''}${firstErr.message})`;
  }
  return 'Bildirim gönderilemedi.';
}
