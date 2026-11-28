import { auth } from './config';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export const DOC_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export function isValidDocId(id: string): boolean {
  return typeof id === 'string' && DOC_ID_REGEX.test(id);
}

export function sanitizeDocId(raw: string, prefix = 'doc'): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
  if (cleaned && DOC_ID_REGEX.test(cleaned)) return cleaned;
  return `${prefix}-${Date.now()}`;
}

export function clampString(val: string | undefined | null, maxLen: number): string {
  if (!val) return '';
  return String(val).trim().slice(0, maxLen);
}

export function sanitizeSafeUrl(url: string | undefined | null, maxLen = 600): string {
  const trimmed = clampString(url, maxLen);
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  // Enforce security rule invariant: block unsafe schemes and allow only https:// or root-relative / paths
  if (
    lower.startsWith('data:') ||
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:') ||
    lower.startsWith('blob:')
  ) {
    return '';
  }
  const isHttps = lower.startsWith('https://') && trimmed.length > 'https://'.length;
  const isRootRelative = trimmed.startsWith('/') && !trimmed.startsWith('//') && trimmed.length > 1;
  if (!isHttps && !isRootRelative) {
    return '';
  }
  return trimmed;
}

/**
 * Generates normalized search tokens for Firestore `array-contains` and prefix queries.
 * Capped to 30 tokens to respect firestore.rules `isStringList(..., 30)`.
 */
export function buildSearchKeywords(fields: Array<string | undefined | null>): string[] {
  const tokenSet = new Set<string>();
  for (const field of fields) {
    if (!field) continue;
    const normalized = field.toLowerCase().trim();
    if (!normalized) continue;
    if (normalized.length >= 2 && normalized.length <= 48) {
      tokenSet.add(normalized);
    }
    const words = normalized.split(/[\s,/_-]+/);
    for (const w of words) {
      if (w.length >= 2 && w.length <= 40) {
        tokenSet.add(w);
      }
    }
  }
  return Array.from(tokenSet).slice(0, 30);
}

export function extractFriendlyErrorMessage(error: unknown): string {
  if (!error) return 'An unexpected error occurred.';
  const raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (parsed.error) {
      if (parsed.error.includes('permission-denied') || parsed.error.includes('PERMISSION_DENIED')) {
        return 'Access restricted by Firebase Security Rules. Please sign in with an authorized account.';
      }
      if (parsed.error.includes('failed-precondition') || parsed.error.includes('index')) {
        return 'This query requires a Firestore composite index. Deploy firestore.indexes.json in Firebase Console.';
      }
      if (parsed.error.includes('the client is offline') || parsed.error.includes('unavailable')) {
        return 'Could not reach Cloud Firestore right now. Please check your internet connection and retry.';
      }
      return parsed.error;
    }
  } catch {
    // Non-JSON error string
  }
  if (raw.includes("Free daily read units per project (free tier database)")) {
    return 'Firestore free daily read quota reached. Quota resets tomorrow, or you can upgrade in Firebase Console: https://console.firebase.google.com/project/elevated-passkey-5gtt6/firestore/databases/ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce/data?openUpgradeDialog=true';
  }
  if (raw.includes('Quota exceeded') || raw.includes('resource-exhausted')) {
    return 'Firestore daily free-tier quota exceeded. Quota resets tomorrow (see Spark plan under Enterprise edition at https://firebase.google.com/pricing#cloud-firestore).';
  }
  if (raw.includes('auth/operation-not-allowed')) {
    return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method). Use Google Sign-In or enable Email/Password.';
  }
  if (raw.includes('auth/popup-closed-by-user')) {
    return 'Sign-in popup was closed before completing authentication.';
  }
  if (raw.includes('auth/invalid-credential') || raw.includes('auth/wrong-password')) {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (raw.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists. Try signing in instead.';
  }
  if (raw.includes('auth/weak-password')) {
    return 'Please choose a stronger password (at least 6 characters).';
  }
  if (raw.includes('auth/too-many-requests')) {
    return 'Too many attempts. Please wait a moment before trying again.';
  }
  return raw;
}
