import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeGeminiBoundingBox,
  projectNormalizedBoxToPixels,
  sanitizeExtractedProduct,
  validateExtractedImageBuffer,
} from '../../server/geminiPdfParser';
import {
  buildMultiPageTestPdfBytes,
  classifyPdfPageContent,
  createInitialPipelineState,
  detectStagedProductDuplicates,
  parseFlexiblePageSelection,
} from '../utils/pdfProcessingEngine';
import {
  buildUploadedPdfCatalogueDoc,
  computeAiUploaderWorkflowStatus,
  deriveCatalogueFromPdfFilename,
  resolveAutoUploadExtractionPlan,
} from '../utils/aiPdfUploaderFlow';
import {
  fromPrivateDraftImageRef,
  isConfidentialStoragePath,
  isPrivateDraftImageRef,
  toPrivateDraftImageRef,
} from '../firebase/storagePathPolicy';
import {
  sanitizeCropCoordinates,
  sanitizeMediaGallery,
  sanitizeSafeUrl,
} from '../firebase/errorHandler';
import { buildFirestoreProductPayload } from '../firebase/firestoreService';
import { buildFirestoreProductDraftPayload } from '../firebase/catalogueImportService';
import { buildDraftRecordFromGeminiExtraction } from './geminiPdfClient';
import {
  mapGeminiItemToProductInput,
  validateMappedProductForFirestore,
} from './pdfCatalogueMapper';
import { Product } from '../types';

/** Exact Staff draft update allowlist mirrored from firestore.rules canRoleUpdateProductDraft() */
const STAFF_ALLOWED_DRAFT_UPDATE_KEYS = new Set([
  'code', 'supplierSku', 'name', 'nameHi', 'categoryId', 'subcategory',
  'brand', 'collection', 'material', 'color', 'design', 'texture', 'style',
  'dimensions', 'coverageSqFt', 'unit', 'sellingPrice',
  'mrp', 'availability', 'mainImage', 'mediaGallery', 'imageFingerprint',
  'description', 'rooms', 'styleTags', 'attributes', 'validationFlags',
  'status', 'rightsConfirmed', 'cropCoordinates', 'sourcePageNumber', 'updatedAt',
]);

const IMMUTABLE_DRAFT_CREATE_KEYS = new Set([
  'id',
  'importJobId',
  'sourceType',
  'sourceCatalogueId',
  'sourceCatalogueName',
  'createdAt',
]);

