import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  buildSearchKeywords,
  clampString,
  isValidDocId,
  sanitizeDocId,
  sanitizeSafeUrl,
} from './errorHandler';
import {
  DEFAULT_ADMIN_SETTINGS,
  SEED_BRANDS,
  SEED_CATEGORIES,
  SEED_COLLECTIONS,
  SEED_PRODUCTS,
  SEED_SUBCATEGORIES,
} from '../data/seedData';
import { buildFirestoreProductPayload } from './firestoreService';
import {
  SEED_BANNERS,
  SEED_CATALOGUES,
  buildCatalogueMigrationPayload,
} from './migration';
import {
  ALLOWED_PUBLIC_PRODUCT_ATTRIBUTE_KEYS,
  sanitizePublicProductAttributes,
} from '../utils/catalogueImportEngine';

const rulesContent = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
const storageRulesContent = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');
const serverContent = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

function matchesFirestoreSafeUrl(val: string, maxLen = 600): boolean {
  if (typeof val !== 'string' || val.length > maxLen) return false;
  if (/^\s*(data|javascript|vbscript|file|blob):/i.test(val)) return false;
  return val === '' || /^https:\/\/.+/.test(val) || /^\/[^/].*/.test(val);
}

describe('WALLDECOR99 Firebase Security Rules & Phase 1 Hardening Invariants', () => {
  it('enforces Pillar 0 global default-deny catch-all in both firestore.rules and storage.rules', () => {
    assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
    assert.match(storageRulesContent, /match \/\{allPaths=\*\*\}\s*\{\s*allow read, write: if false;/);
  });

  it('prevents self-role escalation on /users/{userId} create and update (Customer Role Isolation)', () => {
    assert.match(rulesContent, /incoming\(\)\.role == 'customer'/);
    assert.match(rulesContent, /isOwner\(userId\) &&\s*incoming\(\)\.role == existing\(\)\.role/);
    assert.match(rulesContent, /match \/admins\/\{userId\}[\s\S]*?allow create:[\s\S]*?isSuperAdmin\(\)/);
    assert.match(rulesContent, /match \/staff\/\{userId\}[\s\S]*?allow create:[\s\S]*?isSuperAdmin\(\)/);
  });

  it('requires verified email on bootstrap Super Admin and elevated roles', () => {
    assert.match(
      rulesContent,
      /function isBootstrapSuperAdmin\(\)\s*\{\s*return isVerified\(\) && request\.auth\.token\.get\('email', ''\) == 'aravavin@gmail\.com';/
    );
    assert.match(
      rulesContent,
      /function isVerified\(\)\s*\{\s*return isSignedIn\(\) && request\.auth\.token\.get\('email_verified', false\) == true;/
    );
  });

  it('protects suppliers, productCommercials, productPrivateDetails (incl. dealer & distributor prices), and priceHistory for Super Admin ONLY', () => {
    assert.match(
      rulesContent,
      /match \/productCommercials\/\{productId\}[\s\S]*?allow get: if isValidId\(productId\) && isSuperAdmin\(\);/
    );
    assert.match(
      rulesContent,
      /match \/productCommercials\/\{productId\}[\s\S]*?allow list: if isSuperAdmin\(\);/
    );
    assert.match(rulesContent, /function isValidProductCommercial[\s\S]*?'dealerPrice', 'distributorPrice'/);
    assert.match(rulesContent, /function isValidProductPrivateDetail[\s\S]*?'distributorPrice'/);
    assert.match(rulesContent, /match \/suppliers\/\{supplierId\}[\s\S]*?allow get: if isValidId\(supplierId\) && isSuperAdmin\(\);/);
    assert.match(rulesContent, /match \/suppliers\/\{supplierId\}[\s\S]*?allow list: if isSuperAdmin\(\);/);
    assert.match(rulesContent, /match \/productPrivateDetails\/\{productId\}[\s\S]*?allow get: if isValidId\(productId\) && isSuperAdmin\(\);/);
    assert.match(rulesContent, /match \/productPrivateDetails\/\{productId\}[\s\S]*?allow list: if isSuperAdmin\(\);/);
    assert.match(rulesContent, /match \/priceHistory\/\{historyId\}[\s\S]*?allow get: if isValidId\(historyId\) && isSuperAdmin\(\);/);
    assert.match(rulesContent, /match \/priceHistory\/\{historyId\}[\s\S]*?allow delete: if false;/);
  });

  it('enforces a strict public allowlist and scalar-only validation in products.attributes (blocks arbitrary keys and nested maps)', () => {
    const fnMatch = rulesContent.match(/function isValidProductAttributes\(m\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(fnMatch, 'Expected isValidProductAttributes(m) in firestore.rules');
    const fnBody = fnMatch[1];

    // Must use strict m.keys().hasOnly([...]) allowlist + scalar-only m.values() validation, NOT a porous denylist
    assert.match(fnBody, /m\.keys\(\)\.hasOnly\(\[/);
    assert.match(fnBody, /isAttrScalarList25\(m\.values\(\)\.removeAll\(\[true, false\]\)\)/);
    assert.match(rulesContent, /function isAttrScalarValue\(v\)/);
    assert.match(rulesContent, /function isAttrScalarList25\(v\)/);

    // Every allowlisted client key must be present in the strict m.keys().hasOnly([...]) allowlist
    for (const allowedKey of ALLOWED_PUBLIC_PRODUCT_ATTRIBUTE_KEYS) {
      assert.ok(
        fnBody.includes(`'${allowedKey}'`),
        `Expected allowlisted spec key '${allowedKey}' in isValidProductAttributes`
      );
    }

    // No confidential supplier/commercial key may exist in the allowlist
    for (const forbiddenKey of [
      'purchasePrice',
      'landedCost',
      'profitMarginPercent',
      'grossMarginPercent',
      'dealerPrice',
      'distributorPrice',
      'supplierContact',
      'supplierName',
      'supplierId',
      'vendorPhone',
      'factoryRate',
      'internalNotes',
    ]) {
      assert.equal(
        ALLOWED_PUBLIC_PRODUCT_ATTRIBUTE_KEYS.has(forbiddenKey),
        false,
        `Confidential key ${forbiddenKey} must NOT be in ALLOWED_PUBLIC_PRODUCT_ATTRIBUTE_KEYS`
      );
      assert.equal(
        fnBody.includes(`'${forbiddenKey}'`),
        false,
        `Confidential key ${forbiddenKey} must NOT appear in isValidProductAttributes allowlist`
      );
    }

    // Client sanitizer strips arbitrary keys, commercial keys, nested maps, and arrays
    const cleaned = sanitizePublicProductAttributes({
      waterproof: true,
      thicknessMm: 4.5,
      surfaceMaterial: 'Non-Woven Vinyl',
      purchasePrice: 900,
      vendorPhone: '+919999999999',
      rollWidth: { nestedSupplier: 'Milano' },
      washability: ['Washable', 'Secret'],
      finishType: 'javascript:alert(1)',
    });
    assert.deepEqual(cleaned, {
      waterproof: true,
      thicknessMm: 4.5,
      surfaceMaterial: 'Non-Woven Vinyl',
    });
  });

  it('restricts staff access on productDrafts by assignedCategories and prevents staff from setting or editing purchasePrice', () => {
    assert.match(
      rulesContent,
      /match \/productDrafts\/\{draftId\}[\s\S]*?allow get:[\s\S]*?isVerifiedStaffAssignedCategory\(resource\.data\.categoryId\)/
    );
    assert.match(
      rulesContent,
      /match \/productDrafts\/\{draftId\}[\s\S]*?allow list: if isVerified\(\) && \(\s*isVerifiedSuperAdmin\(\) \|\|\s*isVerifiedStaffAssignedCategory\(resource\.data\.categoryId\)\s*\);/
    );
    assert.match(
      rulesContent,
      /function canCreateProductDraft\(draftId, d\)[\s\S]*?isVerifiedStaffAssignedCategory\(d\.get\('categoryId', ''\)\) &&[\s\S]*?!\('purchasePrice' in d\) \|\| d\.purchasePrice == null/
    );
    // Staff update affectedKeys must NOT include purchasePrice
    const staffDraftUpdateMatch = rulesContent.match(
      /isVerifiedStaffAssignedCategories\(prev\.categoryId, d\.get\('categoryId', ''\)\) &&\s*changed\.hasOnly\(\[([\s\S]*?)\]\)/
    );
    assert.ok(staffDraftUpdateMatch, 'Expected staff category-scoped productDrafts update branch');
    assert.ok(
      !staffDraftUpdateMatch[1].includes("'purchasePrice'"),
      'Staff productDrafts update allowlist must not include purchasePrice'
    );
  });

  it('keeps auditLogs and importAuditLogs strictly append-only (no update or delete) and binds actor identity', () => {
    assert.match(rulesContent, /match \/auditLogs\/\{logId\}[\s\S]*?allow update: if false;/);
    assert.match(rulesContent, /match \/auditLogs\/\{logId\}[\s\S]*?allow delete: if false;/);
    assert.match(rulesContent, /match \/importAuditLogs\/\{logId\}[\s\S]*?allow update: if false;[\s\S]*?allow delete: if false;/);
    assert.match(rulesContent, /incoming\(\)\.actorUid == request\.auth\.uid/);
    assert.match(rulesContent, /incoming\(\)\.actorEmail == request\.auth\.token\.email/);
  });

  it('ensures guests can only read published & non-archived products and hardened URL validators block dangerous schemes', () => {
    assert.match(rulesContent, /existing\(\)\.published == true && existing\(\)\.archived == false/);
    assert.match(rulesContent, /resource\.data\.published == true && resource\.data\.archived == false/);
    assert.match(rulesContent, /function isSafeUrlValue\(val, maxLen\)/);
    assert.match(rulesContent, /data\|javascript\|vbscript\|file\|blob/);

    // Parity checks for client sanitizeSafeUrl and Firestore URL rule regex
    const dangerousUrls = [
      'data:image/png;base64,AAAA',
      'DATA:image/svg+xml,<svg/>',
      'javascript:alert(1)',
      '  JavaScript:alert(1)',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'blob:https://walldecor99.com/123',
      'http://insecure.example.com/img.png',
      '//protocol-relative.example.com/img.png',
    ];
    for (const bad of dangerousUrls) {
      assert.equal(sanitizeSafeUrl(bad), '', `sanitizeSafeUrl must reject ${bad}`);
      assert.equal(matchesFirestoreSafeUrl(bad), false, `Firestore safeUrl must reject ${bad}`);
    }

    const safeUrls = [
      'https://storage.googleapis.com/walldecor99/p1.webp',
      'https://lh3.googleusercontent.com/a/avatar=s96-c',
      '/images/categories/wallpaper.png',
      '/images/extracted/ferroli-101.webp',
    ];
    for (const ok of safeUrls) {
      assert.equal(sanitizeSafeUrl(ok), ok, `sanitizeSafeUrl must accept ${ok}`);
      assert.equal(matchesFirestoreSafeUrl(ok), true, `Firestore safeUrl must accept ${ok}`);
    }
  });

  it('validates every element of bounded URL/string/ID lists and strict nested map validators in firestore.rules', () => {
    assert.match(rulesContent, /function isSafeUrlList10\(listVal\)[\s\S]*?isSafeJoinedUrls\(listVal\.join\('\\n'\)\)/);
    assert.match(rulesContent, /function isBoundedStringList12\(listVal, maxLen, maxItemLen\)[\s\S]*?isSafeJoinedStrings\(listVal\.join\('\\n'\)/);
    assert.match(rulesContent, /function isBoundedIdList20\(listVal, maxLen\)[\s\S]*?isSafeJoinedIds\(listVal\.join\('\\n'\)/);
    assert.match(rulesContent, /function isStringList\(listVal, maxLen, maxItemLen\)[\s\S]*?isSafeJoinedStrings\(listVal\.join\('\\n'\)/);
    assert.match(rulesContent, /function isValidCropCoordinates\(m\)[\s\S]*?isValidCropNumList8\(m\.values\(\), m\.size\(\)\)/);
    assert.match(rulesContent, /function isValidMediaGallery\(m\)/);
    assert.match(rulesContent, /isOptUrl\(data, 'photoURL', 500\)/);
    assert.match(rulesContent, /isSafeUrlValue\(data\.iconImage, 600\)/);
    assert.match(rulesContent, /isRequiredSafeUrl\(data\.image, 600\)/);
  });

  it('hardens storage.rules with active-staff verification, safe token claim access, path validation, separate Super-Admin delete, and documents named-DB platform constraint', () => {
    assert.match(storageRulesContent, /function isStaff\(\)[\s\S]*?data\.get\('active', false\) == true/);
    assert.match(storageRulesContent, /request\.auth\.token\.get\('role', ''\) == 'super_admin'/);
    assert.match(storageRulesContent, /request\.auth\.token\.get\('role', ''\) == 'staff'/);
    assert.doesNotMatch(
      storageRulesContent,
      /request\.auth\.token\.role\b/,
      'storage.rules must never access request.auth.token.role directly without .get()'
    );
    assert.match(storageRulesContent, /function isValidId\(id\)/);
    assert.match(storageRulesContent, /function isValidFileName\(name\)/);
    assert.match(storageRulesContent, /allow delete: if isValidId\(/);
    assert.match(storageRulesContent, /ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce/);
    assert.match(
      storageRulesContent,
      /match \/private-catalogues\/\{catalogueId\}\/\{fileName\}[\s\S]*?allow read: if isValidId\(catalogueId\) && isValidFileName\(fileName\) && \(isSuperAdmin\(\) \|\| isStaff\(\)\);/
    );
  });

  it('protects all privileged Express API endpoints in server.ts with server-side RBAC, category checks, and rate limiting', () => {
    assert.match(
      serverContent,
      /app\.post\('\/api\/gemini\/parse-pdf-page'[\s\S]*?authorizePrivilegedRequest\(req\.headers\.authorization,[\s\S]*?requireExplicitCategoryForScopedStaff: true/
    );
    assert.match(
      serverContent,
      /app\.post\('\/api\/assets\/save-extracted-image'[\s\S]*?authorizePrivilegedRequest\(req\.headers\.authorization,[\s\S]*?requireExplicitCategoryForScopedStaff: true/
    );
    assert.match(serverContent, /geminiRateLimiter\.check\(actor\.uid\)/);
    assert.match(serverContent, /assetUploadRateLimiter\.check\(actor\.uid\)/);
    assert.match(serverContent, /X-Content-Type-Options.*nosniff/);
  });

  it('validates document IDs against path-traversal and malformed keys', () => {
    assert.equal(isValidDocId('prod-101'), true);
    assert.equal(isValidDocId('../admins/hacker'), false);
    assert.equal(isValidDocId('bad/slash'), false);
    assert.equal(isValidDocId(''), false);
    assert.equal(sanitizeDocId('WD 99 / Floral!'), 'wd-99-floral');
  });

  it('caps search keywords to <= 30 tokens and clamps oversized strings', () => {
    const tokens = buildSearchKeywords([
      'WD-WP-101',
      'Ivory Silk Botanical Wallpaper',
      ...Array.from({ length: 50 }, (_, i) => `keyword${i}`),
    ]);
    assert.ok(tokens.length <= 30);
    assert.ok(tokens.includes('wd-wp-101'));
    assert.ok(tokens.includes('botanical'));
    assert.equal(clampString('a'.repeat(500), 120).length, 120);
  });

  it('guards terminal states for quotations and orders and scopes customer records to userId', () => {
    assert.match(rulesContent, /existing\(\)\.status != 'Archived'/);
    assert.match(rulesContent, /!\(existing\(\)\.status in \['Delivered', 'Cancelled'\]\)/);
    assert.match(rulesContent, /incoming\(\)\.userId == request\.auth\.uid && incoming\(\)\.status == 'New Enquiry'/);
  });

  it('short-circuits admin checks before resource != null && existing() in allow get rules so missing-doc checks never fail with null dereference', () => {
    assert.match(
      rulesContent,
      /match \/products\/\{productId\}\s*\{\s*allow get: if isValidId\(productId\) && \(\s*isAdminOrStaff\(\) \|\|\s*\(resource != null && existing\(\)\.published == true && existing\(\)\.archived == false\)/
    );
    assert.match(
      rulesContent,
      /match \/catalogues\/\{catalogueId\}\s*\{\s*allow get: if isValidId\(catalogueId\) && \(\s*isAdminOrStaff\(\) \|\|\s*\(resource != null && existing\(\)\.published == true\)/
    );
    assert.match(
      rulesContent,
      /match \/banners\/\{bannerId\}\s*\{\s*allow get: if isValidId\(bannerId\) && \(\s*isSuperAdmin\(\) \|\|\s*\(resource != null && existing\(\)\.active == true\)/
    );
  });

  it('validates all seed migration payloads (categories, brands, collections, 77 products, banners, catalogues, settings) against hardened firestore.rules schemas', () => {
    const allowedProductKeys = new Set([
      'id', 'code', 'skuLower', 'name', 'nameLower', 'nameHi',
      'categoryId', 'subcategoryId', 'subcategory', 'brand', 'collection',
      'catalogueName', 'description', 'material', 'color', 'colors',
      'design', 'texture', 'style', 'styleTags', 'rooms',
      'width', 'height', 'thickness', 'dimensions', 'finish',
      'coverageSqFt', 'unit', 'price', 'mrp', 'discountPercent',
      'availability', 'mainImage', 'images', 'thumbnailImage',
      'visualizerTextureImage', 'installationInfo', 'featured',
      'trending', 'isNew', 'published', 'archived', 'isDemoData',
      'searchKeywords', 'attributes', 'supplierSku', 'sourceCatalogueId',
      'sourcePageNumber', 'cropCoordinates', 'mediaGallery',
      'imageFingerprint', 'rightsConfirmed', 'createdAt', 'updatedAt',
    ]);
    const allowedCatalogueKeys = new Set([
      'id', 'title', 'categoryId', 'collectionName', 'brand', 'supplierId',
      'year', 'skuPrefix', 'coverImage', 'pdfUrl', 'sourcePdfStoragePath',
      'pageCount', 'productCount', 'published', 'isPublicPdf', 'rightsConfirmed',
      'status', 'defaultMaterial', 'defaultDimensions', 'defaultUnit',
      'defaultSellingPrice', 'isDemoData', 'createdAt', 'updatedAt',
    ]);
    const validUnits = new Set(['per roll', 'per panel', 'per sqft', 'per piece']);
    const validAvailability = new Set(['In Stock', 'Low Stock', 'Made to Order', 'Out of Stock']);
    const validCatalogueStatus = new Set(['draft', 'active', 'archived']);

    for (const cat of SEED_CATEGORIES) {
      assert.equal(isValidDocId(cat.id), true, `Invalid category id: ${cat.id}`);
      assert.ok(cat.name.length >= 2 && cat.name.length <= 80);
      assert.equal(matchesFirestoreSafeUrl(cat.iconImage, 600), true, `Unsafe category iconImage: ${cat.iconImage}`);
    }

    for (const sub of SEED_SUBCATEGORIES) {
      assert.equal(isValidDocId(sub.id), true);
      assert.equal(isValidDocId(sub.categoryId), true);
    }

    for (const brand of SEED_BRANDS) {
      assert.equal(isValidDocId(brand.id), true);
      assert.ok(brand.name.length >= 2 && brand.name.length <= 100);
      assert.ok(brand.origin.length >= 1 && brand.origin.length <= 80);
      if (brand.logoImage) {
        assert.equal(matchesFirestoreSafeUrl(brand.logoImage, 600), true, `Unsafe brand logoImage: ${brand.logoImage}`);
      }
    }

    for (const col of SEED_COLLECTIONS) {
      assert.equal(isValidDocId(col.id), true);
      assert.ok(col.name.length >= 2 && col.name.length <= 120);
      assert.ok(col.season.length >= 1 && col.season.length <= 80);
      if (col.coverImage) {
        assert.equal(matchesFirestoreSafeUrl(col.coverImage, 600), true, `Unsafe collection coverImage: ${col.coverImage}`);
      }
    }

    assert.ok(SEED_PRODUCTS.length >= 70, 'Expected full catalogue including 56 FERROLI wallpapers');
    for (const prod of SEED_PRODUCTS) {
      const payload = buildFirestoreProductPayload(
        { ...prod, published: true, archived: false, isDemoData: prod.isDemoData ?? true },
        true
      );
      assert.equal(isValidDocId(String(payload.id)), true, `Invalid product id: ${payload.id}`);
      assert.equal(isValidDocId(String(payload.categoryId)), true, `Invalid categoryId: ${payload.categoryId}`);
      assert.ok(validUnits.has(String(payload.unit)), `Invalid unit on ${prod.id}: ${payload.unit}`);
      assert.ok(validAvailability.has(String(payload.availability)), `Invalid availability on ${prod.id}`);
      assert.ok(Number(payload.price) > 0 && Number(payload.price) <= 10000000);
      assert.ok(Number(payload.coverageSqFt) > 0 && Number(payload.coverageSqFt) <= 10000);
      if (typeof payload.mainImage === 'string') {
        assert.equal(matchesFirestoreSafeUrl(payload.mainImage, 600), true, `Unsafe mainImage on ${prod.id}: ${payload.mainImage}`);
      }
      if (Array.isArray(payload.images)) {
        assert.ok(payload.images.length <= 10);
        for (const img of payload.images) {
          assert.equal(matchesFirestoreSafeUrl(String(img), 600), true, `Unsafe image in array on ${prod.id}: ${img}`);
        }
      }
      for (const key of Object.keys(payload)) {
        assert.ok(allowedProductKeys.has(key), `Disallowed product key "${key}" on ${prod.id}`);
        assert.notEqual(payload[key], undefined, `Undefined value for "${key}" on ${prod.id}`);
      }
    }

    for (const banner of SEED_BANNERS) {
      assert.equal(isValidDocId(banner.id), true);
      assert.ok(banner.headline.length >= 2 && banner.headline.length <= 120);
      assert.ok(banner.image.length >= 1 && matchesFirestoreSafeUrl(banner.image, 600));
    }

    for (const catDoc of SEED_CATALOGUES) {
      const payload = buildCatalogueMigrationPayload(catDoc);
      assert.equal(isValidDocId(String(payload.id)), true, `Invalid catalogue id: ${payload.id}`);
      assert.ok(
        validCatalogueStatus.has(String(payload.status)),
        `Invalid catalogue status on ${catDoc.id}: ${payload.status}`
      );
      if (typeof payload.coverImage === 'string') {
        assert.equal(matchesFirestoreSafeUrl(payload.coverImage, 600), true, `Unsafe coverImage on ${catDoc.id}`);
      }
      if (typeof payload.pdfUrl === 'string') {
        assert.equal(matchesFirestoreSafeUrl(payload.pdfUrl, 600), true, `Unsafe pdfUrl on ${catDoc.id}`);
      }
      for (const key of Object.keys(payload)) {
        assert.ok(allowedCatalogueKeys.has(key), `Disallowed catalogue key "${key}" on ${catDoc.id}`);
      }
    }

    assert.ok(DEFAULT_ADMIN_SETTINGS.brandName.length >= 2 && DEFAULT_ADMIN_SETTINGS.brandName.length <= 80);
    assert.ok(DEFAULT_ADMIN_SETTINGS.whatsappNumber.length >= 7 && DEFAULT_ADMIN_SETTINGS.whatsappNumber.length <= 24);
  });

  it('Phase 1B/1C/1E: validates EVERY element of colors (0..11) and searchKeywords/validationFlags/brandsSupplied (0..29) and enforces strict allowlisted attributes', () => {
    assert.match(rulesContent, /function isValidColorOption\(m\)/);
    assert.match(rulesContent, /function isValidColorList12Checked\(l, n\)[\s\S]*?l\[0\][\s\S]*?l\[11\]/);
    assert.match(rulesContent, /function isBoundedStringList30\(listVal, maxLen, maxItemLen\)[\s\S]*?listVal\.size\(\) <= 30[\s\S]*?isSafeJoinedStrings\(listVal\.join\('\\n'\)/);
    assert.match(rulesContent, /isValidColorList12\(data\.colors\)/);
    assert.match(rulesContent, /st\.size\(\) <= 12 && rm\.size\(\) <= 10 && kw\.size\(\) <= 30 &&\s*isSafeJoinedStrings\(st\.concat\(rm\)\.concat\(kw\)\.join\('\\n'\), 4220\)/);
    assert.match(rulesContent, /isBoundedStringList30\(data\.brandsSupplied, 30, 100\)/);
    assert.match(rulesContent, /rm\.size\(\) <= 10 && st\.size\(\) <= 12 && vf\.size\(\) <= 25 &&\s*isSafeJoinedStrings\(rm\.concat\(st\)\.concat\(vf\)\.join\('\\n'\), 5800\)/);

    // Verify all 77 seed products' colors & searchKeywords match the tightened rule bounds
    for (const prod of SEED_PRODUCTS) {
      const payload = buildFirestoreProductPayload(
        { ...prod, published: true, archived: false, isDemoData: prod.isDemoData ?? true },
        true
      );
      if (Array.isArray(payload.colors)) {
        assert.ok(payload.colors.length <= 12, `Too many colors on ${prod.id}`);
        for (const c of payload.colors as Array<Record<string, unknown>>) {
          const keys = Object.keys(c);
          assert.ok(keys.length >= 1 && keys.length <= 3);
          for (const k of keys) {
            assert.ok(['name', 'hex', 'image'].includes(k), `Invalid color key "${k}" on ${prod.id}`);
          }
        }
      }
      if (Array.isArray(payload.searchKeywords)) {
        assert.ok(payload.searchKeywords.length <= 30, `Too many searchKeywords on ${prod.id}`);
        for (const kw of payload.searchKeywords as string[]) {
          assert.equal(typeof kw, 'string');
          assert.ok(kw.length <= 80, `Oversized searchKeyword on ${prod.id}`);
        }
      }
    }
  });

  it('Phase 1B: fixes favicon.ico/svg, Vite HMR preview detection, and safe /appSettings/public connectivity probe', () => {
    assert.equal(fs.existsSync(path.resolve(process.cwd(), 'public/favicon.svg')), true);
    assert.equal(fs.existsSync(path.resolve(process.cwd(), 'public/favicon.ico')), true);
    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    assert.match(indexHtml, /href="\/favicon\.svg"/);
    assert.match(indexHtml, /href="\/favicon\.ico"/);

    const viteConfig = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
    assert.match(viteConfig, /process\.env\.K_SERVICE/);
    assert.match(viteConfig, /FORCE_HMR/);

    const fbConfigTs = fs.readFileSync(path.resolve(process.cwd(), 'src/firebase/config.ts'), 'utf8');
    assert.match(fbConfigTs, /getDocFromServer\(doc\(db, 'appSettings', 'public'\)\)/);
    assert.doesNotMatch(fbConfigTs, /doc\(db, 'test', 'connection'\)/);
    assert.match(fbConfigTs, /localCache:\s*memoryLocalCache\(\)/);
    assert.match(fbConfigTs, /experimentalAutoDetectLongPolling:\s*true/);
    assert.doesNotMatch(fbConfigTs, /persistentMultipleTabManager/);
  });

  it('Phase 1B: pins firebase.json, .firebaserc, and firebase-applet-config.json exclusively to elevated-passkey-5gtt6 and the named Firestore DB', () => {
    const expectedProject = 'elevated-passkey-5gtt6';
    const expectedDb = 'ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce';

    const fbJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8'));
    assert.equal(fbJson.firestore.database, expectedDb);
    assert.equal(fbJson.firestore.rules, 'firestore.rules');
    assert.equal(fbJson.storage.rules, 'storage.rules');
    assert.equal(fbJson.emulators.firestore.port, 8080);
    assert.equal(fbJson.emulators.storage.port, 9199);

    const fbRc = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), '.firebaserc'), 'utf8'));
    assert.equal(fbRc.projects.default, expectedProject);

    const appletCfg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
    );
    assert.equal(appletCfg.projectId, expectedProject);
    assert.equal(appletCfg.firestoreDatabaseId, expectedDb);
  });

  it('Phase 1B: verifies local checkpoint SHA-256 integrity and pre-Phase-1 rule backups when .checkpoints is present (gitignored in CI)', () => {
    const checkpointDir = path.resolve(process.cwd(), '.checkpoints/phase1-pre-security-fix');
    const manifestPath = path.join(checkpointDir, 'MANIFEST.json');
    if (!fs.existsSync(manifestPath)) {
      // .checkpoints/ is intentionally excluded by .gitignore so local backup snapshots are not pushed to public GitHub CI.
      const gitignore = fs.readFileSync(path.resolve(process.cwd(), '.gitignore'), 'utf8');
      assert.match(gitignore, /^\.checkpoints\/$/m);
      return;
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.ok(Array.isArray(manifest.files) && manifest.files.length >= 16);
    assert.ok(Array.isArray(manifest.createdFiles) && manifest.createdFiles.length >= 7);

    for (const entry of manifest.files) {
      const backupFile = path.join(checkpointDir, entry.path);
      assert.equal(fs.existsSync(backupFile), true, `Missing checkpoint backup: ${entry.path}`);
      const actualHash = crypto.createHash('sha256').update(fs.readFileSync(backupFile)).digest('hex');
      assert.equal(actualHash, entry.sha256, `SHA-256 mismatch for ${entry.path}`);
    }

    for (const created of manifest.createdFiles) {
      assert.equal(fs.existsSync(path.resolve(process.cwd(), created)), true, `Tracked created file missing: ${created}`);
    }

    const deployedBackupDir = path.resolve(process.cwd(), '.checkpoints/deployed-rules-backup');
    assert.equal(fs.existsSync(path.join(deployedBackupDir, 'firestore.rules.pre-phase1.bak')), true);
    assert.equal(fs.existsSync(path.join(deployedBackupDir, 'storage.rules.pre-phase1.bak')), true);
  });

  it('Phase 1C: verifies GitHub CI workflow, isolated demo-walldecor99 Enterprise named-DB emulator config, dependency fixes, lockfile integrity, and separate deployment runbooks', () => {
    const workflowPath = path.resolve(process.cwd(), '.github/workflows/firebase-security.yml');
    assert.equal(fs.existsSync(workflowPath), true);
    const workflow = fs.readFileSync(workflowPath, 'utf8');
    assert.match(workflow, /runs-on:\s*ubuntu-latest/);
    assert.match(workflow, /node-version:\s*"24"/);
    assert.match(workflow, /java-version:\s*"21"/);
    assert.match(workflow, /npm ci/);
    assert.match(workflow, /FIREBASE_EMULATOR_PROJECT_ID:\s*demo-walldecor99/);
    assert.match(workflow, /npx --no-install tsx --test tests\/security\.rules\.emulator\.test\.ts/);
    assert.match(workflow, /actions\/upload-artifact@v\d+/);
    assert.match(workflow, /reports\/security\//);

    const fbJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase.json'), 'utf8'));
    assert.equal(fbJson.firestore.edition, 'enterprise');
    assert.equal(fbJson.emulators.firestore.edition, 'enterprise');

    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
    assert.equal(pkg.devDependencies?.xlsx, undefined, 'Vulnerable xlsx must be removed');
    assert.equal(pkg.dependencies?.xlsx, undefined, 'Vulnerable xlsx must be removed');
    assert.ok(pkg.dependencies?.['read-excel-file'], 'Expected read-excel-file dependency');
    assert.ok(pkg.dependencies?.['write-excel-file'], 'Expected write-excel-file dependency');
    assert.ok(pkg.overrides?.['@grpc/grpc-js'], 'Expected patched @grpc/grpc-js override');
    assert.match(pkg.scripts['test:rules:emulator'], /--project demo-walldecor99/);
    assert.doesNotMatch(pkg.scripts['test:rules:emulator'], /elevated-passkey-5gtt6/);

    // Verify package-lock.json is a genuine npm lockfile with resolved URLs & integrity hashes (not Bun-derived)
    const lock = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package-lock.json'), 'utf8'));
    const lockEntries = Object.entries(lock.packages || {}) as Array<[string, Record<string, unknown>]>;
    assert.ok(lockEntries.length >= 350, `Expected full cross-platform lockfile (>=350 entries), got ${lockEntries.length}`);
    const unbundledMissingResolved = lockEntries.filter(
      ([k, v]) => k !== '' && !v.inBundle && !v.link && (!v.resolved || !v.integrity)
    );
    assert.equal(
      unbundledMissingResolved.length,
      0,
      `Found lockfile entries missing resolved/integrity: ${unbundledMissingResolved.slice(0, 5).map(([k]) => k).join(', ')}`
    );

    const emulatorTest = fs.readFileSync(
      path.resolve(process.cwd(), 'tests/security.rules.emulator.test.ts'),
      'utf8'
    );
    assert.match(emulatorTest, /demo-walldecor99/);
    assert.match(emulatorTest, /ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce/);
    assert.match(emulatorTest, /'securityCanary'/);
    assert.doesNotMatch(
      emulatorTest,
      /__rules_canary__/,
      'Canary test must use a non-reserved collection name (Firestore reserves __.*__)'
    );

    const runbookPath = path.resolve(process.cwd(), 'docs/DEPLOYMENT_RUNBOOK.md');
    assert.equal(fs.existsSync(runbookPath), true);
    const runbook = fs.readFileSync(runbookPath, 'utf8');
    assert.match(runbook, /--only firestore:rules/);
    assert.match(runbook, /--only storage/);
  });

  it('Phase 1D: verifies auth-first short-circuiting, single-get staff category checks, balanced rule syntax, and well-below-1000 expression budget', () => {
    // 1. Balanced braces & parentheses across firestore.rules and storage.rules
    for (const [label, src] of [
      ['firestore.rules', rulesContent],
      ['storage.rules', storageRulesContent],
    ] as const) {
      let parens = 0;
      let braces = 0;
      let brackets = 0;
      let inSingleQuote = false;
      for (let i = 0; i < src.length; i += 1) {
        const ch = src[i];
        const prev = i > 0 ? src[i - 1] : '';
        if (ch === "'" && prev !== '\\') {
          inSingleQuote = !inSingleQuote;
          continue;
        }
        if (inSingleQuote) continue;
        if (ch === '/' && src[i + 1] === '/') {
          while (i < src.length && src[i] !== '\n') i += 1;
          continue;
        }
        if (ch === '(') parens += 1;
        else if (ch === ')') parens -= 1;
        else if (ch === '{') braces += 1;
        else if (ch === '}') braces -= 1;
        else if (ch === '[') brackets += 1;
        else if (ch === ']') brackets -= 1;
        assert.ok(parens >= 0, `${label}: unmatched ')' at offset ${i}`);
        assert.ok(braces >= 0, `${label}: unmatched '}' at offset ${i}`);
        assert.ok(brackets >= 0, `${label}: unmatched ']' at offset ${i}`);
      }
      assert.equal(inSingleQuote, false, `${label}: unterminated string literal`);
      assert.equal(parens, 0, `${label}: unbalanced parentheses (${parens})`);
      assert.equal(braces, 0, `${label}: unbalanced braces (${braces})`);
      assert.equal(brackets, 0, `${label}: unbalanced brackets (${brackets})`);
    }

    // 2. Single-get staff category helpers (no redundant 4x get() calls)
    const staffCatFn = rulesContent.match(/function isVerifiedStaffAssignedCategory\(categoryId\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(staffCatFn, 'Expected isVerifiedStaffAssignedCategory helper');
    assert.equal((staffCatFn[1].match(/\bget\(/g) || []).length, 1, 'Expected exactly 1 get() in isVerifiedStaffAssignedCategory');
    assert.equal((staffCatFn[1].match(/\bexists\(/g) || []).length, 1, 'Expected exactly 1 exists() in isVerifiedStaffAssignedCategory');

    // 3. Auth-first short-circuit ordering on products and productDrafts writes
    const canCreateProd = rulesContent.match(/function canCreateProduct\(productId, d\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(canCreateProd, 'Expected canCreateProduct helper');
    assert.ok(
      canCreateProd[1].indexOf('isVerified()') < canCreateProd[1].indexOf('isValidProduct(d)') &&
        canCreateProd[1].indexOf('isVerifiedStaffAssignedCategory') < canCreateProd[1].indexOf('isValidProduct(d)'),
      'canCreateProduct must check auth/role/category BEFORE running isValidProduct(d)'
    );

    const canCreateDraft = rulesContent.match(/function canCreateProductDraft\(draftId, d\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(canCreateDraft, 'Expected canCreateProductDraft helper');
    assert.ok(
      canCreateDraft[1].indexOf('isVerified()') < canCreateDraft[1].indexOf('isValidProductDraft(d)') &&
        canCreateDraft[1].indexOf('isVerifiedStaffAssignedCategory') < canCreateDraft[1].indexOf('isValidProductDraft(d)'),
      'canCreateProductDraft must check auth/role/category BEFORE running isValidProductDraft(d)'
    );

    // 4. Verify safe URL regex parity (single anchored regex still blocks all dangerous schemes)
    const urlFn = rulesContent.match(/function isSafeUrlValue\(val, maxLen\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(urlFn, 'Expected isSafeUrlValue');
    const urlRegexMatch = urlFn[1].match(/val\.matches\('([^']+)'\)/);
    assert.ok(urlRegexMatch, 'Expected single anchored regex in isSafeUrlValue');
    const compiledUrlRe = new RegExp(urlRegexMatch[1]);
    for (const bad of [
      'data:image/svg+xml,<svg/>',
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'blob:https://walldecor99.com/1',
      'http://insecure.example.com/a.png',
      '//protocol-relative.example.com/a.png',
      '/',
    ]) {
      assert.equal(compiledUrlRe.test(bad), false, `isSafeUrlValue regex must reject ${bad}`);
    }
    for (const ok of ['', 'https://storage.googleapis.com/walldecor99/p1.webp', '/images/studio/wallpaper-hero.png']) {
      assert.equal(compiledUrlRe.test(ok), true, `isSafeUrlValue regex must accept "${ok}"`);
    }

    // 5. Verify join('\n') regex validators reject poisoned elements at ANY index and accept clean lists
    const joinedUrlsFn = rulesContent.match(/function isSafeJoinedUrls\(joined\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(joinedUrlsFn, 'Expected isSafeJoinedUrls');
    const joinedUrlRe = new RegExp(joinedUrlsFn[1].match(/joined\.matches\('([^']+)'\)/)![1].replace(/\\\\/g, '\\'));
    assert.equal(
      joinedUrlRe.test(['/images/a.png', '/images/b.png', '/images/c.png', '/images/d.png', '/images/e.png', 'JavaScript:alert(1)'].join('\n')),
      false,
      'isSafeJoinedUrls must reject poisoned URL at tail index 5'
    );
    assert.equal(
      joinedUrlRe.test(['https://storage.googleapis.com/walldecor99/p1.webp', '/images/studio/wallpaper-hero.png'].join('\n')),
      true,
      'isSafeJoinedUrls must accept valid https and local paths'
    );
    assert.equal(
      joinedUrlRe.test(['https://storage.googleapis.com/p1.webp\njavascript:alert(1)'].join('\n')),
      false,
      'isSafeJoinedUrls must reject embedded newline smuggling'
    );

    const joinedStrFn = rulesContent.match(/function isSafeJoinedStrings\(joined, maxTotalLen\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(joinedStrFn, 'Expected isSafeJoinedStrings');
    const rawStrPattern = joinedStrFn[1].match(/joined\.matches\('([^']+)'\)/)![1].replace(/\\\\/g, '\\').replace(/^\(\?i\)/, '');
    const joinedStrDangerRe = new RegExp(`^(?:${rawStrPattern})$`, 'i');
    assert.equal(
      joinedStrDangerRe.test([...Array.from({ length: 25 }, (_, i) => `kw-${i}`), 'javascript:alert(1)'].join('\n')),
      true,
      'isSafeJoinedStrings must match (and therefore reject) poisoned keyword at index 25'
    );
    assert.equal(
      joinedStrDangerRe.test(['ok', '  DATA:image/svg+xml,<svg/>', 'ok2'].join('\n')),
      true,
      'isSafeJoinedStrings must match (and therefore reject) uppercase DATA: URI in middle of list'
    );
    assert.equal(
      joinedStrDangerRe.test(['wallpaper', 'ivory', 'data sheet', 'non-woven vinyl'].join('\n')),
      false,
      'isSafeJoinedStrings must allow clean architectural keywords'
    );

    // 6. Verify chunked validators (attributes 0..25, colors 0..12, cropCoordinates 0..8) cover every index with zero gaps or OOB
    const simulateChunked = (n: number, chunkSize: number, maxLen: number): number[] => {
      const checked: number[] = [];
      if (n === 0) return checked;
      let start = 0;
      while (start < maxLen) {
        if (n < start + chunkSize) {
          for (let j = 0; j < n - start; j += 1) checked.push(start + j);
          break;
        }
        for (let j = 0; j < chunkSize; j += 1) checked.push(start + j);
        start += chunkSize;
        if (n === start) break;
      }
      return checked;
    };
    for (const [chunkSize, maxLen] of [
      [5, 25],
      [4, 12],
      [4, 8],
    ] as const) {
      for (let n = 0; n <= maxLen; n += 1) {
        const indices = simulateChunked(n, chunkSize, maxLen);
        assert.equal(indices.length, n, `chunk=${chunkSize} max=${maxLen} n=${n}`);
        const unique = new Set(indices);
        assert.equal(unique.size, n);
        for (let idx = 0; idx < n; idx += 1) {
          assert.ok(unique.has(idx));
        }
      }
    }
  });

  it('Phase 1E: parses firestore.rules into CEL AST and verifies prod-valid-full, max-field products/drafts, all 77 seed products, and malicious rejections stay safely below 1000 expressions', () => {
    // 1. Extract all function definitions from firestore.rules
    const rawFns = new Map<string, { params: string[]; body: string }>();
    const fnRe = /function\s+([a-zA-Z0-9_]+)\s*\(([^)]*)\)\s*\{/g;
    let m: RegExpExecArray | null;
    while ((m = fnRe.exec(rulesContent))) {
      const name = m[1];
      const params = m[2].trim() ? m[2].split(',').map((s) => s.trim()) : [];
      let i = m.index + m[0].length;
      let depth = 1;
      let inStr = false;
      const start = i;
      while (i < rulesContent.length && depth > 0) {
        const ch = rulesContent[i];
        if (ch === "'" && rulesContent[i - 1] !== '\\') inStr = !inStr;
        else if (!inStr) {
          if (ch === '/' && rulesContent[i + 1] === '/') {
            while (i < rulesContent.length && rulesContent[i] !== '\n') i += 1;
            continue;
          }
          if (ch === '{') depth += 1;
          else if (ch === '}') depth -= 1;
        }
        i += 1;
      }
      rawFns.set(name, { params, body: rulesContent.slice(start, i - 1) });
    }

    const tokenize = (s: string) => {
      const toks: Array<{ t: string; v: string }> = [];
      let i = 0;
      while (i < s.length) {
        if (/\s/.test(s[i])) { i += 1; continue; }
        if (s[i] === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i += 1; continue; }
        if (s[i] === "'") {
          let j = i + 1;
          let out = '';
          while (j < s.length && s[j] !== "'") {
            if (s[j] === '\\') {
              const nxt = s[j + 1];
              out += nxt === 'n' ? '\n' : nxt === 't' ? '\t' : nxt;
              j += 2;
            } else {
              out += s[j++];
            }
          }
          toks.push({ t: 'str', v: out });
          i = j + 1;
          continue;
        }
        const two = s.slice(i, i + 2);
        if (['&&', '||', '==', '!=', '<=', '>='].includes(two)) {
          toks.push({ t: 'op', v: two });
          i += 2;
          continue;
        }
        if ('(){}[],.;:?+-*/<>!='.includes(s[i])) {
          toks.push({ t: s[i], v: s[i] });
          i += 1;
          continue;
        }
        if (/[0-9]/.test(s[i])) {
          let j = i;
          while (j < s.length && /[0-9.]/.test(s[j])) j += 1;
          toks.push({ t: 'num', v: s.slice(i, j) });
          i = j;
          continue;
        }
        if (/[a-zA-Z_]/.test(s[i])) {
          let j = i;
          while (j < s.length && /[a-zA-Z0-9_]/.test(s[j])) j += 1;
          toks.push({ t: 'id', v: s.slice(i, j) });
          i = j;
          continue;
        }
        i += 1;
      }
      return toks;
    };

    const parseBody = (body: string) => {
      const toks = tokenize(body);
      let pos = 0;
      const peek = () => toks[pos];
      const next = () => toks[pos++];
      const expect = (v: string) => {
        const tk = next();
        assert.ok(tk && tk.v === v, `Expected '${v}', got ${JSON.stringify(tk)}`);
      };
      const parseExpr = (): any => parseTernary();
      const parseTernary = (): any => {
        const e = parseOr();
        if (peek()?.v === '?') {
          next();
          const a = parseExpr();
          expect(':');
          const b = parseExpr();
          return { k: 'tern', c: e, a, b };
        }
        return e;
      };
      const parseOr = (): any => {
        let e = parseAnd();
        while (peek()?.v === '||') { next(); e = { k: 'bin', op: '||', l: e, r: parseAnd() }; }
        return e;
      };
      const parseAnd = (): any => {
        let e = parseEq();
        while (peek()?.v === '&&') { next(); e = { k: 'bin', op: '&&', l: e, r: parseEq() }; }
        return e;
      };
      const parseEq = (): any => {
        let e = parseRel();
        while (peek() && ['==', '!='].includes(peek().v)) { const op = next().v; e = { k: 'bin', op, l: e, r: parseRel() }; }
        return e;
      };
      const parseRel = (): any => {
        let e = parseAdd();
        while (peek() && ['<', '<=', '>', '>=', 'in', 'is'].includes(peek().v)) { const op = next().v; e = { k: 'bin', op, l: e, r: parseAdd() }; }
        return e;
      };
      const parseAdd = (): any => {
        let e = parseMul();
        while (peek() && ['+', '-'].includes(peek().v)) { const op = next().v; e = { k: 'bin', op, l: e, r: parseMul() }; }
        return e;
      };
      const parseMul = (): any => {
        let e = parseUnary();
        while (peek() && ['*', '/'].includes(peek().v)) { const op = next().v; e = { k: 'bin', op, l: e, r: parseUnary() }; }
        return e;
      };
      const parseUnary = (): any => {
        if (peek()?.v === '!' || peek()?.v === '-') { const op = next().v; return { k: 'un', op, x: parseUnary() }; }
        return parsePostfix();
      };
      const parsePostfix = (): any => {
        let e = parsePrimary();
        while (peek()) {
          if (peek().v === '.') {
            next();
            const prop = next().v;
            if (peek()?.v === '(') {
              next();
              const args: any[] = [];
              while (peek()?.v !== ')') { args.push(parseExpr()); if (peek()?.v === ',') next(); }
              expect(')');
              e = { k: 'mcall', t: e, m: prop, args };
            } else {
              e = { k: 'sel', t: e, p: prop };
            }
          } else if (peek().v === '[') {
            next();
            const idx = parseExpr();
            expect(']');
            e = { k: 'idx', t: e, i: idx };
          } else {
            break;
          }
        }
        return e;
      };
      const parsePrimary = (): any => {
        const tk = peek();
        assert.ok(tk, 'Unexpected EOF while parsing firestore.rules function');
        if (tk.v === '(') { next(); const e = parseExpr(); expect(')'); return e; }
        if (tk.v === '[') {
          next();
          const items: any[] = [];
          while (peek()?.v !== ']') { items.push(parseExpr()); if (peek()?.v === ',') next(); }
          expect(']');
          return { k: 'list', items };
        }
        if (tk.t === 'str') { next(); return { k: 'lit', v: tk.v }; }
        if (tk.t === 'num') { next(); return { k: 'lit', v: Number(tk.v) }; }
        if (tk.v === 'true') { next(); return { k: 'lit', v: true }; }
        if (tk.v === 'false') { next(); return { k: 'lit', v: false }; }
        if (tk.v === 'null') { next(); return { k: 'lit', v: null }; }
        if (tk.t === 'id') {
          next();
          if (peek()?.v === '(') {
            next();
            const args: any[] = [];
            while (peek()?.v !== ')') { args.push(parseExpr()); if (peek()?.v === ',') next(); }
            expect(')');
            return { k: 'call', fn: tk.v, args };
          }
          return { k: 'id', name: tk.v };
        }
        throw new Error(`Unexpected token ${JSON.stringify(tk)}`);
      };
      const lets: Array<{ name: string; expr: any }> = [];
      while (peek()?.v === 'let') {
        next();
        const name = next().v;
        expect('=');
        const expr = parseExpr();
        expect(';');
        lets.push({ name, expr });
      }
      expect('return');
      const ret = parseExpr();
      expect(';');
      assert.equal(pos, toks.length, 'Expected no trailing tokens in firestore.rules function');
      assert.ok(lets.length <= 10, `Firestore Rules allows at most 10 let bindings per function (got ${lets.length})`);
      return { lets, ret };
    };

    const parsed = new Map<string, { params: string[]; lets: Array<{ name: string; expr: any }>; ret: any }>();
    for (const [name, { params, body }] of rawFns) {
      if (body.includes('/databases/')) continue;
      parsed.set(name, { params, ...parseBody(body) });
    }
    assert.ok(parsed.size >= 75, `Expected >= 75 parsed pure functions, got ${parsed.size}`);

    // Verify all user function call arities across every parsed function
    const builtins = new Set(['exists', 'get', 'int', 'float', 'string', 'bool']);
    const verifyCalls = (node: any, owner: string) => {
      if (!node || typeof node !== 'object') return;
      if (node.k === 'call' && !builtins.has(node.fn)) {
        const target = rawFns.get(node.fn);
        assert.ok(target, `Unknown helper '${node.fn}' called from '${owner}'`);
        assert.equal(
          target.params.length,
          node.args.length,
          `Arity mismatch calling '${node.fn}' from '${owner}'`
        );
      }
      for (const v of Object.values(node)) {
        if (Array.isArray(v)) v.forEach((x) => verifyCalls(x, owner));
        else if (v && typeof v === 'object') verifyCalls(v, owner);
      }
    };
    for (const [name, fn] of parsed) {
      fn.lets.forEach((l) => verifyCalls(l.expr, name));
      verifyCalls(fn.ret, name);
    }

    const evalAst = (node: any, env: Record<string, any>, counter: { n: number }): any => {
      counter.n += 1;
      switch (node.k) {
        case 'lit': return node.v;
        case 'id':
          if (node.name in env) return env[node.name];
          if (['string', 'number', 'bool', 'list', 'map', 'timestamp', 'math'].includes(node.name)) return node.name;
          throw new Error(`Unknown identifier ${node.name}`);
        case 'list': return node.items.map((x: any) => evalAst(x, env, counter));
        case 'un': { const v = evalAst(node.x, env, counter); return node.op === '!' ? !v : -v; }
        case 'tern': return evalAst(node.c, env, counter) ? evalAst(node.a, env, counter) : evalAst(node.b, env, counter);
        case 'bin': {
          if (node.op === '&&') return evalAst(node.l, env, counter) && evalAst(node.r, env, counter);
          if (node.op === '||') return evalAst(node.l, env, counter) || evalAst(node.r, env, counter);
          const l = evalAst(node.l, env, counter);
          const r = evalAst(node.r, env, counter);
          switch (node.op) {
            case '+': return l + r;
            case '-': return l - r;
            case '*': return l * r;
            case '/': return l / r;
            case '==': return l === r;
            case '!=': return l !== r;
            case '<': if (typeof l !== 'number' || typeof r !== 'number') throw new Error('type'); return l < r;
            case '<=': if (typeof l !== 'number' || typeof r !== 'number') throw new Error('type'); return l <= r;
            case '>': if (typeof l !== 'number' || typeof r !== 'number') throw new Error('type'); return l > r;
            case '>=': if (typeof l !== 'number' || typeof r !== 'number') throw new Error('type'); return l >= r;
            case 'in': return Array.isArray(r) ? r.includes(l) : (r && typeof r === 'object' ? l in r : false);
            case 'is':
              if (r === 'string') return typeof l === 'string';
              if (r === 'number') return typeof l === 'number';
              if (r === 'bool') return typeof l === 'boolean';
              if (r === 'list') return Array.isArray(l);
              if (r === 'map') return l !== null && typeof l === 'object' && !Array.isArray(l) && l !== '__TS__';
              if (r === 'timestamp') return l === '__TS__';
              return false;
          }
          throw new Error(`Unsupported op ${node.op}`);
        }
        case 'sel': {
          const t = evalAst(node.t, env, counter);
          if (t === null || typeof t !== 'object' || !(node.p in t)) throw new Error(`missing ${node.p}`);
          return t[node.p];
        }
        case 'idx': return evalAst(node.t, env, counter)[evalAst(node.i, env, counter)];
        case 'call': {
          const args = node.args.map((a: any) => evalAst(a, env, counter));
          const fn = parsed.get(node.fn);
          assert.ok(fn, `Missing function ${node.fn}`);
          const sub: Record<string, any> = {};
          fn.params.forEach((p, i) => (sub[p] = args[i]));
          for (const l of fn.lets) sub[l.name] = evalAst(l.expr, sub, counter);
          return evalAst(fn.ret, sub, counter);
        }
        case 'mcall': {
          const t = evalAst(node.t, env, counter);
          const args = node.args.map((a: any) => evalAst(a, env, counter));
          if (t === 'math' && node.m === 'abs') { if (typeof args[0] !== 'number') throw new Error('abs type'); return Math.abs(args[0]); }
          if (node.m === 'keys') { if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('keys type'); return Object.keys(t); }
          if (node.m === 'values') { if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('values type'); return Object.values(t); }
          if (node.m === 'size') return Array.isArray(t) || typeof t === 'string' ? t.length : Object.keys(t).length;
          if (node.m === 'get') { if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('get type'); return args[0] in t ? t[args[0]] : args[1]; }
          if (node.m === 'hasAll') return args[0].every((x: any) => t.includes(x));
          if (node.m === 'hasOnly') return t.every((x: any) => args[0].includes(x));
          if (node.m === 'hasAny') return t.some((x: any) => args[0].includes(x));
          if (node.m === 'join') { if (!Array.isArray(t) || t.some((x: any) => typeof x !== 'string')) throw new Error('join type'); return t.join(args[0]); }
          if (node.m === 'concat') { if (!Array.isArray(t) || !Array.isArray(args[0])) throw new Error('concat type'); return t.concat(args[0]); }
          if (node.m === 'removeAll') { if (!Array.isArray(t)) throw new Error('removeAll type'); return t.filter((x: any) => !args[0].includes(x)); }
          if (node.m === 'matches') {
            if (typeof t !== 'string') throw new Error('matches type');
            let pat = args[0] as string;
            let flags = '';
            if (pat.startsWith('(?i)')) { pat = pat.slice(4); flags += 'i'; }
            if (pat.startsWith('(?s)')) { pat = pat.slice(4); flags += 's'; }
            return new RegExp(`^(?:${pat})$`, flags).test(t);
          }
          throw new Error(`Unsupported mcall ${node.m}`);
        }
      }
    };

    const runValidator = (fnName: string, args: any[]) => {
      const fn = parsed.get(fnName)!;
      const counter = { n: 0 };
      try {
        const sub: Record<string, any> = {};
        fn.params.forEach((p, i) => (sub[p] = args[i]));
        for (const l of fn.lets) sub[l.name] = evalAst(l.expr, sub, counter);
        return { ok: Boolean(evalAst(fn.ret, sub, counter)), n: counter.n };
      } catch {
        return { ok: false, n: counter.n };
      }
    };

    const makeBaseProd = (id: string, extra: Record<string, unknown> = {}) => ({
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
      createdAt: '__TS__',
      updatedAt: '__TS__',
      ...extra,
    });

    // Exact CI Run #3 failing payload (prod-valid-full) must pass well under 800 AST nodes (+~50-72 auth < 875)
    const prodValidFull = makeBaseProd('prod-valid-full', {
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
    });
    const rFull = runValidator('isValidProduct', [prodValidFull]);
    assert.equal(rFull.ok, true, 'prod-valid-full must pass isValidProduct');
    assert.ok(rFull.n <= 760, `prod-valid-full AST ${rFull.n} must stay <= 760 (leaves >= 240 for auth)`);

    // Complete 54-field max-arrays product (create & update) must pass safely under 1000 incl. auth
    const maxValidProduct = makeBaseProd('prod-valid-max', {
      nameHi: 'लक्जरी वॉलपेपर',
      subcategoryId: 'sub-vinyl',
      subcategory: 'Textured Vinyl',
      brand: 'FERROLI',
      collection: 'Royal Atelier 2026',
      catalogueName: 'FERROLI Master Vol. 4',
      description: 'Architectural non-woven embossed wallpaper.',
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
      installationInfo: 'Apply adhesive onto smooth wall.',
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
        washable: true, fireRetardant: true, ecoFriendly: true, stainResistant: true,
        waterproof: true, scratchResistant: true, thicknessMm: 2.5, warrantyYears: 10,
        surfaceMaterial: 'Non-Woven Textured Vinyl', finishType: 'Matte Embossed',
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
    const rMax = runValidator('isValidProduct', [maxValidProduct]);
    assert.equal(rMax.ok, true, 'maxValidProduct must pass isValidProduct');
    assert.ok(rMax.n <= 920, `maxValidProduct AST ${rMax.n} must stay <= 920`);

    // Complete 39-field max-arrays draft must pass well under 750 AST nodes
    const maxValidDraft = {
      id: 'draft-valid-max',
      importJobId: 'job-2026-01',
      sourceType: 'pdf',
      sourceCatalogueId: 'cat-ferroli-2026',
      sourceCatalogueName: 'FERROLI Master Vol. 4',
      sourcePageNumber: 18,
      code: 'WD-DR-MAX',
      supplierSku: 'FER-DR-18',
      name: 'Full Draft Product',
      nameHi: 'ड्राफ्ट',
      categoryId: 'wallpaper',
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
      unit: 'per roll',
      purchasePrice: 1150,
      sellingPrice: 2850,
      mrp: 3500,
      availability: 'In Stock',
      mainImage: 'https://storage.googleapis.com/walldecor99/draft-max/main.webp',
      imageFingerprint: 'sha256-draft-max-01',
      description: 'Extracted from PDF page 18.',
      rooms: Array.from({ length: 10 }, (_, i) => `Room ${i}`),
      styleTags: Array.from({ length: 12 }, (_, i) => `draft-style-${i}`),
      validationFlags: Array.from({ length: 25 }, (_, i) => `flag-${i}`),
      status: 'draft',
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
        washable: true, fireRetardant: true, ecoFriendly: true, stainResistant: true, waterproof: true,
        thicknessMm: 2.5, warrantyYears: 10, weightGsm: 320, surfaceMaterial: 'Non-Woven Vinyl', finishType: 'Matte',
      },
      createdAt: '__TS__',
      updatedAt: '__TS__',
    };
    const rDraft = runValidator('isValidProductDraft', [maxValidDraft]);
    assert.equal(rDraft.ok, true, 'maxValidDraft must pass isValidProductDraft');
    assert.ok(rDraft.n <= 750, `maxValidDraft AST ${rDraft.n} must stay <= 750`);

    // Every single SEED_PRODUCT must pass isValidProduct well under 600 AST nodes
    for (const prod of SEED_PRODUCTS) {
      const payload = buildFirestoreProductPayload(
        { ...prod, published: true, archived: false, isDemoData: prod.isDemoData ?? true },
        true
      );
      const rSeed = runValidator('isValidProduct', [{ ...payload, createdAt: '__TS__', updatedAt: '__TS__' }]);
      assert.equal(rSeed.ok, true, `SEED_PRODUCT ${prod.id} failed isValidProduct`);
      assert.ok(rSeed.n <= 600, `SEED_PRODUCT ${prod.id} AST ${rSeed.n} exceeded 600`);
    }

    // Malicious payloads must be rejected cleanly by intended security checks (NOT expression overflow)
    const maliciousPayloads: Array<[string, Record<string, unknown>]> = [
      ['bad tail image URL', makeBaseProd('m1', { images: ['/a.png', '/b.png', '/c.png', '/d.png', '/e.png', 'JavaScript:alert(1)'] })],
      ['11 images (>10)', makeBaseProd('m2', { images: Array.from({ length: 11 }, (_, i) => `/p${i}.png`) })],
      ['color with purchasePrice', makeBaseProd('m3', { colors: [{ name: 'Ivory', hex: '#FAF8F2' }, { name: 'Bad', hex: '#000', purchasePrice: 400 }] })],
      ['empty color map', makeBaseProd('m4', { colors: [{}] })],
      ['poisoned keyword at index 25', makeBaseProd('m5', { searchKeywords: [...Array.from({ length: 25 }, (_, i) => `kw-${i}`), 'javascript:alert(1)'] })],
      ['confidential attribute key', makeBaseProd('m6', { attributes: { waterproof: true, purchasePrice: 1250 } })],
      ['nested map in attribute', makeBaseProd('m7', { attributes: { surfaceMaterial: { supplierName: 'Secret', cost: 800 } } })],
      ['nested list in attribute', makeBaseProd('m8', { attributes: { washability: ['Washable', 'Secret'] } })],
      ['disallowed crop key', makeBaseProd('m9', { cropCoordinates: { x: 10, y: 10, width: 100, height: 100, unknownField: 1 } })],
      ['negative crop coordinate', makeBaseProd('m10', { cropCoordinates: { x: -1, y: 10, width: 100, height: 100 } })],
      ['data URI in mediaGallery', makeBaseProd('m11', { mediaGallery: { original: 'data:image/svg+xml,<svg/>' } })],
      ['boolean smuggled into mediaGallery URL', makeBaseProd('m12', { mediaGallery: { original: true, textureApprovedForVisualizer: true } })],
    ];
    for (const [label, payload] of maliciousPayloads) {
      const rMal = runValidator('isValidProduct', [payload]);
      assert.equal(rMal.ok, false, `Malicious payload "${label}" MUST be rejected`);
      assert.ok(rMal.n <= 650, `Malicious payload "${label}" evaluated ${rMal.n} expressions — must reject cleanly before hitting 1000`);
    }
  });
});

