import type {
  FirebaseServerConfigMeta,
  VerifiedFirebaseUser,
} from './firebaseTokenVerifier.ts';

import {
  getFirebaseConfigMeta,
  verifyFirebaseIdToken,
} from './firebaseTokenVerifier.ts';

export const BOOTSTRAP_SUPER_ADMIN_EMAIL = 'aravavin@gmail.com';

const VALID_DOC_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const ROLE_CACHE_TTL_MS = 30_000;

export type PrivilegedRole = 'super_admin' | 'staff';

export interface AuthorizedActor extends VerifiedFirebaseUser {
  role: PrivilegedRole;
  assignedCategories: string[];
}

export class AuthzError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'AuthzError';
    this.statusCode = statusCode;
  }
}

export interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
  arrayValue?: {
    values?: FirestoreRestValue[];
  };
}

export interface AuthzDependencies {
  verifyToken?: (idToken: string) => Promise<VerifiedFirebaseUser>;
  fetchImpl?: typeof fetch;
  getConfig?: () => FirebaseServerConfigMeta;
  now?: () => number;
  bypassCache?: boolean;
}

export interface AuthorizeRequestOptions {
  requiredCategoryId?: string;
  requireExplicitCategoryForScopedStaff?: boolean;
  smartReview?: boolean;
  allowSuperAdminOnly?: boolean;
  /**
   * Defaults to true for sensitive server operations so role deactivation or
   * category narrowing in the named Firestore database takes effect immediately
   * even while a previously issued Firebase ID token has not yet expired.
   */
  requireLiveAuthCheck?: boolean;
}

interface RoleCacheEntry {
  actor: AuthorizedActor | null;
  expiresAt: number;
}

const roleCache = new Map<string, RoleCacheEntry>();

export function clearRoleAuthorizationCache(): void {
  roleCache.clear();
}

export function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue || typeof headerValue !== 'string') return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(headerValue.trim());
  return match ? match[1] : null;
}

