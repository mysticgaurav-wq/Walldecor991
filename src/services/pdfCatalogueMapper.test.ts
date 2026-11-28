import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCatalogueDocFromPdfUpload,
  findMatchingExistingProduct,
  mapGeminiItemToProductInput,
  normalizeToStoreCategoryId,
  parsePageRangeInput,
  validateMappedProductForFirestore,
} from './pdfCatalogueMapper';
import { GeminiExtractedProductItem } from './geminiPdfClient';
import { Product } from '../types';

const SAMPLE_GEMINI_ITEM: GeminiExtractedProductItem = {
  code: 'FL-8801',
  supplierSku: 'SUP-8801',
  name: 'Ivory Botanical Linen Wallpaper',
  nameHi: 'आइवरी बोटैनिकल लिनेन वॉलपेपर',
  categoryId: 'wallpaper',
  subcategory: 'Botanical & Silk',
  brand: 'FERROLI',
  collection: 'Ferroli Autumn 2026',
  material: 'Heavyweight Non-Woven Vinyl',
  color: 'Warm Ivory',
  colorHex: '#FAF8F2',
  design: 'Botanical Leaf',
  texture: 'Woven Linen Matte',
  style: 'Modern Minimal',
  dimensions: '0.53m × 10.05m (57 sq.ft)',
  coverageSqFt: 57,
  unit: 'per roll',
  sellingPrice: 3250,
  mrp: 3900,
  description: 'Woven botanical wallpaper in warm ivory tones for living rooms and bedrooms.',
  rooms: ['Living Room', 'Bedroom'],
  styleTags: ['Botanical', 'Modern'],
  swatchBox: { ymin: 100, xmin: 50, ymax: 600, xmax: 500 },
  roomPreviewBox: { ymin: 100, xmin: 520, ymax: 600, xmax: 960 },
  confidence: 0.94,
};

const EXISTING_PRODUCT: Product = {
  id: 'prod-ferroli-fl-8801',
  code: 'FL-8801',
  name: 'Older Ivory Wallpaper',
  nameHi: 'ओल्डर आइवरी वॉलपेपर',
  categoryId: 'wallpaper',
  subcategory: 'Botanical & Silk',
  brand: 'FERROLI',
  collection: 'Ferroli Classic',
  material: 'Non-Woven Vinyl',
  design: 'Botanical',
  price: 2900,
  unit: 'per roll',
  coverageSqFt: 57,
  dimensions: '0.53m × 10.05m',
  finish: 'Matte',
  colors: [{ name: 'Ivory', hex: '#FAF8F2' }],
  availability: 'In Stock',
  featured: true,
  rooms: ['Living Room'],
  styleTags: ['Modern'],
  description: 'Existing product',
  installationInfo: 'Paste-the-wall installation',
  images: ['/images/ferroli/fl-8801.jpg'],
  mainImage: '/images/ferroli/fl-8801.jpg',
  createdAt: '2026-11-01',
};

