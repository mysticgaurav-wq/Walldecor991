# WALLDECOR99 Firebase & Express Security Specification (Phase 1 Hardened)

## 1. Data & Server-Side Invariants
1. **Deny-by-default**: Every path not explicitly matched in `firestore.rules` or `storage.rules` is denied (`allow read, write: if false;`).
2. **Role Integrity & No Self-Escalation**:
   - Roles are strictly enforced via trusted collections (`admins/{uid}`, `staff/{uid}`) in Firestore database `ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce` and bootstrap Super Admin (`aravavin@gmail.com` with `email_verified == true`).
   - Users creating their own `/users/{userId}` profile MUST have `role == 'customer'` and CANNOT modify `role` or `uid` on update.
   - Only Super Admins can create/update/delete `/admins/{uid}` or `/staff/{uid}`.
   - Staff accounts MUST have `active == true` in both `firestore.rules`, `storage.rules`, and server-side Express RBAC (`server/firebaseAuthz.ts`).
3. **Server-Side Privileged API Protection (`server.ts` + `server/firebaseAuthz.ts`)**:
   - `POST /api/gemini/parse-pdf-page` and `POST /api/assets/save-extracted-image` verify Firebase ID tokens against Google's official JWKS certificates, require `email_verified == true`, and authorize against the named Firestore database `ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce`.
   - Category-scoped staff are restricted to their `assignedCategories` on both endpoints and must provide an explicit `categoryId` / `defaultCategoryId`.
   - Per-UID sliding-window rate limits protect Gemini PDF parsing and extracted image asset uploads.
4. **Public vs. Confidential Product & Commercial Isolation**:
   - Guests and customers can ONLY read `/products/{productId}` where `published == true && archived == false`.
   - Confidential supplier details, purchase prices, profit margins, landed costs, dealer prices, and distributor prices live exclusively in `/suppliers/{supplierId}`, `/productCommercials/{productId}`, and `/productPrivateDetails/{productId}` and are readable/writable ONLY by Super Admins.
   - `isValidProductAttributes()` blocks confidential commercial keys (`purchasePrice`, `landedCost`, `profitMarginPercent`, `grossMarginPercent`, `dealerPrice`, `distributorPrice`, `supplierContact`, `supplierName`, `freightCost`, `handlingCost`) from being written into public `products.attributes` or `productDrafts.attributes`.
   - Staff cannot create or modify `purchasePrice` on `/productDrafts/{draftId}` and are scoped to `assignedCategories` on drafts.
5. **Customer Data Isolation**:
   - Private customer profiles (`/users/{userId}`), wishlists (`/users/{userId}/wishlist/*`), recently viewed (`/users/{userId}/recentlyViewed/*`), personal projects (`/users/{userId}/projects/*` & `/projects/*`), quotations (`/quotations/*`), orders (`/orders/*`), and enquiries (`/enquiries/*`) are strictly scoped to `request.auth.uid == resource.data.userId` (or Super Admin / authorized Staff where applicable).
6. **Immutable Audit Trail**:
   - `/auditLogs/{logId}` and `/importAuditLogs/{logId}` are append-only (`create` by Super Admin/Staff with `actorUid == request.auth.uid`), readable ONLY by Super Admins, and NEVER updatable or deletable.
7. **Hardened URL, Array, Nested Map, and Temporal Integrity**:
   - All URL fields (`users.photoURL`, `categories.iconImage`, `brands.logoImage`, `collections.coverImage`, `banners.image`, `products.mainImage/images/thumbnailImage/visualizerTextureImage`, `catalogues.coverImage/pdfUrl`, `projects.roomPhotoUrl`, `productDrafts.mainImage`, and `mediaGallery.*`) reject `data:`, `javascript:`, `vbscript:`, `file:`, and `blob:` schemes case-insensitively and require `https://...`, root-relative `/...`, or `""` (where optional).
   - Bounded lists (`images`, `rooms`, `styleTags`, `assignedCategories`, `productCategories`) validate every element; longer lists validate indices `0..4` and the last element with strict length bounds.
   - Nested maps (`cropCoordinates`, `mediaGallery`, `attributes`) enforce key allowlists/denylists, value types, and map size caps.
   - Cloud Storage (`storage.rules`) enforces active-staff checks, path-segment allowlists (`isValidId`, `isValidFileName`), strict content-type/size caps on `create, update`, and Super-Admin-only `delete`.

