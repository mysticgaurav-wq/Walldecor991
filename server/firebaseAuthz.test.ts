import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  AuthzError,
  BOOTSTRAP_SUPER_ADMIN_EMAIL,
  authorizePrivilegedRequest,
  buildFirestoreRestDocumentUrl,
  clearRoleAuthorizationCache,
  createSlidingWindowRateLimiter,
  extractBearerToken,
  isCategoryAuthorized,
} from './firebaseAuthz.ts';
import type { VerifiedFirebaseUser } from './firebaseTokenVerifier.ts';
import { getFirebaseConfigMeta } from './firebaseTokenVerifier.ts';

const TEST_CONFIG = {
  projectId: 'elevated-passkey-5gtt6',
  firestoreDatabaseId: 'ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce',
};

function makeJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('WALLDECOR99 Server-Side Firebase Auth & RBAC (Phase 1)', () => {
  beforeEach(() => {
    clearRoleAuthorizationCache();
  });

  it('loads the exact Walldecor99 project ID and named Firestore database ID from firebase-applet-config.json', () => {
    const meta = getFirebaseConfigMeta();
    assert.equal(meta.projectId, TEST_CONFIG.projectId);
    assert.equal(meta.firestoreDatabaseId, TEST_CONFIG.firestoreDatabaseId);
    assert.notEqual(meta.firestoreDatabaseId, '(default)');
  });

  it('extracts Bearer tokens strictly and rejects malformed headers', () => {
    assert.equal(extractBearerToken(undefined), null);
    assert.equal(extractBearerToken(''), null);
    assert.equal(extractBearerToken('Basic abc123'), null);
    assert.equal(extractBearerToken('Bearer '), null);
    assert.equal(extractBearerToken('Bearer a b'), null);
    assert.equal(extractBearerToken('Bearer tok_123.abc.xyz'), 'tok_123.abc.xyz');
    assert.equal(extractBearerToken('bearer tok_123'), 'tok_123');
  });

  it('rejects Guest requests with missing or invalid Bearer tokens (401)', async () => {
    await assert.rejects(
      () => authorizePrivilegedRequest(undefined, {}, { bypassCache: true }),
      (err: unknown) => err instanceof AuthzError && err.statusCode === 401
    );

    await assert.rejects(
      () =>
        authorizePrivilegedRequest(
          'Bearer invalid.token.value',
          {},
          {
            bypassCache: true,
            verifyToken: async () => {
              throw new Error('Firebase ID token signature verification failed.');
            },
          }
        ),
      (err: unknown) => err instanceof AuthzError && err.statusCode === 401
    );
  });

  it('rejects unverified emails even if email matches bootstrap Super Admin (403)', async () => {
    const unverifiedBootstrap: VerifiedFirebaseUser = {
      uid: 'uid-spoof',
      email: BOOTSTRAP_SUPER_ADMIN_EMAIL,
      emailVerified: false,
    };

    await assert.rejects(
      () =>
        authorizePrivilegedRequest(
          'Bearer valid-token',
          {},
          {
            bypassCache: true,
            verifyToken: async () => unverifiedBootstrap,
            getConfig: () => TEST_CONFIG,
          }
        ),
      (err: unknown) => err instanceof AuthzError && err.statusCode === 403
    );
  });

  it('authorizes verified Bootstrap Super Admin across all categories without Firestore lookup', async () => {
    let fetchCalled = false;
    const bootstrapUser: VerifiedFirebaseUser = {
      uid: 'uid-bootstrap-admin',
      email: BOOTSTRAP_SUPER_ADMIN_EMAIL,
      emailVerified: true,
    };

    const actor = await authorizePrivilegedRequest(
      'Bearer valid-bootstrap-token',
      {
        requiredCategoryId: 'flooring',
        requireExplicitCategoryForScopedStaff: true,
        allowSuperAdminOnly: true,
      },
      {
        bypassCache: true,
        verifyToken: async () => bootstrapUser,
        getConfig: () => TEST_CONFIG,
        fetchImpl: async () => {
          fetchCalled = true;
          return makeJsonResponse(500, {});
        },
      }
    );

    assert.equal(actor.role, 'super_admin');
    assert.equal(actor.uid, bootstrapUser.uid);
    assert.equal(fetchCalled, false);
  });

  it('denies regular Customer users who lack /admins/{uid} and /staff/{uid} docs (403)', async () => {
    const requestedUrls: string[] = [];
    const customer: VerifiedFirebaseUser = {
      uid: 'customer-101',
      email: 'customer@example.com',
      emailVerified: true,
    };

    await assert.rejects(
      () =>
        authorizePrivilegedRequest(
          'Bearer customer-token',
          { requiredCategoryId: 'wallpaper' },
          {
            bypassCache: true,
            verifyToken: async () => customer,
            getConfig: () => TEST_CONFIG,
            fetchImpl: async (input) => {
              requestedUrls.push(String(input));
              return makeJsonResponse(404, { error: { status: 'NOT_FOUND' } });
            },
          }
        ),
      (err: unknown) => err instanceof AuthzError && err.statusCode === 403
    );

    assert.equal(requestedUrls.length, 2);
    assert.equal(
      requestedUrls[0],
      buildFirestoreRestDocumentUrl(TEST_CONFIG, 'admins', 'customer-101')
    );
    assert.equal(
      requestedUrls[1],
      buildFirestoreRestDocumentUrl(TEST_CONFIG, 'staff', 'customer-101')
    );
    assert.ok(requestedUrls[0].includes(TEST_CONFIG.firestoreDatabaseId));
    assert.ok(!requestedUrls[0].includes('(default)'));
  });

  it('authorizes Delegated Super Admin from /admins/{uid} in the exact named Firestore database', async () => {
    const requestedUrls: string[] = [];
    const delegatedAdmin: VerifiedFirebaseUser = {
      uid: 'admin-202',
      email: 'ops-admin@walldecor99.com',
      emailVerified: true,
    };

    const actor = await authorizePrivilegedRequest(
      'Bearer delegated-admin-token',
      {
        requiredCategoryId: 'blinds',
        requireExplicitCategoryForScopedStaff: true,
        allowSuperAdminOnly: true,
      },
      {
        bypassCache: true,
        verifyToken: async () => delegatedAdmin,
        getConfig: () => TEST_CONFIG,
        fetchImpl: async (input) => {
          const url = String(input);
          requestedUrls.push(url);
          if (url.endsWith('/documents/admins/admin-202')) {
            return makeJsonResponse(200, {
              name: url,
              fields: {
                uid: { stringValue: 'admin-202' },
                email: { stringValue: 'ops-admin@walldecor99.com' },
              },
            });
          }
          return makeJsonResponse(404, {});
        },
      }
    );

    assert.equal(actor.role, 'super_admin');
    assert.equal(requestedUrls.length, 1);
    assert.ok(requestedUrls[0].includes(`/databases/${TEST_CONFIG.firestoreDatabaseId}/documents/admins/admin-202`));
  });

  it('denies deactivated Staff (active: false) with 403', async () => {
    const inactiveStaff: VerifiedFirebaseUser = {
      uid: 'staff-inactive',
      email: 'former-staff@walldecor99.com',
      emailVerified: true,
    };

    await assert.rejects(
      () =>
        authorizePrivilegedRequest(
          'Bearer staff-token',
          { requiredCategoryId: 'wallpaper' },
          {
            bypassCache: true,
            verifyToken: async () => inactiveStaff,
            getConfig: () => TEST_CONFIG,
            fetchImpl: async (input) => {
              const url = String(input);
              if (url.endsWith('/documents/staff/staff-inactive')) {
                return makeJsonResponse(200, {
                  fields: {
                    uid: { stringValue: 'staff-inactive' },
                    active: { booleanValue: false },
                    assignedCategories: {
                      arrayValue: { values: [{ stringValue: 'wallpaper' }] },
                    },
                  },
                });
              }
              return makeJsonResponse(404, {});
            },
          }
        ),
      (err: unknown) => err instanceof AuthzError && err.statusCode === 403
    );
  });

  it('enforces category-level restrictions for active scoped Staff', async () => {
    const scopedStaff: VerifiedFirebaseUser = {
      uid: 'staff-wallpaper',
      email: 'wallpaper-staff@walldecor99.com',
      emailVerified: true,
    };
    const staffFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/documents/staff/staff-wallpaper')) {
        return makeJsonResponse(200, {
          fields: {
            uid: { stringValue: 'staff-wallpaper' },
            active: { booleanValue: true },
            assignedCategories: {
              arrayValue: { values: [{ stringValue: 'wallpaper' }] },
            },
          },
        });
      }
      return makeJsonResponse(404, {});
    };

    // Allowed for assigned category
    const allowedActor = await authorizePrivilegedRequest(
      'Bearer staff-token',
      {
        requiredCategoryId: 'wallpaper',
        requireExplicitCategoryForScopedStaff: true,
      },
      {
        bypassCache: true,
        verifyToken: async () => scopedStaff,
        getConfig: () => TEST_CONFIG,
        fetchImpl: staffFetch,
      }
    );
    assert.equal(allowedActor.role, 'staff');
    assert.deepEqual(allowedActor.assignedCategories, ['wallpaper']);
    const greenStaff = { ...allowedActor, assignedCategories: ['artificial-plants-green-walls'] };
    assert.equal(isCategoryAuthorized(greenStaff, 'green-walls', true, true), true);
    assert.equal(isCategoryAuthorized(greenStaff, 'green-walls', true), false);
    assert.equal(isCategoryAuthorized(greenStaff, 'artificial-plants', true, true), false);
    assert.equal(isCategoryAuthorized(allowedActor, 'wallpaper', true), true);
    assert.equal(isCategoryAuthorized(allowedActor, 'flooring', true), false);

    // Denied for unassigned category
    await assert.rejects(
      () =>
        authorizePrivilegedRequest(
          'Bearer staff-token',
          {
            requiredCategoryId: 'flooring',
            requireExplicitCategoryForScopedStaff: true,
          },
          {
            bypassCache: true,
            verifyToken: async () => scopedStaff,
            getConfig: () => TEST_CONFIG,
            fetchImpl: staffFetch,
          }
        ),
      (err: unknown) => err instanceof AuthzError && err.statusCode === 403
    );

    // Denied when category is omitted and requireExplicitCategoryForScopedStaff is true
    await assert.rejects(
      () =>
        authorizePrivilegedRequest(
          'Bearer staff-token',
          {
            requireExplicitCategoryForScopedStaff: true,
          },
          {
            bypassCache: true,
            verifyToken: async () => scopedStaff,
            getConfig: () => TEST_CONFIG,
            fetchImpl: staffFetch,
          }
        ),
      (err: unknown) => err instanceof AuthzError && err.statusCode === 403
    );
  });

  it('allows unrestricted active Staff across categories but denies Super-Admin-only operations', async () => {
    const fullStaff: VerifiedFirebaseUser = {
      uid: 'staff-all',
      email: 'ops-staff@walldecor99.com',
      emailVerified: true,
    };
    const staffFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('/documents/staff/staff-all')) {
        return makeJsonResponse(200, {
          fields: {
            uid: { stringValue: 'staff-all' },
            active: { booleanValue: true },
            assignedCategories: { arrayValue: {} },
          },
        });
      }
      return makeJsonResponse(404, {});
    };

    const actor = await authorizePrivilegedRequest(
      'Bearer staff-all-token',
      {
        requiredCategoryId: 'uv-marble-sheets',
        requireExplicitCategoryForScopedStaff: true,
      },
      {
        bypassCache: true,
        verifyToken: async () => fullStaff,
        getConfig: () => TEST_CONFIG,
        fetchImpl: staffFetch,
      }
    );
    assert.equal(actor.role, 'staff');
    assert.deepEqual(actor.assignedCategories, []);

    await assert.rejects(
      () =>
        authorizePrivilegedRequest(
          'Bearer staff-all-token',
          { allowSuperAdminOnly: true },
          {
            bypassCache: true,
            verifyToken: async () => fullStaff,
            getConfig: () => TEST_CONFIG,
            fetchImpl: staffFetch,
          }
        ),
      (err: unknown) => err instanceof AuthzError && err.statusCode === 403
    );
  });

  it('fails closed with 503 when Firestore role verification encounters a backend or network error', async () => {
    const user: VerifiedFirebaseUser = {
      uid: 'staff-outage',
      email: 'staff@walldecor99.com',
      emailVerified: true,
    };

    await assert.rejects(
      () =>
        authorizePrivilegedRequest(
          'Bearer valid-token',
          {},
          {
            bypassCache: true,
            verifyToken: async () => user,
            getConfig: () => TEST_CONFIG,
            fetchImpl: async () => makeJsonResponse(500, { error: 'Internal Server Error' }),
          }
        ),
      (err: unknown) => err instanceof AuthzError && err.statusCode === 503
    );

    await assert.rejects(
      () =>
        authorizePrivilegedRequest(
          'Bearer valid-token',
          {},
          {
            bypassCache: true,
            verifyToken: async () => user,
            getConfig: () => TEST_CONFIG,
            fetchImpl: async () => {
              throw new Error('ECONNRESET');
            },
          }
        ),
      (err: unknown) => err instanceof AuthzError && err.statusCode === 503
    );
  });

  it('enforces per-UID sliding-window rate limits accurately', () => {
    let fakeNow = 10_000;
    const limiter = createSlidingWindowRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      now: () => fakeNow,
    });

    assert.deepEqual(limiter.check('uid-1'), { allowed: true, retryAfterSeconds: 0 });
    fakeNow += 5_000;
    assert.deepEqual(limiter.check('uid-1'), { allowed: true, retryAfterSeconds: 0 });

    const blocked = limiter.check('uid-1');
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.retryAfterSeconds, 55);

    // Independent key is unaffected
    assert.deepEqual(limiter.check('uid-2'), { allowed: true, retryAfterSeconds: 0 });

    // Once oldest entry leaves window, request is allowed again
    fakeNow += 55_001;
    assert.deepEqual(limiter.check('uid-1'), { allowed: true, retryAfterSeconds: 0 });
  });

  it('enforces live named-DB role checks by default so revoked staff reusing an unexpired ID token are denied immediately', async () => {
    const staffUser: VerifiedFirebaseUser = {
      uid: 'staff-revoked-live',
      email: 'revoked@walldecor99.com',
      emailVerified: true,
    };

    let staffActive = true;
    let fetchCount = 0;

    const liveFetch: typeof fetch = async (input) => {
      fetchCount += 1;
      const url = String(input);
      if (url.endsWith('/documents/staff/staff-revoked-live')) {
        return makeJsonResponse(200, {
          fields: {
            uid: { stringValue: 'staff-revoked-live' },
            active: { booleanValue: staffActive },
            assignedCategories: {
              arrayValue: { values: [{ stringValue: 'wallpaper' }] },
            },
          },
        });
      }
      return makeJsonResponse(404, {});
    };

    // First call succeeds while active == true
    const first = await authorizePrivilegedRequest(
      'Bearer unexpired-jwt-token',
      { requiredCategoryId: 'wallpaper', requireExplicitCategoryForScopedStaff: true },
      { verifyToken: async () => staffUser, getConfig: () => TEST_CONFIG, fetchImpl: liveFetch }
    );
    assert.equal(first.role, 'staff');
    const fetchesAfterFirst = fetchCount;

    // Deactivate staff in Firestore while the SAME ID token is still unexpired
    staffActive = false;

    // Next call MUST immediately query live Firestore and reject with 403 (zero stale cache window)
    await assert.rejects(
      () =>
        authorizePrivilegedRequest(
          'Bearer unexpired-jwt-token',
          { requiredCategoryId: 'wallpaper', requireExplicitCategoryForScopedStaff: true },
          { verifyToken: async () => staffUser, getConfig: () => TEST_CONFIG, fetchImpl: liveFetch }
        ),
      (err: unknown) => err instanceof AuthzError && err.statusCode === 403
    );
    assert.ok(fetchCount > fetchesAfterFirst, 'Expected live Firestore lookup on second call');
  });
});
