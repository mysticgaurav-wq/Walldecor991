import {
  AvailabilityStatus,
  BulkPricePreviewItem,
  BulkPriceRule,
  CatalogueDocument,
  Category,
  CategoryAttributeField,
  ImportJobRecord,
  PriceRoundingInterval,
  PriceUnit,
  Product,
  ProductDraftRecord,
  ProductPrivateDetail,
} from '../types';

/**
 * Pure, decoupled business logic for WALLDECOR99 Catalogue Management & Bulk Import.
 * Zero DOM or Firebase SDK imports so every calculation, parser, validator, and security guard
 * is directly unit-testable via `node:test`.
 */

// =============================================================================
// 1. Automatic Transactional SKU Code Conventions
// =============================================================================
export const CATEGORY_SKU_PREFIXES: Record<string, string> = {
  wallpaper: 'WP',
  'customized-wallpaper': 'CWP',
  'wall-panels': 'WPN',
  'fluted-panels': 'FLP',
  flooring: 'FLR',
  blinds: 'BLD',
  'glass-film': 'GLF',
  'uv-marble-sheets': 'UVS',
  'artificial-grass': 'AGR',
  'green-walls': 'GRW',
  'artificial-plants': 'APL',
  ceiling: 'CLG',
};

export function getSkuPrefixForCategory(categoryId: string, customPrefix?: string): string {
  if (customPrefix && /^[A-Za-z0-9]{2,6}$/.test(customPrefix.trim())) {
    return customPrefix.trim().toUpperCase();
  }
  const normalized = categoryId.trim().toLowerCase();
  return CATEGORY_SKU_PREFIXES[normalized] || 'WD';
}

export function formatSkuCode(prefix: string, sequenceNumber: number): string {
  const safePrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'WD';
  const seq = Math.max(1, Math.floor(sequenceNumber));
  return `${safePrefix}-${String(seq).padStart(6, '0')}`;
}

export function extractHighestSequenceForPrefix(existingCodes: string[], prefix: string): number {
  const safePrefix = prefix.trim().toUpperCase();
  const pattern = new RegExp(`^${safePrefix}-(\\d+)$`, 'i');
  let max = 0;
  for (const code of existingCodes) {
    const match = code.trim().match(pattern);
    if (match) {
      const parsed = parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > max) {
        max = parsed;
      }
    }
  }
  return max;
}

// =============================================================================
// 2. Exact Landed Cost, Profit Margin, Markup, Discount & Rounding Engine
// =============================================================================
export interface LandedCostInput {
  purchasePrice: number;
  freightCost?: number;
  handlingCost?: number;
  additionalCost?: number;
}

export function calculateLandedCost(input: LandedCostInput): number {
  const purchase = Math.max(0, Number(input.purchasePrice) || 0);
  const freight = Math.max(0, Number(input.freightCost) || 0);
  const handling = Math.max(0, Number(input.handlingCost) || 0);
  const additional = Math.max(0, Number(input.additionalCost) || 0);
  return Math.round((purchase + freight + handling + additional) * 100) / 100;
}

export function calculatePriceWithMarkup(landedCost: number, markupPercent: number): number {
  if (!Number.isFinite(landedCost) || landedCost < 0) {
    throw new Error('Landed cost must be a non-negative number.');
  }
  if (!Number.isFinite(markupPercent) || markupPercent < 0) {
    throw new Error('Markup percentage cannot be negative.');
  }
  return Math.round(landedCost * (1 + markupPercent / 100) * 100) / 100;
}

export function calculatePriceWithGrossMargin(landedCost: number, grossMarginPercent: number): number {
  if (!Number.isFinite(landedCost) || landedCost < 0) {
    throw new Error('Landed cost must be a non-negative number.');
  }
  if (!Number.isFinite(grossMarginPercent) || grossMarginPercent < 0 || grossMarginPercent >= 100) {
    throw new Error('Target gross margin must be between 0% and 99.9%.');
  }
  const denominator = 1 - grossMarginPercent / 100;
  return Math.round((landedCost / denominator) * 100) / 100;
}

export function calculateDiscountedPrice(sellingPrice: number, discountPercent: number): number {
  if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
    throw new Error('Selling price must be non-negative.');
  }
  if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent >= 100) {
    throw new Error('Discount percentage must be between 0% and 99.9%.');
  }
  return Math.round(sellingPrice * (1 - discountPercent / 100) * 100) / 100;
}

export function calculateGrossMarginPercent(landedCost: number, sellingPrice: number): number {
  if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) return 0;
  return Math.round(((sellingPrice - landedCost) / sellingPrice) * 1000) / 10;
}

export function roundSellingPrice(price: number, interval: PriceRoundingInterval): number {
  const safe = Math.max(1, Number(price) || 0);
  if (interval === 1) return Math.round(safe);
  if (interval === 10) return Math.max(10, Math.round(safe / 10) * 10);
  if (interval === 50) return Math.max(50, Math.round(safe / 50) * 50);
  if (interval === 100) return Math.max(100, Math.round(safe / 100) * 100);
  // Psychological 99 rounding (e.g., 2420 -> 2399 or 2499 depending on proximity)
  const baseHundred = Math.round(safe / 100) * 100;
  return Math.max(99, baseHundred - 1);
}

