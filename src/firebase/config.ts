import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getAuth, browserLocalPersistence, setPersistence, Auth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  doc,
  getDocFromServer,
  Firestore,
} from 'firebase/firestore';
import { getStorage, FirebaseStorage } from 'firebase/storage';
import { initializeAppCheck, ReCaptchaV3Provider, AppCheck } from 'firebase/app-check';
import firebaseConfig from '../../firebase-applet-config.json';

export const FIREBASE_META = {
  projectId: firebaseConfig.projectId,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
  storageBucket: firebaseConfig.storageBucket,
  storageBucketUrl: `gs://${firebaseConfig.storageBucket}`,
  storageRegion: 'US-EAST1',
  authDomain: firebaseConfig.authDomain,
  bootstrapSuperAdminEmail: 'aravavin@gmail.com',
  appCheckConfigured: Boolean(firebaseConfig.recaptchaSiteKey),
} as const;

export const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

export const auth: Auth = getAuth(app);
if (typeof window !== 'undefined') {
  setPersistence(auth, browserLocalPersistence).catch(() => {
    // Fallback to default memory persistence in restricted iframe environments
  });
}

function createFirestoreInstance(firebaseApp: FirebaseApp): Firestore {
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  if (typeof window !== 'undefined') {
    try {
      return initializeFirestore(
        firebaseApp,
        {
          // Use in-memory cache instead of multi-tab IndexedDB persistence to prevent
          // primary-lease deadlocks ("Failed to obtain primary lease for action 'Backfill Indexes'")
          // and stalled requests inside sandboxed preview iframes or backgrounded tabs.
          localCache: memoryLocalCache(),
          // Automatically fall back from WebChannel to HTTP long-polling when proxies,
          // VPNs, or iframe networking interfere with persistent streaming channels.
          experimentalAutoDetectLongPolling: true,
        },
        databaseId
      );
    } catch {
      // Already initialized
      return getFirestore(firebaseApp, databaseId);
    }
  }
  return getFirestore(firebaseApp, databaseId);
}

export const db: Firestore = createFirestoreInstance(app);

export const storage: FirebaseStorage = getStorage(
  app,
  firebaseConfig.storageBucket ? `gs://${firebaseConfig.storageBucket}` : undefined
);

export let appCheck: AppCheck | null = null;
if (typeof window !== 'undefined' && firebaseConfig.recaptchaSiteKey) {
  try {
    appCheck = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(firebaseConfig.recaptchaSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  } catch {
    appCheck = null;
  }
}

export interface ConnectionHealth {
  checked: boolean;
  reachable: boolean;
  databaseId: string;
  projectId: string;
  message?: string;
}

let connectionCheckPromise: Promise<ConnectionHealth> | null = null;

/**
 * Validates connectivity to the provisioned named Firestore database at startup.
 * Probes /appSettings/public (intentionally public storefront settings document)
 * so no private path is opened and no PERMISSION_DENIED noise is emitted.
 */
export function testFirestoreConnection(forceRetry = false): Promise<ConnectionHealth> {
  if (connectionCheckPromise && !forceRetry) return connectionCheckPromise;

  connectionCheckPromise = (async () => {
    try {
      await getDocFromServer(doc(db, 'appSettings', 'public'));
      return {
        checked: true,
        reachable: true,
        databaseId: FIREBASE_META.firestoreDatabaseId,
        projectId: FIREBASE_META.projectId,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('the client is offline') || msg.includes('unavailable')) {
        // Clear cached promise so subsequent retries can reconnect once network recovers
        connectionCheckPromise = null;
        console.error(
          'Please check your Firebase configuration. Firestore client reported offline for database:',
          FIREBASE_META.firestoreDatabaseId
        );
        return {
          checked: true,
          reachable: false,
          databaseId: FIREBASE_META.firestoreDatabaseId,
          projectId: FIREBASE_META.projectId,
          message: 'Firestore endpoint unreachable or offline. Using local catalogue preview.',
        };
      }
      // Any other server response (e.g., temporary permission/rules mismatch) still confirms live reachability
      return {
        checked: true,
        reachable: true,
        databaseId: FIREBASE_META.firestoreDatabaseId,
        projectId: FIREBASE_META.projectId,
      };
    }
  })();

  return connectionCheckPromise;
}

if (typeof window !== 'undefined') {
  void testFirestoreConnection();
}
