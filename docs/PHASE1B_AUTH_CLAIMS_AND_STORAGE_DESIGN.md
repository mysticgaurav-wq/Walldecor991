# WALLDECOR99 — Secure Firebase Auth Custom Claims & Server-Side Storage Authorization Design

**Target Firebase Project**: `elevated-passkey-5gtt6`  
**Target Named Firestore Database**: `ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce`  
**Target Cloud Storage Bucket**: `elevated-passkey-5gtt6.firebasestorage.app`

---

## 1. Why This Design Is Needed

Firebase Cloud Storage Security Rules (`service firebase.storage`) can currently invoke `firestore.exists()` and `firestore.get()` **only** against the `(default)` Firestore database. They **cannot** directly address a named database such as `ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce`.

As a result:
- **Bootstrap Super Admin** (`aravavin@gmail.com` with `email_verified == true`) works immediately in `storage.rules` because it validates claims directly from the signed Firebase ID token.
- **Delegated Super Admins** (`/admins/{uid}`) and **Active Category-Scoped Staff** (`/staff/{uid}`) stored in the named database need either:
  1. **Signed Firebase Auth Custom Claims** (zero extra Firestore reads inside `storage.rules`, supports category-level path enforcement directly in `storage.rules`), **and/or**
  2. **Server-Side Authorized Storage Uploads** (already implemented for `/api/assets/save-extracted-image`, extendable to Firebase Storage signed URLs / proxied uploads).

---

## 2. Project Ownership & Billing Prerequisite Check

Before enabling Firebase Admin SDK IAM operations (`setCustomUserClaims`, `revokeRefreshTokens`, Cloud Functions triggers):

| Environment Tier | What Works Without Billing / IAM | What Requires User-Owned Project + IAM |
|---|---|---|
| **Google-Hosted Starter Tier** (no Cloud Billing attached) | Client SDK + `firestore.rules` on named DB; Express token verification (`server/firebaseTokenVerifier.ts`) + caller-token Firestore REST RBAC (`server/firebaseAuthz.ts`); Bootstrap Super Admin in `storage.rules`. | `firebase-admin` `setCustomUserClaims()`, `revokeRefreshTokens()`, and Cloud Functions v2 Firestore triggers are **not available** without upgrading to a user-owned project with IAM (`roles/firebaseauth.admin`, `roles/datastore.viewer`, `roles/storage.objectAdmin`). |
| **User-Owned Firebase Project** (IAM controlled by you) | Everything above **plus** full Custom Claims sync, instant token revocation, and Storage signed-URL issuance. | Grant least-privilege IAM roles only — never `Owner` or `Editor`. |

> **Phase 1B Restriction**: Billing is **not** enabled and no IAM/Admin SDK writes are activated in this phase. This document provides the ready-to-implement specification when you choose to enable it.

---

## 3. Custom Claims Schema (Compact, < 450 Bytes)

Firebase enforces a **1,000-byte JSON limit** on custom claims. Keep claims minimal and deterministic:

```json
{
  "wd99Role": "staff",
  "wd99Active": true,
  "wd99Cats": ["wallpaper", "wpc-fluted-panels"],
  "wd99Ver": 4,
  "wd99UpdatedAt": 1795800000
}
```

| Claim Key | Type | Allowed Values / Bounds | Purpose |
|---|---|---|---|
| `wd99Role` | `string` | `'super_admin' \| 'staff'` (omitted for customers) | Authoritative role mirror from named Firestore DB |
| `wd99Active` | `boolean` | `true \| false` | Immediate deactivation flag (must be `true` for access) |
| `wd99Cats` | `string[]` | Max 20 canonical category IDs (`[]` = unrestricted staff) | Enforces category-level restrictions in Storage & API |
| `wd99Ver` | `number` | Monotonic integer incremented on every role/category edit | Enables client & server staleness detection |
| `wd99UpdatedAt` | `number` | Epoch seconds of last role sync | Auditability and revocation freshness window |

---

