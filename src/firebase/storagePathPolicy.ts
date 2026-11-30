/**
 * Pure, runtime-agnostic Firebase Cloud Storage path classification & security policy helpers.
 * Decoupled from the Firebase Web SDK so security invariants can be unit-tested directly under Node.js.
 */

export const CONFIDENTIAL_STORAGE_PREFIXES = [
  'private-catalogues/',
  'private-drafts/',
  'admin-diagnostics/',
  'users/',
] as const;

export const PUBLIC_STORAGE_PREFIXES = [
  'products/',
  'categories/',
  'brands/',
  'banners/',
  'catalogues/',
] as const;

export type ProductMediaFolder =
  | 'original'
  | 'thumbnails'
  | 'textures'
  | 'preview'
  | 'lifestyle'
  | 'closeup'
  | 'installation';

export interface StorageErrorClassification {
  requiresBillingApproval: boolean;
  isPermissionDenied: boolean;
  code: string;
  message: string;
}

export function safeStorageFilename(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/\.\.+/g, '-')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return cleaned || `asset-${Date.now()}`;
}

export function safeStorageSegment(id: string, fallback = 'item'): string {
  const cleaned = id
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
  return cleaned || `${fallback}-${Date.now()}`;
}

/**
 * Normalizes a Cloud Storage object path and rejects empty or traversal paths (`..`).
 */
export function normalizeStoragePath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/^\/+/, '');
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\') || /[\r\n]/.test(trimmed)) {
    throw new Error(`Invalid Cloud Storage object path: "${rawPath}"`);
  }
  return trimmed;
}

/**
 * Returns true if the storage path is confidential (or unrecognized — fail-closed!).
 * Confidential objects MUST NEVER have persistent public download URLs minted via getDownloadURL().
 */
export function isConfidentialStoragePath(storagePath: string): boolean {
  const trimmed = storagePath.trim().replace(/^\/+/, '');
  if (!trimmed || trimmed.includes('..') || trimmed.includes('\\')) {
    return true;
  }
  if (CONFIDENTIAL_STORAGE_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return true;
  }
  // Fail-closed: only explicitly allowlisted public storefront prefixes may mint public download URLs
  if (PUBLIC_STORAGE_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return false;
  }
  return true;
}

/**
 * Canonical root-relative reference stored on unpublished Firestore `productDrafts` documents.
 * Passes Firestore's strict URL allowlist (`/[^/\r\n]...`) WITHOUT ever creating a persistent public token URL.
 */
export function toPrivateDraftImageRef(storagePath: string): string {
  const normalized = normalizeStoragePath(storagePath);
  if (!normalized.startsWith('private-drafts/')) {
    throw new Error(`Expected private-drafts/ storage path, received "${storagePath}"`);
  }
  return `/${normalized}`;
}

export function isPrivateDraftImageRef(urlOrRef: string | undefined | null): boolean {
  if (!urlOrRef || typeof urlOrRef !== 'string') return false;
  const trimmed = urlOrRef.trim();
  return (
    (trimmed.startsWith('/private-drafts/') || trimmed.startsWith('private-drafts/')) &&
    !trimmed.includes('..') &&
    !trimmed.includes('?')
  );
}

export function fromPrivateDraftImageRef(urlOrRef: string | undefined | null): string | null {
  if (!isPrivateDraftImageRef(urlOrRef)) return null;
  return normalizeStoragePath(urlOrRef!.trim());
}

export function inferImageContentTypeFromPath(storagePath: string): { contentType: string; ext: string } {
  const lower = storagePath.toLowerCase();
  if (lower.endsWith('.webp')) return { contentType: 'image/webp', ext: 'webp' };
  if (lower.endsWith('.png')) return { contentType: 'image/png', ext: 'png' };
  if (lower.endsWith('.avif')) return { contentType: 'image/avif', ext: 'avif' };
  return { contentType: 'image/jpeg', ext: 'jpg' };
}

/**
 * Classifies Firebase Storage errors with accurate diagnostics for the activated bucket.
 */
export function classifyStorageErrorMessage(
  err: unknown,
  storageBucket: string
): StorageErrorClassification {
  if (err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name === 'AbortError') {
    return {
      requiresBillingApproval: false,
      isPermissionDenied: false,
      code: 'storage/canceled',
      message: 'Cloud Storage upload was cancelled.',
    };
  }

  const rawCode =
    err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code
      : '';
  const msg = err instanceof Error ? err.message : String(err);
  const lower = `${rawCode} ${msg}`.toLowerCase();

  if (lower.includes('storage/canceled') || lower.includes('cancelled')) {
    return {
      requiresBillingApproval: false,
      isPermissionDenied: false,
      code: 'storage/canceled',
      message: 'Cloud Storage upload was cancelled.',
    };
  }

  if (lower.includes('storage/unauthorized') || lower.includes('permission-denied') || lower.includes('403')) {
    return {
      requiresBillingApproval: false,
      isPermissionDenied: true,
      code: 'storage/unauthorized',
      message: `Access denied by Firebase Storage Security Rules for bucket ${storageBucket}. Ensure the reviewed storage.rules are deployed in Firebase Console (replacing "allow read, write: if false;") and sign in with a verified Admin or active Staff account.`,
    };
  }

  if (lower.includes('storage/unauthenticated') || lower.includes('401')) {
    return {
      requiresBillingApproval: false,
      isPermissionDenied: true,
      code: 'storage/unauthenticated',
      message: 'Sign in with a verified Admin or active Staff account to access Firebase Cloud Storage.',
    };
  }

  if (lower.includes('storage/bucket-not-found') || lower.includes('storage/project-not-found') || lower.includes('404')) {
    return {
      requiresBillingApproval: true,
      isPermissionDenied: false,
      code: 'storage/bucket-not-found',
      message: `Cloud Storage bucket (${storageBucket}) was not found or is not initialized in Firebase Console.`,
    };
  }

  if (lower.includes('storage/quota-exceeded')) {
    return {
      requiresBillingApproval: true,
      isPermissionDenied: false,
      code: 'storage/quota-exceeded',
      message: `Cloud Storage quota exceeded for ${storageBucket}. Check Firebase Usage & Billing limits.`,
    };
  }

  if (lower.includes('timed out') || lower.includes('timeout') || lower.includes('cors') || lower.includes('storage/retry-limit-exceeded')) {
    return {
      requiresBillingApproval: false,
      isPermissionDenied: false,
      code: 'storage/network-timeout',
      message: `Cloud Storage request to ${storageBucket} timed out or hit a CORS/network restriction. Verify bucket CORS policy and network connectivity, then retry.`,
    };
  }

  if (lower.includes('storage/unknown') || lower.includes('billing')) {
    return {
      requiresBillingApproval: true,
      isPermissionDenied: false,
      code: rawCode || 'storage/unknown',
      message: `Cloud Storage request to ${storageBucket} failed (${msg}). Verify Storage rules deployment and bucket CORS configuration in Firebase Console.`,
    };
  }

  return {
    requiresBillingApproval: false,
    isPermissionDenied: false,
    code: rawCode || 'storage/error',
    message: msg || 'Cloud Storage operation failed. Please retry.',
  };
}