export function previewBulkPriceChanges(
  products: Product[],
  privateDetailsMap: Record<string, ProductPrivateDetail>,
  rule: BulkPriceRule
): { items: BulkPricePreviewItem[]; validationError?: string } {
  if (!Number.isFinite(rule.value)) {
    return { items: [], validationError: 'Please enter a valid numeric rule value.' };
  }
  if (rule.ruleType === 'target_gross_margin' && (rule.value < 0 || rule.value >= 100)) {
    return { items: [], validationError: 'Target gross margin must be between 0% and 99.9%.' };
  }
  if (rule.ruleType === 'markup_on_landed' && rule.value < 0) {
    return { items: [], validationError: 'Markup percentage cannot be negative.' };
  }
  if (rule.ruleType === 'discount_percent' && (rule.value < 0 || rule.value >= 95)) {
    return { items: [], validationError: 'Discount percentage must be between 0% and 94.9%.' };
  }
  if (rule.ruleType === 'fixed_price' && rule.value <= 0) {
    return { items: [], validationError: 'Fixed selling price must be greater than zero.' };
  }

  const scoped = products.filter((p) => {
    if (p.archived) return false;
    switch (rule.scopeType) {
      case 'category':
        return p.categoryId === rule.scopeValue;
      case 'brand':
        return (p.brand || '').toLowerCase() === (rule.scopeValue || '').toLowerCase();
      case 'catalogue':
        return (p.catalogueName || '').toLowerCase() === (rule.scopeValue || '').toLowerCase();
      case 'collection':
        return (p.collection || '').toLowerCase() === (rule.scopeValue || '').toLowerCase();
      case 'selected':
        return Boolean(rule.selectedProductIds?.includes(p.id));
      case 'all':
      default:
        return true;
    }
  });

  const items: BulkPricePreviewItem[] = scoped.map((p) => {
    const priv = privateDetailsMap[p.id];
    const landedCost = priv?.landedCost ?? (priv?.purchasePrice !== undefined ? priv.purchasePrice : undefined);
    const oldPrice = p.price;
    let computed = oldPrice;
    let warning: string | undefined;

    switch (rule.ruleType) {
      case 'fixed_price':
        computed = rule.value;
        break;
      case 'increase_amount':
        computed = oldPrice + rule.value;
        break;
      case 'decrease_amount':
        computed = oldPrice - rule.value;
        break;
      case 'increase_percent':
        computed = oldPrice * (1 + rule.value / 100);
        break;
      case 'decrease_percent':
        computed = oldPrice * (1 - rule.value / 100);
        break;
      case 'markup_on_landed':
        if (landedCost === undefined || landedCost <= 0) {
          warning = 'Missing landed cost — price kept unchanged';
          computed = oldPrice;
        } else {
          computed = calculatePriceWithMarkup(landedCost, rule.value);
        }
        break;
      case 'target_gross_margin':
        if (landedCost === undefined || landedCost <= 0) {
          warning = 'Missing landed cost — price kept unchanged';
          computed = oldPrice;
        } else {
          computed = calculatePriceWithGrossMargin(landedCost, rule.value);
        }
        break;
      case 'discount_percent':
        computed = calculateDiscountedPrice(oldPrice, rule.value);
        break;
    }

    if (computed <= 0) {
      warning = 'Calculated price would be <= 0 — clamped to minimum Rs 1';
      computed = 1;
    }

    const newPrice = warning?.startsWith('Missing landed cost')
      ? oldPrice
      : roundSellingPrice(computed, rule.rounding);

    const deltaAmount = newPrice - oldPrice;
    const deltaPercent = oldPrice > 0 ? Math.round((deltaAmount / oldPrice) * 1000) / 10 : 0;
    const projectedMarginPercent =
      landedCost !== undefined && landedCost > 0
        ? calculateGrossMarginPercent(landedCost, newPrice)
        : undefined;

    if (projectedMarginPercent !== undefined && projectedMarginPercent < 0 && !warning) {
      warning = `Negative margin (${projectedMarginPercent}%) below landed cost`;
    }

    const newMrp =
      typeof rule.updateMrpByPercent === 'number' && rule.updateMrpByPercent > 0
        ? roundSellingPrice(newPrice * (1 + rule.updateMrpByPercent / 100), rule.rounding)
        : p.mrp && p.mrp >= newPrice
          ? p.mrp
          : roundSellingPrice(newPrice * 1.15, rule.rounding);

    return {
      productId: p.id,
      code: p.code,
      name: p.name,
      categoryId: p.categoryId,
      brand: p.brand,
      landedCost,
      oldPrice,
      newPrice,
      oldMrp: p.mrp,
      newMrp,
      deltaAmount,
      deltaPercent,
      projectedMarginPercent,
      warning,
    };
  });

  return { items };
}

// =============================================================================
// 3. Excel & CSV 25-Column Specification, Mapping & Strict Validation
// =============================================================================
export const EXCEL_IMPORT_COLUMNS = [
  'SKU',
  'Supplier Code',
  'Product Name',
  'Category',
  'Subcategory',
  'Brand',
  'Collection',
  'Catalogue Name',
  'Description',
  'Material',
  'Color',
  'Design',
  'Texture',
  'Style',
  'Room Type',
  'Dimensions',
  'Coverage Area',
  'Unit Type',
  'Purchase Price',
  'Selling Price',
  'MRP',
  'Stock Status',
  'Main Image URL',
  'Gallery Image URLs',
  'Texture Image URL',
] as const;

export type ExcelColumnKey = (typeof EXCEL_IMPORT_COLUMNS)[number];