## 2. Adversarial Security Test Matrix (Must Return PERMISSION_DENIED or 401/403)

| # | Attack Class | Target Path / Endpoint | Malicious Payload / Context | Expected Result |
|---|--------------|------------------------|-----------------------------|-----------------|
| 1 | Self-Role Escalation | `CREATE /users/cust-1` (as `cust-1`) | `{ uid: "cust-1", email: "c@test.com", displayName: "Mallory", role: "super_admin", ... }` | `PERMISSION_DENIED` |
| 2 | Role Tampering on Update | `UPDATE /users/cust-1` (as `cust-1`) | `{ role: "staff", updatedAt: serverTimestamp() }` | `PERMISSION_DENIED` |
| 3 | Ghost / Shadow Field Injection | `CREATE /users/cust-1` (as `cust-1`) | `{ ..., role: "customer", isAdmin: true }` | `PERMISSION_DENIED` |
| 4 | Cross-User PII Read | `GET /users/cust-2` (as `cust-1`) | Authenticated as `cust-1` attempting to read `cust-2` profile | `PERMISSION_DENIED` |
| 5 | Confidential Pricing / Margin Theft | `GET /productCommercials/*`, `/productPrivateDetails/*`, `/suppliers/*` (as guest/customer/staff) | Non-Super Admin reading purchasePrice, margin, dealerPrice, distributorPrice, or supplier details | `PERMISSION_DENIED` |
| 6 | Unpublished / Archived Product Leak | `GET /products/prod-draft` (as guest/customer) | Product has `published: false` or `archived: true` | `PERMISSION_DENIED` |
| 7 | Unauthorized Product Mutation | `CREATE /products/prod-hack` (as `cust-1`) | Customer attempting to inject a fake ₹1 product | `PERMISSION_DENIED` |
| 8 | Identity Spoofing on Project | `CREATE /projects/proj-spoof` (as `cust-1`) | `{ id: "proj-spoof", userId: "cust-2", ... }` | `PERMISSION_DENIED` |
| 9 | Path Traversal / Oversized ID | `CREATE /users/cust-1/projects/../../bad$id!` or Storage upload `../evil.png` | Invalid path ID characters or >128 char ID | `PERMISSION_DENIED` |
| 10 | Client Timestamp Forgery | `CREATE /enquiries/enq-1` (as `cust-1`) | `{ ..., createdAt: "2020-01-01T00:00:00Z" }` instead of `request.time` | `PERMISSION_DENIED` |
| 11 | Audit Log Tampering | `UPDATE` or `DELETE /auditLogs/log-1` (even as Super Admin) | Attempting to alter or erase audit log history | `PERMISSION_DENIED` |
| 12 | Unverified Email Spoofing | `WRITE /appSettings/public` or `POST /api/gemini/parse-pdf-page` (as `aravavin@gmail.com` with `email_verified: false`) | Unverified email token attempting privileged operation | `PERMISSION_DENIED` / `403` |
| 13 | Dangerous URL Scheme / Array Tail Injection | `products.images[5] = "JavaScript:alert(1)"` or `banners.image = "data:image/svg+xml,..."` | Dangerous scheme in any element of image arrays or single URL fields | `PERMISSION_DENIED` |
| 14 | Commercial Data Smuggling in Public Attributes | `products.attributes = { purchasePrice: 450, distributorPrice: 600 }` | Attempting to store private pricing inside public `attributes` map | `PERMISSION_DENIED` |
| 15 | Deactivated Staff or Out-of-Scope Category Access | `POST /api/gemini/parse-pdf-page` or `UPDATE /productDrafts/d-1` (as inactive staff or wallpaper-only staff targeting `flooring`) | Inactive staff or out-of-category staff attempting write or extraction | `403` / `PERMISSION_DENIED` |
| 16 | Unauthenticated / Customer Privileged API Call | `POST /api/gemini/parse-pdf-page` or `POST /api/assets/save-extracted-image` (guest or customer) | Missing/invalid Bearer token or customer without admin/staff record | `401` / `403` |
