import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsvText,
  buildXlsxBlob,
  parseCsvText,
  parseSpreadsheetFile,
  parseXlsxBuffer,
} from './spreadsheetIO';
import {
  EXCEL_IMPORT_COLUMNS,
  autoMapImportColumns,
  validateImportRow,
} from './catalogueImportEngine';
import { SEED_CATEGORIES } from '../data/seedData';

const SAMPLE_25_COL_ROW: Record<string, string> = {
  SKU: 'WP-000101',
  'Supplier Code': 'MIL-882',
  'Product Name': 'Ivory Silk Botanical Wallpaper',
  Category: 'Wallpaper',
  Subcategory: 'Botanical & Silk',
  Brand: 'Atelier Milano',
  Collection: 'Heritage Botanicals 2026',
  'Catalogue Name': 'Milano Vol. 4',
  Description: 'Matte embossed, non-woven "architectural" wallcovering.',
  Material: 'Non-Woven Vinyl',
  Color: 'Warm Ivory',
  Design: 'Botanical Damask',
  Texture: 'Woven Linen',
  Style: 'Modern Luxury',
  'Room Type': 'Living Room, Bedroom',
  Dimensions: '21 in x 33 ft',
  'Coverage Area': '57',
  'Unit Type': 'per roll',
  'Purchase Price': '1650',
  'Selling Price': '2950',
  MRP: '3450',
  'Stock Status': 'In Stock',
  'Main Image URL': '/images/studio/wallpaper-hero.png',
  'Gallery Image URLs': '',
  'Texture Image URL': '',
};

describe('WALLDECOR99 Safe Spreadsheet IO (Zero-SheetJS Excel & CSV)', () => {
  it('round-trips all 25 columns through .xlsx export and import with full validation fidelity', async () => {
    const blob = await buildXlsxBlob(EXCEL_IMPORT_COLUMNS, [SAMPLE_25_COL_ROW], 'WALLDECOR99_Products');
    assert.ok(blob.size > 500, 'Expected non-empty .xlsx blob');

    const parsed = await parseXlsxBuffer(await blob.arrayBuffer());
    assert.deepEqual(parsed.headers, [...EXCEL_IMPORT_COLUMNS]);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0].SKU, 'WP-000101');
    assert.equal(parsed.rows[0]['Product Name'], 'Ivory Silk Botanical Wallpaper');
    assert.equal(parsed.rows[0]['Selling Price'], '2950');
    assert.equal(parsed.rows[0].Description, 'Matte embossed, non-woven "architectural" wallcovering.');

    const colMap = autoMapImportColumns(parsed.headers);
    const validated = validateImportRow(2, parsed.rows[0], colMap, new Set(), SEED_CATEGORIES);
    assert.equal(validated.valid, true, `Expected valid row, got errors: ${validated.errors.join(', ')}`);
    assert.equal(validated.draft.categoryId, 'wallpaper');
    assert.equal(validated.draft.sellingPrice, 2950);
  });

  it('round-trips all 25 columns through RFC-4180 CSV including UTF-8 BOM, commas, and escaped quotes', () => {
    const csv = '\uFEFF' + buildCsvText(EXCEL_IMPORT_COLUMNS, [SAMPLE_25_COL_ROW]);
    const parsed = parseCsvText(csv);
    assert.deepEqual(parsed.headers, [...EXCEL_IMPORT_COLUMNS]);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0]['Room Type'], 'Living Room, Bedroom');
    assert.equal(parsed.rows[0].Description, 'Matte embossed, non-woven "architectural" wallcovering.');

    const colMap = autoMapImportColumns(parsed.headers);
    const validated = validateImportRow(2, parsed.rows[0], colMap, new Set(), SEED_CATEGORIES);
    assert.equal(validated.valid, true);
  });

  it('neutralizes prototype-pollution headers (__proto__, constructor, prototype) and CSV formula injection', () => {
    const hostileCsv = '__proto__,constructor,prototype,Product Name\r\npolluted,x,y,Safe Name\r\n';
    const parsed = parseCsvText(hostileCsv);
    assert.ok(!parsed.headers.includes('__proto__'));
    assert.ok(!parsed.headers.includes('constructor'));
    assert.ok(!parsed.headers.includes('prototype'));
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.equal(parsed.rows[0]['Product Name'], 'Safe Name');

    const formulaCsv = buildCsvText(['Product Name'], [{ 'Product Name': '=CMD|"/C calc"!A0' }]);
    assert.match(formulaCsv, /'=CMD/);
  });

  it('rejects legacy binary .xls uploads with an actionable security message', async () => {
    await assert.rejects(
      () =>
        parseSpreadsheetFile({
          name: 'legacy-supplier-sheet.xls',
          arrayBuffer: async () => new ArrayBuffer(8),
        }),
      /Legacy binary \.xls format is disabled/
    );
  });
});