describe('Isolated PDF Import Pipeline — End-to-End Fixture Verification (No Live Firebase Writes)', () => {
  it('Stage 1: generates valid multi-page PDF fixture (>30 pages), plans extraction, and classifies scanned vs text pages', () => {
    const pdfBytes = buildMultiPageTestPdfBytes(36, {
      scannedPageNumbers: [2, 18, 35],
      codePrefix: 'FL',
      title: 'FERROLI BOTANICAL 2026',
    });

    const header = new TextDecoder().decode(pdfBytes.slice(0, 8));
    const tail = new TextDecoder().decode(pdfBytes.slice(-16));
    assert.equal(header, '%PDF-1.4');
    assert.ok(tail.includes('%%EOF'));

    // Pages beyond 30 must be selectable without any 30-page ceiling
    const selection = parseFlexiblePageSelection('1, 18, 31-36', 36);
    assert.deepEqual(selection.pages, [1, 18, 31, 32, 33, 34, 35, 36]);
    assert.equal(selection.invalidTokens.length, 0);

    // Scanned vs selectable text classification
    const scanned = classifyPdfPageContent('', 0);
    assert.equal(scanned.kind, 'scanned-image');
    assert.equal(scanned.requiresVision, true);

    const textPage = classifyPdfPageContent(
      'FL-0001 | Warm Linen Weave Wallpaper | 21 in x 33 ft | Non-Woven Vinyl',
      4
    );
    assert.equal(textPage.kind, 'selectable-text');
    assert.equal(textPage.requiresVision, false);

    // Filename derivation + catalogue record construction
    const derived = deriveCatalogueFromPdfFilename(
      'FERROLI-Vertical-Green-Walls-2026.pdf',
      'artificial-plants-green-walls'
    );
    assert.ok(derived.title.length >= 4);
    const catDoc = buildUploadedPdfCatalogueDoc({
      fileName: 'FERROLI-Vertical-Green-Walls-2026.pdf',
      categoryId: 'artificial-plants-green-walls',
      pageCount: 36,
      storagePath: 'private-catalogues/cat-ferroli/1700000-ferroli.pdf',
      rightsConfirmed: true,
    });
    assert.equal(catDoc.isPublicPdf, false);
    assert.equal(catDoc.pageCount, 36);
    assert.equal(catDoc.sourcePdfStoragePath, 'private-catalogues/cat-ferroli/1700000-ferroli.pdf');

    const autoPlan = resolveAutoUploadExtractionPlan({
      totalPages: 36,
      autoExtractEnabled: true,
      autoPublishRequested: true,
      rightsConfirmed: true,
      maxAutoPages: 12,
    });
    assert.equal(autoPlan.shouldAutoExtract, true);
    assert.equal(autoPlan.pages.length, 12);
    assert.equal(autoPlan.shouldAutoPublish, true);
  });

  it('Stage 2: sanitizes Gemini extraction JSON, validates bounding boxes, and verifies image magic bytes', () => {
    const rawGeminiItem = {
      code: 'gw-901\n',
      supplierSku: 'SUP-GW-901',
      name: 'Emerald Fern\nVertical Garden Tile',
      nameHi: 'एमरल्ड फर्न वर्टिकल गार्डन',
      categoryId: 'green-walls',
      subcategory: 'Outdoor Foliage',
      brand: 'FERROLI',
      collection: 'Botanical 2026',
      material: 'UV-Stabilized PE Foliage',
      color: 'Deep Emerald',
      colorHex: '#2f6b48',
      design: 'Layered Fern',
      texture: '3D Matte Foliage',
      style: 'Biophilic',
      dimensions: '50cm x 50cm (2.78 sq.ft)',
      coverageSqFt: 2.78,
      unit: 'per piece',
      sellingPrice: 1450,
      mrp: 1790,
      description: 'UV-resistant vertical garden foliage panel for balconies and lobbies.',
      rooms: ['Balcony', 'Living Room'],
      styleTags: ['Biophilic', 'Outdoor'],
      swatchBox: [120, 80, 680, 520],
      roomPreviewBox: { ymin: 100, xmin: 540, ymax: 700, xmax: 950 },
      confidence: 0.93,
    };

    const sanitized = sanitizeExtractedProduct(
      rawGeminiItem,
      {
        catalogueTitle: 'FERROLI Botanical 2026',
        defaultBrand: 'FERROLI',
        defaultCategoryId: 'green-walls',
      },
      15,
      0
    );

    assert.equal(sanitized.code, 'GW-901');
    assert.equal(sanitized.sellingPrice, 1450);
    assert.equal(sanitized.mrp, 1790);
    assert.ok(sanitized.swatchBox);
    assert.ok(sanitized.roomPreviewBox);

    const swatchPixels = projectNormalizedBoxToPixels(sanitized.swatchBox!, 1200, 1600);
    assert.equal(swatchPixels.x, 96);
    assert.equal(swatchPixels.y, 192);
    assert.equal(swatchPixels.width, 528);
    assert.equal(swatchPixels.height, 896);

    // Reject inverted / too-small bounding box
    assert.equal(normalizeGeminiBoundingBox([400, 400, 405, 600]), null);

    // Validate real JPEG / PNG / WebP magic headers and reject spoofed SVG/HTML payloads
    const jpegBuf = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), Buffer.alloc(64, 0x22)]);
    const pngBuf = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(64, 0x33),
    ]);
    const webpBuf = Buffer.concat([
      Buffer.from('RIFF'),
      Buffer.from([0x30, 0x00, 0x00, 0x00]),
      Buffer.from('WEBP'),
      Buffer.alloc(48, 0x44),
    ]);
    const spoofedBuf = Buffer.concat([Buffer.from('<svg onload=alert(1)>'), Buffer.alloc(48)]);

    assert.equal(validateExtractedImageBuffer(jpegBuf, 'image/jpeg').valid, true);
    assert.equal(validateExtractedImageBuffer(pngBuf, 'image/png').valid, true);
    assert.equal(validateExtractedImageBuffer(webpBuf, 'image/webp').valid, true);
    assert.equal(validateExtractedImageBuffer(spoofedBuf, 'image/jpeg').valid, false);
  });

  it('Stage 3: keeps private draft media refs confidential and compliant with firestore.rules URL allowlists', () => {
    const privatePath = 'private-drafts/ferroli-gw-901/original/1700000.webp';
    const privateThumbPath = 'private-drafts/ferroli-gw-901/thumbnails/thumb-1700000.webp';

    assert.equal(isConfidentialStoragePath(privatePath), true);
    assert.equal(isConfidentialStoragePath('products/prod-gw-901/original/1700000.webp'), false);

    const mainRef = toPrivateDraftImageRef(privatePath);
    const thumbRef = toPrivateDraftImageRef(privateThumbPath);
    assert.equal(mainRef, `/${privatePath}`);
    assert.equal(isPrivateDraftImageRef(mainRef), true);
    assert.equal(fromPrivateDraftImageRef(mainRef), privatePath);

    // Must survive sanitizeSafeUrl unchanged (starts with single '/', zero whitespace/newlines)
    assert.equal(sanitizeSafeUrl(mainRef, 600), mainRef);
    assert.equal(sanitizeSafeUrl(thumbRef, 600), thumbRef);

    // Unsafe URLs and newline-smuggled URLs must be rejected
    assert.equal(sanitizeSafeUrl('https://storage.googleapis.com/a.webp\nhttp://evil.test/x.jpg'), '');
    assert.equal(sanitizeSafeUrl('https://storage.googleapis.com/a.webp\rhttps://b.com/x.jpg'), '');
    assert.equal(sanitizeSafeUrl('data:image/jpeg;base64,AAAA'), '');
    assert.equal(sanitizeSafeUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeSafeUrl('//evil.test/hijack.webp'), '');
  });

  it('Stage 4: builds firestore.rules-compliant draft payloads for both Super Admin and Staff (create & update)', () => {
    const extracted = sanitizeExtractedProduct(
      {
        code: 'GW-901',
        supplierSku: 'SUP-GW-901',
        name: 'Emerald Fern\nVertical Garden Tile',
        nameHi: 'एमरल्ड फर्न',
        categoryId: 'green-walls',
        brand: 'FERROLI',
        collection: 'Botanical 2026',
        material: 'UV-Stabilized PE',
        color: 'Deep Emerald',
        colorHex: '#2F6B48',
        design: 'Layered Fern',
        texture: '3D Matte',
        style: 'Biophilic',
        dimensions: '50cm x 50cm',
        coverageSqFt: 2.78,
        unit: 'per piece',
        sellingPrice: 1450,
        mrp: 1790,
        rooms: ['Balcony', 'Living Room'],
        styleTags: ['Biophilic'],
        confidence: 0.94,
      },
      { catalogueTitle: 'FERROLI Botanical 2026', defaultCategoryId: 'green-walls' },
      15,
      0
    );

    const draftRecord = buildDraftRecordFromGeminiExtraction({
      item: extracted,
      pageNumber: 15,
      catalogueId: 'catdoc-ferroli-botanical',
      catalogueName: 'FERROLI Botanical 2026',
      importJobId: 'job-pdf-1700000',
      mainImageUrl: '/private-drafts/ferroli-gw-901/original/1700000.webp',
      thumbnailUrl: '/private-drafts/ferroli-gw-901/thumbnails/thumb-1700000.webp',
      roomPreviewUrl: '/private-drafts/ferroli-gw-901-room/original/1700001.webp',
      fallbackSellingPrice: null,
      pixelCropRect: { x: 96, y: 192, width: 528, height: 896 },
      rightsConfirmed: true,
    });

    // Category alias must be normalized to canonical store category ID
    assert.equal(draftRecord.categoryId, 'artificial-plants-green-walls');
    assert.equal(draftRecord.mainImage, '/private-drafts/ferroli-gw-901/original/1700000.webp');
    assert.equal(
      draftRecord.mediaGallery?.thumbnail,
      '/private-drafts/ferroli-gw-901/thumbnails/thumb-1700000.webp'
    );
    assert.equal(
      draftRecord.mediaGallery?.lifestyle,
      '/private-drafts/ferroli-gw-901-room/original/1700001.webp'
    );

    // 4a. Super Admin CREATE payload
    const adminCreate = buildFirestoreProductDraftPayload(
      {
        ...draftRecord,
        purchasePrice: 820,
        attributes: {
          finishType: 'UV Matte',
          supplierCost: 820, // Confidential attribute MUST be stripped!
          margin: 43, // Confidential attribute MUST be stripped!
        },
      },
      { draftId: 'draft-gw-901', isCreate: true, actorRole: 'super_admin' }
    );
    assert.equal(adminCreate.id, 'draft-gw-901');
    assert.equal(adminCreate.sourceType, 'pdf');
    assert.equal(adminCreate.purchasePrice, 820);
    assert.equal(adminCreate.name, 'Emerald Fern Vertical Garden Tile'); // newline collapsed
    assert.ok(adminCreate.mediaGallery && typeof adminCreate.mediaGallery === 'object');
    assert.deepEqual(adminCreate.attributes, { finishType: 'UV Matte' });
    assert.ok('createdAt' in adminCreate);

    // 4b. Super Admin UPDATE payload must omit every immutable creation key
    const adminUpdate = buildFirestoreProductDraftPayload(draftRecord, {
      draftId: 'draft-gw-901',
      isCreate: false,
      actorRole: 'super_admin',
    });
    for (const immutableKey of IMMUTABLE_DRAFT_CREATE_KEYS) {
      assert.equal(
        immutableKey in adminUpdate,
        false,
        `Super Admin update payload must NOT include immutable key "${immutableKey}"`
      );
    }

    // 4c. Staff CREATE payload must NEVER include purchasePrice (not even null)
    const staffCreate = buildFirestoreProductDraftPayload(draftRecord, {
      draftId: 'draft-gw-901-staff',
      isCreate: true,
      actorRole: 'staff',
    });
    assert.equal('purchasePrice' in staffCreate, false);
    assert.equal(staffCreate.categoryId, 'artificial-plants-green-walls');
    assert.ok(staffCreate.mediaGallery);

    // 4d. Staff UPDATE payload must ONLY contain keys in firestore.rules Staff allowlist
    const staffUpdate = buildFirestoreProductDraftPayload(
      { ...draftRecord, purchasePrice: 999 },
      { draftId: 'draft-gw-901-staff', isCreate: false, actorRole: 'staff' }
    );
    assert.equal('purchasePrice' in staffUpdate, false);
    for (const key of Object.keys(staffUpdate)) {
      assert.ok(
        STAFF_ALLOWED_DRAFT_UPDATE_KEYS.has(key),
        `Staff draft update key "${key}" is NOT permitted by firestore.rules canRoleUpdateProductDraft()`
      );
    }

    // 4e. Malicious mediaGallery / cropCoordinates sanitization
    const cleanGallery = sanitizeMediaGallery({
      original: true, // bool-for-URL attack
      textureApprovedForVisualizer: 'https://storage.googleapis.com/a.webp', // URL-for-bool attack
      evilKey: 'https://storage.googleapis.com/b.webp',
      thumbnail: 'https://storage.googleapis.com/walldecor99/thumb.webp',
    });
    assert.deepEqual(cleanGallery, {
      thumbnail: 'https://storage.googleapis.com/walldecor99/thumb.webp',
    });
    assert.equal(sanitizeCropCoordinates({ x: 10, y: 20, width: 0, height: 100 }), undefined);
    assert.deepEqual(sanitizeCropCoordinates({ x: 10, y: 20, width: 300, height: 400 }), {
      x: 10,
      y: 20,
      width: 300,
      height: 400,
    });
  });

  it('Stage 5: maps approved PDF designs to public Firestore products (new + idempotent update) with strict schema compliance', () => {
    const extracted = sanitizeExtractedProduct(
      {
        code: 'WD-7701',
        supplierSku: 'SUP-7701',
        name: 'Champagne Silk\nBotanical Wallpaper',
        nameHi: 'शैम्पेन सिल्क वॉलपेपर',
        categoryId: 'wallpaper',
        brand: 'FERROLI',
        collection: 'Autumn 2026',
        material: 'Non-Woven Vinyl',
        color: 'Champagne Gold',
        colorHex: '#D8C39E',
        design: 'Botanical Leaf',
        texture: 'Embossed Linen',
        style: 'Luxury Modern',
        dimensions: '0.53m x 10.05m (57 sq.ft)',
        coverageSqFt: 57,
        unit: 'per roll',
        sellingPrice: 3450,
        mrp: 4200,
        description: 'Embossed champagne silk wallpaper with botanical sheen.',
        rooms: ['Living Room', 'Master Bedroom'],
        styleTags: ['Luxury', 'Botanical'],
        confidence: 0.96,
      },
      { catalogueTitle: 'FERROLI Autumn 2026', defaultCategoryId: 'wallpaper' },
      4,
      0
    );

    const mappedCreate = mapGeminiItemToProductInput({
      item: extracted,
      pageNumber: 4,
      catalogueId: 'catdoc-ferroli-autumn-2026',
      catalogueName: 'FERROLI Autumn 2026',
      fallbackSellingPrice: null,
      mainImageUrl: 'https://firebasestorage.googleapis.com/v0/b/elevated-passkey-5gtt6.firebasestorage.app/o/products%2Fwd-7701%2Foriginal%2F1.webp?alt=media',
      thumbnailUrl: 'https://firebasestorage.googleapis.com/v0/b/elevated-passkey-5gtt6.firebasestorage.app/o/products%2Fwd-7701%2Fthumbnails%2F1.webp?alt=media',
      roomPreviewUrl: 'https://firebasestorage.googleapis.com/v0/b/elevated-passkey-5gtt6.firebasestorage.app/o/products%2Fwd-7701%2Flifestyle%2F1.webp?alt=media',
      pixelCropRect: { x: 40, y: 80, width: 420, height: 610 },
      existingProducts: [],
      rightsConfirmed: true,
    });

    assert.equal(mappedCreate.isUpdate, false);
    const createCheck = validateMappedProductForFirestore(mappedCreate.product, true);
    assert.equal(createCheck.valid, true, `Create validation errors: ${createCheck.errors.join('; ')}`);
    assert.equal(createCheck.payload.name, 'Champagne Silk Botanical Wallpaper');
    assert.equal('purchasePrice' in createCheck.payload, false);
    assert.equal('supplierCost' in createCheck.payload, false);

    // Ensure buildFirestoreProductPayload strips invalid color entries and unsafe mediaGallery keys
    const hardenedPayload = buildFirestoreProductPayload(
      {
        ...mappedCreate.product,
        colors: [
          {
            name: 'Champagne\nGold',
            hex: '#D8C39E',
            image: 'https://storage.googleapis.com/walldecor99/swatch.webp',
          },
          {
            name: 'Unsafe Swatch',
            hex: 'not-a-hex',
            image: 'javascript:alert(1)',
          },
        ],
        attributes: {
          finishType: 'Embossed Linen',
          washable: true,
          purchasePrice: 1200, // confidential — must be stripped
        } as Record<string, string | number | boolean>,
      },
      true
    );

    const colors = hardenedPayload.colors as Array<{ name: string; hex: string; image?: string }>;
    assert.equal(colors.length, 2);
    assert.equal(colors[0].name, 'Champagne Gold');
    assert.equal(colors[0].image, 'https://storage.googleapis.com/walldecor99/swatch.webp');
    assert.equal(colors[1].hex, '#E8E2D8');
    assert.equal(colors[1].image, undefined);
    assert.deepEqual(hardenedPayload.attributes, {
      finishType: 'Embossed Linen',
      washable: true,
    });

    // Duplicate detection & idempotent update on re-import
    const existingProduct: Product = {
      ...mappedCreate.product,
      createdAt: '2026-12-01',
    };
    const dupes = detectStagedProductDuplicates(
      [{ localId: 'row-1', code: 'WD-7701', supplierSku: 'SUP-7701', name: 'Champagne Silk Botanical Wallpaper' }],
      [existingProduct]
    );
    assert.equal(dupes['row-1'].isDuplicate, true);
    assert.equal(dupes['row-1'].matchedExistingProductId, existingProduct.id);

    const mappedUpdate = mapGeminiItemToProductInput({
      item: { ...extracted, sellingPrice: 3600 },
      pageNumber: 4,
      catalogueId: 'catdoc-ferroli-autumn-2026',
      catalogueName: 'FERROLI Autumn 2026',
      fallbackSellingPrice: null,
      existingProducts: [existingProduct],
      rightsConfirmed: true,
    });
    assert.equal(mappedUpdate.isUpdate, true);
    assert.equal(mappedUpdate.product.id, existingProduct.id);
    const updateCheck = validateMappedProductForFirestore(mappedUpdate.product, false);
    assert.equal(updateCheck.valid, true, `Update validation errors: ${updateCheck.errors.join('; ')}`);
    assert.equal('createdAt' in updateCheck.payload, false);
  });

  it('Stage 6: reports accurate end-to-end AI uploader workflow status transitions', () => {
    const stages = createInitialPipelineState();
    stages['pdf-loading'] = { key: 'pdf-loading', label: 'PDF Loading', status: 'done', detail: '36 pages loaded' };
    stages['gemini-extraction'] = {
      key: 'gemini-extraction',
      label: 'Gemini AI Extraction',
      status: 'done',
      detail: '12 designs extracted',
    };
    stages['firestore-draft-creation'] = {
      key: 'firestore-draft-creation',
      label: 'Firestore Draft Creation',
      status: 'done',
      detail: '12 published',
    };

    const doneStatus = computeAiUploaderWorkflowStatus({
      pdfStorageStatus: 'uploaded-cloud',
      pdfStoragePath: 'private-catalogues/cat-ferroli/catalogue.pdf',
      pdfUploadPercent: 100,
      catalogueLinkedInFirestore: true,
      pipelineStages: stages,
      publishedProductCount: 12,
      savedDraftCount: 12,
    });

    assert.equal(doneStatus.length, 3);
    assert.equal(doneStatus[0].status, 'done');
    assert.equal(doneStatus[1].status, 'done');
    assert.equal(doneStatus[2].status, 'done');

    const draftOnlyStatus = computeAiUploaderWorkflowStatus({
      pdfStorageStatus: 'uploaded-cloud',
      pdfStoragePath: 'private-catalogues/cat-ferroli/catalogue.pdf',
      pdfUploadPercent: 100,
      catalogueLinkedInFirestore: true,
      pipelineStages: stages,
      publishedProductCount: 0,
      savedDraftCount: 12,
    });
    assert.equal(draftOnlyStatus[2].status, 'warning');
  });
});