const HEADER_ALIASES: Record<ExcelColumnKey, string[]> = {
  SKU: ['sku', 'product code', 'code', 'design code', 'item code', 'walldecor sku'],
  'Supplier Code': ['supplier code', 'supplier sku', 'vendor sku', 'vendor code', 'factory code'],
  'Product Name': ['product name', 'name', 'title', 'design name'],
  Category: ['category', 'category id', 'main category'],
  Subcategory: ['subcategory', 'sub category', 'sub-category'],
  Brand: ['brand', 'brand name', 'manufacturer'],
  Collection: ['collection', 'series', 'book collection'],
  'Catalogue Name': ['catalogue name', 'catalog name', 'catalogue', 'catalog', 'book name'],
  Description: ['description', 'details', 'product description', 'summary'],
  Material: ['material', 'base material', 'substrate'],
  Color: ['color', 'colour', 'shade', 'primary color'],
  Design: ['design', 'pattern', 'motif'],
  Texture: ['texture', 'surface', 'finish'],
  Style: ['style', 'interior style', 'theme'],
  'Room Type': ['room type', 'rooms', 'room', 'recommended room'],
  Dimensions: ['dimensions', 'size', 'roll size', 'panel size', 'sheet size'],
  'Coverage Area': ['coverage area', 'coverage', 'coverage sqft', 'area sqft', 'sqft'],
  'Unit Type': ['unit type', 'unit', 'price unit', 'uom'],
  'Purchase Price': ['purchase price', 'cost', 'cost price', 'buy price', 'dealer cost'],
  'Selling Price': ['selling price', 'price', 'retail price', 'sale price', 'rate'],
  MRP: ['mrp', 'list price', 'max retail price'],
  'Stock Status': ['stock status', 'availability', 'stock', 'status'],
  'Main Image URL': ['main image url', 'main image', 'image', 'image url', 'primary image'],
  'Gallery Image URLs': ['gallery image urls', 'gallery images', 'gallery', 'additional images'],
  'Texture Image URL': ['texture image url', 'texture url', 'visualizer texture', 'seamless texture'],
};

export function autoMapImportColumns(headers: string[]): Record<ExcelColumnKey, string> {
  const mapping = {} as Record<ExcelColumnKey, string>;
  const normalizedHeaders = headers.map((h) => ({ raw: h, norm: h.trim().toLowerCase().replace(/[_-]+/g, ' ') }));

  for (const col of EXCEL_IMPORT_COLUMNS) {
    const aliases = HEADER_ALIASES[col];
    const exact = normalizedHeaders.find((h) => aliases.includes(h.norm));
    if (exact) {
      mapping[col] = exact.raw;
    } else {
      const partial = normalizedHeaders.find((h) => aliases.some((a) => h.norm.includes(a)));
      mapping[col] = partial ? partial.raw : '';
    }
  }
  return mapping;
}

const VALID_UNITS: PriceUnit[] = ['per roll', 'per panel', 'per sqft', 'per piece'];
const VALID_AVAILABILITY: AvailabilityStatus[] = ['In Stock', 'Low Stock', 'Made to Order', 'Out of Stock'];

export function normalizePriceUnit(raw: string | undefined): PriceUnit {
  const val = (raw || '').trim().toLowerCase();
  if (val.includes('roll')) return 'per roll';
  if (val.includes('panel') || val.includes('sheet')) return 'per panel';
  if (val.includes('sqft') || val.includes('sq ft') || val.includes('sq.ft')) return 'per sqft';
  if (val.includes('piece') || val.includes('pcs') || val.includes('unit')) return 'per piece';
  return VALID_UNITS.includes(val as PriceUnit) ? (val as PriceUnit) : 'per roll';
}

export function normalizeAvailability(raw: string | undefined): AvailabilityStatus {
  const val = (raw || '').trim().toLowerCase();
  if (val.includes('low')) return 'Low Stock';
  if (val.includes('made') || val.includes('order')) return 'Made to Order';
  if (val.includes('out')) return 'Out of Stock';
  return VALID_AVAILABILITY.includes(raw as AvailabilityStatus) ? (raw as AvailabilityStatus) : 'In Stock';
}

export interface ValidatedImportRow {
  rowNumber: number;
  valid: boolean;
  isDuplicateSku: boolean;
  action: 'create' | 'update' | 'invalid';
  errors: string[];
  warnings: string[];
  draft: Omit<ProductDraftRecord, 'id' | 'createdAt' | 'updatedAt'>;
  rawRow: Record<string, string>;
}

/**
 * Strictly validates an Excel/CSV row without inventing missing prices, dimensions, or specs.
 * Missing selling price or missing image is explicitly flagged so the admin must supply real values.
 */
