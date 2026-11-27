import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getAuth, browserLocalPersistence, setPersistence, Auth } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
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
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        databaseId
      );
    } catch {
      // Already initialized or IndexedDB unavailable (private browsing)
      return getFirestore(firebaseApp, databaseId);
    }
  }
  return getFirestore(firebaseApp, databaseId);
}

export const db: Firestore = createFirestoreInstance(app);

export const storage: FirebaseStorage = getStorage(app);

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
 * Validates connectivity to the provisioned Firestore database at startup.
 * Distinguishes between a legitimate permission-denied on /test/connection (server reachable)
 * vs. an offline/misconfigured endpoint error.
 */
export function testFirestoreConnection(): Promise<ConnectionHealth> {
  if (connectionCheckPromise) return connectionCheckPromise;

  connectionCheckPromise = (async () => {
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      return {
        checked: true,
        reachable: true,
        databaseId: FIREBASE_META.firestoreDatabaseId,
        projectId: FIREBASE_META.projectId,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes('the client is offline')) {
        console.error(
          'Please check your Firebase configuration. Firestore client reported offline for database:',
          FIREBASE_META.firestoreDatabaseId
        );
        return {
          checked: true,
          reachable: false,
          databaseId: FIREBASE_META.firestoreDatabaseId,
          projectId: FIREBASE_META.projectId,
          message: 'Firestore endpoint unreachable or misconfigured.',
        };
      }
      // Permission denied or not-found means the live Firestore server responded cleanly.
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
