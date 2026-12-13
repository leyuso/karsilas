import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';
import { getMessaging, isSupported, type Messaging } from 'firebase/messaging';

const firebaseConfig = {
  apiKey: 'AIzaSyAxy3K2Z5IcqkashD82uozTCOS5l5mbxlg',
  authDomain: 'karsilas-c8e80.firebaseapp.com',
  projectId: 'karsilas-c8e80',
  storageBucket: 'karsilas-c8e80.firebasestorage.app',
  messagingSenderId: '1019543772636',
  appId: '1:1019543772636:web:8aad8b8de0c3fbbc20c319',
  measurementId: 'G-9HPC73RS2Y',
};

export const app: FirebaseApp = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth: Auth = getAuth(app);

export const googleProvider: GoogleAuthProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let cachedMessagingPromise: Promise<Messaging | null> | null = null;

/**
 * Safely returns Firebase Cloud Messaging only in browsers that support it
 * (e.g., gracefully returns null on iOS Safari non-PWA or SSR without throwing).
 */
export function getFirebaseMessagingIfSupported(): Promise<Messaging | null> {
  if (typeof window === 'undefined') {
    return Promise.resolve(null);
  }
  if (!cachedMessagingPromise) {
    cachedMessagingPromise = isSupported()
      .then((supported) => (supported ? getMessaging(app) : null))
      .catch(() => null);
  }
  return cachedMessagingPromise;
}
