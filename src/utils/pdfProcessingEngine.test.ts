import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_CLOUD_STORAGE_PDF_BYTES,
  MAX_LOCAL_PDF_BYTES,
  MAX_RECOMMENDED_PDF_PAGES,
  PDF_PIPELINE_STAGE_META,
  buildMultiPageTestPdfBytes,
  classifyPdfPageContent,
  computeThumbnailWindow,
  createInitialPipelineState,
  detectStagedProductDuplicates,
  getAdaptivePdfRenderProfile,
  parseFlexiblePageSelection,
} from './pdfProcessingEngine.ts';
import { buildDraftRecordFromGeminiExtraction } from '../services/geminiPdfClient.ts';

test('parseFlexiblePageSelection removes 30-page cap and supports 100-500 page catalogues', () => {
  const all450 = parseFlexiblePageSelection('all', 450);
  assert.equal(all450.pages.length, 450);
  assert.equal(all450.pages[0], 1);
  assert.equal(all450.pages[449], 450);
  assert.equal(all450.invalidTokens.length, 0);

  const highRange = parseFlexiblePageSelection('31-120', 250);
  assert.equal(highRange.pages.length, 90);
  assert.equal(highRange.pages[0], 31);
  assert.equal(highRange.pages[89], 120);

  const mixed = parseFlexiblePageSelection('45, 5, 10-8, 300-302, bad, 999', 350);
  assert.deepEqual(mixed.pages, [5, 8, 9, 10, 45, 300, 301, 302]);
  assert.deepEqual(mixed.invalidTokens, ['bad', '999']);
  assert.equal(mixed.clampedCount, 1);
});

test('computeThumbnailWindow paginates 100-500 page catalogues into bounded windows', () => {
  const win1 = computeThumbnailWindow(1, 500, 16);
  assert.equal(win1.startPage, 1);
  assert.equal(win1.endPage, 16);
  assert.equal(win1.pages.length, 16);
  assert.equal(win1.hasPrev, false);
  assert.equal(win1.hasNext, true);
  assert.equal(win1.totalWindows, 32);

  const winPage45 = computeThumbnailWindow(45, 500, 16);
  assert.equal(winPage45.startPage, 33);
  assert.equal(winPage45.endPage, 48);
  assert.equal(winPage45.hasPrev, true);
  assert.equal(winPage45.hasNext, true);
  assert.ok(winPage45.pages.includes(45));

  const mobileLastWin = computeThumbnailWindow(120, 120, 8);
  assert.equal(mobileLastWin.startPage, 113);
  assert.equal(mobileLastWin.endPage, 120);
  assert.equal(mobileLastWin.hasNext, false);
});

test('classifyPdfPageContent distinguishes selectable-text, sparse, and scanned/image-only pages', () => {
  const scanned = classifyPdfPageContent('   ', 0);
  assert.equal(scanned.kind, 'scanned-image');
  assert.equal(scanned.requiresVision, true);

  const sparse = classifyPdfPageContent('LUM-1041', 1);
  assert.equal(sparse.kind, 'sparse-text');
  assert.equal(sparse.requiresVision, true);

  const textRich = classifyPdfPageContent(
    'LUM-1041 | Warm Linen Weave Wallpaper | 21 in x 33 ft | Non-Woven Vinyl',
    12
  );
  assert.equal(textRich.kind, 'selectable-text');
  assert.equal(textRich.requiresVision, false);
});

test('getAdaptivePdfRenderProfile enforces tighter canvas pixel budgets for Android & iPhone', () => {
  const mobile = getAdaptivePdfRenderProfile(true, 3);
  const desktop = getAdaptivePdfRenderProfile(false, 2);

  assert.equal(mobile.isMobile, true);
  assert.ok(mobile.maxPreviewCanvasPixels < desktop.maxPreviewCanvasPixels);
  assert.ok(mobile.maxPreviewCanvasDimension < desktop.maxPreviewCanvasDimension);
  assert.ok(mobile.thumbnailWindowSize <= 8);
  assert.ok(mobile.effectiveDpr <= 1.5);
});

