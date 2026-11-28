# WALLDECOR99 — Separate Firestore & Storage Production Deployment Runbook

> **IMPORTANT**: Never deploy Firestore rules and Cloud Storage rules in a single combined command. Deploy each service independently with its own live backup, verification gate, rollback plan, and post-deployment smoke test.

**Fixed Production Targets (Verify Before Every Command):**
- **Firebase Project ID**: `elevated-passkey-5gtt6`
- **Firestore Edition**: `ENTERPRISE`
- **Named Firestore Database ID**: `ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce`
- **Cloud Storage Bucket**: `elevated-passkey-5gtt6.firebasestorage.app`

---

## Pre-Deployment Gate (Required Before Either Runbook)

1. Confirm `firebase.json` and `.firebaserc` point strictly to the targets above:
   ```bash
   cat .firebaserc
   cat firebase.json
   ```
2. Confirm all local checks and CI emulator tests (against `demo-walldecor99`) have passed:
   ```bash
   npm audit --audit-level=high
   npm run lint
   npm run test:unit
   npm run build
   npm run test:rules:emulator
   ```
3. Confirm you are authenticated to the correct Google account with Firebase Rules deploy permission:
   ```bash
   firebase login:list
   firebase use elevated-passkey-5gtt6
   ```

---

## Runbook A — Firestore Security Rules Deployment ONLY

### Target Verification
- Project: `elevated-passkey-5gtt6`
- Named Database: `ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce`
- Rules Source File: `firestore.rules`
- Must **NOT** touch `(default)` Firestore database or Cloud Storage rules.

### Step A1: Back Up Currently Deployed Live Firestore Rules
```bash
TIMESTAMP=$(date -u +"%Y%m%dT%H%M%SZ")
BACKUP_DIR=".checkpoints/deployed-rules-backup/live-${TIMESTAMP}"
mkdir -p "$BACKUP_DIR"

ACCESS_TOKEN=$(gcloud auth print-access-token)
RELEASE_NAME="projects/elevated-passkey-5gtt6/releases/cloud.firestore%2Fai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce"

# Capture current release metadata and active ruleset name
curl -fsS -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  "https://firebaserules.googleapis.com/v1/${RELEASE_NAME}" \
  > "${BACKUP_DIR}/firestore.release.json"

RULESET_NAME=$(node -e "const r = JSON.parse(require('fs').readFileSync('${BACKUP_DIR}/firestore.release.json','utf8')); console.log(r.rulesetName || '');")
echo "Live Firestore ruleset: ${RULESET_NAME}"

# Save exact live firestore.rules source
curl -fsS -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  "https://firebaserules.googleapis.com/v1/${RULESET_NAME}" \
  > "${BACKUP_DIR}/firestore.ruleset.json"

node -e "
  const fs = require('fs');
  const rs = JSON.parse(fs.readFileSync('${BACKUP_DIR}/firestore.ruleset.json','utf8'));
  const file = (rs.source && rs.source.files && rs.source.files[0]) || {};
  if (!file.content) throw new Error('Failed to extract live firestore.rules content');
  fs.writeFileSync('${BACKUP_DIR}/firestore.rules.live.bak', file.content, 'utf8');
"
ls -la "${BACKUP_DIR}"
```

### Step A2: Deploy Firestore Rules ONLY
```bash
# Deploys ONLY firestore:rules for the database pinned in firebase.json
# (ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce)
firebase deploy \
  --project elevated-passkey-5gtt6 \
  --only firestore:rules
```

### Step A3: Post-Deployment Firestore Smoke Tests
Run immediately after deployment:
1. **Guest Public Read Check (Must Succeed — HTTP 200)**:
   ```bash
   curl -i "https://firestore.googleapis.com/v1/projects/elevated-passkey-5gtt6/databases/ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce/documents/appSettings/public"
   ```
2. **Guest Private Pricing Denial Check (Must Fail — HTTP 403 PERMISSION_DENIED)**:
   ```bash
   curl -i "https://firestore.googleapis.com/v1/projects/elevated-passkey-5gtt6/databases/ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce/documents/suppliers"
   curl -i "https://firestore.googleapis.com/v1/projects/elevated-passkey-5gtt6/databases/ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce/documents/productPrivateDetails"
   curl -i "https://firestore.googleapis.com/v1/projects/elevated-passkey-5gtt6/databases/ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce/documents/productCommercials"
   ```
3. **Browser App Smoke Check**:
   - Open the app signed out (Guest): verify Home, Products (published only), Calculator, Catalogues load with zero `PERMISSION_DENIED` console errors.
   - Sign in as Bootstrap Super Admin (`aravavin@gmail.com`): verify Admin Studio opens, products & commercial pricing load, and saving a minor product edit succeeds.
   - Sign in as Customer account: verify wishlist/saved projects work and Admin Studio / private pricing remain inaccessible.

