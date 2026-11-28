import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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

const rulesContent = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
const storageRulesContent = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');

describe('WALLDECOR99 Firebase Security Rules & Dirty Dozen Invariants', () => {
  it('enforces Pillar 0 global default-deny catch-all in both firestore.rules and storage.rules', () => {
    assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
    assert.match(storageRulesContent, /match \/\{allPaths=\*\*\}\s*\{\s*allow read, write: if false;/);
  });

  it('prevents self-role escalation on /users/{userId} create and update (Dirty Dozen #1, #2)', () => {
    assert.match(rulesContent, /incoming\(\)\.role == 'customer'/);
    assert.match(rulesContent, /isOwner\(userId\) &&\s*incoming\(\)\.role == existing\(\)\.role/);
    assert.match(rulesContent, /match \/admins\/\{userId\}[\s\S]*?allow create:[\s\S]*?isSuperAdmin\(\)/);
    assert.match(rulesContent, /match \/staff\/\{userId\}[\s\S]*?allow create:[\s\S]*?isSuperAdmin\(\)/);
  });

  it('requires verified email on bootstrap Super Admin and elevated roles (Dirty Dozen #3)', () => {
    assert.match(
      rulesContent,
      /function isBootstrapSuperAdmin\(\)\s*\{\s*return isVerified\(\) && request\.auth\.token\.email == 'aravavin@gmail\.com';/
    );
    assert.match(rulesContent, /function isVerified\(\)\s*\{\s*return isSignedIn\(\) && request\.auth\.token\.email_verified == true;/);
  });

  it('isolates confidential productCommercials to Super Admin only (Dirty Dozen #5)', () => {
    assert.match(
      rulesContent,
      /match \/productCommercials\/\{productId\}[\s\S]*?allow get: if isValidId\(productId\) && isSuperAdmin\(\);/
    );
    assert.match(
      rulesContent,
      /match \/productCommercials\/\{productId\}[\s\S]*?allow list: if isSuperAdmin\(\);/
    );
  });

  it('keeps auditLogs strictly append-only (no update or delete) and binds actor identity (Dirty Dozen #12)', () => {
    assert.match(rulesContent, /match \/auditLogs\/\{logId\}[\s\S]*?allow update: if false;/);
    assert.match(rulesContent, /match \/auditLogs\/\{logId\}[\s\S]*?allow delete: if false;/);
    assert.match(rulesContent, /incoming\(\)\.actorUid == request\.auth\.uid/);
    assert.match(rulesContent, /incoming\(\)\.actorEmail == request\.auth\.token\.email/);
  });

  it('blocks unpublished/archived products from public reads and blocks Base64 data URIs (Dirty Dozen #4, #10)', () => {
    assert.match(rulesContent, /existing\(\)\.published == true && existing\(\)\.archived == false/);
    assert.match(rulesContent, /!data\[key\]\.matches\('\^data:\.\*'\)/);
    assert.equal(sanitizeSafeUrl('data:image/png;base64,AAAA'), '');
    assert.equal(sanitizeSafeUrl('https://storage.googleapis.com/walldecor99/p1.webp'), 'https://storage.googleapis.com/walldecor99/p1.webp');
    assert.equal(sanitizeSafeUrl('/images/categories/wallpaper.png'), '/images/categories/wallpaper.png');
  });

  it('validates document IDs against path-traversal and malformed keys', () => {
    assert.equal(isValidDocId('prod-101'), true);
    assert.equal(isValidDocId('../admins/hacker'), false);
    assert.equal(isValidDocId('bad/slash'), false);
    assert.equal(isValidDocId(''), false);
    assert.equal(sanitizeDocId('WD 99 / Floral!'), 'wd-99-floral');
  });

  it('caps search keywords to <= 30 tokens and clamps oversized strings (Dirty Dozen #10)', () => {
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

  it('guards terminal states for quotations and orders and scopes customer records to userId (Dirty Dozen #7, #8, #9)', () => {
    assert.match(rulesContent, /existing\(\)\.status != 'Archived'/);
    assert.match(rulesContent, /!\(existing\(\)\.status in \['Delivered', 'Cancelled'\]\)/);
    assert.match(rulesContent, /incoming\(\)\.userId == request\.auth\.uid && incoming\(\)\.status == 'New Enquiry'/);
  });

  it('keeps suppliers, productPrivateDetails, and priceHistory strictly Super Admin only', () => {
    assert.match(rulesContent, /match \/suppliers\/\{supplierId\}[\s\S]*?allow get: if isValidId\(supplierId\) && isSuperAdmin\(\);/);
    assert.match(rulesContent, /match \/suppliers\/\{supplierId\}[\s\S]*?allow list: if isSuperAdmin\(\);/);
    assert.match(rulesContent, /match \/productPrivateDetails\/\{productId\}[\s\S]*?allow get: if isValidId\(productId\) && isSuperAdmin\(\);/);
    assert.match(rulesContent, /match \/priceHistory\/\{historyId\}[\s\S]*?allow get: if isValidId\(historyId\) && isSuperAdmin\(\);/);
    assert.match(rulesContent, /match \/priceHistory\/\{historyId\}[\s\S]*?allow delete: if false;/);
  });

  it('restricts productDrafts, importJobs, importErrors, cataloguePages, and skuRegistry to Admin/Staff only and keeps private supplier PDFs off public storage', () => {
    assert.match(rulesContent, /match \/productDrafts\/\{draftId\}[\s\S]*?allow list: if isAdminOrStaff\(\);/);
    assert.match(rulesContent, /match \/importJobs\/\{jobId\}[\s\S]*?allow list: if isAdminOrStaff\(\);/);
    assert.match(rulesContent, /match \/importErrors\/\{errorId\}[\s\S]*?allow list: if isAdminOrStaff\(\);/);
    assert.match(rulesContent, /match \/cataloguePages\/\{pageId\}[\s\S]*?allow list: if isAdminOrStaff\(\);/);
    assert.match(rulesContent, /match \/skuRegistry\/\{prefix\}[\s\S]*?incoming\(\)\.lastSequence >= existing\(\)\.lastSequence/);
    assert.match(rulesContent, /match \/importAuditLogs\/\{logId\}[\s\S]*?allow update: if false;[\s\S]*?allow delete: if false;/);
    assert.match(storageRulesContent, /match \/private-catalogues\/\{catalogueId\}\/\{fileName\}[\s\S]*?allow read: if isSuperAdmin\(\) \|\| isStaff\(\);/);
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

  it('validates all seed migration payloads (categories, brands, collections, 77 products, banners, catalogues, settings) against firestore.rules schemas', () => {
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
      assert.ok(cat.iconImage.length <= 600 && !cat.iconImage.startsWith('data:'));
    }

    for (const sub of SEED_SUBCATEGORIES) {
      assert.equal(isValidDocId(sub.id), true);
      assert.equal(isValidDocId(sub.categoryId), true);
    }

    for (const brand of SEED_BRANDS) {
      assert.equal(isValidDocId(brand.id), true);
      assert.ok(brand.name.length >= 2 && brand.name.length <= 100);
      assert.ok(brand.origin.length >= 1 && brand.origin.length <= 80);
    }

    for (const col of SEED_COLLECTIONS) {
      assert.equal(isValidDocId(col.id), true);
      assert.ok(col.name.length >= 2 && col.name.length <= 120);
      assert.ok(col.season.length >= 1 && col.season.length <= 80);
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
      for (const key of Object.keys(payload)) {
        assert.ok(allowedProductKeys.has(key), `Disallowed product key "${key}" on ${prod.id}`);
        assert.notEqual(payload[key], undefined, `Undefined value for "${key}" on ${prod.id}`);
      }
    }

    for (const banner of SEED_BANNERS) {
      assert.equal(isValidDocId(banner.id), true);
      assert.ok(banner.headline.length >= 2 && banner.headline.length <= 120);
      assert.ok(banner.image.length >= 1 && banner.image.length <= 600);
    }

    for (const catDoc of SEED_CATALOGUES) {
      const payload = buildCatalogueMigrationPayload(catDoc);
      assert.equal(isValidDocId(String(payload.id)), true, `Invalid catalogue id: ${payload.id}`);
      assert.ok(
        validCatalogueStatus.has(String(payload.status)),
        `Invalid catalogue status on ${catDoc.id}: ${payload.status}`
      );
      for (const key of Object.keys(payload)) {
        assert.ok(allowedCatalogueKeys.has(key), `Disallowed catalogue key "${key}" on ${catDoc.id}`);
      }
    }

    assert.ok(DEFAULT_ADMIN_SETTINGS.brandName.length >= 2 && DEFAULT_ADMIN_SETTINGS.brandName.length <= 80);
    assert.ok(DEFAULT_ADMIN_SETTINGS.whatsappNumber.length >= 7 && DEFAULT_ADMIN_SETTINGS.whatsappNumber.length <= 24);
  });
});



