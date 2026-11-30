import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyStorageErrorMessage,
  fromPrivateDraftImageRef,
  inferImageContentTypeFromPath,
  isConfidentialStoragePath,
  isPrivateDraftImageRef,
  normalizeStoragePath,
  safeStorageFilename,
  safeStorageSegment,
  toPrivateDraftImageRef,
} from './storagePathPolicy';

describe('Phase P5 Cloud Storage Path Policy & Security Helpers', () => {
  it('classifies confidential paths vs public storefront paths fail-closed', () => {
    // Confidential paths (MUST NEVER mint persistent public download URLs)
    assert.equal(isConfidentialStoragePath('private-catalogues/cat-1/supplier.pdf'), true);
    assert.equal(isConfidentialStoragePath('private-drafts/draft-1/original/123.webp'), true);
    assert.equal(isConfidentialStoragePath('private-drafts/draft-1/thumbnails/thumb.webp'), true);
    assert.equal(isConfidentialStoragePath('admin-diagnostics/uid-1/diag.png'), true);
    assert.equal(isConfidentialStoragePath('users/uid-1/room-photos/living.webp'), true);
    assert.equal(isConfidentialStoragePath('users/uid-1/quotations/q-1.pdf'), true);

    // Unrecognized / traversal paths fail closed as confidential
    assert.equal(isConfidentialStoragePath(''), true);
    assert.equal(isConfidentialStoragePath('unknown-folder/file.png'), true);
    assert.equal(isConfidentialStoragePath('products/p1/../../private-catalogues/a.pdf'), true);
    assert.equal(isConfidentialStoragePath('products\\p1\\original\\a.webp'), true);

    // Explicitly allowlisted public storefront prefixes
    assert.equal(isConfidentialStoragePath('products/prod-101/original/main.webp'), false);
    assert.equal(isConfidentialStoragePath('products/prod-101/thumbnails/thumb.webp'), false);
    assert.equal(isConfidentialStoragePath('categories/wallpaper.webp'), false);
    assert.equal(isConfidentialStoragePath('brands/atelier.png'), false);
    assert.equal(isConfidentialStoragePath('banners/hero-1.webp'), false);
    assert.equal(isConfidentialStoragePath('catalogues/public-lookbook.pdf'), false);
  });

  it('normalizes storage paths and rejects traversal, backslashes, and newlines', () => {
    assert.equal(normalizeStoragePath('/private-drafts/d1/original/a.webp'), 'private-drafts/d1/original/a.webp');
    assert.throws(() => normalizeStoragePath(''), /Invalid Cloud Storage object path/);
    assert.throws(() => normalizeStoragePath('private-drafts/../secret.pdf'), /Invalid Cloud Storage object path/);
    assert.throws(() => normalizeStoragePath('private-drafts/a\\b.webp'), /Invalid Cloud Storage object path/);
    assert.throws(() => normalizeStoragePath('private-drafts/a\nb.webp'), /Invalid Cloud Storage object path/);
  });

  it('converts private-drafts storage paths to/from Firestore-safe refs without public tokens', () => {
    const ref = toPrivateDraftImageRef('private-drafts/wp-101/original/1700000.webp');
    assert.equal(ref, '/private-drafts/wp-101/original/1700000.webp');
    assert.equal(isPrivateDraftImageRef(ref), true);
    assert.equal(fromPrivateDraftImageRef(ref), 'private-drafts/wp-101/original/1700000.webp');

    // Rejects query strings / download tokens or non-draft paths
    assert.equal(isPrivateDraftImageRef('/private-drafts/wp-101/original/a.webp?token=123'), false);
    assert.equal(isPrivateDraftImageRef('/private-drafts/../secret.webp'), false);
    assert.equal(isPrivateDraftImageRef('https://firebasestorage.googleapis.com/v0/b/x/o/y'), false);
    assert.equal(fromPrivateDraftImageRef('https://example.com/a.webp'), null);
    assert.throws(() => toPrivateDraftImageRef('products/p1/original/a.webp'), /Expected private-drafts/);
  });

  it('sanitizes filenames and segments against path traversal and special chars', () => {
    assert.equal(safeStorageFilename('../Supplier Price List (2026).PDF'), 'supplier-price-list-2026-.pdf');
    assert.equal(safeStorageSegment('WD / 101..draft', 'draft'), 'wd-101-draft');
    assert.equal(inferImageContentTypeFromPath('private-drafts/d1/original/x.webp').contentType, 'image/webp');
    assert.equal(inferImageContentTypeFromPath('admin-diagnostics/u1/diag.png').contentType, 'image/png');
    assert.equal(inferImageContentTypeFromPath('products/p1/original/x.avif').contentType, 'image/avif');
    assert.equal(inferImageContentTypeFromPath('products/p1/original/x.jpg').contentType, 'image/jpeg');
  });

  it('classifies Firebase Storage errors accurately for activated production buckets', () => {
    const bucket = 'elevated-passkey-5gtt6.firebasestorage.app';

    const denied = classifyStorageErrorMessage(
      Object.assign(new Error('Firebase Storage: User does not have permission.'), {
        code: 'storage/unauthorized',
      }),
      bucket
    );
    assert.equal(denied.code, 'storage/unauthorized');
    assert.equal(denied.isPermissionDenied, true);
    assert.equal(denied.requiresBillingApproval, false);
    assert.match(denied.message, /storage\.rules/);

    const unauth = classifyStorageErrorMessage(
      Object.assign(new Error('Unauthenticated'), { code: 'storage/unauthenticated' }),
      bucket
    );
    assert.equal(unauth.code, 'storage/unauthenticated');
    assert.equal(unauth.isPermissionDenied, true);

    const aborted = classifyStorageErrorMessage(new DOMException('Cancelled', 'AbortError'), bucket);
    assert.equal(aborted.code, 'storage/canceled');
    assert.equal(aborted.isPermissionDenied, false);

    const timeout = classifyStorageErrorMessage(new Error('Cloud Storage upload timed out after 20s'), bucket);
    assert.equal(timeout.code, 'storage/network-timeout');
    assert.match(timeout.message, /CORS/i);
  });
});
