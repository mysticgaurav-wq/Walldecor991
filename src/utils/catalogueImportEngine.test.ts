import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORY_ATTRIBUTE_TEMPLATES,
  CATEGORY_SKU_PREFIXES,
  EXCEL_IMPORT_COLUMNS,
  autoMapImportColumns,
  buildCsvErrorReport,
  buildSampleSupplierPdfBytes,
  calculateDiscountedPrice,
  calculateGrossMarginPercent,
  calculateLandedCost,
  calculatePriceWithGrossMargin,
  calculatePriceWithMarkup,
  computeCatalogueStatsSummary,
  detectDuplicateProducts,
  detectProductCandidatesFromPdfText,
  extractHighestSequenceForPrefix,
  formatSkuCode,
  getPublishedProductsForCatalogue,
  getSkuPrefixForCategory,
  inferMetadataFromZipPath,
  previewBulkPriceChanges,
  roundSellingPrice,
  validateImportRow,
  validateZipEntryPath,
} from './catalogueImportEngine';
import { Category, Product, ProductDraftRecord, ProductPrivateDetail } from '../types';

const SAMPLE_CATEGORIES: Category[] = [
  { id: 'wallpaper', slug: 'wallpaper', name: 'Wallpaper', nameHi: 'वॉलपेपर', shortDesc: '', iconImage: '', sortOrder: 1 },
  { id: 'fluted-panels', slug: 'fluted-panels', name: 'Fluted Panels', nameHi: '', shortDesc: '', iconImage: '', sortOrder: 2 },
  { id: 'uv-marble-sheets', slug: 'uv-marble-sheets', name: 'UV Marble Sheets', nameHi: '', shortDesc: '', iconImage: '', sortOrder: 3 },
];

