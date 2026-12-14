import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import { getMessaging, isSupported, type Messaging } from 'firebase/messaging';

const env = (import.meta.env ?? {}) as Record<string, string | undefined>;

const rawApiKey = (env.VITE_FIREBASE_API_KEY ?? '').trim();
const rawAuthDomain = (env.VITE_FIREBASE_AUTH_DOMAIN ?? '').trim();
const rawProjectId = (env.VITE_FIREBASE_PROJECT_ID ?? '').trim();
const rawStorageBucket = (env.VITE_FIREBASE_STORAGE_BUCKET ?? '').trim();
const rawMessagingSenderId = (env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '').trim();
const rawAppId = (env.VITE_FIREBASE_APP_ID ?? '').trim();
const rawMeasurementId = (env.VITE_FIREBASE_MEASUREMENT_ID ?? '').trim();

export const isFirebaseConfigured = Boolean(rawApiKey && rawProjectId && rawAppId);

const firebaseConfig = {
  apiKey: rawApiKey || 'env-not-configured',
  authDomain: rawAuthDomain || 'localhost',
  projectId: rawProjectId || 'karsilas-unconfigured',
  storageBucket: rawStorageBucket || '',
  messagingSenderId: rawMessagingSenderId || '',
  appId: rawAppId || '1:000000000000:web:0000000000000000000000',
  ...(rawMeasurementId ? { measurementId: rawMeasurementId } : {}),
};

export const app: FirebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth: Auth = getAuth(app);

export const googleProvider: GoogleAuthProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let cachedMessagingPromise: Promise<Messaging | null> | null = null;

/**
 * Safely returns Firebase Cloud Messaging only in browsers that support it
 * (e.g., gracefully returns null on iOS Safari non-PWA, SSR, or when env vars are absent).
 */
export function getFirebaseMessagingIfSupported(): Promise<Messaging | null> {
  if (typeof window === 'undefined' || !isFirebaseConfigured) {
    return Promise.resolve(null);
  }
  if (!cachedMessagingPromise) {
    cachedMessagingPromise = isSupported()
      .then((supported) => (supported ? getMessaging(app) : null))
      .catch(() => null);
  }
  return cachedMessagingPromise;
}