export function buildFirestoreRestDocumentUrl(
  config: FirebaseServerConfigMeta,
  collectionName: 'admins' | 'staff',
  docId: string
): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(
    config.firestoreDatabaseId
  )}/documents/${collectionName}/${encodeURIComponent(docId)}`;
}

async function fetchFirestoreRoleDocument(
  collectionName: 'admins' | 'staff',
  uid: string,
  idToken: string,
  config: FirebaseServerConfigMeta,
  fetchImpl: typeof fetch
): Promise<FirestoreRestDocument | null> {
  if (!VALID_DOC_ID_REGEX.test(uid)) {
    throw new AuthzError(401, 'Invalid Firebase user identifier.');
  }
  const url = buildFirestoreRestDocumentUrl(config, collectionName, uid);
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
        Accept: 'application/json',
      },
    });
  } catch {
    throw new AuthzError(
      503,
      'Unable to verify staff/admin authorization against Firestore right now.'
    );
  }

  if (res.status === 404) {
    return null;
  }
  if (res.status === 401) {
    throw new AuthzError(401, 'Firebase session token was rejected by Firestore.');
  }
  if (res.status === 403) {
    return null;
  }
  if (!res.ok) {
    throw new AuthzError(
      503,
      `Authorization verification failed (Firestore HTTP ${res.status}).`
    );
  }

  return (await res.json()) as FirestoreRestDocument;
}

function parseAssignedCategories(doc: FirestoreRestDocument): string[] {
  const values = doc.fields?.assignedCategories?.arrayValue?.values;
  if (!Array.isArray(values)) return [];
  const categories: string[] = [];
  for (const v of values) {
    if (typeof v?.stringValue === 'string' && VALID_DOC_ID_REGEX.test(v.stringValue)) {
      categories.push(v.stringValue);
    }
  }
  return categories;
}

/**
 * Resolves authoritative Admin or active Staff role directly from the named Firestore database
 * (`ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce`) using the caller's verified
 * Firebase ID token. Zero IAM/service-account credentials required; fails closed on any error.
 */
export async function resolvePrivilegedActor(
  user: VerifiedFirebaseUser,
  idToken: string,
  deps: AuthzDependencies = {}
): Promise<AuthorizedActor | null> {
  if (!user.emailVerified || !user.email) {
    return null;
  }

  if (user.email.toLowerCase() === BOOTSTRAP_SUPER_ADMIN_EMAIL) {
    return {
      ...user,
      role: 'super_admin',
      assignedCategories: [],
    };
  }

  const now = deps.now ? deps.now() : Date.now();
  if (!deps.bypassCache) {
    const cached = roleCache.get(user.uid);
    if (cached && cached.expiresAt > now) {
      return cached.actor;
    }
  }

  const config = deps.getConfig ? deps.getConfig() : getFirebaseConfigMeta();
  if (!config.projectId || !config.firestoreDatabaseId) {
    throw new AuthzError(503, 'Firebase server configuration is incomplete.');
  }
  const fetchImpl = deps.fetchImpl ?? fetch;

  // 1. Check trusted /admins/{uid}
  const adminDoc = await fetchFirestoreRoleDocument('admins', user.uid, idToken, config, fetchImpl);
  if (adminDoc) {
    const docUid = adminDoc.fields?.uid?.stringValue;
    if (!docUid || docUid === user.uid) {
      const actor: AuthorizedActor = {
        ...user,
        role: 'super_admin',
        assignedCategories: [],
      };
      if (!deps.bypassCache) {
        roleCache.set(user.uid, { actor, expiresAt: now + ROLE_CACHE_TTL_MS });
      }
      return actor;
    }
  }

  // 2. Check trusted /staff/{uid} with active == true
  const staffDoc = await fetchFirestoreRoleDocument('staff', user.uid, idToken, config, fetchImpl);
  if (staffDoc) {
    const docUid = staffDoc.fields?.uid?.stringValue;
    const isActive = staffDoc.fields?.active?.booleanValue === true;
    if (isActive && (!docUid || docUid === user.uid)) {
      const actor: AuthorizedActor = {
        ...user,
        role: 'staff',
        assignedCategories: parseAssignedCategories(staffDoc),
      };
      if (!deps.bypassCache) {
        roleCache.set(user.uid, { actor, expiresAt: now + ROLE_CACHE_TTL_MS });
      }
      return actor;
    }
  }

  if (!deps.bypassCache) {
    roleCache.set(user.uid, { actor: null, expiresAt: now + ROLE_CACHE_TTL_MS });
  }
  return null;
}

/**
 * Mirrors firestore.rules `isStaffAssignedCategory(categoryId)`:
 * - Super Admin: always allowed
 * - Active Staff with empty assignedCategories: allowed across all categories
 * - Active Staff with explicit assignedCategories: allowed ONLY when categoryId is in assignedCategories
 */
export function isCategoryAuthorized(
  actor: AuthorizedActor,
  categoryId?: string,
  requireExplicitForScopedStaff = false,
  smartReview = false
): boolean {
  if (actor.role === 'super_admin') return true;
  if (actor.assignedCategories.length === 0) return true;
  const trimmed = typeof categoryId === 'string' ? categoryId.trim() : '';
  if (!trimmed) {
    return !requireExplicitForScopedStaff;
  }
  // The importer stores Green Walls under a legacy ID. Limit the alias to review.
  if (smartReview && trimmed === 'green-walls' &&
      actor.assignedCategories.includes('artificial-plants-green-walls')) return true;
  return actor.assignedCategories.includes(trimmed);
}

/**
 * Full server-side auth & RBAC guard for privileged Express endpoints.
 */
export async function authorizePrivilegedRequest(
  authorizationHeader: string | undefined,
  options: AuthorizeRequestOptions = {},
  deps: AuthzDependencies = {}
): Promise<AuthorizedActor> {
  const token = extractBearerToken(authorizationHeader);
  if (!token) {
    throw new AuthzError(401, 'Authentication required. Sign in to Admin Studio first.');
  }

  const verifyToken = deps.verifyToken ?? verifyFirebaseIdToken;
  let verifiedUser: VerifiedFirebaseUser;
  try {
    verifiedUser = await verifyToken(token);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid session token.';
    throw new AuthzError(401, message);
  }

  if (!verifiedUser.emailVerified) {
    throw new AuthzError(
      403,
      'A verified email address is required to access Admin Studio endpoints.'
    );
  }

  const requireLive = options.requireLiveAuthCheck !== false;
  const effectiveDeps: AuthzDependencies = requireLive
    ? { ...deps, bypassCache: true }
    : deps;

  const actor = await resolvePrivilegedActor(verifiedUser, token, effectiveDeps);
  if (!actor) {
    throw new AuthzError(
      403,
      'Admin or active staff authorization is required for this operation.'
    );
  }

  if (options.allowSuperAdminOnly && actor.role !== 'super_admin') {
    throw new AuthzError(403, 'Super Admin authorization is required for this operation.');
  }

  if (
    !isCategoryAuthorized(
      actor,
      options.requiredCategoryId,
      Boolean(options.requireExplicitCategoryForScopedStaff),
      options.smartReview
    )
  ) {
    throw new AuthzError(
      403,
      options.requiredCategoryId
        ? `Staff account is not authorized for category "${options.requiredCategoryId}".`
        : 'Staff account has category restrictions; specify an assigned category.'
    );
  }

  return actor;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export function createSlidingWindowRateLimiter(params: {
  maxRequests: number;
  windowMs: number;
  now?: () => number;
}) {
  const buckets = new Map<string, number[]>();
  const getNow = params.now ?? (() => Date.now());

  return {
    check(key: string): RateLimitResult {
      const now = getNow();
      const windowStart = now - params.windowMs;
      const existing = buckets.get(key) || [];
      const recent = existing.filter((ts) => ts > windowStart);

      if (recent.length >= params.maxRequests) {
        buckets.set(key, recent);
        const oldest = recent[0];
        const retryAfterSeconds = Math.max(1, Math.ceil((oldest + params.windowMs - now) / 1000));
        return { allowed: false, retryAfterSeconds };
      }

      recent.push(now);
      buckets.set(key, recent);
      return { allowed: true, retryAfterSeconds: 0 };
    },
    reset(): void {
      buckets.clear();
    },
  };
}