## 4. Source-of-Truth Synchronization & Revocation Lifecycle

### A. Single Source of Truth
The named Firestore database `ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce` remains the sole source of truth:
- `/admins/{uid}` → `wd99Role: 'super_admin', wd99Active: true, wd99Cats: []`
- `/staff/{uid}` → `wd99Role: 'staff', wd99Active: doc.active, wd99Cats: doc.assignedCategories`
- Deletion from `/admins/{uid}` or `/staff/{uid}` → clear all `wd99*` claims (`setCustomUserClaims(uid, null)`).

### B. Sync Execution Path (User-Owned Project)
Use **either** a Cloud Function v2 Firestore trigger bound explicitly to `database: 'ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce'` **or** a Super-Admin-only Express endpoint (`POST /api/admin/sync-claims`) that:
1. Verifies the caller is a verified Super Admin (`authorizePrivilegedRequest(..., { allowSuperAdminOnly: true })`).
2. Reads `/admins/{targetUid}` and `/staff/{targetUid}` from the exact named database (`getFirestore(adminApp, 'ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce')`).
3. Calls `adminAuth.setCustomUserClaims(targetUid, nextClaims)`.
4. Logs the role change into append-only `/auditLogs`.

### C. Accurate Role Revocation Model (No False Assumptions of Instant JWT or Signed-URL Revocation)

**Important Security Truths**:
1. **Existing Firebase ID tokens are NOT immediately invalidated by `revokeRefreshTokens(uid)`**:
   - `revokeRefreshTokens(uid)` prevents minting *new* ID tokens, but any already-issued signed JWT remains cryptographically valid until its `exp` claim (up to **60 minutes**) for stateless checks such as `storage.rules`.
   - Client-side listeners calling `getIdToken(true)` improve UX for honest browsers, **never** a security boundary against a compromised or modified client replaying an unexpired JWT.
2. **GCS V4 Signed Upload URLs CANNOT be revoked once issued**:
   - Anyone holding an unexpired signed PUT URL can upload directly to Cloud Storage until expiration, even after the user's role is deactivated in Firestore or Firebase Auth.

**Defense-in-Depth Mitigations Required**:
1. **Firestore (`firestore.rules`) — Live Enforcement on Every Request**:
   - `firestore.rules` reads `/admins/{uid}` and `/staff/{uid}` live in `ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce` on every operation; setting `active: false` or deleting the role document takes effect **immediately** even for an unexpired ID token.
2. **Sensitive Server Operations (`server/firebaseAuthz.ts`) — Live Authorization, Zero Role Cache**:
   - `authorizePrivilegedRequest` defaults to `requireLiveAuthCheck: true` (`bypassCache: true`), querying `/admins/{uid}` and `/staff/{uid}` live in `ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce` on **every** privileged API call (`/api/gemini/parse-pdf-page`, `/api/assets/save-extracted-image`, and future admin APIs).
   - A deactivated staff member or narrowed category list is rejected **immediately on the next request** even when presenting an unexpired Firebase ID token.
   - When upgraded to a user-owned project with Admin SDK (`roles/firebaseauth.viewer`), also enable `verifyIdToken(token, /* checkRevoked */ true)` alongside live named-DB RBAC checks.
3. **Storage & Custom Claims — Minimize Residual Exposure Window**:
   - On deactivation/removal: update `/staff/{uid}` (`active: false`) first (immediate Firestore + Express denial), then clear custom claims (`wd99Active: false, wd99Role: null, wd99Cats: []`), then call `revokeRefreshTokens(uid)`.
   - Never rely on client-direct Storage rules alone for high-sensitivity uploads or deletions; route privileged/sensitive media operations through server-authorized endpoints.
   - Treat client-side `getIdToken(true)` on `/staff/{uid}` changes as a **UX freshness helper only**, never a revocation control.

---

## 5. Hardened `storage.rules` Using Custom Claims + Category Paths

Once custom claims are enabled, update `storage.rules` helpers to check signed token claims directly (zero `(default)` DB dependency), keeping in mind the residual ≤60-minute JWT window for client-direct Storage calls:

