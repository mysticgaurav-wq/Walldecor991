import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  normalizeCategoryId,
  normalizeGeminiBoundingBox,
  normalizeHexColor,
  normalizePriceUnit,
  projectNormalizedBoxToPixels,
  resolveSafeExtractedImagePath,
  sanitizeExtractedProduct,
  validateExtractedImageBuffer,
} from './geminiPdfParser.ts';

test('normalizes valid 0..1000 Gemini bounding boxes and rejects degenerate boxes', () => {
  const fromArray = normalizeGeminiBoundingBox([120.4, 50.2, 640.8, 490.1]);
  assert.deepEqual(fromArray, { ymin: 120, xmin: 50, ymax: 641, xmax: 490 });

  const fromObj = normalizeGeminiBoundingBox({ ymin: -20, xmin: 0, ymax: 1200, xmax: 980 });
  assert.deepEqual(fromObj, { ymin: 0, xmin: 0, ymax: 1000, xmax: 980 });

  // Degenerate / inverted / too-small boxes rejected
  assert.equal(normalizeGeminiBoundingBox([500, 100, 510, 400]), null);
  assert.equal(normalizeGeminiBoundingBox([600, 500, 200, 100]), null);
  assert.equal(normalizeGeminiBoundingBox(null), null);
});

test('projects normalized 0..1000 boxes into clamped canvas pixel coordinates', () => {
  const px = projectNormalizedBoxToPixels(
    { ymin: 100, xmin: 250, ymax: 600, xmax: 750 },
    1000,
    2000
  );
  assert.deepEqual(px, { x: 250, y: 200, width: 500, height: 1000 });
});

test('sanitizes Gemini product metadata cleanly without fabricating prices', () => {
  const sanitized = sanitizeExtractedProduct(
    {
      code: ' htk-3035 ',
      supplierSku: 'HTK-3035',
      name: '  Coral Anthurium Botanical Wallpaper  ',
      nameHi: 'कोरल एंथुरियम बॉटैनिकल वॉलपेपर',
      categoryId: 'Wallpapers & Murals',
      color: 'Coral Peach & Teal',
      colorHex: '#e89b82',
      sellingPrice: null,
      mrp: -50,
      rooms: ['Living Room', 'Bedroom'],
      styleTags: ['Floral', 'Nature Inspired'],
      swatchBox: { ymin: 550, xmin: 120, ymax: 920, xmax: 480 },
      roomPreviewBox: { ymin: 60, xmin: 80, ymax: 500, xmax: 920 },
      confidence: 0.94,
    },
    {
      catalogueTitle: 'FERROLI Collection',
      defaultBrand: 'FERROLI',
      defaultCategoryId: 'wallpaper',
      defaultDimensions: '0.53m × 10.05m (57 sq.ft)',
      defaultUnit: 'per roll',
    },
    1,
    0
  );

  assert.equal(sanitized.code, 'HTK-3035');
  assert.equal(sanitized.categoryId, 'wallpaper');
  assert.equal(sanitized.brand, 'FERROLI');
  assert.equal(sanitized.unit, 'per roll');
  assert.equal(sanitized.colorHex, '#E89B82');
  assert.equal(sanitized.sellingPrice, null);
  assert.equal(sanitized.mrp, null);
  assert.equal(sanitized.coverageSqFt, 57);
  assert.deepEqual(sanitized.swatchBox, { ymin: 550, xmin: 120, ymax: 920, xmax: 480 });
  assert.deepEqual(sanitized.roomPreviewBox, { ymin: 60, xmin: 80, ymax: 500, xmax: 920 });
});

test('normalizes categories, price units, and fallback hex colors accurately', () => {
  assert.equal(normalizeCategoryId('UV Marble Sheet'), 'uv-marble-sheets');
  assert.equal(normalizeCategoryId('WPC Fluted Panels'), 'wall-panels');
  assert.equal(normalizePriceUnit('sheet', 'uv-marble-sheets'), 'per panel');
  assert.equal(normalizePriceUnit('sq ft', 'flooring'), 'per sqft');
  assert.equal(normalizeHexColor('invalid'), '#C5A574');
});

test('validates extracted image magic bytes and blocks path traversal attacks', () => {
  const validJpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 0x11)]);
  const okRes = validateExtractedImageBuffer(validJpeg, 'image/jpeg');
  assert.equal(okRes.valid, true);

  const spoofedPng = Buffer.concat([Buffer.from('<html>not an image</html>'), Buffer.alloc(40)]);
  const badRes = validateExtractedImageBuffer(spoofedPng, 'image/png');
  assert.equal(badRes.valid, false);

  const baseDir = path.resolve('/tmp/walldecor99-extracted-test');
  const safe = resolveSafeExtractedImagePath(baseDir, '../../../etc/passwd', 'jpg');
  assert.ok(safe.fullPath.startsWith(baseDir + path.sep));
  assert.ok(!safe.fileName.includes('..'));
  assert.ok(safe.publicUrl.startsWith('/images/extracted/'));
});
