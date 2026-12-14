import { supabase } from '../lib/supabase';
import { parseMissingColumnFromPostgrestError } from '../services/radarDiscoveryService';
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
    console.error('[Karşılaş Push] Service Worker registration error:', err);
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
    console.error('[Karşılaş Push] getCurrentPushState error:', err);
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

async function upsertPushSubscriptionRecord(
  userId: string,
  serialized: SerializedPushSubscription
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

    console.error('[Karşılaş Push] push_subscriptions upsert error:', error);

    const missingCol = parseMissingColumnFromPostgrestError(error.message);
    if (missingCol && missingCol in payload && missingCol !== 'endpoint' && missingCol !== 'user_id') {
      delete payload[missingCol];
      continue;
    }

    return { ok: false, error: error.message };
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
    console.error('[Karşılaş Push] Missing VITE_VAPID_PUBLIC_KEY environment variable.');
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

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey);
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    }

    const serialized = extractPushSubscriptionKeys(subscription.toJSON());
    if (!serialized) {
      return {
        ok: false,
        status: 'unsubscribed',
        error: 'Abonelik bilgisi alınamadı.',
      };
    }

    const dbRes = await upsertPushSubscriptionRecord(supabaseUserId, serialized);
    if (!dbRes.ok) {
      return {
        ok: false,
        status: 'unsubscribed',
        error: dbRes.error
          ? `Bildirim aboneliği kaydedilemedi: ${dbRes.error}`
          : 'Bildirim aboneliği sunucuya kaydedilemedi. Lütfen tekrar dene.',
      };
    }

    return { ok: true, status: 'subscribed' };
  } catch (err) {
    console.error('[Karşılaş Push] subscribeToPushNotifications exception:', err);
    return {
      ok: false,
      status: Notification.permission === 'denied' ? 'denied' : 'unsubscribed',
      error: 'Bildirimler açılamadı. Lütfen tekrar dene.',
    };
  }
}

/**
 * Unsubscribes the active browser PushSubscription and deletes its record from `push_subscriptions`.
 */
export async function unsubscribeFromPushNotifications(userId?: string): Promise<PushActionResult> {
  if (!isPushSupported()) {
    return { ok: true, status: 'unsupported' };
  }

  try {
    const registration =
      (await navigator.serviceWorker.getRegistration('/')) ?? (await navigator.serviceWorker.ready);
    const subscription = await registration.pushManager.getSubscription();
    const endpoint = subscription?.endpoint ?? null;

    if (subscription) {
      await subscription.unsubscribe();
    }

    const supabaseUserId = await resolvePushSupabaseUserId(userId);
    if (endpoint) {
      const { error } = await supabase
        .from('push_subscriptions')
        .delete()
        .eq('endpoint', endpoint);
      if (error) {
        console.error('[Karşılaş Push] push_subscriptions delete error:', error);
      }
    } else if (supabaseUserId) {
      const { error } = await supabase
        .from('push_subscriptions')
        .delete()
        .eq('user_id', supabaseUserId);
      if (error) {
        console.error('[Karşılaş Push] push_subscriptions user delete error:', error);
      }
    }

    return {
      ok: true,
      status: Notification.permission === 'denied' ? 'denied' : 'unsubscribed',
    };
  } catch (err) {
    console.error('[Karşılaş Push] unsubscribeFromPushNotifications exception:', err);
    return {
      ok: false,
      status: 'subscribed',
      error: 'Bildirim aboneliği kapatılamadı. Lütfen tekrar dene.',
    };
  }
}

/**
 * Multi-device subscription sync for iOS PWA + Android Chrome simultaneously.
 * Runs silently on app startup / login whenever browser notification permission
 * is already `granted`, ensuring the active device's PushSubscription exists and
 * is upserted in `push_subscriptions` with `onConflict: 'endpoint'`.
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

  try {
    const registration = await registerPushServiceWorker();
    if (!registration) {
      return { synced: false };
    }

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      const vapidPublicKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY ?? '').trim();
      if (!vapidPublicKey) {
        return { synced: false };
      }
      const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey);
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    }

    const serialized = extractPushSubscriptionKeys(subscription.toJSON());
    if (!serialized) {
      return { synced: false };
    }

    const dbRes = await upsertPushSubscriptionRecord(supabaseUserId, serialized);
    return { synced: dbRes.ok };
  } catch (err) {
    console.error('[Karşılaş Push] syncPushSubscriptionIfGranted error:', err);
    return { synced: false };
  }
}

export type ServerPushEventType = 'request' | 'match' | 'message';

export interface TriggerServerPushParams {
  recipientId: string;
  type: ServerPushEventType;
  senderName?: string;
  messagePreview?: string;
  messageId?: string;
  matchId?: string | null;
  url?: string;
}

/**
 * Invokes the authenticated Vercel server-side Web Push sender (`/api/send-push`)
 * directly so background iOS & Android devices receive push alerts for every
 * connection request, mutual match, and chat message (never suppressed by online state).
 */
export async function triggerServerPushNotification(
  params: TriggerServerPushParams
): Promise<boolean> {
  const recipientUuid = toSupabaseUuid(params.recipientId);
  if (!recipientUuid) return false;

  try {
    const { data } = await supabase.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) return false;

    const response = await fetch('/api/send-push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        recipientId: recipientUuid,
        type: params.type,
        senderName: params.senderName,
        messagePreview: params.messagePreview,
        messageId: params.messageId,
        matchId: params.matchId ?? undefined,
        url: params.url,
      }),
      keepalive: true,
    });

    if (!response.ok) {
      console.error('[Karşılaş Push] /api/send-push returned HTTP', response.status);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[Karşılaş Push] triggerServerPushNotification error:', err);
    return false;
  }
}

