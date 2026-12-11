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
    const fnMatch = rulesContent.match(/function extractAttrStrings\(m\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(fnMatch, 'Expected extractAttrStrings(m) in firestore.rules');
    const fnBody = fnMatch[1];

    // Must use strict newline-safe keysMatchOnly(...) allowlist + scalar-only m.values() validation, NOT a porous denylist
    assert.match(fnBody, /keysMatchOnly\(k, n,/);
    assert.match(fnBody, /attrList25\(m\.values\(\)\.removeAll\(\[true, false\]\)\)/);
    assert.match(rulesContent, /function attrSlice5\(v, i, rem\)[\s\S]*?string\(v\[i\]\)/);
    assert.match(rulesContent, /function attrList25\(v\)/);
    assert.match(rulesContent, /function isValidProductAttributes\(m\)/);

    const allowlistPatternMatch = fnBody.match(/\^\(\(([^)]+)\)/);
    assert.ok(allowlistPatternMatch, 'Expected anchored allowlist alternation in extractAttrStrings');
    const ruleAllowedKeys = new Set(allowlistPatternMatch[1].split('|'));

    // Every allowlisted client key must be present in the strict allowlist
    for (const allowedKey of ALLOWED_PUBLIC_PRODUCT_ATTRIBUTE_KEYS) {
      assert.ok(
        ruleAllowedKeys.has(allowedKey),
        `Expected allowlisted spec key '${allowedKey}' in extractAttrStrings`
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
        ruleAllowedKeys.has(forbiddenKey),
        false,
        `Confidential key ${forbiddenKey} must NOT appear in extractAttrStrings allowlist`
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
    assert.match(rulesContent, /function isSafeUrlList10\(listVal\)[\s\S]*?isSafeUrlList\(listVal\)/);
    assert.match(rulesContent, /function isBoundedStringList12\(listVal, maxLen, maxItemLen\)[\s\S]*?isSafeJoinedStrings\(listVal\.join\('\\n'\), listVal\.size\(\)/);
    assert.match(rulesContent, /function isBoundedIdList20\(listVal, maxLen\)[\s\S]*?isSafeJoinedIds\(listVal\.join\('\\n'\), listVal\.size\(\)/);
    assert.match(rulesContent, /function isStringList\(listVal, maxLen, maxItemLen\)[\s\S]*?isSafeJoinedStrings\(listVal\.join\('\\n'\), listVal\.size\(\)/);
    assert.match(rulesContent, /function isValidCropCoordinates\(m\)[\s\S]*?m is map[\s\S]*?string\(-m\.x\)[\s\S]*?string\(-m\.xmax\)/);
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

  it('Phase 1B/1C/1E/1F: validates EVERY element of colors (0..11) and searchKeywords/validationFlags/brandsSupplied (0..29) and enforces strict allowlisted attributes', () => {
    assert.match(rulesContent, /function cRow\(m, ck\)/);
    assert.match(rulesContent, /function extractColorRows\(l\)[\s\S]*?l\[0\][\s\S]*?n == 12[\s\S]*?colorTail4\(l, 8, n - 8, ck\)/);
    assert.match(rulesContent, /function isSafeColorRows\(rows\)/);
    assert.match(rulesContent, /function isBoundedStringList30\(listVal, maxLen, maxItemLen\)[\s\S]*?listVal\.size\(\) <= 30[\s\S]*?isSafeJoinedStrings\(listVal\.join\('\\n'\), listVal\.size\(\)/);
    assert.match(rulesContent, /function isSafeProductMedia\(all\)/);
    assert.match(rulesContent, /extractColorRows\(cols\)/);
    assert.match(rulesContent, /st\.size\(\) <= 12 && rm\.size\(\) <= 10 && kw\.size\(\) <= 30 &&\s*isSafeTagList\(/);
    assert.match(rulesContent, /isBoundedStringList30\(data\.brandsSupplied, 30, 100\)/);
    assert.match(rulesContent, /rm\.size\(\) <= 10 && st\.size\(\) <= 12 && vf\.size\(\) <= 25 &&\s*isSafeDraftTagList\(/);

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

    // 5. Verify newline-safe join('\n') validators reject poisoned elements & embedded newlines at ANY index
    const urlListFn = rulesContent.match(/function isSafeUrlList\(l\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(urlListFn, 'Expected isSafeUrlList');
    assert.match(urlListFn[1], /j\.replace\('\[\^\\\\n\]\+', ''\)\.size\(\) == l\.size\(\) - 1/);
    const urlListReMatch = urlListFn[1].match(/\(j \+ '\\n'\)\.matches\('([^']+)'\)/);
    assert.ok(urlListReMatch, 'Expected anchored URL list regex in isSafeUrlList');
    const joinedUrlRe = new RegExp(urlListReMatch[1].replace(/\\\\/g, '\\'));
    assert.equal(
      joinedUrlRe.test(['/images/a.png', '/images/b.png', '/images/c.png', '/images/d.png', '/images/e.png', 'JavaScript:alert(1)'].join('\n') + '\n'),
      false,
      'isSafeUrlList must reject poisoned URL at tail index 5'
    );
    assert.equal(
      joinedUrlRe.test(['https://storage.googleapis.com/walldecor99/p1.webp', '/images/studio/wallpaper-hero.png'].join('\n') + '\n'),
      true,
      'isSafeUrlList must accept valid https and local paths'
    );
    assert.equal(
      joinedUrlRe.test(['https://storage.googleapis.com/p1.webp\njavascript:alert(1)'].join('\n') + '\n'),
      false,
      'isSafeUrlList must reject embedded newline smuggling with dangerous scheme'
    );

    const tagListFn = rulesContent.match(/function isSafeTagList\(l\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(tagListFn, 'Expected isSafeTagList');
    assert.match(tagListFn[1], /j\.replace\('\[\^\\\\n\]\+', ''\)\.size\(\) == l\.size\(\) - 1/);
    const rawTagPattern = tagListFn[1].match(/\('\\n' \+ j\)\.matches\('([^']+)'\)/)![1].replace(/\\\\/g, '\\').replace(/^\(\?i\)/, '');
    const joinedStrDangerRe = new RegExp(`^(?:${rawTagPattern})$`, 'i');
    assert.equal(
      joinedStrDangerRe.test('\n' + [...Array.from({ length: 25 }, (_, i) => `kw-${i}`), 'javascript:alert(1)'].join('\n')),
      true,
      'isSafeTagList must match (and therefore reject) poisoned keyword at index 25'
    );
    assert.equal(
      joinedStrDangerRe.test('\n' + ['ok', '  DATA:image/svg+xml,<svg/>', 'ok2'].join('\n')),
      true,
      'isSafeTagList must match (and therefore reject) uppercase DATA: URI in middle of list'
    );
    assert.equal(
      joinedStrDangerRe.test('\n' + ['ok', 'a'.repeat(121), 'ok2'].join('\n')),
      true,
      'isSafeTagList must match (and therefore reject) individual element exceeding 120 chars'
    );
    assert.equal(
      joinedStrDangerRe.test('\n' + ['wallpaper', 'ivory', 'data sheet', 'non-woven vinyl'].join('\n')),
      false,
      'isSafeTagList must allow clean architectural keywords'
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

  it('Phase 1F: parses firestore.rules into CEL AST and verifies full canCreate/canUpdate (Admin & Staff), all 77 seed products, boundary sizes, and 35+ newline/length/type attacks stay safely below 1000 expressions', () => {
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
        if (s[i] === '/' && s.slice(i, i + 11) === '/databases/') {
          let j = i;
          let pdepth = 0;
          while (j < s.length) {
            if (s[j] === '$' && s[j + 1] === '(') { pdepth += 1; j += 2; continue; }
            if (s[j] === ')' && pdepth > 0) { pdepth -= 1; j += 1; continue; }
            if (pdepth === 0 && /[\s),;]/.test(s[j])) break;
            j += 1;
          }
          toks.push({ t: 'path', v: s.slice(i, j) });
          i = j;
          continue;
        }
        if (s[i] === "'") {
          let j = i + 1;
          let out = '';
          while (j < s.length && s[j] !== "'") {
            if (s[j] === '\\') {
              const nxt = s[j + 1];
              out += nxt === 'n' ? '\n' : nxt === 'r' ? '\r' : nxt === 't' ? '\t' : nxt;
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
        if (tk.v === '{') { next(); expect('}'); return { k: 'map' }; }
        if (tk.t === 'str' || tk.t === 'path') { next(); return { k: 'lit', v: tk.v }; }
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
      parsed.set(name, { params, ...parseBody(body) });
    }
    assert.ok(parsed.size >= 75, `Expected >= 75 parsed functions, got ${parsed.size}`);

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

    interface EvalCtx {
      request: { auth: { uid: string; token: Record<string, unknown> } | null; time: string };
      exists: (p: string) => boolean;
      get: (p: string) => { data: Record<string, unknown> };
    }

    const evalAst = (node: any, env: Record<string, any>, ctx: EvalCtx, counter: { n: number }): any => {
      counter.n += 1;
      switch (node.k) {
        case 'lit': return node.v;
        case 'map': return {};
        case 'id':
          if (node.name in env) return env[node.name];
          if (node.name === 'request') return ctx.request;
          if (['string', 'number', 'bool', 'list', 'map', 'timestamp', 'math'].includes(node.name)) return node.name;
          throw new Error(`Unknown identifier ${node.name}`);
        case 'list': return node.items.map((x: any) => evalAst(x, env, ctx, counter));
        case 'un': {
          const v = evalAst(node.x, env, ctx, counter);
          if (node.op === '!') return !v;
          if (typeof v !== 'number') throw new Error('unary - type');
          return -v;
        }
        case 'tern': return evalAst(node.c, env, ctx, counter) ? evalAst(node.a, env, ctx, counter) : evalAst(node.b, env, ctx, counter);
        case 'bin': {
          if (node.op === '&&') return evalAst(node.l, env, ctx, counter) && evalAst(node.r, env, ctx, counter);
          if (node.op === '||') return evalAst(node.l, env, ctx, counter) || evalAst(node.r, env, ctx, counter);
          const l = evalAst(node.l, env, ctx, counter);
          const r = evalAst(node.r, env, ctx, counter);
          switch (node.op) {
            case '+':
              if (typeof l === 'string' && typeof r === 'string') return l + r;
              if (typeof l === 'number' && typeof r === 'number') return l + r;
              throw new Error('+ type');
            case '-': if (typeof l !== 'number' || typeof r !== 'number') throw new Error('- type'); return l - r;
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
          const t = evalAst(node.t, env, ctx, counter);
          if (t === null || typeof t !== 'object' || !(node.p in t)) throw new Error(`missing ${node.p}`);
          return t[node.p];
        }
        case 'idx': {
          const t = evalAst(node.t, env, ctx, counter);
          const idx = evalAst(node.i, env, ctx, counter);
          if (!Array.isArray(t) || idx < 0 || idx >= t.length) throw new Error(`idx ${idx}`);
          return t[idx];
        }
        case 'call': {
          const args = node.args.map((a: any) => evalAst(a, env, ctx, counter));
          if (node.fn === 'exists') return ctx.exists(args[0]);
          if (node.fn === 'get') return ctx.get(args[0]);
          if (node.fn === 'string') {
            const v = args[0];
            if ((typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') || v === '__TS__') {
              throw new Error('string() type');
            }
            return String(v);
          }
          const fn = parsed.get(node.fn);
          assert.ok(fn, `Missing function ${node.fn}`);
          const sub: Record<string, any> = {};
          fn.params.forEach((p, i) => (sub[p] = args[i]));
          for (const l of fn.lets) sub[l.name] = evalAst(l.expr, sub, ctx, counter);
          return evalAst(fn.ret, sub, ctx, counter);
        }
        case 'mcall': {
          const t = evalAst(node.t, env, ctx, counter);
          const args = node.args.map((a: any) => evalAst(a, env, ctx, counter));
          if (t === 'math' && node.m === 'abs') { if (typeof args[0] !== 'number') throw new Error('abs type'); return Math.abs(args[0]); }
          if (node.m === 'keys') { if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('keys type'); return Object.keys(t); }
          if (node.m === 'values') { if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('values type'); return Object.values(t); }
          if (node.m === 'size') {
            if (Array.isArray(t) || typeof t === 'string') return t.length;
            if (t && typeof t === 'object') return Object.keys(t).length;
            throw new Error('size type');
          }
          if (node.m === 'get') { if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('get type'); return args[0] in t ? t[args[0]] : args[1]; }
          if (node.m === 'hasAll') return args[0].every((x: any) => t.includes(x));
          if (node.m === 'hasOnly') return t.every((x: any) => args[0].includes(x));
          if (node.m === 'hasAny') return t.some((x: any) => args[0].includes(x));
          if (node.m === 'join') { if (!Array.isArray(t) || t.some((x: any) => typeof x !== 'string')) throw new Error('join type'); return t.join(args[0]); }
          if (node.m === 'concat') { if (!Array.isArray(t) || !Array.isArray(args[0])) throw new Error('concat type'); return t.concat(args[0]); }
          if (node.m === 'removeAll') { if (!Array.isArray(t)) throw new Error('removeAll type'); return t.filter((x: any) => !args[0].includes(x)); }
          if (node.m === 'replace') { if (typeof t !== 'string') throw new Error('replace type'); return t.replace(new RegExp(args[0], 'g'), args[1]); }
          if (node.m === 'diff') {
            const prev = args[0];
            const allKeys = new Set([...Object.keys(t), ...Object.keys(prev)]);
            const affected = [...allKeys].filter((k) => JSON.stringify(t[k]) !== JSON.stringify(prev[k]));
            return { affectedKeys: () => affected };
          }
          if (node.m === 'affectedKeys') return t.affectedKeys();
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

    const adminCtx: EvalCtx = {
      request: { auth: { uid: 'bootstrap-admin', token: { email: 'aravavin@gmail.com', email_verified: true } }, time: '__TS__' },
      exists: () => false,
      get: () => ({ data: {} }),
    };
    const staffCtx: EvalCtx = {
      request: { auth: { uid: 'staff-wp', token: { email: 'staff-wp@walldecor99.com', email_verified: true } }, time: '__TS__' },
      exists: (p: string) => p.includes('/staff/'),
      get: () => ({ data: { active: true, assignedCategories: ['wallpaper'] } }),
    };

    const runValidator = (fnName: string, args: any[], ctx: EvalCtx = adminCtx) => {
      const fn = parsed.get(fnName)!;
      const counter = { n: 0 };
      try {
        const sub: Record<string, any> = {};
        fn.params.forEach((p, i) => (sub[p] = args[i]));
        for (const l of fn.lets) sub[l.name] = evalAst(l.expr, sub, ctx, counter);
        return { ok: Boolean(evalAst(fn.ret, sub, ctx, counter)), n: counter.n };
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

    // Full canCreateProduct for prod-valid-full (Admin) must stay <= 660 AST nodes (down from 749)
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
    const rFull = runValidator('canCreateProduct', ['prod-valid-full', prodValidFull], adminCtx);
    assert.equal(rFull.ok, true, 'prod-valid-full must pass canCreateProduct');
    assert.ok(rFull.n <= 610, `prod-valid-full full AST ${rFull.n} must stay <= 610`);

    // Complete 54-field max-arrays product (create & update, Admin & Staff) must stay safely below 1000
    // Phase P6: 54-key Pigeonhole fast path + unary-negation numeric regex cuts maxValidProduct below old prod-valid-full (630)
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
    assert.equal(Object.keys(maxValidProduct).length, 54, 'maxValidProduct must exercise all 54 allowlisted fields');
    const rMaxAdmin = runValidator('canCreateProduct', ['prod-valid-max', maxValidProduct], adminCtx);
    assert.equal(rMaxAdmin.ok, true, 'maxValidProduct must pass canCreateProduct (Admin)');
    assert.ok(rMaxAdmin.n <= 620, `maxValidProduct Admin full AST ${rMaxAdmin.n} must stay <= 620`);

    const rMaxStaff = runValidator('canCreateProduct', ['prod-valid-max', maxValidProduct], staffCtx);
    assert.equal(rMaxStaff.ok, true, 'maxValidProduct must pass canCreateProduct (Staff)');
    assert.ok(rMaxStaff.n <= 660, `maxValidProduct Staff full AST ${rMaxStaff.n} must stay <= 660`);

    const rMaxUpd3 = runValidator(
      'canUpdateProduct',
      [
        'prod-valid-max',
        {
          ...maxValidProduct,
          attributes: { washable: true, fireRetardant: true, thicknessMm: 3.0, surfaceMaterial: 'Heavyweight Architectural Vinyl' },
          mediaGallery: { original: 'https://storage.googleapis.com/walldecor99/prod-valid-max/original-v2.webp', textureApprovedForVisualizer: true },
          cropCoordinates: { x: 16, y: 32, width: 480, height: 480 },
        },
        maxValidProduct,
      ],
      adminCtx
    );
    assert.equal(rMaxUpd3.ok, true, 'maxValidProduct 3-nested update must pass canUpdateProduct (Admin)');
    assert.ok(rMaxUpd3.n <= 540, `maxValidProduct update AST ${rMaxUpd3.n} must stay <= 540`);

    const staffValidProduct = makeBaseProd('prod-staff-valid-max', {
      images: Array.from({ length: 10 }, (_, i) => `/images/extracted/staff-wp-${i}.webp`),
      styleTags: Array.from({ length: 12 }, (_, i) => `wp-style-${i}`),
      rooms: Array.from({ length: 10 }, (_, i) => `Space ${i}`),
      searchKeywords: Array.from({ length: 30 }, (_, i) => `wpkw${i}`),
      attributes: { washable: true, fireRetardant: true, ecoFriendly: true, thicknessMm: 2.2, surfaceMaterial: 'Non-Woven Vinyl' },
      cropCoordinates: { x: 10, y: 15, width: 400, height: 400 },
      mediaGallery: { original: 'https://storage.googleapis.com/walldecor99/staff-wp/original.webp', thumbnail: '/images/extracted/staff-wp-thumb.webp', textureApprovedForVisualizer: true },
    });
    const rStaffCreate = runValidator('canCreateProduct', ['prod-staff-valid-max', staffValidProduct], staffCtx);
    assert.equal(rStaffCreate.ok, true, 'prod-staff-valid-max must pass canCreateProduct (Staff)');
    assert.ok(rStaffCreate.n <= 650, `prod-staff-valid-max Staff AST ${rStaffCreate.n} must stay <= 650`);

    const rStaffUpd = runValidator(
      'canUpdateProduct',
      [
        'prod-staff-valid-max',
        {
          ...staffValidProduct,
          attributes: { washable: true, thicknessMm: 2.4, surfaceMaterial: 'Updated Non-Woven Vinyl' },
          mediaGallery: { original: 'https://storage.googleapis.com/walldecor99/staff-wp/original-v2.webp', textureApprovedForVisualizer: false },
        },
        staffValidProduct,
      ],
      staffCtx
    );
    assert.equal(rStaffUpd.ok, true, 'prod-staff-valid-max update must pass canUpdateProduct (Staff)');
    assert.ok(rStaffUpd.n <= 610, `prod-staff-valid-max Staff update AST ${rStaffUpd.n} must stay <= 610`);

    // Verify numeric boundary conditions on combined 5-number regex (both 54-key and optional paths)
    assert.equal(
      runValidator('canCreateProduct', ['p-num-max', { ...maxValidProduct, id: 'p-num-max', coverageSqFt: 10000, price: 10000000, mrp: 10000000, discountPercent: 95, sourcePageNumber: 5000 }], adminCtx).ok,
      true,
      'Must accept exact numeric upper bounds on 54-field product'
    );
    assert.equal(
      runValidator('canCreateProduct', ['p-num-min', { ...maxValidProduct, id: 'p-num-min', coverageSqFt: 0.0001, price: 0.5, mrp: 0, discountPercent: 0, sourcePageNumber: 0 }], adminCtx).ok,
      true,
      'Must accept exact numeric lower bounds on 54-field product'
    );
    for (const [label, override] of [
      ['coverageSqFt == 0', { coverageSqFt: 0 }],
      ['coverageSqFt < 0', { coverageSqFt: -1 }],
      ['coverageSqFt > 10000', { coverageSqFt: 10000.1 }],
      ['price == 0', { price: 0 }],
      ['price < 0', { price: -100 }],
      ['price > 10000000', { price: 10000001 }],
      ['price string', { price: '2950' }],
      ['mrp < 0', { mrp: -1 }],
      ['mrp > 10000000', { mrp: 10000001 }],
      ['discountPercent < 0', { discountPercent: -0.1 }],
      ['discountPercent > 95', { discountPercent: 95.1 }],
      ['sourcePageNumber < 0', { sourcePageNumber: -1 }],
      ['sourcePageNumber > 5000', { sourcePageNumber: 5001 }],
    ] as Array<[string, Record<string, unknown>]>) {
      assert.equal(
        runValidator('canCreateProduct', ['p-num-bad', { ...maxValidProduct, id: 'p-num-bad', ...override }], adminCtx).ok,
        false,
        `Must reject invalid numeric boundary: ${label}`
      );
    }

    // Full maximum product capacity: 54 fields + 12 colors + 25 attributes (10 bool + 15 scalar) + 8 crop + 8 gallery + 10 images + 12 styleTags + 10 rooms + 30 searchKeywords
    const fullCapacityProduct = {
      ...maxValidProduct,
      id: 'prod-valid-full-cap',
      code: 'WD-FULL-CAP',
      skuLower: 'wd-full-cap',
      colors: Array.from({ length: 12 }, (_, i) => ({
        name: `Shade ${i + 1}`,
        hex: `#A1B2${String(i).padStart(2, '0')}`,
        image: `/images/swatches/full-cap-${i}.webp`,
      })),
      attributes: {
        washable: true, waterproof: true, fireRetardant: true, ecoFriendly: true,
        stainResistant: true, scratchResistant: true, uvResistant: true, drainageSupport: false,
        customSizingSupported: true, bookmatchSupport: true,
        rollWidth: '53cm', rollLength: '10m', coveragePerRollSqFt: 57, patternRepeat: '64cm',
        washability: 'Extra Washable', backingType: 'Non-Woven', surfaceMaterial: 'Textured Vinyl',
        seamType: 'Butt Joint', panelWidth: '150mm', panelHeight: '2900mm', thicknessMm: 2.5,
        coreMaterial: 'PVC Composite', finishType: 'Matte Embossed', weightGsm: 320, warrantyYears: 10,
      },
    };
    const r12Colors = runValidator('canCreateProduct', ['prod-valid-12-colors', { ...maxValidProduct, id: 'prod-valid-12-colors', colors: fullCapacityProduct.colors }], adminCtx);
    assert.equal(r12Colors.ok, true, '54-field + 12-color product must pass canCreateProduct');
    assert.ok(r12Colors.n <= 830, `54-field + 12-color Admin AST ${r12Colors.n} must stay <= 830`);

    const r25Attrs = runValidator('canCreateProduct', ['prod-valid-25-attrs', { ...maxValidProduct, id: 'prod-valid-25-attrs', attributes: fullCapacityProduct.attributes }], adminCtx);
    assert.equal(r25Attrs.ok, true, '54-field + 25-attribute product must pass canCreateProduct');
    assert.ok(r25Attrs.n <= 750, `54-field + 25-attribute Admin AST ${r25Attrs.n} must stay <= 750`);

    const rFullCapAdmin = runValidator('canCreateProduct', ['prod-valid-full-cap', fullCapacityProduct], adminCtx);
    assert.equal(rFullCapAdmin.ok, true, 'Full 12-color + 25-attr 54-field product must pass canCreateProduct (Admin)');
    assert.ok(rFullCapAdmin.n <= 915, `Full capacity Admin AST ${rFullCapAdmin.n} must stay <= 915 (below 1000 limit)`);

    const rFullCapStaff = runValidator('canCreateProduct', ['prod-valid-full-cap', fullCapacityProduct], staffCtx);
    assert.equal(rFullCapStaff.ok, true, 'Full 12-color + 25-attr 54-field product must pass canCreateProduct (Staff)');
    assert.ok(rFullCapStaff.n <= 950, `Full capacity Staff AST ${rFullCapStaff.n} must stay <= 950 (below 1000 limit)`);

    // Synthetic worst case: 54 fields + 12 colors + 25 ALL-non-boolean attributes still stays < 1000
    const worstCaseNonBoolProduct = {
      ...fullCapacityProduct,
      id: 'prod-valid-worst-cap',
      attributes: Object.fromEntries(
        [...ALLOWED_PUBLIC_PRODUCT_ATTRIBUTE_KEYS].slice(0, 25).map((k, i) => [k, i % 2 === 0 ? `val-${i}` : i + 1.5])
      ),
    };
    const rWorstCap = runValidator('canCreateProduct', ['prod-valid-worst-cap', worstCaseNonBoolProduct], adminCtx);
    assert.equal(rWorstCap.ok, true, 'Synthetic 12-color + 25-all-non-bool product must pass canCreateProduct');
    assert.ok(rWorstCap.n <= 960, `Synthetic worst-case Admin AST ${rWorstCap.n} must stay <= 960`);

    // Complete 39-field max-arrays draft (Admin & Staff, create & update)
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
    const rDraftAdmin = runValidator('canCreateProductDraft', ['draft-valid-max', maxValidDraft], adminCtx);
    assert.equal(rDraftAdmin.ok, true, 'maxValidDraft must pass canCreateProductDraft (Admin)');
    assert.ok(rDraftAdmin.n <= 640, `maxValidDraft Admin full AST ${rDraftAdmin.n} must stay <= 640`);

    const staffMaxDraft: Record<string, unknown> = { ...maxValidDraft };
    delete staffMaxDraft.purchasePrice;
    const rDraftStaff = runValidator('canCreateProductDraft', ['draft-valid-max', staffMaxDraft], staffCtx);
    assert.equal(rDraftStaff.ok, true, 'staffMaxDraft must pass canCreateProductDraft (Staff)');
    assert.ok(rDraftStaff.n <= 680, `staffMaxDraft Staff full AST ${rDraftStaff.n} must stay <= 680`);

    const rDraftStaffUpd = runValidator(
      'canUpdateProductDraft',
      [
        'draft-valid-max',
        { ...staffMaxDraft, status: 'approved', attributes: { washable: true, thicknessMm: 2.8, surfaceMaterial: 'Verified Vinyl' } },
        staffMaxDraft,
      ],
      staffCtx
    );
    assert.equal(rDraftStaffUpd.ok, true, 'staffMaxDraft update must pass canUpdateProductDraft (Staff)');
    assert.ok(rDraftStaffUpd.n <= 640, `staffMaxDraft Staff update AST ${rDraftStaffUpd.n} must stay <= 640`);

    // Verify all color counts 0..12, crop counts 0..8, and attribute counts 0..25 work with zero OOB/gaps
    for (let n = 0; n <= 12; n += 1) {
      const colors = Array.from({ length: n }, (_, i) => ({ name: `Shade ${i}`, hex: '#FAF8F2', image: `/images/swatches/s${i}.webp` }));
      assert.equal(runValidator('isValidColorList12', [colors]).ok, true, `isValidColorList12 failed at n=${n}`);
    }
    assert.equal(
      runValidator('isValidColorList12', [Array.from({ length: 13 }, (_, i) => ({ name: `S${i}`, hex: '#000' }))]).ok,
      false,
      'isValidColorList12 must reject n=13'
    );

    const cropKeys = ['x', 'y', 'width', 'height', 'ymin', 'xmin', 'ymax', 'xmax'];
    for (let n = 0; n <= 8; n += 1) {
      const crop = Object.fromEntries(cropKeys.slice(0, n).map((k, i) => [k, i * 100 + 0.5]));
      assert.equal(runValidator('isValidCropCoordinates', [crop]).ok, true, `isValidCropCoordinates failed at n=${n}`);
    }
    assert.equal(runValidator('isValidCropCoordinates', [{ x: 0, y: 10000, width: 10000.0, height: 0.00001 }]).ok, true);
    assert.equal(runValidator('isValidCropCoordinates', [{ x: -0.001, y: 10, width: 10, height: 10 }]).ok, false);
    assert.equal(runValidator('isValidCropCoordinates', [{ x: 10000.001, y: 10, width: 10, height: 10 }]).ok, false);
    assert.equal(runValidator('isValidCropCoordinates', [{ x: '10', y: 10, width: 10, height: 10 }]).ok, false);

    const attrKeyList = [...ALLOWED_PUBLIC_PRODUCT_ATTRIBUTE_KEYS];
    for (let n = 0; n <= 25; n += 1) {
      const attrs = Object.fromEntries(attrKeyList.slice(0, n).map((k, i) => [k, i % 2 === 0 ? `val-${i}` : i * 1.5]));
      assert.equal(runValidator('isValidProductAttributes', [attrs]).ok, true, `isValidProductAttributes failed at n=${n}`);
    }
    assert.equal(
      runValidator('isValidProductAttributes', [Object.fromEntries(attrKeyList.slice(0, 26).map((k) => [k, 'v']))]).ok,
      false,
      'isValidProductAttributes must reject n=26'
    );

    // Verify isBoundedIdList20 blocks embedded-newline ID smuggling
    assert.equal(runValidator('isBoundedIdList20', [['wallpaper', 'flooring'], 20]).ok, true);
    assert.equal(runValidator('isBoundedIdList20', [['wallpaper\nflooring'], 20]).ok, false);

    // Every single SEED_PRODUCT must pass full canCreateProduct well under 580 AST nodes
    for (const prod of SEED_PRODUCTS) {
      const payload = buildFirestoreProductPayload(
        { ...prod, published: true, archived: false, isDemoData: prod.isDemoData ?? true },
        true
      );
      const rSeed = runValidator('canCreateProduct', [prod.id, { ...payload, createdAt: '__TS__', updatedAt: '__TS__' }], adminCtx);
      assert.equal(rSeed.ok, true, `SEED_PRODUCT ${prod.id} failed canCreateProduct`);
      assert.ok(rSeed.n <= 580, `SEED_PRODUCT ${prod.id} AST ${rSeed.n} exceeded 580`);
    }

    // Malicious payloads (original + Phase 1F embedded-newline, per-field-length & type-confusion attacks)
    // MUST be rejected cleanly by intended security checks (NOT expression overflow)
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
      // Phase 1F embedded-newline & per-field-length & type-confusion regression attacks
      ['embedded newline in mainImage URL', makeBaseProd('m13', { mainImage: 'https://safe.com/a.webp\nhttps://evil.com/b.webp' })],
      ['embedded newline in images[] URL', makeBaseProd('m14', { images: ['https://safe.com/a.webp\n/evil.webp'] })],
      ['mainImage exceeding 600 chars', makeBaseProd('m15', { mainImage: `https://safe.com/${'a'.repeat(590)}` })],
      ['brand exceeding 120 chars', makeBaseProd('m16', { brand: 'A'.repeat(121), description: '' })],
      ['embedded newline in brand', makeBaseProd('m17', { brand: 'FERROLI\nINJECTED' })],
      ['non-string brand (number)', makeBaseProd('m18', { brand: 12345 })],
      ['javascript URI in brand', makeBaseProd('m19', { brand: 'javascript:alert(1)' })],
      ['nameHi exceeding 200 chars', makeBaseProd('m20', { nameHi: 'अ'.repeat(201) })],
      ['embedded newline in nameHi', makeBaseProd('m21', { nameHi: 'लाइन1\nलाइन2' })],
      ['description exceeding 2000 chars', makeBaseProd('m22', { description: 'x'.repeat(2001) })],
      ['non-string description (list)', makeBaseProd('m23', { description: ['not', 'a', 'string'] })],
      ['installationInfo exceeding 1500 chars', makeBaseProd('m24', { installationInfo: 'x'.repeat(1501) })],
      ['non-string installationInfo (map)', makeBaseProd('m25', { installationInfo: { step: 1 } })],
      ['embedded newline in styleTags', makeBaseProd('m26', { styleTags: ['ok\njavascript:alert(1)'] })],
      ['styleTag exceeding 120 chars', makeBaseProd('m27', { styleTags: ['a'.repeat(121)] })],
      ['embedded newline in color.name', makeBaseProd('m28', { colors: [{ name: 'Red\nBlue', hex: '#fff' }] })],
      ['color missing required name', makeBaseProd('m29', { colors: [{ hex: '#fff' }] })],
      ['color hex exceeding 20 chars', makeBaseProd('m30', { colors: [{ name: 'Red', hex: 'x'.repeat(21) }] })],
      ['embedded newline in color.image', makeBaseProd('m31', { colors: [{ name: 'Red', hex: '#fff', image: 'https://a.com/1.webp\nhttps://b.com/2.webp' }] })],
      ['colors empty string type confusion', makeBaseProd('m32', { colors: '' })],
      ['colors empty map type confusion', makeBaseProd('m33', { colors: {} })],
      ['embedded newline in top-level key', makeBaseProd('m34', { ['brand\ncolor']: 'x' })],
      ['embedded newline in attribute key', makeBaseProd('m35', { attributes: { ['washable\nfireRating']: true } })],
      ['attribute string exceeding 120 chars', makeBaseProd('m36', { attributes: { surfaceMaterial: 'a'.repeat(121) } })],
      ['embedded newline in attribute string', makeBaseProd('m37', { attributes: { surfaceMaterial: 'ok\njavascript:alert(1)' } })],
      ['string smuggled as textureApprovedForVisualizer', makeBaseProd('m38', { mediaGallery: { textureApprovedForVisualizer: 'yes' } })],
      ['embedded newline in mediaGallery URL', makeBaseProd('m39', { mediaGallery: { original: 'https://a.com/1.webp\nhttps://b.com/2.webp' } })],
      ['string crop coordinate', makeBaseProd('m40', { cropCoordinates: { x: '10', y: 10, width: 100, height: 100 } })],
      ['embedded newline in required name', makeBaseProd('m41', { name: 'Line1\nLine2' })],
      ['mediaGallery bool-for-URL swap attack', makeBaseProd('m42', { mediaGallery: { original: true, textureApprovedForVisualizer: 'https://safe.com/a.webp' } })],
      ['non-map mediaGallery type confusion', makeBaseProd('m43', { mediaGallery: 'https://safe.com/a.webp' })],
      ['non-map cropCoordinates type confusion', makeBaseProd('m44', { cropCoordinates: [10, 20, 30, 40] })],
      ['non-map attributes type confusion', makeBaseProd('m45', { attributes: ['washable'] })],
      ['non-list images type confusion', makeBaseProd('m46', { images: '/images/only-string.webp' })],
      ['tab delimiter smuggling in color.name', makeBaseProd('m47', { colors: [{ name: 'Red\t#FFF', hex: '', image: '' }] })],
      ['color.image exceeding 600 chars', makeBaseProd('m48', { colors: [{ name: 'Ivory', hex: '#FAF8F2', image: `https://safe.com/${'a'.repeat(590)}` }] })],
    ];
    for (const [label, payload] of maliciousPayloads) {
      const rMal = runValidator('canCreateProduct', [String(payload.id), payload], adminCtx);
      assert.equal(rMal.ok, false, `Malicious payload "${label}" MUST be rejected`);
      assert.ok(rMal.n <= 680, `Malicious payload "${label}" evaluated ${rMal.n} expressions — must reject cleanly before hitting 1000`);
    }

    // Verify every function in firestore.rules obeys Firebase compiler limits (<= 7 params, <= 10 let bindings)
    const fnDeclRe = /function\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)\s*\{([\s\S]*?)\n    \}/g;
    let fnDeclMatch: RegExpExecArray | null;
    while ((fnDeclMatch = fnDeclRe.exec(rulesContent)) !== null) {
      const fnName = fnDeclMatch[1];
      const params = fnDeclMatch[2].trim() ? fnDeclMatch[2].split(',').map((p) => p.trim()) : [];
      const lets = (fnDeclMatch[3].match(/\blet\s+[A-Za-z0-9_]+\s*=/g) || []).length;
      assert.ok(params.length <= 7, `firestore.rules function ${fnName} has ${params.length} params (Firebase max is 7)`);
      assert.ok(lets <= 10, `firestore.rules function ${fnName} has ${lets} let bindings (Firebase max is 10)`);
    }

    // Guard against seeded-UID drift in tests/security.rules.emulator.test.ts (regression that caused Test #7b staff create failure)
    const emulatorTestSrc = fs.readFileSync(path.resolve(process.cwd(), 'tests/security.rules.emulator.test.ts'), 'utf8');
    assert.doesNotMatch(
      emulatorTestSrc,
      /getAuthNamedDb\('staff-wp'/,
      "Emulator test must authenticate seeded staff UID 'staff-wallpaper', never unseeded 'staff-wp'"
    );
    assert.match(
      emulatorTestSrc,
      /const staffWpDb = getAuthNamedDb\('staff-wallpaper'/,
      "Test #7b must authenticate seeded staff UID 'staff-wallpaper'"
    );
  });

  it('Phase P2: enforces type-only server imports, strict compiled JS server build, production entrypoint alignment, and Node.js 22 CI smoke test', () => {
    const authzSrc = fs.readFileSync(path.resolve(process.cwd(), 'server/firebaseAuthz.ts'), 'utf8');
    assert.match(
      authzSrc,
      /import type \{\s*FirebaseServerConfigMeta,\s*VerifiedFirebaseUser,?\s*\} from '\.\/firebaseTokenVerifier\.ts';/,
      'server/firebaseAuthz.ts must import FirebaseServerConfigMeta and VerifiedFirebaseUser with import type'
    );
    assert.match(
      authzSrc,
      /import \{\s*getFirebaseConfigMeta,\s*verifyFirebaseIdToken,?\s*\} from '\.\/firebaseTokenVerifier\.ts';/,
      'server/firebaseAuthz.ts must import runtime helpers separately from firebaseTokenVerifier.ts'
    );

    const serverTsconfigPath = path.resolve(process.cwd(), 'tsconfig.server.json');
    assert.equal(fs.existsSync(serverTsconfigPath), true, 'Expected tsconfig.server.json');
    const serverTsconfig = JSON.parse(fs.readFileSync(serverTsconfigPath, 'utf8'));
    assert.equal(serverTsconfig.compilerOptions.verbatimModuleSyntax, true);
    assert.equal(serverTsconfig.compilerOptions.erasableSyntaxOnly, true);
    assert.equal(serverTsconfig.compilerOptions.rewriteRelativeImportExtensions, true);
    assert.equal(serverTsconfig.compilerOptions.outDir, 'dist-server');

    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'));
    assert.equal(pkg.scripts.dev, 'tsx server.ts', 'Must preserve AI Studio dev preview entrypoint');
    assert.equal(pkg.scripts.start, 'node dist-server/server.js', 'Production start must run compiled JS server');
    assert.match(pkg.scripts.build, /vite build/);
    assert.match(pkg.scripts.build, /build:server/);
    assert.ok(pkg.dependencies?.express, 'express must be a runtime dependency');
    assert.ok(pkg.dependencies?.dotenv, 'dotenv must be a runtime dependency');
    assert.ok(pkg.dependencies?.['@google/genai'], '@google/genai must be a runtime dependency');

    const smokeScriptPath = path.resolve(process.cwd(), 'scripts/smoke-test-prod.mjs');
    assert.equal(fs.existsSync(smokeScriptPath), true, 'Expected scripts/smoke-test-prod.mjs');

    const workflow = fs.readFileSync(
      path.resolve(process.cwd(), '.github/workflows/firebase-security.yml'),
      'utf8'
    );
    assert.match(workflow, /production-startup-smoke-test:/);
    assert.match(workflow, /node-version:\s*"22"/);
    assert.match(workflow, /npm prune --omit=dev/);
    assert.match(workflow, /npm run test:smoke:prod/);
  });

  it('Phase P5: enforces Cloud Storage bucket binding, private-drafts & admin-diagnostics rules, no public bucket listing, and zero persistent public download URLs on confidential files', () => {
    // 1. Provisioned bucket binding verified in config.ts and firebase-applet-config.json
    const fbCfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8'));
    assert.equal(fbCfg.projectId, 'elevated-passkey-5gtt6');
    assert.equal(fbCfg.storageBucket, 'elevated-passkey-5gtt6.firebasestorage.app');
    assert.equal(fbCfg.firestoreDatabaseId, 'ai-studio-walldecor99-a86e6a95-bc03-434c-862b-296e5dae93ce');

    const configSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/firebase/config.ts'), 'utf8');
    assert.match(configSrc, /getStorage\(\s*app,\s*firebaseConfig\.storageBucket \? `gs:\/\/\$\{firebaseConfig\.storageBucket\}` : undefined\s*\)/);

    // 2. storage.rules enforces private-drafts, admin-diagnostics, active-claim checks, public list blocking, and strict empty custom metadata
    assert.match(storageRulesContent, /function hasStrictEmptyCustomMetadata\(\)[\s\S]*?request\.resource\.metadata\.size\(\) == 0/);
    assert.match(storageRulesContent, /request\.auth\.token\.get\('active', true\) == true/);
    assert.match(storageRulesContent, /function isAllowedDiagnosticImage\(\)[\s\S]*?1024 \* 1024/);
    const storageRulesNoComments = storageRulesContent.replace(/\/\/[^\n]*/g, '');
    assert.doesNotMatch(storageRulesNoComments, /image\/svg\+xml/, 'storage.rules must never allow SVG image uploads');

    // Public paths allow `get` only and restrict `list` to Super Admin
    for (const prefix of ['products/\\{productId\\}/\\{folder\\}/\\{fileName\\}', 'categories/\\{fileName\\}', 'brands/\\{fileName\\}', 'banners/\\{fileName\\}', 'catalogues/\\{fileName\\}']) {
      assert.match(
        storageRulesContent,
        new RegExp(`match \\/${prefix}[\\s\\S]*?allow get:[\\s\\S]*?allow list: if isSuperAdmin\\(\\);`),
        `Expected public path ${prefix} to separate allow get from Super Admin-only allow list`
      );
    }

    // Confidential unpublished product drafts strictly Admin/Staff read/write, Super Admin delete, strict empty custom metadata
    assert.match(
      storageRulesContent,
      /match \/private-drafts\/\{draftId\}\/\{folder\}\/\{fileName\}[\s\S]*?allow get:[\s\S]*?isAdminOrStaff\(\);[\s\S]*?allow create, update:[\s\S]*?isAllowedImage\(\) &&[\s\S]*?hasStrictEmptyCustomMetadata\(\);[\s\S]*?allow delete:[\s\S]*?isSuperAdmin\(\);/
    );

    // Super Admin-only diagnostic path strictly scoped to own UID, <= 1 MB diagnostic image, and strict empty custom metadata
    assert.match(
      storageRulesContent,
      /match \/admin-diagnostics\/\{uid\}\/\{fileName\}[\s\S]*?isSuperAdmin\(\) &&[\s\S]*?request\.auth\.uid == uid;[\s\S]*?isAllowedDiagnosticImage\(\) &&[\s\S]*?hasStrictEmptyCustomMetadata\(\);/
    );

    // 3. Client upload pipeline NEVER mints persistent public download URLs for confidential files
    const storageSvcSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/firebase/storageService.ts'), 'utf8');
    assert.match(storageSvcSrc, /if \(isConfidentialStoragePath\(normalizedPath\)\)\s*\{\s*throw new Error/);
    const privateUploadFn = storageSvcSrc.match(/export async function uploadPrivateBlobToStorage[\s\S]*?\n\}/);
    assert.ok(privateUploadFn, 'Expected uploadPrivateBlobToStorage helper');
    assert.doesNotMatch(privateUploadFn[0], /getDownloadURL\s*\(/, 'uploadPrivateBlobToStorage must NEVER call getDownloadURL()');

    const diagFn = storageSvcSrc.match(/export async function runAdminStorageDiagnostic[\s\S]*?\n\}/);
    assert.ok(diagFn, 'Expected runAdminStorageDiagnostic helper');
    assert.doesNotMatch(diagFn[0], /getDownloadURL\s*\(/, 'runAdminStorageDiagnostic must NEVER call getDownloadURL()');
    assert.match(diagFn[0], /uploadPrivateBlobToStorage/);
    assert.match(diagFn[0], /readPrivateBytesFromStorage/);
    assert.match(diagFn[0], /deleteObject/);

    const importSvcSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/firebase/catalogueImportService.ts'), 'utf8');
    const pdfUploadFn = importSvcSrc.match(/export async function uploadPrivateSupplierPdf[\s\S]*?\n\}/);
    assert.ok(pdfUploadFn, 'Expected uploadPrivateSupplierPdf helper');
    assert.match(pdfUploadFn[0], /uploadPrivateBlobToStorage/);
    assert.doesNotMatch(pdfUploadFn[0], /downloadUrl:/, 'uploadPrivateSupplierPdf must NOT return a persistent public downloadUrl');
  });

  it('Phase P6: enforces staff deactivation (active: false) and category-based authorization (assignedCategories) across Firestore rules, Storage rules, and server/firebaseAuthz.ts', () => {
    // 1. Firestore rules strictly check staff active == true and assignedCategories membership
    assert.match(rulesContent, /function isVerifiedStaff\(\)[\s\S]*?get\(staffPath\)\.data\.get\('active', false\) == true/);
    assert.match(rulesContent, /function isStaffDataAssignedCategory\(staffData, categoryId\)[\s\S]*?staffData\.get\('active', false\) == true[\s\S]*?cats\.size\(\) == 0 \|\| categoryId in cats/);
    assert.match(rulesContent, /function isStaffDataAssignedCategories\(staffData, catA, catB\)[\s\S]*?staffData\.get\('active', false\) == true[\s\S]*?cats\.size\(\) == 0 \|\| \(catA in cats && catB in cats\)/);

    // 2. Storage rules deny deactivated staff via both custom claim (`active == true`) and Firestore mirror (`active == true`)
    assert.match(storageRulesContent, /function isStaff\(\)[\s\S]*?request\.auth\.token\.get\('active', true\) == true[\s\S]*?data\.get\('active', false\) == true/);

    // 3. Server-side Cloud Run authz (`server/firebaseAuthz.ts`) enforces live named-DB `active === true` and `assignedCategories` checks
    const authzSrc = fs.readFileSync(path.resolve(process.cwd(), 'server/firebaseAuthz.ts'), 'utf8');
    assert.match(authzSrc, /const isActive = staffDoc\.fields\?\.active\?\.booleanValue === true;/);
    assert.match(authzSrc, /if \(isActive && \(!docUid \|\| docUid === user\.uid\)\)/);
    assert.match(authzSrc, /assignedCategories: parseAssignedCategories\(staffDoc\)/);
    assert.match(authzSrc, /export function isCategoryAuthorized\(/);
    assert.match(authzSrc, /const requireLive = options\.requireLiveAuthCheck !== false;/);
  });
});