export function validateImportRow(
  rowNumber: number,
  rawRow: Record<string, string>,
  columnMap: Record<ExcelColumnKey, string>,
  existingSkusLower: Set<string>,
  categories: Category[],
  defaults?: {
    catalogueId?: string;
    catalogueName?: string;
    brand?: string;
    categoryId?: string;
  }
): ValidatedImportRow {
  const read = (key: ExcelColumnKey): string => {
    const mappedHeader = columnMap[key];
    if (!mappedHeader) return '';
    const v = rawRow[mappedHeader];
    return v === undefined || v === null ? '' : String(v).trim();
  };

  const errors: string[] = [];
  const warnings: string[] = [];

  const sku = read('SKU');
  const supplierSku = read('Supplier Code');
  const name = read('Product Name');
  const rawCategory = read('Category') || defaults?.categoryId || '';
  const matchedCategory = categories.find(
    (c) =>
      c.id.toLowerCase() === rawCategory.toLowerCase() ||
      c.slug.toLowerCase() === rawCategory.toLowerCase() ||
      c.name.toLowerCase() === rawCategory.toLowerCase()
  );
  const categoryId = matchedCategory ? matchedCategory.id : rawCategory.toLowerCase().replace(/\s+/g, '-');

  const brand = read('Brand') || defaults?.brand || '';
  const collection = read('Collection');
  const catalogueName = read('Catalogue Name') || defaults?.catalogueName || '';
  const material = read('Material');
  const dimensions = read('Dimensions');
  const coverageRaw = read('Coverage Area');
  const purchaseRaw = read('Purchase Price');
  const sellingRaw = read('Selling Price');
  const mrpRaw = read('MRP');
  const mainImage = read('Main Image URL');
  const textureImage = read('Texture Image URL');

  if (!name || name.length < 2) {
    errors.push('Missing or too short Product Name');
  }
  if (!categoryId) {
    errors.push('Missing Category');
  } else if (!matchedCategory && categories.length > 0) {
    warnings.push(`Unrecognized category "${rawCategory}" — verify category mapping`);
  }

  const purchasePrice = purchaseRaw !== '' ? Number(purchaseRaw.replace(/[^0-9.-]/g, '')) : null;
  const sellingPrice = sellingRaw !== '' ? Number(sellingRaw.replace(/[^0-9.-]/g, '')) : null;
  const mrp = mrpRaw !== '' ? Number(mrpRaw.replace(/[^0-9.-]/g, '')) : null;
  const coverageSqFt = coverageRaw !== '' ? Number(coverageRaw.replace(/[^0-9.]/g, '')) : undefined;

  if (purchasePrice !== null && (!Number.isFinite(purchasePrice) || purchasePrice < 0)) {
    errors.push('Invalid Purchase Price (must be >= 0)');
  }
  if (sellingPrice !== null && (!Number.isFinite(sellingPrice) || sellingPrice <= 0)) {
    errors.push('Invalid Selling Price (must be > 0)');
  }
  if (mrp !== null && (!Number.isFinite(mrp) || mrp < 0)) {
    errors.push('Invalid MRP');
  }
  if (sellingPrice === null) {
    warnings.push('Missing Selling Price — stays in draft until priced');
  }
  if (!sku) {
    warnings.push('Missing SKU — auto-SKU will be generated on save');
  }
  if (!mainImage) {
    warnings.push('Missing Main Image URL');
  } else if (mainImage.toLowerCase().startsWith('data:')) {
    errors.push('Base64 data: URLs are blocked — provide an HTTPS or studio asset URL');
  }
  if (!dimensions) {
    warnings.push('Missing Dimensions');
  }
  if (!material) {
    warnings.push('Missing Material specification');
  }

  const isDuplicateSku = Boolean(sku && existingSkusLower.has(sku.toLowerCase()));
  if (isDuplicateSku) {
    warnings.push(`Duplicate SKU "${sku}" matches existing catalog item (will update if confirmed)`);
  }

  const rooms = read('Room Type')
    .split(/[,;|]+/)
    .map((r) => r.trim())
    .filter(Boolean);

  const galleryUrls = read('Gallery Image URLs')
    .split(/[,;|]+/)
    .map((u) => u.trim())
    .filter((u) => u && !u.toLowerCase().startsWith('data:'));

  const validationFlags = [...errors.map((e) => `Error: ${e}`), ...warnings];

  const draft: Omit<ProductDraftRecord, 'id' | 'createdAt' | 'updatedAt'> = {
    sourceType: 'excel',
    sourceCatalogueId: defaults?.catalogueId,
    sourceCatalogueName: catalogueName || undefined,
    code: sku,
    supplierSku: supplierSku || undefined,
    name,
    categoryId: categoryId || 'wallpaper',
    subcategory: read('Subcategory') || undefined,
    brand: brand || undefined,
    collection: collection || undefined,
    material: material || undefined,
    color: read('Color') || undefined,
    design: read('Design') || undefined,
    texture: read('Texture') || undefined,
    style: read('Style') || undefined,
    dimensions: dimensions || undefined,
    coverageSqFt: coverageSqFt && Number.isFinite(coverageSqFt) && coverageSqFt > 0 ? coverageSqFt : undefined,
    unit: normalizePriceUnit(read('Unit Type')),
    purchasePrice: purchasePrice !== null && Number.isFinite(purchasePrice) ? purchasePrice : null,
    sellingPrice: sellingPrice !== null && Number.isFinite(sellingPrice) ? sellingPrice : null,
    mrp: mrp !== null && Number.isFinite(mrp) ? mrp : null,
    availability: normalizeAvailability(read('Stock Status')),
    mainImage: mainImage && !mainImage.toLowerCase().startsWith('data:') ? mainImage : undefined,
    mediaGallery: {
      original: mainImage && !mainImage.toLowerCase().startsWith('data:') ? mainImage : undefined,
      preview: galleryUrls[0],
      lifestyle: galleryUrls[1],
      texture: textureImage && !textureImage.toLowerCase().startsWith('data:') ? textureImage : undefined,
      textureApprovedForVisualizer: false,
    },
    description: read('Description') || undefined,
    rooms: rooms.length > 0 ? rooms : undefined,
    validationFlags,
    status: 'draft',
    rightsConfirmed: false,
  };

  return {
    rowNumber,
    valid: errors.length === 0,
    isDuplicateSku,
    action: errors.length > 0 ? 'invalid' : isDuplicateSku ? 'update' : 'create',
    errors,
    warnings,
    draft,
    rawRow,
  };
}