describe('WALLDECOR99 Catalogue Management & Bulk Import Engine', () => {
  it('maps all 12 official category SKU prefixes and formats 6-digit zero-padded SKUs', () => {
    assert.equal(CATEGORY_SKU_PREFIXES['wallpaper'], 'WP');
    assert.equal(CATEGORY_SKU_PREFIXES['customized-wallpaper'], 'CWP');
    assert.equal(CATEGORY_SKU_PREFIXES['wall-panels'], 'WPN');
    assert.equal(CATEGORY_SKU_PREFIXES['fluted-panels'], 'FLP');
    assert.equal(CATEGORY_SKU_PREFIXES['flooring'], 'FLR');
    assert.equal(CATEGORY_SKU_PREFIXES['blinds'], 'BLD');
    assert.equal(CATEGORY_SKU_PREFIXES['glass-film'], 'GLF');
    assert.equal(CATEGORY_SKU_PREFIXES['uv-marble-sheets'], 'UVS');
    assert.equal(CATEGORY_SKU_PREFIXES['artificial-grass'], 'AGR');
    assert.equal(CATEGORY_SKU_PREFIXES['green-walls'], 'GRW');
    assert.equal(CATEGORY_SKU_PREFIXES['artificial-plants'], 'APL');
    assert.equal(CATEGORY_SKU_PREFIXES['ceiling'], 'CLG');

    assert.equal(formatSkuCode(getSkuPrefixForCategory('wallpaper'), 1), 'WP-000001');
    assert.equal(formatSkuCode(getSkuPrefixForCategory('fluted-panels'), 42), 'FLP-000042');
    assert.equal(extractHighestSequenceForPrefix(['WP-000004', 'WP-000019', 'FLP-000100'], 'WP'), 19);
  });

  it('computes exact Landed Cost, Markup, Gross Margin, Discount, and Rounding intervals', () => {
    const landed = calculateLandedCost({
      purchasePrice: 1200,
      freightCost: 150,
      handlingCost: 50,
      additionalCost: 100,
    });
    assert.equal(landed, 1500);
    assert.equal(calculatePriceWithMarkup(1500, 40), 2100);
    assert.equal(calculatePriceWithGrossMargin(1500, 40), 2500);
    assert.equal(calculateGrossMarginPercent(1500, 2500), 40);
    assert.equal(calculateDiscountedPrice(2500, 10), 2250);

    assert.equal(roundSellingPrice(2447, 10), 2450);
    assert.equal(roundSellingPrice(2447, 50), 2450);
    assert.equal(roundSellingPrice(2447, 100), 2400);
    assert.equal(roundSellingPrice(2447, 99), 2399);

    assert.throws(() => calculatePriceWithGrossMargin(1500, 100));
    assert.throws(() => calculatePriceWithGrossMargin(1500, -5));
    assert.throws(() => calculatePriceWithMarkup(1500, -10));
  });

  it('previews bulk price updates safely and rejects invalid margins or missing landed costs without corrupting prices', () => {
    const products: Product[] = [
      {
        id: 'p1',
        code: 'WP-000001',
        name: 'Ivory Silk Linen',
        nameHi: 'आइवरी',
        categoryId: 'wallpaper',
        subcategory: 'Textured',
        brand: 'Atelier Lumiere',
        collection: 'Royal 2026',
        material: 'Non-Woven',
        design: 'Linen',
        price: 2000,
        mrp: 2400,
        unit: 'per roll',
        coverageSqFt: 57,
        dimensions: '21 in x 33 ft',
        finish: 'Matte',
        colors: [],
        availability: 'In Stock',
        featured: false,
        description: '',
        installationInfo: '',
        images: [],
        createdAt: '2026-01-01',
      },
      {
        id: 'p2',
        code: 'WP-000002',
        name: 'No Cost Record Item',
        nameHi: 'आइटम',
        categoryId: 'wallpaper',
        subcategory: 'Textured',
        brand: 'Atelier Lumiere',
        collection: 'Royal 2026',
        material: 'Non-Woven',
        design: 'Plain',
        price: 1800,
        mrp: 2100,
        unit: 'per roll',
        coverageSqFt: 57,
        dimensions: '21 in x 33 ft',
        finish: 'Matte',
        colors: [],
        availability: 'In Stock',
        featured: false,
        description: '',
        installationInfo: '',
        images: [],
        createdAt: '2026-01-01',
      },
    ];
    const privMap: Record<string, ProductPrivateDetail> = {
      p1: { productId: 'p1', supplierName: 'Private Mill', purchasePrice: 1200, landedCost: 1500 },
    };

    const invalidRes = previewBulkPriceChanges(products, privMap, {
      ruleType: 'target_gross_margin',
      value: 100,
      rounding: 1,
      scopeType: 'all',
    });
    assert.ok(invalidRes.validationError);

    const marginRes = previewBulkPriceChanges(products, privMap, {
      ruleType: 'target_gross_margin',
      value: 40,
      rounding: 50,
      scopeType: 'category',
      scopeValue: 'wallpaper',
    });
    assert.equal(marginRes.items.length, 2);
    assert.equal(marginRes.items[0].newPrice, 2500);
    assert.equal(marginRes.items[1].newPrice, 1800); // Unchanged when landed cost missing
    assert.match(marginRes.items[1].warning || '', /Missing landed cost/);
  });

  it('auto-maps all 25 Excel/CSV columns, flags missing prices without inventing values, and blocks Base64 URLs', () => {
    assert.equal(EXCEL_IMPORT_COLUMNS.length, 25);
    const map = autoMapImportColumns([...EXCEL_IMPORT_COLUMNS]);
    assert.equal(map['SKU'], 'SKU');
    assert.equal(map['Supplier Code'], 'Supplier Code');
    assert.equal(map['Texture Image URL'], 'Texture Image URL');

    const row = validateImportRow(
      2,
      {
        SKU: 'WP-000099',
        'Supplier Code': 'SUP-88',
        'Product Name': 'Ivory Damask Roll',
        Category: 'Wallpaper',
        'Selling Price': '',
        'Main Image URL': 'data:image/png;base64,AAAA',
      },
      map,
      new Set(['wp-000099']),
      SAMPLE_CATEGORIES
    );

    assert.equal(row.valid, false);
    assert.equal(row.draft.sellingPrice, null); // Never invented
    assert.equal(row.isDuplicateSku, true);
    assert.ok(row.errors.some((e) => e.includes('Base64')));
    assert.ok(row.warnings.some((w) => w.includes('Missing Selling Price')));

    const csvReport = buildCsvErrorReport([{ rowNumber: 2, sku: 'WP-000099', errors: row.errors, rawRow: row.rawRow }]);
    assert.match(csvReport, /Row Number,SKU,Error Details,Raw Product Name/);
    assert.match(csvReport, /WP-000099/);
  });

  it('blocks zip-slip paths, nested zips, executables, and infers Category/Brand/Collection/SKU from folder layout', () => {
    assert.equal(validateZipEntryPath('../../etc/passwd', 100).safe, false);
    assert.equal(validateZipEntryPath('/abs/path/photo.jpg', 100).safe, false);
    assert.equal(validateZipEntryPath('folder/nested.zip', 100).safe, false);
    assert.equal(validateZipEntryPath('folder/script.html', 100).safe, false);
    assert.equal(validateZipEntryPath('__MACOSX/._photo.jpg', 100).safe, false);
    assert.equal(validateZipEntryPath('Wallpaper/Brand-A/Luxury-Collection/WD-1001.jpg', 200_000).safe, true);

    const inferred = inferMetadataFromZipPath('Wallpaper/Brand-A/Luxury-Collection/WD-1001.jpg', SAMPLE_CATEGORIES);
    assert.equal(inferred.categoryId, 'wallpaper');
    assert.equal(inferred.brand, 'Brand A');
    assert.equal(inferred.collection, 'Luxury Collection');
    assert.equal(inferred.detectedSku, 'WD-1001');
  });

  it('detects product codes from PDF text, detects duplicates, provides all 7 category attribute schemas, and generates a valid sample PDF', () => {
    const candidates = detectProductCandidatesFromPdfText(
      'ATELIER LUMIERE 2026 Lookbook | CODE: LUM-1041 Ivory Linen Weave | CODE: FLP-2201 Smoked Walnut Louver'
    );
    assert.ok(candidates.some((c) => c.code === 'LUM-1041'));
    assert.ok(candidates.some((c) => c.code === 'FLP-2201'));
    assert.ok(!candidates.some((c) => c.code === '2026'));

    const draft: ProductDraftRecord = {
      id: 'd1',
      sourceType: 'pdf',
      code: 'WP-000001',
      name: 'Duplicate Draft',
      categoryId: 'wallpaper',
      unit: 'per roll',
      availability: 'In Stock',
      validationFlags: [],
      status: 'draft',
      createdAt: '2026-01-01',
    };
    const dupes = detectDuplicateProducts(
      [
        {
          id: 'p1',
          code: 'WP-000001',
          name: 'Published Original',
          nameHi: '',
          categoryId: 'wallpaper',
          subcategory: '',
          brand: '',
          collection: '',
          material: 'Vinyl',
          design: '',
          price: 2100,
          unit: 'per roll',
          coverageSqFt: 57,
          dimensions: '',
          finish: '',
          colors: [],
          availability: 'In Stock',
          featured: false,
          description: '',
          installationInfo: '',
          images: [],
          createdAt: '2026-01-01',
        },
      ],
      [draft]
    );
    assert.equal(dupes.length, 1);
    assert.equal(dupes[0].reason, 'duplicate_sku');

    for (const cat of ['wallpaper', 'wall-panels', 'flooring', 'blinds', 'uv-marble-sheets', 'glass-film', 'artificial-grass']) {
      assert.ok(CATEGORY_ATTRIBUTE_TEMPLATES[cat]?.length >= 4, `Missing attribute template for ${cat}`);
    }

    const pdfBytes = buildSampleSupplierPdfBytes();
    const header = new TextDecoder().decode(pdfBytes.slice(0, 8));
    assert.equal(header, '%PDF-1.4');
    assert.ok(pdfBytes.length > 1000);
  });

  it('matches published products to catalogues (explicit link first, category/brand fallback) and computes dashboard stats', () => {
    const prodA: Product = {
      id: 'p-1',
      code: 'WP-000001',
      name: 'Silk Botanical',
      nameHi: '',
      categoryId: 'wallpaper',
      subcategory: '',
      brand: 'Atelier Milano',
      collection: 'Heritage Botanicals 2026',
      material: 'Vinyl',
      design: '',
      price: 3850,
      unit: 'per roll',
      coverageSqFt: 57,
      dimensions: '',
      finish: '',
      colors: [],
      availability: 'In Stock',
      featured: false,
      published: true,
      archived: false,
      description: '',
      installationInfo: '',
      images: [],
      createdAt: '2026-01-01',
    };
    const prodB: Product = { ...prodA, id: 'p-2', code: 'WP-000002', published: false };
    const prodC: Product = {
      ...prodA,
      id: 'p-3',
      code: 'FLP-000001',
      categoryId: 'wall-panels',
      brand: 'Nordik Timber',
      sourceCatalogueId: 'cat-explicit',
    };

    const fallbackCat = {
      id: 'cat-wp',
      title: 'Atelier Milano — Silk 2026',
      categoryId: 'wallpaper',
      collectionName: 'Ivory Heritage 2026',
      published: true,
    };
    const explicitCat = {
      id: 'cat-explicit',
      title: 'Nordik Timber Flutes',
      categoryId: 'wall-panels',
      published: false,
    };

    assert.equal(getPublishedProductsForCatalogue(fallbackCat, [prodA, prodB, prodC]).length, 1);
    assert.equal(getPublishedProductsForCatalogue(explicitCat, [prodA, prodB, prodC]).length, 1);

    const summary = computeCatalogueStatsSummary({
      catalogues: [fallbackCat, explicitCat],
      products: [prodA, prodB, prodC],
      drafts: [
        {
          id: 'd1',
          sourceType: 'excel',
          code: 'WP-000009',
          name: 'Pending Draft',
          categoryId: 'wallpaper',
          unit: 'per roll',
          availability: 'In Stock',
          validationFlags: [],
          status: 'draft',
          createdAt: '2026-01-01',
        },
      ],
      brandsCount: 4,
      suppliersCount: 2,
      importJobs: [
        {
          id: 'job-1',
          jobType: 'excel',
          fileName: 'batch.xlsx',
          status: 'processing',
          totalItems: 10,
          processedItems: 5,
          createdCount: 5,
          updatedCount: 0,
          failedCount: 0,
          skippedCount: 0,
          checkpointIndex: 5,
          createdProductIds: [],
          actorUid: 'u1',
          actorEmail: 'admin@walldecor99.com',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    });

    assert.equal(summary.totalCatalogues, 2);
    assert.equal(summary.publishedCatalogues, 1);
    assert.equal(summary.totalProducts, 3);
    assert.equal(summary.publishedProducts, 2);
    assert.equal(summary.draftProducts, 1);
    assert.equal(summary.pendingImports, 1);
  });
});