describe('PDF Catalogue Gemini-to-Firestore Mapper', () => {
  it('normalizes Gemini category aliases to canonical WALLDECOR99 Firestore category IDs', () => {
    assert.equal(normalizeToStoreCategoryId('green-walls'), 'artificial-plants-green-walls');
    assert.equal(normalizeToStoreCategoryId('ceiling'), 'ceiling-mouldings');
    assert.equal(normalizeToStoreCategoryId('WPC Fluted Panels'), 'wall-panels');
    assert.equal(normalizeToStoreCategoryId('UV Marble Sheet'), 'uv-marble-sheets');
    assert.equal(normalizeToStoreCategoryId('unknown-cat', 'flooring'), 'flooring');
  });

  it('parses page range strings safely with clamping, deduplication, and cap enforcement', () => {
    assert.deepEqual(parsePageRangeInput('1-3', 28), [1, 2, 3]);
    assert.deepEqual(parsePageRangeInput('5, 2, 4-2, 2', 10), [2, 3, 4, 5]);
    assert.deepEqual(parsePageRangeInput('all', 28, 12), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    assert.deepEqual(parsePageRangeInput('', 2), [1, 2]);
    assert.deepEqual(parsePageRangeInput('999', 5), [1]);
  });

  it('maps a new Gemini extracted item to a 100% Firestore-rules-valid create payload', () => {
    const mapped = mapGeminiItemToProductInput({
      item: SAMPLE_GEMINI_ITEM,
      pageNumber: 3,
      catalogueId: 'catdoc-pdf-ferroli',
      catalogueName: 'FERROLI Autumn 2026',
      fallbackSellingPrice: 2850,
      mainImageUrl: '/images/extracted/ferroli-fl-8801.jpg',
      thumbnailUrl: '/images/extracted/ferroli-fl-8801.jpg',
      roomPreviewUrl: '/images/extracted/ferroli-fl-8801-room.jpg',
      existingProducts: [],
      rightsConfirmed: true,
    });

    assert.equal(mapped.isUpdate, false);
    assert.equal(mapped.product.code, 'FL-8801');
    assert.equal(mapped.product.categoryId, 'wallpaper');
    assert.equal(mapped.product.price, 3250);
    assert.equal(mapped.product.mrp, 3900);
    assert.deepEqual(mapped.product.images, [
      '/images/extracted/ferroli-fl-8801.jpg',
      '/images/extracted/ferroli-fl-8801-room.jpg',
    ]);

    const validation = validateMappedProductForFirestore(mapped.product, true);
    assert.equal(validation.valid, true, `Validation errors: ${validation.errors.join('; ')}`);
    assert.ok('createdAt' in validation.payload);
    assert.ok('updatedAt' in validation.payload);
  });

  it('matches existing products by code/supplierSku for idempotent bulk updates', () => {
    const match = findMatchingExistingProduct(SAMPLE_GEMINI_ITEM, [EXISTING_PRODUCT]);
    assert.equal(match?.id, EXISTING_PRODUCT.id);

    const mapped = mapGeminiItemToProductInput({
      item: { ...SAMPLE_GEMINI_ITEM, sellingPrice: null },
      pageNumber: 4,
      catalogueName: 'FERROLI Autumn 2026',
      fallbackSellingPrice: null,
      existingProducts: [EXISTING_PRODUCT],
      rightsConfirmed: true,
    });

    assert.equal(mapped.isUpdate, true);
    assert.equal(mapped.product.id, EXISTING_PRODUCT.id);
    // Retains existing price & image when Gemini item omits selling price and upload URL
    assert.equal(mapped.product.price, 2900);
    assert.equal(mapped.product.mainImage, '/images/ferroli/fl-8801.jpg');
    assert.equal(mapped.product.featured, true);

    const validation = validateMappedProductForFirestore(mapped.product, false);
    assert.equal(validation.valid, true, `Validation errors: ${validation.errors.join('; ')}`);
    assert.equal('createdAt' in validation.payload, false);
    assert.equal('isDemoData' in validation.payload, false);
  });

  it('rejects invalid price or Base64 data URIs before Firestore writeBatch commit', () => {
    const mapped = mapGeminiItemToProductInput({
      item: { ...SAMPLE_GEMINI_ITEM, sellingPrice: null },
      pageNumber: 1,
      catalogueName: 'Unpriced Draft PDF',
      fallbackSellingPrice: null,
      mainImageUrl: 'data:image/jpeg;base64,AAAA',
      existingProducts: [],
      rightsConfirmed: true,
    });

    // Base64 URL should be stripped by sanitizeSafeUrl, while missing price must fail validation
    assert.equal(mapped.product.mainImage, undefined);
    const validation = validateMappedProductForFirestore(mapped.product, true);
    assert.equal(validation.valid, false);
    assert.ok(validation.errors.some((e) => e.includes('Selling price')));
  });

  it('builds a valid active CatalogueDocument from an uploaded PDF file', () => {
    const doc = buildCatalogueDocFromPdfUpload({
      fileName: 'FERROLI-2026-Lookbook.pdf',
      title: 'FERROLI 2026 Lookbook',
      categoryId: 'green-walls',
      brand: 'FERROLI',
      collectionName: 'Botanical 2026',
      pageCount: 28,
      productCount: 14,
      coverImage: '/images/extracted/cover.jpg',
      rightsConfirmed: true,
    });

    assert.equal(doc.status, 'active');
    assert.equal(doc.categoryId, 'artificial-plants-green-walls');
    assert.equal(doc.published, true);
    assert.equal(doc.isPublicPdf, false);
    assert.equal(doc.pageCount, 28);
    assert.equal(doc.productCount, 14);
  });
});
