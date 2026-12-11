import { getApp, getApps, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import { connectStorageEmulator, getStorage } from 'firebase/storage';

const REQUIRED_ENV_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
];

// Emulators are strictly restricted to local development builds and statically disabled in production.
export const isUsingEmulators =
  import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true';

export const missingFirebaseEnvVars = REQUIRED_ENV_KEYS.filter(
  (key) => !import.meta.env[key] || String(import.meta.env[key]).trim() === ''
);

// Emulators can run locally with the project ID and an emulator-safe client key;
// production/cloud Firebase strictly requires all 6 Web App env variables in .env.local.
export const isFirebaseConfigured = isUsingEmulators || missingFirebaseEnvVars.length === 0;

const firebaseConfig = isUsingEmulators
  ? {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'demo-emulator-api-key',
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'futurezar-b9ba2.firebaseapp.com',
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'futurezar-b9ba2',
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'futurezar-b9ba2.firebasestorage.app',
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '000000000000',
      appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:000000000000:web:emulator',
      measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || undefined,
    }
  : {
      apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'futurezar-b9ba2',
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
      measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || undefined,
    };

let appInstance = null;
let authInstance = null;
let dbInstance = null;
let functionsInstance = null;
let storageInstance = null;
let emulatorsConnected = false;

if (isFirebaseConfigured) {
  appInstance = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  authInstance = getAuth(appInstance);
  dbInstance = getFirestore(appInstance);
  functionsInstance = getFunctions(appInstance);
  storageInstance = getStorage(appInstance);

  if (isUsingEmulators && !emulatorsConnected) {
    const authUrl = import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_URL || 'http://127.0.0.1:9099';
    const fsHost = import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_HOST || '127.0.0.1';
    const fsPort = Number(import.meta.env.VITE_FIREBASE_FIRESTORE_EMULATOR_PORT || 8080);
    const fnHost = import.meta.env.VITE_FIREBASE_FUNCTIONS_EMULATOR_HOST || '127.0.0.1';
    const fnPort = Number(import.meta.env.VITE_FIREBASE_FUNCTIONS_EMULATOR_PORT || 5001);
    const stHost = import.meta.env.VITE_FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1';
    const stPort = Number(import.meta.env.VITE_FIREBASE_STORAGE_EMULATOR_PORT || 9199);

    connectAuthEmulator(authInstance, authUrl, { disableWarnings: true });
    connectFirestoreEmulator(dbInstance, fsHost, fsPort);
    connectFunctionsEmulator(functionsInstance, fnHost, fnPort);
    connectStorageEmulator(storageInstance, stHost, stPort);
    emulatorsConnected = true;
  }
}

export const firebaseApp = appInstance;
export const auth = authInstance;
export const db = dbInstance;
export const functions = functionsInstance;
export const storage = storageInstance;

/**
 * Browser-safe optional Firebase Analytics loader.
 * Skipped automatically in emulators, non-browser contexts, or when unsupported.
 */
let analyticsPromise = null;
export function initOptionalAnalytics() {
  if (
    !firebaseApp ||
    isUsingEmulators ||
    !firebaseConfig.measurementId ||
    typeof window === 'undefined'
  ) {
    return Promise.resolve(null);
  }
  if (!analyticsPromise) {
    analyticsPromise = import('firebase/analytics')
      .then(async ({ getAnalytics, isSupported }) => {
        const supported = await isSupported();
        return supported ? getAnalytics(firebaseApp) : null;
      })
      .catch(() => null);
  }
  return analyticsPromise;
}