export function buildCsvErrorReport(
  failedRows: Array<{ rowNumber: number; sku?: string; errors: string[]; rawRow?: Record<string, string> }>
): string {
  const escapeCsv = (val: string) => {
    if (/[",\n\r]/.test(val)) {
      return `"${val.replace(/"/g, '""')}"`;
    }
    return val;
  };
  const header = ['Row Number', 'SKU', 'Error Details', 'Raw Product Name'];
  const lines = [header.join(',')];
  for (const row of failedRows) {
    lines.push(
      [
        String(row.rowNumber),
        escapeCsv(row.sku || ''),
        escapeCsv(row.errors.join(' | ')),
        escapeCsv(row.rawRow?.['Product Name'] || row.rawRow?.name || ''),
      ].join(',')
    );
  }
  return lines.join('\n');
}

// =============================================================================
// 4. Safe ZIP Security Guards & Folder Structure Metadata Inference
// =============================================================================
export const ZIP_IMPORT_LIMITS = {
  maxArchiveBytes: 150 * 1024 * 1024, // 150 MB
  maxFileCount: 400,
  maxSingleFileBytes: 15 * 1024 * 1024, // 15 MB
  allowedExtensions: ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.csv', '.xlsx'],
};

const BLOCKED_EXTENSIONS = ['.zip', '.rar', '.7z', '.exe', '.sh', '.bat', '.js', '.mjs', '.html', '.htm', '.svg', '.php'];

export function validateZipEntryPath(
  entryPath: string,
  uncompressedBytes: number
): { safe: boolean; reason?: string; ext?: string } {
  const trimmed = entryPath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return { safe: false, reason: 'Empty or null-byte path blocked' };
  }
  // Zip-slip protection: block absolute paths, backslashes, or parent traversal
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    /^[a-zA-Z]:/.test(trimmed) ||
    trimmed.split(/[\\/]+/).some((seg) => seg === '..')
  ) {
    return { safe: false, reason: 'Zip-slip path traversal blocked' };
  }
  // Ignore macOS metadata folders silently
  if (trimmed.startsWith('__MACOSX/') || trimmed.split('/').some((seg) => seg.startsWith('._'))) {
    return { safe: false, reason: 'System metadata entry skipped' };
  }
  const lower = trimmed.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';

  if (BLOCKED_EXTENSIONS.includes(ext)) {
    return { safe: false, reason: `Unsafe or nested archive extension "${ext}" blocked` };
  }
  if (!ZIP_IMPORT_LIMITS.allowedExtensions.includes(ext)) {
    return { safe: false, reason: `Unsupported file extension "${ext || '(none)'}"` };
  }
  if (uncompressedBytes > ZIP_IMPORT_LIMITS.maxSingleFileBytes) {
    return { safe: false, reason: `File exceeds ${Math.round(ZIP_IMPORT_LIMITS.maxSingleFileBytes / (1024 * 1024))} MB limit` };
  }
  return { safe: true, ext };
}

export interface InferredFolderMetadata {
  categoryId: string;
  brand?: string;
  collection?: string;
  detectedSku: string;
  suggestedName: string;
}

/**
 * Infers Category / Brand / Collection / SKU from ZIP folder structure:
 * e.g., `Wallpaper/Brand-A/Luxury-Collection/WD-1001.jpg`
 */
export function inferMetadataFromZipPath(entryPath: string, categories: Category[]): InferredFolderMetadata {
  const parts = entryPath
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);

  const fileName = parts[parts.length - 1] || 'design.jpg';
  const baseName = fileName.replace(/\.[^.]+$/, '');
  const folders = parts.slice(0, -1);

  let categoryId = 'wallpaper';
  let brand: string | undefined;
  let collection: string | undefined;

  if (folders.length >= 1) {
    const first = folders[0].toLowerCase().replace(/[_-]+/g, ' ');
    const matched = categories.find(
      (c) =>
        c.id.toLowerCase() === folders[0].toLowerCase() ||
        c.slug.toLowerCase() === folders[0].toLowerCase() ||
        c.name.toLowerCase() === first ||
        c.name.toLowerCase().includes(first)
    );
    if (matched) {
      categoryId = matched.id;
    }
    if (folders.length >= 2) brand = folders[1].replace(/[-_]+/g, ' ').trim();
    if (folders.length >= 3) collection = folders[2].replace(/[-_]+/g, ' ').trim();
  }

  // Extract SKU-like token from filename (e.g., WD-1001, WP_204, LUX-8821)
  const skuMatch = baseName.match(/\b([A-Za-z]{2,5}[-_ ]?\d{3,7})\b/);
  const detectedSku = skuMatch ? skuMatch[1].replace(/[_ ]+/g, '-').toUpperCase() : '';
  const suggestedName = baseName
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    categoryId,
    brand,
    collection,
    detectedSku,
    suggestedName: suggestedName || 'Imported Design',
  };
}

// =============================================================================
// 5. PDF Text & Product Code Candidate Detection (Never Invents Specs/Prices)
// =============================================================================
export interface DetectedPdfCandidate {
  code: string;
  snippet: string;
}

export function detectProductCandidatesFromPdfText(pageText: string): DetectedPdfCandidate[] {
  const cleaned = pageText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  // Match architectural / catalogue SKU patterns: e.g. WP-1042, WD99-401, AURA-208, 45012-A, FLP-004
  const regex = /\b([A-Z]{2,5}[-_/]?\d{3,6}[A-Z]?|\d{4,6}[-/][A-Z0-9]{1,3})\b/g;
  const seen = new Set<string>();
  const results: DetectedPdfCandidate[] = [];
  let match: RegExpExecArray | null;

  while ((match = regex.exec(cleaned)) !== null) {
    const code = match[1].toUpperCase();
    if (seen.has(code)) continue;
    // Skip year-like numbers or page numbers
    if (/^(19|20)\d{2}$/.test(code)) continue;
    seen.add(code);
    const start = Math.max(0, match.index - 24);
    const end = Math.min(cleaned.length, match.index + code.length + 56);
    results.push({
      code,
      snippet: cleaned.slice(start, end).trim(),
    });
    if (results.length >= 20) break;
  }

  return results;
}