### Step A4: Firestore Rules Rollback Procedure (If Any Smoke Test Fails)
**Fastest Rollback (Instant Release Pointer Revert — No Recompile):**
```bash
PREV_RULESET=$(node -e "const r = JSON.parse(require('fs').readFileSync('${BACKUP_DIR}/firestore.release.json','utf8')); console.log(r.rulesetName);")
ACCESS_TOKEN=$(gcloud auth print-access-token)

curl -fsS -X PATCH \
  -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{\"release\":{\"name\":\"projects/elevated-passkey-5gtt6/releases/cloud.firestore/ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce\",\"rulesetName\":\"${PREV_RULESET}\"}}" \
  "https://firebaserules.googleapis.com/v1/projects/elevated-passkey-5gtt6/releases/cloud.firestore%2Fai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce"
```
**Alternative Rollback (Redeploy Backed-Up Source File):**
```bash
cp "${BACKUP_DIR}/firestore.rules.live.bak" firestore.rules
firebase deploy --project elevated-passkey-5gtt6 --only firestore:rules
```

---

## Runbook B — Cloud Storage Security Rules Deployment ONLY

### Target Verification
- Project: `elevated-passkey-5gtt6`
- Cloud Storage Bucket: `elevated-passkey-5gtt6.firebasestorage.app`
- Rules Source File: `storage.rules`
- Must **NOT** touch Firestore rules or indexes.

### Step B1: Back Up Currently Deployed Live Storage Rules
```bash
TIMESTAMP=$(date -u +"%Y%m%dT%H%M%SZ")
BACKUP_DIR=".checkpoints/deployed-rules-backup/storage-${TIMESTAMP}"
mkdir -p "$BACKUP_DIR"

ACCESS_TOKEN=$(gcloud auth print-access-token)
RELEASE_NAME="projects/elevated-passkey-5gtt6/releases/firebase.storage%2Felevated-passkey-5gtt6.firebasestorage.app"

curl -fsS -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  "https://firebaserules.googleapis.com/v1/${RELEASE_NAME}" \
  > "${BACKUP_DIR}/storage.release.json"

RULESET_NAME=$(node -e "const r = JSON.parse(require('fs').readFileSync('${BACKUP_DIR}/storage.release.json','utf8')); console.log(r.rulesetName || '');")
echo "Live Storage ruleset: ${RULESET_NAME}"

curl -fsS -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  "https://firebaserules.googleapis.com/v1/${RULESET_NAME}" \
  > "${BACKUP_DIR}/storage.ruleset.json"

node -e "
  const fs = require('fs');
  const rs = JSON.parse(fs.readFileSync('${BACKUP_DIR}/storage.ruleset.json','utf8'));
  const file = (rs.source && rs.source.files && rs.source.files[0]) || {};
  if (!file.content) throw new Error('Failed to extract live storage.rules content');
  fs.writeFileSync('${BACKUP_DIR}/storage.rules.live.bak', file.content, 'utf8');
"
ls -la "${BACKUP_DIR}"
```

### Step B2: Deploy Cloud Storage Rules ONLY
Confirm `firebase-applet-config.json` shows `"storageBucket": "elevated-passkey-5gtt6.firebasestorage.app"` (the project's default Storage bucket mapped by `firebase.json#storage.rules = "storage.rules"`), then run:
```bash
firebase deploy \
  --project elevated-passkey-5gtt6 \
  --only storage
```

### Step B3: Post-Deployment Storage Smoke Tests
Run immediately after deployment:
1. **Guest Private Catalogue Denial Check (Must Fail — HTTP 403)**:
   ```bash
   curl -i "https://firebasestorage.googleapis.com/v0/b/elevated-passkey-5gtt6.firebasestorage.app/o/private-catalogues%2Ftest%2Fsample.pdf?alt=media"
   ```
2. **Guest Unauthenticated Upload Denial Check (Must Fail — HTTP 403)**:
   ```bash
   curl -i -X POST \
     -H "Content-Type: image/webp" \
     --data-binary "test" \
     "https://firebasestorage.googleapis.com/v0/b/elevated-passkey-5gtt6.firebasestorage.app/o?uploadType=media&name=products/smoke/original/test.webp"
   ```
3. **Authorized Admin Media Check**:
   - Signed in as verified Bootstrap Super Admin (`aravavin@gmail.com`), confirm existing public product images load cleanly and uploading + deleting a test `.webp` under `products/<id>/original/` succeeds while `.html` / non-image uploads are rejected.

### Step B4: Storage Rules Rollback Procedure (If Any Smoke Test Fails)
**Fastest Rollback (Instant Release Pointer Revert):**
```bash
PREV_RULESET=$(node -e "const r = JSON.parse(require('fs').readFileSync('${BACKUP_DIR}/storage.release.json','utf8')); console.log(r.rulesetName);")
ACCESS_TOKEN=$(gcloud auth print-access-token)

curl -fsS -X PATCH \
  -H "Authorization: Bearer ${ACCESS_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{\"release\":{\"name\":\"projects/elevated-passkey-5gtt6/releases/firebase.storage/elevated-passkey-5gtt6.firebasestorage.app\",\"rulesetName\":\"${PREV_RULESET}\"}}" \
  "https://firebaserules.googleapis.com/v1/projects/elevated-passkey-5gtt6/releases/firebase.storage%2Felevated-passkey-5gtt6.firebasestorage.app"
```
**Alternative Rollback (Redeploy Backed-Up Source File):**
```bash
cp "${BACKUP_DIR}/storage.rules.live.bak" storage.rules
firebase deploy --project elevated-passkey-5gtt6 --only storage
```
