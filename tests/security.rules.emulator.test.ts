import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteApp, FirebaseApp, initializeApp } from 'firebase/app';
import {
  Firestore,
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { deleteObject, getBytes, getMetadata, listAll, ref, uploadBytes } from 'firebase/storage';

// =============================================================================
// Strict Emulator Isolation Constants (NEVER connects to live production project)
// =============================================================================
const LIVE_PRODUCTION_PROJECT_ID = 'elevated-passkey-5gtt6';
const PROJECT_ID = process.env.FIREBASE_EMULATOR_PROJECT_ID || 'demo-walldecor99';
const NAMED_DATABASE_ID =
  process.env.WALLDECOR99_NAMED_DB_ID ||
  'ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce';

const FIRESTORE_RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');
const STORAGE_RULES_PATH = path.resolve(process.cwd(), 'storage.rules');
const REPORT_DIR = path.resolve(
  process.cwd(),
  process.env.SECURITY_REPORT_DIR || 'reports/security'
);

function parseLoopbackEmulatorEndpoint(
  envName: string,
  fallbackHost: string,
  fallbackPort: number
): { host: string; port: number } {
  const raw = process.env[envName];
  if (!raw) {
    return { host: fallbackHost, port: fallbackPort };
  }
  const [host, portStr] = raw.split(':');
  const port = Number(portStr);
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  if (!allowedHosts.has(host) || !Number.isInteger(port) || port <= 0) {
    throw new Error(
      `Refusing to run security tests against non-loopback ${envName}="${raw}".`
    );
  }
  return { host, port };
}

const FIRESTORE_EP = parseLoopbackEmulatorEndpoint('FIRESTORE_EMULATOR_HOST', '127.0.0.1', 8080);
const STORAGE_EP = parseLoopbackEmulatorEndpoint('FIREBASE_STORAGE_EMULATOR_HOST', '127.0.0.1', 9199);

// Guardrails: fail fast if live project ID is ever passed
if (PROJECT_ID === LIVE_PRODUCTION_PROJECT_ID || !PROJECT_ID.startsWith('demo-')) {
  throw new Error(
    `CRITICAL ISOLATION ERROR: Emulator tests must use an isolated demo-* project ID (got "${PROJECT_ID}").`
  );
}

let testEnv: RulesTestEnvironment;
const createdApps: FirebaseApp[] = [];
let appCounter = 0;

interface MockAuthTokenClaims {
  sub: string;
  user_id?: string;
  email?: string;
  email_verified?: boolean;
  role?: string;
  [key: string]: unknown;
}

/**
 * Creates a modular Firestore client targeting the EXACT named Enterprise database
 * (`ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce`) connected explicitly
 * to the local Firestore Emulator endpoint.
 */
function getNamedEmulatorDb(mockUserToken?: MockAuthTokenClaims | string): Firestore {
  appCounter += 1;
  const app = initializeApp(
    { projectId: PROJECT_ID },
    `wd99-named-db-${appCounter}-${Date.now()}`
  );
  createdApps.push(app);
  const db = getFirestore(app, NAMED_DATABASE_ID);
  if (mockUserToken !== undefined) {
    connectFirestoreEmulator(db, FIRESTORE_EP.host, FIRESTORE_EP.port, {
      mockUserToken,
    });
  } else {
    connectFirestoreEmulator(db, FIRESTORE_EP.host, FIRESTORE_EP.port);
  }
  return db;
}

function getGuestNamedDb(): Firestore {
  return getNamedEmulatorDb(undefined);
}

function getAuthNamedDb(uid: string, claims: Omit<MockAuthTokenClaims, 'sub'> = {}): Firestore {
  return getNamedEmulatorDb({
    sub: uid,
    user_id: uid,
    ...claims,
  });
}

function getAdminBypassNamedDb(): Firestore {
  // 'owner' token bypasses security rules in Firestore Emulator ONLY for test fixture seeding
  return getNamedEmulatorDb('owner');
}

async function loadNamedDatabaseRules(rulesContent: string): Promise<void> {
  const payload = JSON.stringify({
    rules: {
      files: [{ name: 'firestore.rules', content: rulesContent }],
    },
  });

  // 1. Load rules for the explicit named database endpoint if exposed by emulator version
  const namedUrl = `http://${FIRESTORE_EP.host}:${FIRESTORE_EP.port}/emulator/v1/projects/${PROJECT_ID}/databases/${encodeURIComponent(NAMED_DATABASE_ID)}:securityRules`;
  const namedRes = await fetch(namedUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
  });

  // 2. Also load project-level rules (used by Firestore Emulator when firebase.json binds the named database)
  const projectUrl = `http://${FIRESTORE_EP.host}:${FIRESTORE_EP.port}/emulator/v1/projects/${PROJECT_ID}:securityRules`;
  const projectRes = await fetch(projectUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
  });

  if (!namedRes.ok && !projectRes.ok) {
    throw new Error(
      `Failed to load firestore.rules onto emulator (named HTTP ${namedRes.status}, project HTTP ${projectRes.status}).`
    );
  }
}

async function clearNamedDatabaseDocuments(): Promise<void> {
  const urls = [
    `http://${FIRESTORE_EP.host}:${FIRESTORE_EP.port}/emulator/v1/projects/${PROJECT_ID}/databases/${encodeURIComponent(NAMED_DATABASE_ID)}/documents`,
    `http://${FIRESTORE_EP.host}:${FIRESTORE_EP.port}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
  ];
  for (const url of urls) {
    const res = await fetch(url, { method: 'DELETE' });
    if (!res.ok) {
      throw new Error(`Failed to clear emulator documents at ${url}: HTTP ${res.status} ${await res.text()}`);
    }
  }
}

async function exportRuleCoverageReports(): Promise<void> {
  try {
    fs.mkdirSync(REPORT_DIR, { recursive: true });
    const base = `http://${FIRESTORE_EP.host}:${FIRESTORE_EP.port}/emulator/v1/projects/${PROJECT_ID}`;
    const [jsonRes, htmlRes] = await Promise.all([
      fetch(`${base}:ruleCoverage`),
      fetch(`${base}:ruleCoverage.html`),
    ]);
    if (jsonRes.ok) {
      fs.writeFileSync(path.join(REPORT_DIR, 'firestore-rule-coverage.json'), await jsonRes.text(), 'utf8');
    }
    if (htmlRes.ok) {
      fs.writeFileSync(path.join(REPORT_DIR, 'firestore-rule-coverage.html'), await htmlRes.text(), 'utf8');
    }
  } catch {
    // Best-effort coverage artifact export
  }
}

