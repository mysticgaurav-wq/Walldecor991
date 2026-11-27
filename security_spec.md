# WALLDECOR99 Firebase Security Specification (Phase 0 — Payload-First Security TDD)

## 1. Data Invariants
1. **Deny-by-default**: Every path not explicitly matched is denied (`match /{document=**} { allow read, write: if false; }`).
2. **Role Integrity & No Self-Escalation**:
   - Roles are strictly enforced via trusted server-checked collections (`admins/{uid}`, `staff/{uid}`) and bootstrap Super Admin (`aravavin@gmail.com` with `email_verified == true`).
   - Users creating their own `/users/{userId}` profile MUST have `role == 'customer'` and CANNOT modify `role` or `uid` on update.
   - Only Super Admins can create/update/delete `/admins/{uid}` or `/staff/{uid}`.
3. **Public vs. Confidential Product Isolation**:
   - Guests and customers can ONLY read `/products/{productId}` where `published == true && archived == false`.
   - Confidential supplier details, purchase prices, and profit margins live exclusively in `/productCommercials/{productId}` and are readable/writable ONLY by Super Admins.
4. **Customer Data Isolation**:
   - Private customer profiles (`/users/{userId}`), wishlists (`/users/{userId}/wishlist/*`), recently viewed (`/users/{userId}/recentlyViewed/*`), personal projects (`/users/{userId}/projects/*` & `/projects/*`), quotations (`/quotations/*`), orders (`/orders/*`), and enquiries (`/enquiries/*`) are strictly scoped to `request.auth.uid == resource.data.userId` (or Super Admin / authorized Staff where applicable).
5. **Immutable Audit Trail**:
   - `/auditLogs/{logId}` is append-only (`create` by Super Admin/Staff with `actorUid == request.auth.uid`), readable ONLY by Super Admins, and NEVER updatable or deletable.
6. **Temporal & Schema Integrity**:
   - Every `create` enforces `createdAt == request.time`, `hasAll([...])`, `hasOnly([...])`, strict string `.size()` bounds, bounded array sizes, and `isValidId()` on document IDs.
   - Every `update` validates the full incoming entity via `isValid[Entity](incoming())`, enforces immutable fields (`createdAt`, `userId`/`uid`), requires `updatedAt == request.time`, and constrains mutable keys via `affectedKeys().hasOnly([...])`.
   - Terminal statuses (`orders` Delivered/Cancelled, `quotations` Archived) cannot be mutated by non-admins.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)

| # | Attack Class | Target Path & Operation | Malicious Payload / Context | Expected Result |
|---|--------------|-------------------------|-----------------------------|-----------------|
| 1 | Self-Role Escalation | `CREATE /users/cust-1` (as `cust-1`) | `{ uid: "cust-1", email: "c@test.com", displayName: "Mallory", role: "super_admin", createdAt: serverTimestamp(), updatedAt: serverTimestamp() }` | `PERMISSION_DENIED` |
| 2 | Role Tampering on Update | `UPDATE /users/cust-1` (as `cust-1`) | `{ role: "staff", updatedAt: serverTimestamp() }` | `PERMISSION_DENIED` |
| 3 | Ghost / Shadow Field Injection | `CREATE /users/cust-1` (as `cust-1`) | `{ uid: "cust-1", email: "c@test.com", displayName: "Alice", role: "customer", isAdmin: true, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }` | `PERMISSION_DENIED` |
| 4 | Cross-User PII Read | `GET /users/cust-2` (as `cust-1`) | Authenticated as `cust-1` attempting to read `cust-2` profile | `PERMISSION_DENIED` |
| 5 | Confidential Margin Theft | `GET /productCommercials/prod-101` (as `cust-1` or `staff-1`) | Non-Super Admin reading supplier/purchasePrice | `PERMISSION_DENIED` |
| 6 | Unpublished Product Leak | `GET /products/prod-draft` (as guest/customer) | Product has `published: false` or `archived: true` | `PERMISSION_DENIED` |
| 7 | Unauthorized Product Mutation | `CREATE /products/prod-hack` (as `cust-1`) | Customer attempting to inject a fake ₹1 product | `PERMISSION_DENIED` |
| 8 | Identity Spoofing on Project | `CREATE /projects/proj-spoof` (as `cust-1`) | `{ id: "proj-spoof", userId: "cust-2", title: "Hijack", ... }` | `PERMISSION_DENIED` |
| 9 | Value Poisoning (Oversized ID / String) | `CREATE /users/cust-1/projects/../../bad$id!` (as `cust-1`) | Invalid path ID characters or >128 char ID / >1000 char notes | `PERMISSION_DENIED` |
| 10 | Client Timestamp Forgery | `CREATE /enquiries/enq-1` (as `cust-1`) | `{ ..., createdAt: "2020-01-01T00:00:00Z" }` instead of `request.time` | `PERMISSION_DENIED` |
| 11 | Audit Log Tampering | `UPDATE /auditLogs/log-1` or `DELETE /auditLogs/log-1` (even as Super Admin) | Attempting to alter or erase audit log history | `PERMISSION_DENIED` |
| 12 | Email Spoofing (Unverified Bootstrap Email) | `WRITE /appSettings/public` (as `aravavin@gmail.com` with `email_verified: false`) | Unverified email token attempting Super Admin settings update | `PERMISSION_DENIED` |
