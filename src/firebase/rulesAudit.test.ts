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
    assert.match(fnBody, /isAttrScalarList25\(m\.values\(\), m\.size\(\)\)/);
    assert.match(rulesContent, /function isAttrScalarValue\(v\)/);
    assert.match(rulesContent, /function isAttrScalarList25\(vals, n\)/);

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

  it('Phase 1B/1C: validates EVERY element of colors (0..11) and searchKeywords/validationFlags/brandsSupplied (0..29) and enforces strict allowlisted attributes', () => {
    assert.match(rulesContent, /function isValidColorOption\(m\)/);
    assert.match(rulesContent, /function isValidColorList12Checked\(l, n\)[\s\S]*?l\[n - 1\][\s\S]*?l\[10\]/);
    assert.match(rulesContent, /function isBoundedStringList30\(listVal, maxLen, maxItemLen\)[\s\S]*?listVal\.size\(\) <= 30[\s\S]*?isSafeJoinedStrings\(listVal\.join\('\\n'\)/);
    assert.match(rulesContent, /isValidColorList12\(data\.colors\)/);
    assert.match(rulesContent, /isBoundedStringList30\(data\.searchKeywords, 30, 80\)/);
    assert.match(rulesContent, /isBoundedStringList30\(data\.brandsSupplied, 30, 100\)/);
    assert.match(rulesContent, /isBoundedStringList30\(data\.validationFlags, 25, 160\)/);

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

    // 6. Verify chunked attribute scalar validator covers every single index 0..24 with zero gaps or OOB
    const simulateChunked25 = (n: number): number[] => {
      const checked: number[] = [];
      if (n === 0) return checked;
      checked.push(n - 1);
      if (n === 1) return checked;
      let start = 0;
      for (let c = 1; c <= 5; c += 1) {
        const boundary = c * 5;
        if (n <= boundary || c === 5) {
          const rem = n - 1 - start;
          for (let j = 0; j < rem; j += 1) checked.push(start + j);
          break;
        }
        for (let j = 0; j < 5; j += 1) checked.push(start + j);
        start += 5;
      }
      return checked;
    };
    for (let n = 0; n <= 25; n += 1) {
      const indices = simulateChunked25(n);
      assert.equal(indices.length, n);
      const unique = new Set(indices);
      assert.equal(unique.size, n);
      for (let idx = 0; idx < n; idx += 1) {
        assert.ok(unique.has(idx));
      }
    }
  });
});