// =============================================================================
// 6. Category-Specific Product Attribute Templates (Extensible Without Code Changes)
// =============================================================================
export const CATEGORY_ATTRIBUTE_TEMPLATES: Record<string, CategoryAttributeField[]> = {
  wallpaper: [
    { key: 'rollWidth', label: 'Roll Width', type: 'text', placeholder: 'e.g. 21 in (53 cm)' },
    { key: 'rollLength', label: 'Roll Length', type: 'text', placeholder: 'e.g. 33 ft (10 m)' },
    { key: 'coveragePerRollSqFt', label: 'Coverage per Roll (sq.ft)', type: 'number', placeholder: '57' },
    { key: 'patternRepeat', label: 'Pattern Repeat', type: 'text', placeholder: 'e.g. 64 cm Straight Match' },
    {
      key: 'washability',
      label: 'Washability',
      type: 'select',
      options: ['Spongeable', 'Washable', 'Extra Washable', 'Scrubbable'],
    },
    { key: 'backingType', label: 'Backing Type', type: 'select', options: ['Non-Woven', 'Paper Backed', 'Fabric Backed', 'Peel & Stick'] },
    { key: 'surfaceMaterial', label: 'Material', type: 'text', placeholder: 'e.g. Textured Vinyl on Non-Woven' },
  ],
  'customized-wallpaper': [
    { key: 'rollWidth', label: 'Custom Width Range', type: 'text', placeholder: 'Made to wall dimensions' },
    { key: 'surfaceMaterial', label: 'Substrate Media', type: 'select', options: ['Canvas Silk', 'Non-Woven Matte', 'Metallic Gold Foil', 'Embossed Linen'] },
    { key: 'washability', label: 'Washability', type: 'select', options: ['Wipeable', 'Washable', 'Extra Washable'] },
    { key: 'seamType', label: 'Panel Joinery', type: 'select', options: ['Seamless Single-Sheet', 'Overlap Trim Panels'] },
  ],
  'wall-panels': [
    { key: 'panelWidth', label: 'Panel Width', type: 'text', placeholder: 'e.g. 6 in (160 mm)' },
    { key: 'panelHeight', label: 'Panel Height', type: 'text', placeholder: 'e.g. 9.5 ft (2900 mm)' },
    { key: 'thicknessMm', label: 'Thickness (mm)', type: 'number', placeholder: '24' },
    { key: 'coreMaterial', label: 'Material', type: 'select', options: ['WPC', 'Charcoal', 'PVC', 'PU Stone', 'Acoustic Felt + MDF'] },
    { key: 'finishType', label: 'Finish', type: 'text', placeholder: 'e.g. Matte Oak Veneer' },
    { key: 'waterproof', label: 'Waterproof', type: 'boolean' },
    { key: 'fireRetardant', label: 'Fire Retardant', type: 'boolean' },
  ],
  'fluted-panels': [
    { key: 'panelWidth', label: 'Panel Width', type: 'text', placeholder: 'e.g. 6 in (150 mm)' },
    { key: 'panelHeight', label: 'Panel Height', type: 'text', placeholder: 'e.g. 9.5 ft (2900 mm)' },
    { key: 'thicknessMm', label: 'Thickness (mm)', type: 'number', placeholder: '18' },
    { key: 'coreMaterial', label: 'Material', type: 'select', options: ['WPC', 'Charcoal', 'PVC', 'MDF Veneer'] },
    { key: 'finishType', label: 'Finish', type: 'text', placeholder: 'e.g. Brushed Walnut' },
    { key: 'waterproof', label: 'Waterproof', type: 'boolean' },
    { key: 'fireRetardant', label: 'Fire Retardant', type: 'boolean' },
  ],
  flooring: [
    { key: 'plankSize', label: 'Plank Size', type: 'text', placeholder: 'e.g. 1220 x 180 mm' },
    { key: 'thicknessMm', label: 'Thickness (mm)', type: 'number', placeholder: '5.5' },
    { key: 'wearLayerMm', label: 'Wear Layer (mm)', type: 'text', placeholder: 'e.g. 0.5 mm Commercial' },
    { key: 'boxCoverageSqFt', label: 'Box Coverage (sq.ft)', type: 'number', placeholder: '24' },
    { key: 'installationSystem', label: 'Installation Type', type: 'select', options: ['Click Lock (Valinge/Uniclic)', 'Glue Down', 'Loose Lay'] },
    { key: 'waterproof', label: 'Waterproof Rating', type: 'boolean' },
  ],
  blinds: [
    { key: 'blindType', label: 'Blind Type', type: 'select', options: ['Roller', 'Zebra / Day-Night', 'Roman', 'Venetian Wood', 'Motorized Sheer'] },
    { key: 'fabricType', label: 'Fabric Type', type: 'text', placeholder: 'e.g. Woven Polyester Linen' },
    { key: 'opacity', label: 'Blackout / Sunscreen / Sheer', type: 'select', options: ['100% Blackout', 'Dimout', 'Sunscreen 5%', 'Translucent Sheer'] },
    { key: 'controlType', label: 'Control Mechanism', type: 'select', options: ['Manual Chain', 'Spring Cordless', 'Motorized RF / Smart'] },
    { key: 'customSizingSupported', label: 'Custom Size Support', type: 'boolean' },
  ],
  'uv-marble-sheets': [
    { key: 'sheetSize', label: 'Sheet Size', type: 'text', placeholder: 'e.g. 8 x 4 ft (2440 x 1220 mm)' },
    { key: 'thicknessMm', label: 'Thickness (mm)', type: 'number', placeholder: '3' },
    { key: 'finishType', label: 'Finish', type: 'select', options: ['High Gloss UV', 'Satin Matte', 'Bookmatch Veined'] },
    { key: 'bookmatchSupport', label: 'Bookmatch Support', type: 'boolean' },
    { key: 'waterproof', label: 'Waterproof', type: 'boolean' },
  ],
  'glass-film': [
    { key: 'rollWidth', label: 'Roll Width', type: 'text', placeholder: 'e.g. 48 in / 60 in' },
    { key: 'filmType', label: 'Film Type', type: 'select', options: ['Frosted Privacy', 'Decorative Geometric', 'Solar Heat Control', 'One-Way Mirror'] },
    { key: 'privacyLevel', label: 'Privacy Level', type: 'select', options: ['Low (Clear Tint)', 'Medium (Semi-Frosted)', 'High (Opaque Frosted)'] },
    { key: 'uvRejectionPercent', label: 'UV Protection (%)', type: 'number', placeholder: '99' },
  ],
  'artificial-grass': [
    { key: 'pileHeightMm', label: 'Pile Height (mm)', type: 'number', placeholder: '35' },
    { key: 'densityStitches', label: 'Density (stitches/sqm)', type: 'text', placeholder: 'e.g. 16800 stitches/sqm' },
    { key: 'backingType', label: 'Backing Type', type: 'select', options: ['Double PP + Latex', 'PU Heavy Duty Drainage'] },
    { key: 'uvResistant', label: 'UV Resistance', type: 'boolean' },
    { key: 'drainageSupport', label: 'Drainage Perforations', type: 'boolean' },
  ],
};

