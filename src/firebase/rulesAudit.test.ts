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
});