test('detectStagedProductDuplicates flags existing Firestore matches and in-batch duplicates', () => {
  const existing = [
    {
      id: 'prod-1',
      code: 'WP-000101',
      supplierSku: 'LUM-1041',
      name: 'Ivory Linen Weave',
      collection: 'Atelier Lumiere',
    },
  ];

  const staged = [
    {
      localId: 'row-1',
      code: 'WP-000101',
      supplierSku: 'NEW-1',
      name: 'Different Name',
      collection: 'Other',
      imageFingerprint: 'fp-100-abc',
    },
    {
      localId: 'row-2',
      code: 'WP-000202',
      supplierSku: 'LUM-1041',
      name: 'Brand New Name',
      collection: 'Other',
      imageFingerprint: 'fp-200-def',
    },
    {
      localId: 'row-3',
      code: 'WP-000303',
      supplierSku: 'UNIQ-3',
      name: 'Unique Velvet Silk',
      collection: 'Velvet 2026',
      imageFingerprint: 'fp-300-ghi',
    },
    {
      localId: 'row-4',
      code: 'WP-000303',
      supplierSku: 'UNIQ-4',
      name: 'Another Design',
      collection: 'Velvet 2026',
      imageFingerprint: 'fp-300-ghi',
    },
  ];

  const res = detectStagedProductDuplicates(staged, existing);
  assert.equal(res['row-1'].isDuplicate, true);
  assert.equal(res['row-1'].matchedExistingProductId, 'prod-1');

  assert.equal(res['row-2'].isDuplicate, true);
  assert.equal(res['row-2'].matchedExistingCode, 'WP-000101');

  assert.equal(res['row-3'].isDuplicate, false);
  assert.equal(res['row-3'].reasons.length, 0);

  assert.equal(res['row-4'].isDuplicate, true);
  assert.equal(res['row-4'].matchedBatchLocalId, 'row-3');
  assert.ok(res['row-4'].reasons.some((r) => r.includes('Duplicate SKU')));
  assert.ok(res['row-4'].reasons.some((r) => r.includes('Identical cropped swatch')));
});

test('buildMultiPageTestPdfBytes generates valid >30-page PDFs with scanned image-only pages', () => {
  const bytes = buildMultiPageTestPdfBytes(45, {
    scannedPageNumbers: [2, 35, 45],
    codePrefix: 'ATEL',
  });
  const text = new TextDecoder().decode(bytes);
  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.includes('/Count 45'));
  assert.ok(text.includes('ATEL-0001'));
  assert.ok(text.includes('Page 44 of 45'));
  // Scanned page 35 must have NO selectable text label
  assert.ok(!text.includes('Page 35 of 45'));
  assert.ok(text.endsWith('%%EOF'));
});

test('buildDraftRecordFromGeminiExtraction never invents missing prices or MRP', () => {
  const draft = buildDraftRecordFromGeminiExtraction({
    item: {
      code: 'LUM-2026',
      supplierSku: 'LUM-2026',
      name: 'Warm Sand Boucle',
      nameHi: 'वार्म सैंड बूकले',
      categoryId: 'wallpaper',
      subcategory: 'Textured',
      brand: 'Atelier',
      collection: 'Lumiere',
      material: 'Non-Woven',
      color: 'Sand',
      colorHex: '#D9CFC1',
      design: 'Linen Weave',
      texture: 'Matte',
      style: 'Minimal',
      dimensions: '',
      coverageSqFt: 57,
      unit: 'per roll',
      sellingPrice: null,
      mrp: null,
      description: 'Extracted from page',
      rooms: ['Living Room'],
      styleTags: ['Minimal'],
      swatchBox: null,
      roomPreviewBox: null,
      confidence: 0.92,
    },
    pageNumber: 35,
    catalogueId: 'cat-1',
    catalogueName: 'Atelier 2026',
    importJobId: 'job-1',
    fallbackSellingPrice: null,
    rightsConfirmed: true,
  });

  assert.equal(draft.sellingPrice, null);
  assert.equal(draft.mrp, null);
  assert.equal(draft.status, 'draft');
  assert.ok(draft.validationFlags.some((f) => f.includes('Missing Selling Price')));
  assert.ok(draft.validationFlags.some((f) => f.includes('Dimensions not printed')));
});

test('pipeline stages include all 7 required extraction stages and documented size limits', () => {
  const initial = createInitialPipelineState();
  assert.equal(PDF_PIPELINE_STAGE_META.length, 7);
  for (const meta of PDF_PIPELINE_STAGE_META) {
    assert.equal(initial[meta.key].key, meta.key);
    assert.equal(initial[meta.key].status, 'idle');
  }
  assert.equal(MAX_CLOUD_STORAGE_PDF_BYTES, 25 * 1024 * 1024);
  assert.equal(MAX_LOCAL_PDF_BYTES, 150 * 1024 * 1024);
  assert.equal(MAX_RECOMMENDED_PDF_PAGES, 500);
});