export const EXTRA_PUBLIC_ATTRIBUTE_OPTIONS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'acousticRating', label: 'Acoustic Rating' },
  { key: 'warrantyYears', label: 'Warranty (Years)' },
  { key: 'washable', label: 'Washable' },
  { key: 'installationType', label: 'Installation Type' },
  { key: 'ecoFriendly', label: 'Eco Friendly' },
  { key: 'stainResistant', label: 'Stain Resistant' },
  { key: 'scratchResistant', label: 'Scratch Resistant' },
  { key: 'antiSlipRating', label: 'Anti-Slip Rating' },
  { key: 'fireRating', label: 'Fire Rating' },
  { key: 'weightGsm', label: 'Weight (GSM)' },
];

export const ALLOWED_PUBLIC_PRODUCT_ATTRIBUTE_KEYS: ReadonlySet<string> = new Set([
  ...Object.values(CATEGORY_ATTRIBUTE_TEMPLATES).flatMap((fields) => fields.map((f) => f.key)),
  ...EXTRA_PUBLIC_ATTRIBUTE_OPTIONS.map((f) => f.key),
]);

/**
 * Enforces strict public product attribute allowlist & scalar-only values,
 * mirroring firestore.rules `isValidProductAttributes(m)` so confidential supplier
 * or arbitrary nested fields can never enter public product documents.
 */
export function sanitizePublicProductAttributes(
  raw?: Record<string, unknown>
): Record<string, string | number | boolean> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= 25) break;
    if (!ALLOWED_PUBLIC_PRODUCT_ATTRIBUTE_KEYS.has(key)) continue;
    if (typeof value === 'boolean') {
      out[key] = value;
      count += 1;
    } else if (typeof value === 'number' && Number.isFinite(value) && value >= -100000 && value <= 1000000) {
      out[key] = value;
      count += 1;
    } else if (typeof value === 'string') {
      const trimmed = value.trim().slice(0, 120);
      if (trimmed && !/^\s*(data|javascript|vbscript|file|blob):/i.test(trimmed)) {
        out[key] = trimmed;
        count += 1;
      }
    }
  }
  return count > 0 ? out : undefined;
}

// =============================================================================
// 7. Duplicate Detection (SKU & Image Fingerprint)
// =============================================================================
export interface DuplicateGroup {
  reason: 'duplicate_sku' | 'duplicate_image';
  key: string;
  items: Array<{ id: string; source: 'product' | 'draft'; code: string; name: string; categoryId: string; price?: number | null }>;
}

export function detectDuplicateProducts(
  products: Product[],
  drafts: ProductDraftRecord[]
): DuplicateGroup[] {
  const skuBuckets = new Map<string, DuplicateGroup['items']>();
  const imgBuckets = new Map<string, DuplicateGroup['items']>();

  const pushToMap = (
    map: Map<string, DuplicateGroup['items']>,
    key: string,
    item: DuplicateGroup['items'][number]
  ) => {
    const norm = key.trim().toLowerCase();
    if (!norm) return;
    const list = map.get(norm) || [];
    list.push(item);
    map.set(norm, list);
  };

  for (const p of products) {
    if (p.archived) continue;
    const entry = {
      id: p.id,
      source: 'product' as const,
      code: p.code,
      name: p.name,
      categoryId: p.categoryId,
      price: p.price,
    };
    pushToMap(skuBuckets, p.code, entry);
    if (p.imageFingerprint) pushToMap(imgBuckets, p.imageFingerprint, entry);
  }

  for (const d of drafts) {
    if (d.status === 'rejected') continue;
    const entry = {
      id: d.id,
      source: 'draft' as const,
      code: d.code,
      name: d.name,
      categoryId: d.categoryId,
      price: d.sellingPrice,
    };
    if (d.code) pushToMap(skuBuckets, d.code, entry);
    if (d.imageFingerprint) pushToMap(imgBuckets, d.imageFingerprint, entry);
  }

  const groups: DuplicateGroup[] = [];
  for (const [key, items] of skuBuckets.entries()) {
    if (items.length > 1) groups.push({ reason: 'duplicate_sku', key: key.toUpperCase(), items });
  }
  for (const [key, items] of imgBuckets.entries()) {
    if (items.length > 1) groups.push({ reason: 'duplicate_image', key, items });
  }
  return groups;
}

// =============================================================================
// 8. Pure Multi-Page Sample Supplier Catalogue PDF Generator (Zero External Deps)
// =============================================================================
/**
 * Generates a valid, standards-compliant 2-page PDF binary in memory with multiple visual swatches
 * and selectable supplier SKU codes so admins can test PDF page rendering, text extraction,
 * and multi-region cropping immediately without hunting for an external PDF file.
 */
