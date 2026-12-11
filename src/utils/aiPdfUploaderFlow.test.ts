import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUploadedPdfCatalogueDoc,
  computeAiUploaderWorkflowStatus,
  deriveCatalogueFromPdfFilename,
  resolveAutoUploadExtractionPlan,
} from './aiPdfUploaderFlow';
import { createInitialPipelineState } from './pdfProcessingEngine';

test('deriveCatalogueFromPdfFilename produces Firestore-valid ID, clean title, and category SKU prefix', () => {
  const result = deriveCatalogueFromPdfFilename(
    'milano_heritage-linen_2026.pdf',
    'wallpaper',
    1712345678900
  );

  assert.equal(result.title, 'Milano Heritage Linen 2026');
  assert.equal(result.year, '2026');
  assert.equal(result.skuPrefix, 'WP');
  assert.match(result.id, /^[a-zA-Z0-9_-]{2,80}$/);
  assert.ok(result.id.startsWith('cat-milano-heritage-linen-2026-'));
});

test('deriveCatalogueFromPdfFilename avoids duplicate IDs and handles empty/special filenames safely', () => {
  const first = deriveCatalogueFromPdfFilename('###.pdf', 'wall-panels', 1712345000001);
  assert.equal(first.title, 'Uploaded Product Catalogue');
  assert.equal(first.skuPrefix, 'WPN');
  assert.match(first.id, /^[a-zA-Z0-9_-]{2,80}$/);

  const second = deriveCatalogueFromPdfFilename('###.pdf', 'wall-panels', 1712345000001, [first.id]);
  assert.notEqual(second.id, first.id);
  assert.match(second.id, /^[a-zA-Z0-9_-]{2,80}$/);
});

test('buildUploadedPdfCatalogueDoc links Firebase Storage path while keeping PDFs private and never fabricating prices', () => {
  const created = buildUploadedPdfCatalogueDoc({
    fileName: 'Venetian-Marble-Sheets-2026.pdf',
    categoryId: 'uv-marble-sheets',
    storagePath: 'private-catalogues/cat-venetian/171234-venetian.pdf',
    pageCount: 18,
    rightsConfirmed: true,
    defaultSellingPrice: null,
    nowMs: 1712345678900,
  });

  assert.equal(created.sourcePdfStoragePath, 'private-catalogues/cat-venetian/171234-venetian.pdf');
  assert.equal(created.pageCount, 18);
  assert.equal(created.isPublicPdf, false);
  assert.equal(created.published, false);
  assert.equal(created.rightsConfirmed, true);
  assert.equal(created.defaultSellingPrice, undefined);
  assert.equal(created.pdfUrl, undefined);

  const updated = buildUploadedPdfCatalogueDoc({
    existingCatalogue: created,
    fileName: 'Venetian-Marble-Sheets-2026.pdf',
    categoryId: 'uv-marble-sheets',
    storagePath: 'private-catalogues/cat-venetian/171234-venetian.pdf',
    pageCount: 18,
    productCount: 12,
    rightsConfirmed: true,
    defaultSellingPrice: 2450,
    nowMs: 1712345699900,
  });

  assert.equal(updated.id, created.id);
  assert.equal(updated.productCount, 12);
  assert.equal(updated.defaultSellingPrice, 2450);
  assert.equal(updated.isPublicPdf, false);
});

test('resolveAutoUploadExtractionPlan caps initial auto-extraction and requires rightsConfirmed for auto-publish', () => {
  const largePlan = resolveAutoUploadExtractionPlan({
    totalPages: 120,
    autoExtractEnabled: true,
    autoPublishRequested: true,
    rightsConfirmed: true,
  });

  assert.equal(largePlan.shouldAutoExtract, true);
  assert.equal(largePlan.pages.length, 15);
  assert.equal(largePlan.pages[0], 1);
  assert.equal(largePlan.pages[14], 15);
  assert.equal(largePlan.shouldAutoPublish, true);

  const unconfirmedRightsPlan = resolveAutoUploadExtractionPlan({
    totalPages: 4,
    autoExtractEnabled: true,
    autoPublishRequested: true,
    rightsConfirmed: false,
  });

  assert.equal(unconfirmedRightsPlan.shouldAutoExtract, true);
  assert.deepEqual(unconfirmedRightsPlan.pages, [1, 2, 3, 4]);
  assert.equal(unconfirmedRightsPlan.shouldAutoPublish, false);

  const manualPlan = resolveAutoUploadExtractionPlan({
    totalPages: 8,
    autoExtractEnabled: false,
    autoPublishRequested: true,
    rightsConfirmed: true,
  });

  assert.equal(manualPlan.shouldAutoExtract, false);
  assert.deepEqual(manualPlan.pages, []);
  assert.equal(manualPlan.shouldAutoPublish, false);
});

test('computeAiUploaderWorkflowStatus reports accurate 3-step state for Storage + AI + Web App products', () => {
  const stages = createInitialPipelineState();
  stages['gemini-extraction'] = {
    key: 'gemini-extraction',
    label: 'Gemini AI Extraction',
    status: 'done',
    detail: '6 designs across 3/3 pages',
    percent: 100,
  };
  stages['firestore-draft-creation'] = {
    key: 'firestore-draft-creation',
    label: 'Firestore Draft Creation',
    status: 'done',
    detail: 'Published 6 live products',
    percent: 100,
  };

  const steps = computeAiUploaderWorkflowStatus({
    pdfStorageStatus: 'uploaded-cloud',
    pdfStoragePath: 'private-catalogues/cat-1/lookbook.pdf',
    pdfUploadPercent: 100,
    catalogueLinkedInFirestore: true,
    pipelineStages: stages,
    publishedProductCount: 6,
    savedDraftCount: 0,
  });

  assert.equal(steps.length, 3);
  assert.equal(steps[0].status, 'done');
  assert.match(steps[0].summary, /Saved in Cloud Storage & linked to catalogue/);
  assert.equal(steps[1].status, 'done');
  assert.equal(steps[2].status, 'done');
  assert.match(steps[2].summary, /6 product\(s\) live in your web app/);
});