```javascript
function isBootstrapSuperAdmin() {
  return isVerified() && request.auth.token.email == 'aravavin@gmail.com';
}

function isSuperAdmin() {
  return isBootstrapSuperAdmin() || (
    isVerified() &&
    request.auth.token.wd99Role == 'super_admin' &&
    request.auth.token.wd99Active == true
  );
}

function isActiveStaff() {
  return isVerified() &&
    request.auth.token.wd99Role == 'staff' &&
    request.auth.token.wd99Active == true;
}

function isStaffAllowedCategory(categoryId) {
  return isActiveStaff() && (
    !('wd99Cats' in request.auth.token) ||
    request.auth.token.wd99Cats.size() == 0 ||
    categoryId in request.auth.token.wd99Cats
  );
}
```

And scope product media uploads by category prefix:
- Public product images: `/products/{categoryId}/{productId}/{fileName}`
  - `allow read: if isValidId(categoryId) && isValidId(productId) && isValidFileName(fileName);`
  - `allow create, update: if isValidId(categoryId) && isValidId(productId) && isValidFileName(fileName) && (isSuperAdmin() || isStaffAllowedCategory(categoryId)) && isAllowedImage();`
  - `allow delete: if isValidId(categoryId) && isValidId(productId) && isValidFileName(fileName) && isSuperAdmin();`
- Private supplier PDFs: `/private-catalogues/{categoryId}/{catalogueId}/{fileName}`
  - `allow read: if isValidId(categoryId) && isValidId(catalogueId) && isValidFileName(fileName) && (isSuperAdmin() || isStaffAllowedCategory(categoryId));`
  - `allow create, update: if isValidId(categoryId) && isValidId(catalogueId) && isValidFileName(fileName) && (isSuperAdmin() || isStaffAllowedCategory(categoryId)) && isAllowedPdf();`
  - `allow delete: if isValidId(categoryId) && isValidId(catalogueId) && isValidFileName(fileName) && isSuperAdmin();`

*(Keep legacy `/products/{productId}/{fileName}` readable during a non-destructive transition window so existing image URLs never break.)*

---

## 6. Server-Side Storage Authorization & Short-Lived Upload Grants

For privileged uploads routed through Express (`POST /api/assets/save-extracted-image`, or a future `POST /api/storage/signed-upload`):
1. Caller sends `Authorization: Bearer <Firebase ID Token>` + `{ categoryId, productId, mimeType, contentLength, ... }`.
2. Express calls `authorizePrivilegedRequest(req.headers.authorization, { requiredCategoryId: categoryId, requireExplicitCategoryForScopedStaff: true, requireLiveAuthCheck: true })`, verifying the JWT signature and performing a **live (uncached)** check against `/admins/{uid}` and active `/staff/{uid}` in **`ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce`**.
3. Server validates magic bytes (for proxied uploads), file size cap, strict MIME allowlist (`image/webp`, `image/png`, `image/jpeg`), and sanitized filename confinement (no `..` or absolute paths).
4. **Short-Lived Upload Authorization (When User-Owned IAM Is Enabled)**:
   - Because GCS V4 Signed PUT URLs **cannot be revoked once minted**, keep expiry strictly **short-lived (60 to 120 seconds max TTL)** — never multi-hour or reusable.
   - Bind every signed PUT URL to a **single exact object path** (`products/{categoryId}/{productId}/{nonce}-{fileName}`), exact `Content-Type`, and `x-goog-content-length-range` ceiling.
   - For highest-sensitivity uploads (private supplier PDFs or deletes), prefer **direct server-proxied uploads/deletes** over signed URLs so live authorization is enforced at the exact moment bytes are written or removed.
5. On Starter Tier (no IAM), the existing Express local asset persistence (`/images/extracted/...` with live named-DB RBAC, `X-Content-Type-Options: nosniff`, magic-byte validation, and per-UID rate limiting) enforces live authorization on every upload with zero billing requirement.