export function buildSampleSupplierPdfBytes(): Uint8Array {
  const page1Stream = [
    'q',
    '0.98 0.97 0.95 rg 0 0 595 842 re f',
    '0.16 0.16 0.16 rg',
    'BT /F1 20 Tf 40 790 Td (ATELIER LUMIERE - 2026 WALLPAPER LOOKBOOK) Tj ET',
    '0.45 0.41 0.36 rg',
    'BT /F1 11 Tf 40 768 Td (Supplier Sample Sheet | Page 1 of 2 | Private Trade Reference) Tj ET',
    // Swatch 1 (left)
    '0.84 0.78 0.69 rg 40 430 245 310 re f',
    '0.77 0.65 0.45 RG 2 w 40 430 245 310 re S',
    '0.16 0.16 0.16 rg',
    'BT /F1 13 Tf 48 408 Td (CODE: LUM-1041 | Ivory Linen Weave) Tj ET',
    'BT /F1 10 Tf 48 390 Td (Non-Woven Vinyl | 57 sq.ft per roll) Tj ET',
    // Swatch 2 (right)
    '0.73 0.64 0.52 rg 310 430 245 310 re f',
    '0.77 0.65 0.45 RG 2 w 310 430 245 310 re S',
    '0.16 0.16 0.16 rg',
    'BT /F1 13 Tf 318 408 Td (CODE: LUM-1042 | Warm Sand Travertine) Tj ET',
    'BT /F1 10 Tf 318 390 Td (Embossed Matte | 57 sq.ft per roll) Tj ET',
    // Swatch 3 (bottom wide)
    '0.35 0.39 0.34 rg 40 95 515 260 re f',
    '0.77 0.65 0.45 RG 2 w 40 95 515 260 re S',
    '0.16 0.16 0.16 rg',
    'BT /F1 13 Tf 48 72 Td (CODE: LUM-1043 | Sage Botanical Silk Mural) Tj ET',
    'BT /F1 10 Tf 48 54 Td (Custom Wall Size | Washable Non-Woven) Tj ET',
    'Q',
  ].join('\n');

  const page2Stream = [
    'q',
    '0.98 0.97 0.95 rg 0 0 595 842 re f',
    '0.16 0.16 0.16 rg',
    'BT /F1 20 Tf 40 790 Td (ATELIER LUMIERE - FLUTED & MARBLE SERIES) Tj ET',
    '0.45 0.41 0.36 rg',
    'BT /F1 11 Tf 40 768 Td (Supplier Sample Sheet | Page 2 of 2 | Architectural Panels) Tj ET',
    // Swatch 4 (left)
    '0.56 0.41 0.29 rg 40 420 245 315 re f',
    '0.42 0.29 0.19 RG 3 w 60 420 m 60 735 l 85 420 m 85 735 l 110 420 m 110 735 l 135 420 m 135 735 l 160 420 m 160 735 l 185 420 m 185 735 l 210 420 m 210 735 l 235 420 m 235 735 l 260 420 m 260 735 l S',
    '0.16 0.16 0.16 rg',
    'BT /F1 13 Tf 48 398 Td (CODE: FLP-2201 | Smoked Walnut WPC Louver) Tj ET',
    'BT /F1 10 Tf 48 380 Td (6 in x 9.5 ft | 24mm Waterproof WPC) Tj ET',
    // Swatch 5 (right)
    '0.93 0.91 0.87 rg 310 420 245 315 re f',
    '0.75 0.67 0.54 RG 2 w 310 460 m 555 680 l 340 420 m 530 735 l S',
    '0.16 0.16 0.16 rg',
    'BT /F1 13 Tf 318 398 Td (CODE: UVS-3308 | Calacatta Gold UV Sheet) Tj ET',
    'BT /F1 10 Tf 318 380 Td (8 x 4 ft | 3mm High Gloss Bookmatch) Tj ET',
    'Q',
  ].join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `6 0 obj\n<< /Length ${page1Stream.length} >>\nstream\n${page1Stream}\nendstream\nendobj\n`,
    `7 0 obj\n<< /Length ${page2Stream.length} >>\nstream\n${page2Stream}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    bytes[i] = pdf.charCodeAt(i) & 0xff;
  }
  return bytes;
}

// =============================================================================
// 9. Pure Catalogue-Product Linkage & Dashboard Statistics Helpers
// =============================================================================
export function getPublishedProductsForCatalogue(
  catDoc: CatalogueDocument,
  products: Product[]
): Product[] {
  const activePublished = products.filter((p) => p.published !== false && !p.archived);
  const explicitMatches = activePublished.filter(
    (p) =>
      p.sourceCatalogueId === catDoc.id ||
      (p.catalogueName && p.catalogueName.toLowerCase() === catDoc.title.toLowerCase()) ||
      (catDoc.collectionName && p.collection.toLowerCase() === catDoc.collectionName.toLowerCase())
  );
  if (explicitMatches.length > 0) return explicitMatches;
  return activePublished.filter((p) => {
    if (p.sourceCatalogueId && p.sourceCatalogueId !== catDoc.id) return false;
    if (catDoc.brand && p.brand.toLowerCase() === catDoc.brand.toLowerCase()) return true;
    if (catDoc.categoryId && p.categoryId === catDoc.categoryId) return true;
    return false;
  });
}

export interface CatalogueStatsSummary {
  totalCatalogues: number;
  publishedCatalogues: number;
  totalProducts: number;
  publishedProducts: number;
  draftProducts: number;
  totalBrands: number;
  totalSuppliers: number;
  totalImportJobs: number;
  pendingImports: number;
}

export function computeCatalogueStatsSummary(input: {
  catalogues: CatalogueDocument[];
  products: Product[];
  drafts: ProductDraftRecord[];
  brandsCount: number;
  suppliersCount: number;
  importJobs: ImportJobRecord[];
}): CatalogueStatsSummary {
  const activeProducts = input.products.filter((p) => !p.archived);
  const publishedProducts = activeProducts.filter((p) => p.published !== false).length;
  const pendingDrafts = input.drafts.filter((d) => d.status === 'draft' || d.status === 'approved').length;
  const publishedCatalogues = input.catalogues.filter((c) => c.published !== false && c.status !== 'archived').length;
  const pendingImports = input.importJobs.filter((j) => j.status === 'pending' || j.status === 'processing').length;
  return {
    totalCatalogues: input.catalogues.length,
    publishedCatalogues,
    totalProducts: activeProducts.length,
    publishedProducts,
    draftProducts: pendingDrafts,
    totalBrands: input.brandsCount,
    totalSuppliers: input.suppliersCount,
    totalImportJobs: input.importJobs.length,
    pendingImports,
  };
}