function makeBaseProduct(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    code: `WD-${id.toUpperCase()}`,
    skuLower: `wd-${id.toLowerCase()}`,
    name: `Luxury Architectural Product ${id}`,
    nameLower: `luxury architectural product ${id}`,
    categoryId: 'wallpaper',
    material: 'Non-Woven Vinyl',
    price: 2950,
    unit: 'per roll',
    coverageSqFt: 57,
    availability: 'In Stock',
    published: true,
    archived: false,
    featured: false,
    mainImage: '/images/studio/wallpaper-hero.png',
    images: ['/images/studio/wallpaper-hero.png'],
    rooms: ['Living Room'],
    styleTags: ['Modern Luxury'],
    colors: [{ name: 'Warm Ivory', hex: '#FAF8F2' }],
    searchKeywords: ['wallpaper', 'ivory'],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function makeBaseDraft(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    sourceType: 'pdf',
    name: `Draft Product ${id}`,
    categoryId: 'wallpaper',
    unit: 'per roll',
    availability: 'In Stock',
    status: 'draft',
    mainImage: '/images/extracted/sample.webp',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

describe('WALLDECOR99 Firebase Emulator Security Rules Integration Suite (Isolated demo-walldecor99 / Enterprise Named DB)', () => {
  before(async () => {
    const firestoreRules = fs.readFileSync(FIRESTORE_RULES_PATH, 'utf8');
    const storageRules = fs.readFileSync(STORAGE_RULES_PATH, 'utf8');

    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host: FIRESTORE_EP.host,
        port: FIRESTORE_EP.port,
        rules: firestoreRules,
      },
      storage: {
        host: STORAGE_EP.host,
        port: STORAGE_EP.port,
        rules: storageRules,
      },
    });

    await loadNamedDatabaseRules(firestoreRules);
  });

  after(async () => {
    await exportRuleCoverageReports();
    await Promise.allSettled(createdApps.map((a) => deleteApp(a)));
    createdApps.length = 0;
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  beforeEach(async () => {
    await clearNamedDatabaseDocuments();
    await testEnv.clearStorage();

    // Seed fixtures into the EXACT named Enterprise database
    const seedDb = getAdminBypassNamedDb();
    const now = new Date();

    await setDoc(doc(seedDb, 'admins', 'delegated-admin'), {
      uid: 'delegated-admin',
      email: 'ops-admin@walldecor99.com',
      grantedBy: 'bootstrap-admin',
      createdAt: now,
    });

    await setDoc(doc(seedDb, 'staff', 'staff-all'), {
      uid: 'staff-all',
      email: 'staff-all@walldecor99.com',
      active: true,
      assignedCategories: [],
      grantedBy: 'bootstrap-admin',
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'staff', 'staff-wallpaper'), {
      uid: 'staff-wallpaper',
      email: 'staff-wp@walldecor99.com',
      active: true,
      assignedCategories: ['wallpaper'],
      grantedBy: 'bootstrap-admin',
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'staff', 'staff-inactive'), {
      uid: 'staff-inactive',
      email: 'staff-old@walldecor99.com',
      active: false,
      assignedCategories: ['wallpaper'],
      grantedBy: 'bootstrap-admin',
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'users', 'cust-1'), {
      uid: 'cust-1',
      email: 'cust1@example.com',
      displayName: 'Customer One',
      role: 'customer',
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'users', 'cust-2'), {
      uid: 'cust-2',
      email: 'cust2@example.com',
      displayName: 'Customer Two',
      role: 'customer',
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'appSettings', 'public'), {
      brandName: 'WALLDECOR99',
      tagline: 'Style Your Space',
      whatsappNumber: '+919999999999',
      defaultGstPercent: 18,
      defaultInstallationPercent: 12,
      currencySymbol: '₹',
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'products', 'prod-pub-wp'), {
      ...makeBaseProduct('prod-pub-wp', { categoryId: 'wallpaper', published: true, archived: false }),
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'products', 'prod-pub-fl'), {
      ...makeBaseProduct('prod-pub-fl', { categoryId: 'flooring', published: true, archived: false }),
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'products', 'prod-draft'), {
      ...makeBaseProduct('prod-draft', { categoryId: 'wallpaper', published: false, archived: false }),
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'products', 'prod-archived'), {
      ...makeBaseProduct('prod-archived', { categoryId: 'wallpaper', published: true, archived: true }),
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'suppliers', 'sup-1'), {
      id: 'sup-1',
      supplierName: 'Milano Mills',
      companyName: 'Milano Wallcoverings Pvt Ltd',
      contactPerson: 'A. Rossi',
      mobileNumber: '+919800000001',
      city: 'Mumbai',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'productCommercials', 'prod-pub-wp'), {
      productId: 'prod-pub-wp',
      supplierName: 'Milano Mills',
      purchasePrice: 1200,
      profitMarginPercent: 55,
      dealerPrice: 1850,
      distributorPrice: 1600,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'productPrivateDetails', 'prod-pub-wp'), {
      productId: 'prod-pub-wp',
      supplierName: 'Milano Mills',
      purchasePrice: 1200,
      landedCost: 1380,
      dealerPrice: 1850,
      distributorPrice: 1600,
      retailPrice: 2950,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'productDrafts', 'draft-wp'), {
      ...makeBaseDraft('draft-wp', { categoryId: 'wallpaper' }),
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'productDrafts', 'draft-fl'), {
      ...makeBaseDraft('draft-fl', { categoryId: 'flooring' }),
      createdAt: now,
      updatedAt: now,
    });

    await setDoc(doc(seedDb, 'auditLogs', 'log-1'), {
      id: 'log-1',
      actorUid: 'bootstrap-admin',
      actorEmail: 'aravavin@gmail.com',
      actorRole: 'super_admin',
      action: 'PRODUCT_PUBLISHED',
      entityType: 'product',
      entityId: 'prod-pub-wp',
      summary: 'Published product',
      createdAt: now,
    });

    // Seed Storage fixtures (using RulesTestEnvironment bypass)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const st = ctx.storage();
      await uploadBytes(
        ref(st, 'products/prod-pub-wp/original/main.webp'),
        new Uint8Array([0x52, 0x49, 0x46, 0x46]),
        { contentType: 'image/webp' }
      );
      await uploadBytes(
        ref(st, 'private-catalogues/cat-1/wholesale.pdf'),
        new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        { contentType: 'application/pdf' }
      );
    });
  });

  async function assertPermissionDenied(promise: Promise<unknown>): Promise<void> {
    const err = (await assertFails(promise)) as { code?: string; message?: string };
    assert.match(
      String(err?.code || err?.message || ''),
      /permission-denied|PERMISSION_DENIED/i,
      `Expected explicit PERMISSION_DENIED from firestore.rules, got: ${err?.code || err?.message}`
    );
  }

  // =========================================================================
  // 0. MANDATORY CANARY: Prove security rules are loaded for NAMED_DATABASE_ID
  //    (Prevents false-positive CI runs against an implicitly created open DB!)
  // =========================================================================
  it('Canary: proves firestore.rules are actively enforced on the exact named Enterprise database (not an implicitly open DB)', async () => {
    const guestDb = getGuestNamedDb();

    // Non-reserved collection name unmatched by any allow rule -> hits Pillar 0 default-deny.
    // If rules were NOT loaded on NAMED_DATABASE_ID, these default-deny checks would succeed!
    await assertPermissionDenied(getDoc(doc(guestDb, 'securityCanary', 'must_deny')));
    await assertPermissionDenied(setDoc(doc(guestDb, 'securityCanary', 'must_deny'), { open: true }));

    // Positive check: explicitly public appSettings/public succeeds on the SAME named DB
    const publicSnap = await assertSucceeds(getDoc(doc(guestDb, 'appSettings', 'public')));
    assert.equal(publicSnap.exists(), true);
    assert.equal(publicSnap.data()?.brandName, 'WALLDECOR99');
  });

  // =========================================================================
  // 1. Guest Access
  // =========================================================================
  it('Guest: reads /appSettings/public and published non-archived products only; denied unpublished/archived, private paths, and all writes', async () => {
    const db = getGuestNamedDb();

    await assertSucceeds(getDoc(doc(db, 'appSettings', 'public')));
    await assertFails(getDoc(doc(db, 'test', 'connection')));
    await assertSucceeds(getDoc(doc(db, 'products', 'prod-pub-wp')));
    await assertFails(getDoc(doc(db, 'products', 'prod-draft')));
    await assertFails(getDoc(doc(db, 'products', 'prod-archived')));

    await assertSucceeds(
      getDocs(query(collection(db, 'products'), where('published', '==', true), where('archived', '==', false)))
    );
    await assertFails(getDocs(collection(db, 'products')));

    await assertFails(getDoc(doc(db, 'suppliers', 'sup-1')));
    await assertFails(getDoc(doc(db, 'productCommercials', 'prod-pub-wp')));
    await assertFails(getDoc(doc(db, 'productPrivateDetails', 'prod-pub-wp')));
    await assertFails(getDoc(doc(db, 'users', 'cust-1')));
    await assertFails(getDoc(doc(db, 'productDrafts', 'draft-wp')));
    await assertFails(setDoc(doc(db, 'products', 'prod-hack'), makeBaseProduct('prod-hack')));
    await assertFails(deleteDoc(doc(db, 'products', 'prod-pub-wp')));
  });

  // =========================================================================
  // 2. Customer Role Isolation & Privilege Escalation Prevention
  // =========================================================================
  it('Customer: cannot self-escalate role on create/update, write /admins or /staff, read other users, or access private pricing', async () => {
    const db = getAuthNamedDb('cust-1', { email: 'cust1@example.com', email_verified: true });
    const newCustDb = getAuthNamedDb('cust-new', { email: 'new@example.com', email_verified: true });

    await assertSucceeds(getDoc(doc(db, 'users', 'cust-1')));
    await assertSucceeds(updateDoc(doc(db, 'users', 'cust-1'), { city: 'Jaipur', updatedAt: serverTimestamp() }));

    await assertFails(
      setDoc(doc(newCustDb, 'users', 'cust-new'), {
        uid: 'cust-new',
        email: 'new@example.com',
        displayName: 'Mallory',
        role: 'super_admin',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(newCustDb, 'users', 'cust-new'), {
        uid: 'cust-new',
        email: 'new@example.com',
        displayName: 'Mallory',
        role: 'staff',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(db, 'users', 'cust-1'), { role: 'super_admin', updatedAt: serverTimestamp() })
    );

    await assertFails(
      setDoc(doc(db, 'admins', 'cust-1'), {
        uid: 'cust-1',
        email: 'cust1@example.com',
        grantedBy: 'cust-1',
        createdAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(db, 'staff', 'cust-1'), {
        uid: 'cust-1',
        email: 'cust1@example.com',
        active: true,
        grantedBy: 'cust-1',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(getDoc(doc(db, 'users', 'cust-2')));
    await assertFails(getDoc(doc(db, 'suppliers', 'sup-1')));
    await assertFails(getDoc(doc(db, 'productCommercials', 'prod-pub-wp')));
    await assertFails(getDoc(doc(db, 'productPrivateDetails', 'prod-pub-wp')));
    await assertFails(getDoc(doc(db, 'products', 'prod-draft')));
    await assertFails(deleteDoc(doc(db, 'products', 'prod-pub-wp')));
  });

  // =========================================================================
  // 3. Inactive Staff
  // =========================================================================
  it('Inactive Staff: denied all privileged reads/writes across products, drafts, and confidential collections', async () => {
    const db = getAuthNamedDb('staff-inactive', {
      email: 'staff-old@walldecor99.com',
      email_verified: true,
    });

    await assertFails(getDoc(doc(db, 'products', 'prod-draft')));
    await assertFails(setDoc(doc(db, 'products', 'prod-new-wp'), makeBaseProduct('prod-new-wp')));
    await assertFails(getDoc(doc(db, 'productDrafts', 'draft-wp')));
    await assertFails(setDoc(doc(db, 'productDrafts', 'draft-new'), makeBaseDraft('draft-new')));
    await assertFails(getDoc(doc(db, 'suppliers', 'sup-1')));
    await assertFails(getDoc(doc(db, 'productPrivateDetails', 'prod-pub-wp')));
  });

  // =========================================================================
  // 4. Category-Restricted Active Staff
  // =========================================================================
  it('Category-Restricted Staff: allowed within assignedCategories only; denied cross-category writes, purchasePrice edits, private pricing, and product deletion', async () => {
    const db = getAuthNamedDb('staff-wallpaper', {
      email: 'staff-wp@walldecor99.com',
      email_verified: true,
    });

    await assertSucceeds(setDoc(doc(db, 'products', 'prod-wp-new'), makeBaseProduct('prod-wp-new', { categoryId: 'wallpaper' })));
    await assertSucceeds(updateDoc(doc(db, 'products', 'prod-pub-wp'), { availability: 'Low Stock', updatedAt: serverTimestamp() }));
    await assertSucceeds(getDoc(doc(db, 'productDrafts', 'draft-wp')));
    await assertSucceeds(setDoc(doc(db, 'productDrafts', 'draft-wp-2'), makeBaseDraft('draft-wp-2', { categoryId: 'wallpaper' })));

    await assertFails(setDoc(doc(db, 'products', 'prod-fl-new'), makeBaseProduct('prod-fl-new', { categoryId: 'flooring' })));
    await assertFails(updateDoc(doc(db, 'products', 'prod-pub-fl'), { availability: 'Low Stock', updatedAt: serverTimestamp() }));
    await assertFails(getDoc(doc(db, 'productDrafts', 'draft-fl')));
    await assertFails(setDoc(doc(db, 'productDrafts', 'draft-fl-2'), makeBaseDraft('draft-fl-2', { categoryId: 'flooring' })));
    await assertFails(deleteDoc(doc(db, 'productDrafts', 'draft-fl')));

    await assertFails(
      setDoc(doc(db, 'productDrafts', 'draft-wp-cost'), makeBaseDraft('draft-wp-cost', { categoryId: 'wallpaper', purchasePrice: 900 }))
    );
    await assertFails(
      updateDoc(doc(db, 'productDrafts', 'draft-wp'), { purchasePrice: 900, updatedAt: serverTimestamp() })
    );

    await assertFails(getDoc(doc(db, 'suppliers', 'sup-1')));
    await assertFails(getDoc(doc(db, 'productCommercials', 'prod-pub-wp')));
    await assertFails(getDoc(doc(db, 'productPrivateDetails', 'prod-pub-wp')));
    await assertFails(deleteDoc(doc(db, 'products', 'prod-pub-wp')));
  });

  // =========================================================================
  // 5. Active Unrestricted Staff
  // =========================================================================
  it('Active Unrestricted Staff: allowed across categories for products/drafts, but denied private pricing, role registries, and product deletion', async () => {
    const db = getAuthNamedDb('staff-all', {
      email: 'staff-all@walldecor99.com',
      email_verified: true,
    });

    await assertSucceeds(setDoc(doc(db, 'products', 'prod-fl-ok'), makeBaseProduct('prod-fl-ok', { categoryId: 'flooring' })));
    await assertSucceeds(updateDoc(doc(db, 'products', 'prod-pub-fl'), { availability: 'Low Stock', updatedAt: serverTimestamp() }));
    await assertSucceeds(getDoc(doc(db, 'productDrafts', 'draft-fl')));
    await assertSucceeds(setDoc(doc(db, 'productDrafts', 'draft-fl-staff'), makeBaseDraft('draft-fl-staff', { categoryId: 'flooring' })));
    await assertSucceeds(updateDoc(doc(db, 'productDrafts', 'draft-fl'), { status: 'approved', updatedAt: serverTimestamp() }));

    // Denied confidential purchasePrice on drafts, private pricing collections, role registries, and deletions
    await assertFails(
      setDoc(doc(db, 'productDrafts', 'draft-fl-cost'), makeBaseDraft('draft-fl-cost', { categoryId: 'flooring', purchasePrice: 900 }))
    );
    await assertFails(getDoc(doc(db, 'suppliers', 'sup-1')));
    await assertFails(getDoc(doc(db, 'productCommercials', 'prod-pub-wp')));
    await assertFails(getDoc(doc(db, 'productPrivateDetails', 'prod-pub-wp')));
    await assertFails(
      setDoc(doc(db, 'admins', 'staff-all'), {
        uid: 'staff-all',
        email: 'staff-all@walldecor99.com',
        grantedBy: 'staff-all',
        createdAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(db, 'staff', 'staff-all'), { active: true, assignedCategories: [], updatedAt: serverTimestamp() })
    );
    await assertFails(updateDoc(doc(db, 'users', 'cust-1'), { role: 'super_admin', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(db, 'products', 'prod-pub-wp')));
    await assertFails(deleteDoc(doc(db, 'auditLogs', 'log-1')));
  });

  // =========================================================================
  // 6. Super Admin (Bootstrap + Delegated + Unverified Email Spoof Guard)
  // =========================================================================
  it('Super Admin: full authorized access when email_verified is true; unverified bootstrap email denied; audit logs stay immutable', async () => {
    const spoofedDb = getAuthNamedDb('spoof-uid', { email: 'aravavin@gmail.com', email_verified: false });
    const adminDb = getAuthNamedDb('bootstrap-admin', { email: 'aravavin@gmail.com', email_verified: true });
    const delegatedDb = getAuthNamedDb('delegated-admin', { email: 'ops-admin@walldecor99.com', email_verified: true });

    await assertFails(getDoc(doc(spoofedDb, 'productPrivateDetails', 'prod-pub-wp')));
    await assertFails(deleteDoc(doc(spoofedDb, 'products', 'prod-pub-wp')));

    await assertSucceeds(getDoc(doc(adminDb, 'productPrivateDetails', 'prod-pub-wp')));
    await assertSucceeds(getDoc(doc(delegatedDb, 'suppliers', 'sup-1')));
    await assertSucceeds(
      updateDoc(doc(adminDb, 'productPrivateDetails', 'prod-pub-wp'), {
        distributorPrice: 1550,
        dealerPrice: 1800,
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(deleteDoc(doc(adminDb, 'products', 'prod-archived')));

    await assertFails(updateDoc(doc(adminDb, 'auditLogs', 'log-1'), { summary: 'tampered' }));
    await assertFails(deleteDoc(doc(adminDb, 'auditLogs', 'log-1')));
  });

  // =========================================================================
  // 7. Strict Public Product Allowlist, Array Elements & Zero Arbitrary Nested Attributes
  // =========================================================================
  it('Field Validation: enforces strict public product allowlist, rejects arbitrary/nested attributes, poisoned arrays, and invalid nested maps', async () => {
    const adminDb = getAuthNamedDb('bootstrap-admin', { email: 'aravavin@gmail.com', email_verified: true });

    // Dangerous URL at tail index 5 of products.images
    await assertFails(
      setDoc(
        doc(adminDb, 'products', 'prod-bad-img5'),
        makeBaseProduct('prod-bad-img5', {
          images: ['/images/a.png', '/images/b.png', '/images/c.png', '/images/d.png', '/images/e.png', 'JavaScript:alert(1)'],
        })
      )
    );

    // Oversized images array (11 > 10)
    await assertFails(
      setDoc(
        doc(adminDb, 'products', 'prod-img11'),
        makeBaseProduct('prod-img11', {
          images: Array.from({ length: 11 }, (_, i) => `/images/p${i}.png`),
        })
      )
    );

    // Poisoned element in colors array
    await assertFails(
      setDoc(
        doc(adminDb, 'products', 'prod-bad-color'),
        makeBaseProduct('prod-bad-color', {
          colors: [
            { name: 'Ivory', hex: '#FAF8F2' },
            { name: 'Gold', hex: '#C5A574' },
            { name: 'Bad', hex: '#000', purchasePrice: 400 },
          ],
        })
      )
    );

    // Poisoned element at index 25 of searchKeywords
    await assertFails(
      setDoc(
        doc(adminDb, 'products', 'prod-bad-kw'),
        makeBaseProduct('prod-bad-kw', {
          searchKeywords: [...Array.from({ length: 25 }, (_, i) => `kw-${i}`), 'javascript:alert(1)'],
        })
      )
    );

    // Arbitrary / commercial / confidential keys inside products.attributes MUST be rejected by strict allowlist
    for (const secretKey of [
      'purchasePrice',
      'landedCost',
      'dealerPrice',
      'distributorPrice',
      'supplierContact',
      'vendorPhone',
      'factoryRate',
      'customSecretNote',
    ]) {
      await assertFails(
        setDoc(
          doc(adminDb, 'products', `prod-leak-${secretKey.toLowerCase()}`),
          makeBaseProduct(`prod-leak-${secretKey.toLowerCase()}`, {
            attributes: { waterproof: true, [secretKey]: 1250 },
          })
        )
      );
    }

    // Nested map inside an allowlisted attribute key MUST be rejected (scalar-only enforcement)
    await assertFails(
      setDoc(
        doc(adminDb, 'products', 'prod-nested-attr-map'),
        makeBaseProduct('prod-nested-attr-map', {
          attributes: {
            surfaceMaterial: { supplierName: 'Secret Mills', cost: 800 },
          },
        })
      )
    );

    // Nested array inside an allowlisted attribute key MUST be rejected
    await assertFails(
      setDoc(
        doc(adminDb, 'products', 'prod-nested-attr-list'),
        makeBaseProduct('prod-nested-attr-list', {
          attributes: {
            washability: ['Washable', 'SecretCost'],
          },
        })
      )
    );

    // Disallowed key in cropCoordinates and unsafe URL in mediaGallery
    await assertFails(
      setDoc(
        doc(adminDb, 'products', 'prod-bad-crop'),
        makeBaseProduct('prod-bad-crop', {
          cropCoordinates: { x: 10, y: 10, width: 100, height: 100, unknownField: 1 },
        })
      )
    );
    await assertFails(
      setDoc(
        doc(adminDb, 'products', 'prod-bad-gallery'),
        makeBaseProduct('prod-bad-gallery', {
          mediaGallery: { original: 'data:image/svg+xml,<svg/>' },
        })
      )
    );

    // Valid allowlisted scalar attributes + nested maps succeed
    await assertSucceeds(
      setDoc(
        doc(adminDb, 'products', 'prod-valid-full'),
        makeBaseProduct('prod-valid-full', {
          attributes: {
            washable: true,
            fireRetardant: true,
            thicknessMm: 2.5,
            surfaceMaterial: 'Non-Woven Textured Vinyl',
          },
          cropCoordinates: { x: 12, y: 24, width: 400, height: 400 },
          mediaGallery: {
            original: 'https://storage.googleapis.com/walldecor99/p1.webp',
            thumbnail: '/images/extracted/p1-thumb.webp',
            textureApprovedForVisualizer: true,
          },
        })
      )
    );
  });

  // =========================================================================
  // 7b. Phase 1E Regression: Maximum-Field Valid Products & Drafts (Create & Update)
  // =========================================================================
  it('Phase 1E Regression: allows complete valid products and drafts with maximum supported fields, arrays, and nested maps while rejecting malicious updates', async () => {
    const adminDb = getAuthNamedDb('bootstrap-admin', { email: 'aravavin@gmail.com', email_verified: true });
    const staffWpDb = getAuthNamedDb('staff-wallpaper', { email: 'staff-wp@walldecor99.com', email_verified: true });

    const maxValidProduct = makeBaseProduct('prod-valid-max', {
      nameHi: 'लक्जरी वॉलपेपर',
      subcategoryId: 'sub-vinyl',
      subcategory: 'Textured Vinyl',
      brand: 'FERROLI',
      collection: 'Royal Atelier 2026',
      catalogueName: 'FERROLI Master Vol. 4',
      description: 'Architectural non-woven embossed wallpaper engineered for luxury residences and hospitality suites.',
      color: 'Warm Ivory',
      design: 'Botanical Damask',
      texture: 'Silk Embossed',
      style: 'Modern Luxury',
      width: '53cm',
      height: '10m',
      thickness: '0.45mm',
      dimensions: '53cm x 10m',
      finish: 'Matte Metallic',
      mrp: 3600,
      discountPercent: 18,
      mainImage: 'https://storage.googleapis.com/walldecor99/prod-valid-max/main.webp',
      thumbnailImage: '/images/extracted/prod-valid-max-thumb.webp',
      visualizerTextureImage: '/images/extracted/prod-valid-max-texture.webp',
      images: Array.from({ length: 10 }, (_, i) => `/images/extracted/prod-valid-max-${i}.webp`),
      installationInfo: 'Apply starch-based wallpaper adhesive directly onto primed smooth drywall.',
      trending: true,
      isNew: true,
      isDemoData: false,
      rightsConfirmed: true,
      supplierSku: 'FER-2026-MAX',
      sourceCatalogueId: 'cat-ferroli-2026',
      sourcePageNumber: 42,
      imageFingerprint: 'sha256-prod-valid-max-01',
      styleTags: Array.from({ length: 12 }, (_, i) => `luxury-tag-${i}`),
      rooms: Array.from({ length: 10 }, (_, i) => `Room ${i}`),
      searchKeywords: Array.from({ length: 30 }, (_, i) => `kw${i}`),
      colors: [
        { name: 'Warm Ivory', hex: '#FAF8F2', image: '/images/swatches/ivory.webp' },
        { name: 'Champagne Gold', hex: '#C5A574', image: '/images/swatches/gold.webp' },
        { name: 'Slate Mist', hex: '#64748B', image: '/images/swatches/slate.webp' },
        { name: 'Deep Bronze', hex: '#5C4033', image: 'https://storage.googleapis.com/walldecor99/swatches/bronze.webp' },
      ],
      attributes: {
        washable: true,
        fireRetardant: true,
        ecoFriendly: true,
        stainResistant: true,
        waterproof: true,
        scratchResistant: true,
        thicknessMm: 2.5,
        warrantyYears: 10,
        surfaceMaterial: 'Non-Woven Textured Vinyl',
        finishType: 'Matte Embossed',
      },
      cropCoordinates: { x: 12, y: 24, width: 420, height: 420, ymin: 10, xmin: 10, ymax: 960, xmax: 960 },
      mediaGallery: {
        original: 'https://storage.googleapis.com/walldecor99/prod-valid-max/original.webp',
        thumbnail: '/images/extracted/prod-valid-max-thumb.webp',
        preview: '/images/extracted/prod-valid-max-preview.webp',
        lifestyle: '/images/extracted/prod-valid-max-lifestyle.webp',
        texture: '/images/extracted/prod-valid-max-texture.webp',
        closeup: '/images/extracted/prod-valid-max-closeup.webp',
        installation: '/images/extracted/prod-valid-max-install.webp',
        textureApprovedForVisualizer: true,
      },
    });

    // Super Admin creates and updates complete max-field valid product
    await assertSucceeds(setDoc(doc(adminDb, 'products', 'prod-valid-max'), maxValidProduct));
    await assertSucceeds(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        price: 3150,
        availability: 'Low Stock',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        attributes: {
          washable: true,
          fireRetardant: true,
          thicknessMm: 3.0,
          surfaceMaterial: 'Heavyweight Architectural Vinyl',
        },
        mediaGallery: {
          original: 'https://storage.googleapis.com/walldecor99/prod-valid-max/original-v2.webp',
          thumbnail: '/images/extracted/prod-valid-max-thumb-v2.webp',
          textureApprovedForVisualizer: true,
        },
        cropCoordinates: { x: 16, y: 32, width: 480, height: 480 },
        updatedAt: serverTimestamp(),
      })
    );

    // Maximum 12-color swatch capacity (all 54 fields + 12 colors + 10 attributes + 8 crop + 8 gallery + max arrays)
    const max12ColorsProduct = {
      ...maxValidProduct,
      id: 'prod-valid-12-colors',
      code: 'WD-MAX-12COL',
      skuLower: 'wd-max-12col',
      colors: Array.from({ length: 12 }, (_, i) => ({
        name: `Shade ${i + 1}`,
        hex: `#A1B2${String(i).padStart(2, '0')}`,
        image: `/images/swatches/full-cap-${i}.webp`,
      })),
    };
    await assertSucceeds(setDoc(doc(adminDb, 'products', 'prod-valid-12-colors'), max12ColorsProduct));

    // Maximum 25-attribute spec capacity (all 54 fields + 25 allowlisted attributes + 8 crop + 8 gallery + max arrays)
    const max25AttrsProduct = {
      ...maxValidProduct,
      id: 'prod-valid-25-attrs',
      code: 'WD-MAX-25ATTR',
      skuLower: 'wd-max-25attr',
      attributes: {
        washable: true,
        waterproof: true,
        fireRetardant: true,
        ecoFriendly: true,
        stainResistant: true,
        scratchResistant: true,
        uvResistant: true,
        drainageSupport: false,
        customSizingSupported: true,
        bookmatchSupport: true,
        rollWidth: '53cm',
        rollLength: '10m',
        coveragePerRollSqFt: 57,
        patternRepeat: '64cm',
        washability: 'Extra Washable',
        backingType: 'Non-Woven',
        surfaceMaterial: 'Textured Vinyl',
        seamType: 'Butt Joint',
        panelWidth: '150mm',
        panelHeight: '2900mm',
        thicknessMm: 2.5,
        coreMaterial: 'PVC Composite',
        finishType: 'Matte Embossed',
        weightGsm: 320,
        warrantyYears: 10,
      },
    };
    await assertSucceeds(setDoc(doc(adminDb, 'products', 'prod-valid-25-attrs'), max25AttrsProduct));

    // Category-restricted Staff creates and updates complete valid wallpaper product
    const staffValidProduct = makeBaseProduct('prod-staff-valid-max', {
      images: Array.from({ length: 10 }, (_, i) => `/images/extracted/staff-wp-${i}.webp`),
      styleTags: Array.from({ length: 12 }, (_, i) => `wp-style-${i}`),
      rooms: Array.from({ length: 10 }, (_, i) => `Space ${i}`),
      searchKeywords: Array.from({ length: 30 }, (_, i) => `wpkw${i}`),
      attributes: {
        washable: true,
        fireRetardant: true,
        ecoFriendly: true,
        thicknessMm: 2.2,
        surfaceMaterial: 'Non-Woven Vinyl',
      },
      cropCoordinates: { x: 10, y: 15, width: 400, height: 400 },
      mediaGallery: {
        original: 'https://storage.googleapis.com/walldecor99/staff-wp/original.webp',
        thumbnail: '/images/extracted/staff-wp-thumb.webp',
        textureApprovedForVisualizer: true,
      },
    });
    await assertSucceeds(setDoc(doc(staffWpDb, 'products', 'prod-staff-valid-max'), staffValidProduct));
    await assertSucceeds(
      updateDoc(doc(staffWpDb, 'products', 'prod-staff-valid-max'), {
        attributes: { washable: true, thicknessMm: 2.4, surfaceMaterial: 'Updated Non-Woven Vinyl' },
        mediaGallery: {
          original: 'https://storage.googleapis.com/walldecor99/staff-wp/original-v2.webp',
          textureApprovedForVisualizer: false,
        },
        updatedAt: serverTimestamp(),
      })
    );

    // Malicious updates on existing max-field product MUST still be rejected by intended security rules
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        attributes: { washable: true, purchasePrice: 950 },
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        mediaGallery: { original: true, textureApprovedForVisualizer: true },
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        colors: [{ name: 'Bad', hex: '#000', dealerPrice: 1200 }],
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        cropCoordinates: { x: -5, y: 10, width: 100, height: 100 },
        updatedAt: serverTimestamp(),
      })
    );
    // Phase 1F hardening: embedded-newline, per-field length, and type-confusion bypass attempts MUST fail
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        mainImage: 'https://storage.googleapis.com/walldecor99/a.webp\nhttps://evil.example/b.webp',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        images: ['https://storage.googleapis.com/walldecor99/a.webp\n/evil.webp'],
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        brand: 'A'.repeat(121),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        mainImage: 'https://storage.googleapis.com/walldecor99/' + 'a'.repeat(570),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        brand: 'FERROLI\nINJECTED',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        styleTags: ['luxury\njavascript:alert(1)'],
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        colors: [{ hex: '#FAF8F2' }],
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        colors: [{ name: 'Ivory', hex: '#FAF8F2', image: 'https://storage.googleapis.com/a.webp\nhttps://evil.example/b.webp' }],
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        mediaGallery: {
          original: 'https://storage.googleapis.com/a.webp\nhttps://evil.example/b.webp',
          textureApprovedForVisualizer: true,
        },
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        mediaGallery: {
          original: 'https://storage.googleapis.com/a.webp',
          textureApprovedForVisualizer: 'yes',
        },
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        mediaGallery: {
          original: true,
          textureApprovedForVisualizer: 'https://storage.googleapis.com/a.webp',
        },
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        cropCoordinates: { x: '10', y: 10, width: 100, height: 100 },
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        attributes: { surfaceMaterial: 'Vinyl\njavascript:alert(1)' },
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'products', 'prod-valid-max'), {
        attributes: { surfaceMaterial: 'a'.repeat(121) },
        updatedAt: serverTimestamp(),
      })
    );

    // Complete max-field ProductDraft create & update (Super Admin & Category-Scoped Staff)
    const maxValidDraft = makeBaseDraft('draft-valid-max', {
      importJobId: 'job-2026-01',
      sourceCatalogueId: 'cat-ferroli-2026',
      sourceCatalogueName: 'FERROLI Master Vol. 4',
      sourcePageNumber: 18,
      code: 'WD-DR-MAX',
      supplierSku: 'FER-DR-18',
      nameHi: 'ड्राफ्ट वॉलपेपर',
      subcategory: 'Textured Vinyl',
      brand: 'FERROLI',
      collection: 'Royal Atelier 2026',
      material: 'Non-Woven Vinyl',
      color: 'Warm Ivory',
      design: 'Damask',
      texture: 'Embossed',
      style: 'Luxury',
      dimensions: '53cm x 10m',
      coverageSqFt: 57,
      purchasePrice: 1150,
      sellingPrice: 2850,
      mrp: 3500,
      mainImage: 'https://storage.googleapis.com/walldecor99/draft-max/main.webp',
      imageFingerprint: 'sha256-draft-max-01',
      description: 'Extracted from catalogue PDF page 18 with full media gallery and crop bounds.',
      rooms: Array.from({ length: 10 }, (_, i) => `Room ${i}`),
      styleTags: Array.from({ length: 12 }, (_, i) => `draft-style-${i}`),
      validationFlags: Array.from({ length: 25 }, (_, i) => `flag-${i}`),
      rightsConfirmed: true,
      cropCoordinates: { x: 10, y: 20, width: 400, height: 400, ymin: 5, xmin: 5, ymax: 950, xmax: 950 },
      mediaGallery: {
        original: 'https://storage.googleapis.com/walldecor99/draft-max/original.webp',
        thumbnail: '/images/extracted/draft-max-thumb.webp',
        preview: '/images/extracted/draft-max-preview.webp',
        lifestyle: '/images/extracted/draft-max-lifestyle.webp',
        texture: '/images/extracted/draft-max-texture.webp',
        closeup: '/images/extracted/draft-max-closeup.webp',
        installation: '/images/extracted/draft-max-install.webp',
        textureApprovedForVisualizer: true,
      },
      attributes: {
        washable: true,
        fireRetardant: true,
        ecoFriendly: true,
        stainResistant: true,
        waterproof: true,
        thicknessMm: 2.5,
        warrantyYears: 10,
        weightGsm: 320,
        surfaceMaterial: 'Non-Woven Vinyl',
        finishType: 'Matte',
      },
    });

    await assertSucceeds(setDoc(doc(adminDb, 'productDrafts', 'draft-valid-max'), maxValidDraft));
    await assertSucceeds(
      updateDoc(doc(adminDb, 'productDrafts', 'draft-valid-max'), {
        status: 'approved',
        sellingPrice: 2950,
        updatedAt: serverTimestamp(),
      })
    );

    const staffMaxDraft: Record<string, unknown> = { ...maxValidDraft };
    delete staffMaxDraft.purchasePrice;
    await assertSucceeds(
      setDoc(doc(staffWpDb, 'productDrafts', 'draft-staff-valid-max'), {
        ...staffMaxDraft,
        id: 'draft-staff-valid-max',
      })
    );
    await assertSucceeds(
      updateDoc(doc(staffWpDb, 'productDrafts', 'draft-staff-valid-max'), {
        status: 'approved',
        attributes: { washable: true, thicknessMm: 2.8, surfaceMaterial: 'Verified Vinyl' },
        updatedAt: serverTimestamp(),
      })
    );

    // Malicious draft updates must still fail cleanly
    await assertFails(
      updateDoc(doc(adminDb, 'productDrafts', 'draft-valid-max'), {
        attributes: { surfaceMaterial: { supplier: 'Secret Mills' } },
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'productDrafts', 'draft-valid-max'), {
        mediaGallery: { original: 'javascript:alert(1)' },
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'productDrafts', 'draft-valid-max'), {
        mainImage: 'https://storage.googleapis.com/walldecor99/draft.webp\nhttps://evil.example/x.webp',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(adminDb, 'productDrafts', 'draft-valid-max'), {
        validationFlags: ['flag-ok\njavascript:alert(1)'],
        updatedAt: serverTimestamp(),
      })
    );
  });

  // =========================================================================
  // 8. Cloud Storage Security Rules Checks
  // =========================================================================
  it('Storage Rules: blocks guest/customer uploads, private catalogue/draft leaks, custom metadata injection, inactive staff, invalid folders, and non-admin deletes', async () => {
    const guestSt = testEnv.unauthenticatedContext().storage();
    const custSt = testEnv
      .authenticatedContext('cust-1', { email: 'cust1@example.com', email_verified: true })
      .storage();
    const otherCustSt = testEnv
      .authenticatedContext('cust-2', { email: 'cust2@example.com', email_verified: true })
      .storage();
    const inactiveStaffSt = testEnv
      .authenticatedContext('staff-inactive', { email: 'staff-old@walldecor99.com', email_verified: true })
      .storage();
    const claimStaffSt = testEnv
      .authenticatedContext('staff-claim', { email: 'staff-claim@walldecor99.com', email_verified: true, role: 'staff' })
      .storage();
    const adminSt = testEnv
      .authenticatedContext('bootstrap-admin', { email: 'aravavin@gmail.com', email_verified: true })
      .storage();

    const deactivatedClaimStaffSt = testEnv
      .authenticatedContext('staff-deactivated-claim', {
        email: 'staff-revoked@walldecor99.com',
        email_verified: true,
        role: 'staff',
        active: false,
      })
      .storage();
    const secondAdminSt = testEnv
      .authenticatedContext('second-admin', {
        email: 'ops-admin@walldecor99.com',
        email_verified: true,
        role: 'super_admin',
        active: true,
      })
      .storage();

    const tinyWebp = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    const tinyPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const tinyPdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);

    // Guest reads known public product image (`get`), but is DENIED public bucket listing (`list`), private catalogue, private drafts, diagnostics, uploads, and deletes
    await assertSucceeds(getBytes(ref(guestSt, 'products/prod-pub-wp/original/main.webp')));
    await assertFails(listAll(ref(guestSt, 'products/prod-pub-wp/original')));
    await assertFails(getBytes(ref(guestSt, 'private-catalogues/cat-1/wholesale.pdf')));
    await assertFails(getMetadata(ref(guestSt, 'private-catalogues/cat-1/wholesale.pdf')));
    await assertFails(uploadBytes(ref(guestSt, 'products/prod-pub-wp/original/hack.webp'), tinyWebp, { contentType: 'image/webp' }));
    await assertFails(uploadBytes(ref(guestSt, 'private-drafts/draft-1/original/hack.webp'), tinyWebp, { contentType: 'image/webp' }));
    await assertFails(uploadBytes(ref(guestSt, 'admin-diagnostics/bootstrap-admin/diag.png'), tinyPng, { contentType: 'image/png' }));
    await assertFails(deleteObject(ref(guestSt, 'products/prod-pub-wp/original/main.webp')));

    // Customer denied bucket listing, private catalogues, private drafts, diagnostics & uploads
    await assertFails(listAll(ref(custSt, 'products/prod-pub-wp/original')));
    await assertFails(getBytes(ref(custSt, 'private-catalogues/cat-1/wholesale.pdf')));
    await assertFails(getMetadata(ref(custSt, 'private-catalogues/cat-1/wholesale.pdf')));
    await assertFails(uploadBytes(ref(custSt, 'products/prod-pub-wp/original/hack.webp'), tinyWebp, { contentType: 'image/webp' }));
    await assertFails(uploadBytes(ref(custSt, 'private-drafts/draft-1/original/hack.webp'), tinyWebp, { contentType: 'image/webp' }));
    await assertFails(uploadBytes(ref(custSt, 'admin-diagnostics/cust-1/diag.png'), tinyPng, { contentType: 'image/png' }));

    // Customer can upload & read own room photo privately; other users/guests are denied both bytes and metadata;
    // client-injected custom metadata is strictly rejected by `hasStrictEmptyCustomMetadata()`.
    // (Note: Firebase strips reserved `firebaseStorageDownloadTokens` before Storage Rules run; zero-token
    // download-URL prevention requires authenticated server-side GCS upload/streaming.)
    await assertSucceeds(
      uploadBytes(ref(custSt, 'users/cust-1/room-photos/living.webp'), tinyWebp, { contentType: 'image/webp' })
    );
    await assertSucceeds(getBytes(ref(custSt, 'users/cust-1/room-photos/living.webp')));
    await assertFails(getBytes(ref(guestSt, 'users/cust-1/room-photos/living.webp')));
    await assertFails(getMetadata(ref(guestSt, 'users/cust-1/room-photos/living.webp')));
    await assertFails(getBytes(ref(otherCustSt, 'users/cust-1/room-photos/living.webp')));
    await assertFails(getMetadata(ref(otherCustSt, 'users/cust-1/room-photos/living.webp')));
    await assertFails(
      uploadBytes(ref(custSt, 'users/cust-1/room-photos/leaked.webp'), tinyWebp, {
        contentType: 'image/webp',
        customMetadata: { visibility: 'public', shareToken: 'forged-token' },
      })
    );
    await assertSucceeds(deleteObject(ref(custSt, 'users/cust-1/room-photos/living.webp')));

    // Inactive staff (no claim, not active) and deactivated-claim staff (`active: false`) denied everywhere
    await assertFails(getBytes(ref(inactiveStaffSt, 'private-catalogues/cat-1/wholesale.pdf')));
    await assertFails(getMetadata(ref(inactiveStaffSt, 'private-catalogues/cat-1/wholesale.pdf')));
    await assertFails(uploadBytes(ref(inactiveStaffSt, 'products/prod-pub-wp/original/old.webp'), tinyWebp, { contentType: 'image/webp' }));
    await assertFails(getBytes(ref(deactivatedClaimStaffSt, 'private-catalogues/cat-1/wholesale.pdf')));
    await assertFails(getMetadata(ref(deactivatedClaimStaffSt, 'private-catalogues/cat-1/wholesale.pdf')));
    await assertFails(uploadBytes(ref(deactivatedClaimStaffSt, 'private-drafts/draft-1/original/old.webp'), tinyWebp, { contentType: 'image/webp' }));

    // Signed-claim Active Staff can upload allowed product/draft image & read private PDF/draft,
    // but CANNOT delete, CANNOT inject custom metadata on confidential uploads, and CANNOT run admin-diagnostics
    await assertSucceeds(uploadBytes(ref(claimStaffSt, 'products/prod-pub-wp/original/staff-swatch.webp'), tinyWebp, { contentType: 'image/webp' }));
    await assertSucceeds(uploadBytes(ref(claimStaffSt, 'private-drafts/draft-1/original/unpub-swatch.webp'), tinyWebp, { contentType: 'image/webp' }));
    await assertSucceeds(getBytes(ref(claimStaffSt, 'private-drafts/draft-1/original/unpub-swatch.webp')));
    await assertSucceeds(getBytes(ref(claimStaffSt, 'private-catalogues/cat-1/wholesale.pdf')));
    await assertFails(getBytes(ref(guestSt, 'private-drafts/draft-1/original/unpub-swatch.webp')));
    await assertFails(getMetadata(ref(guestSt, 'private-drafts/draft-1/original/unpub-swatch.webp')));
    await assertFails(getBytes(ref(custSt, 'private-drafts/draft-1/original/unpub-swatch.webp')));
    await assertFails(getMetadata(ref(custSt, 'private-drafts/draft-1/original/unpub-swatch.webp')));
    await assertFails(getBytes(ref(deactivatedClaimStaffSt, 'private-drafts/draft-1/original/unpub-swatch.webp')));
    await assertFails(deleteObject(ref(claimStaffSt, 'products/prod-pub-wp/original/staff-swatch.webp')));
    await assertFails(deleteObject(ref(claimStaffSt, 'private-drafts/draft-1/original/unpub-swatch.webp')));
    await assertFails(
      uploadBytes(ref(claimStaffSt, 'private-drafts/draft-1/original/meta-leak.webp'), tinyWebp, {
        contentType: 'image/webp',
        customMetadata: { visibility: 'public', shareToken: 'bad-public-token' },
      })
    );
    await assertFails(
      uploadBytes(ref(claimStaffSt, 'private-catalogues/cat-1/meta-leak.pdf'), tinyPdf, {
        contentType: 'application/pdf',
        customMetadata: { shareToken: 'bad-pdf-token' },
      })
    );
    await assertFails(uploadBytes(ref(claimStaffSt, 'admin-diagnostics/staff-claim/diag.png'), tinyPng, { contentType: 'image/png' }));

    // Bootstrap Super Admin can upload valid image, read/delete private PDF & draft, and run own admin-diagnostics
    await assertSucceeds(uploadBytes(ref(adminSt, 'products/prod-pub-wp/original/new-swatch.webp'), tinyWebp, { contentType: 'image/webp' }));
    await assertSucceeds(getBytes(ref(adminSt, 'private-catalogues/cat-1/wholesale.pdf')));
    await assertSucceeds(deleteObject(ref(adminSt, 'products/prod-pub-wp/original/new-swatch.webp')));
    await assertSucceeds(deleteObject(ref(adminSt, 'private-drafts/draft-1/original/unpub-swatch.webp')));

    // Super Admin diagnostic path: own UID allowed (upload -> read -> delete); cross-UID, custom metadata, and non-image/SVG rejected
    await assertSucceeds(uploadBytes(ref(adminSt, 'admin-diagnostics/bootstrap-admin/diag-1.png'), tinyPng, { contentType: 'image/png' }));
    await assertSucceeds(getBytes(ref(adminSt, 'admin-diagnostics/bootstrap-admin/diag-1.png')));
    await assertFails(getBytes(ref(secondAdminSt, 'admin-diagnostics/bootstrap-admin/diag-1.png')));
    await assertFails(deleteObject(ref(secondAdminSt, 'admin-diagnostics/bootstrap-admin/diag-1.png')));
    await assertSucceeds(deleteObject(ref(adminSt, 'admin-diagnostics/bootstrap-admin/diag-1.png')));
    await assertFails(
      uploadBytes(ref(adminSt, 'admin-diagnostics/bootstrap-admin/diag-meta.png'), tinyPng, {
        contentType: 'image/png',
        customMetadata: { exposed: 'true' },
      })
    );
    await assertFails(uploadBytes(ref(adminSt, 'admin-diagnostics/bootstrap-admin/bad.svg'), tinyPng, { contentType: 'image/svg+xml' }));

    // Invalid content type (HTML, SVG) and invalid folder rejected even for Super Admin
    await assertFails(
      uploadBytes(ref(adminSt, 'products/prod-pub-wp/original/evil.html'), tinyWebp, { contentType: 'text/html' })
    );
    await assertFails(
      uploadBytes(ref(adminSt, 'products/prod-pub-wp/original/xss.svg'), tinyWebp, { contentType: 'image/svg+xml' })
    );
    await assertFails(
      uploadBytes(ref(adminSt, 'products/prod-pub-wp/disallowed-folder/img.webp'), tinyWebp, { contentType: 'image/webp' })
    );
  });
});
